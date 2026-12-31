import type {DisplayRayLayers,DisplayVector3,Equation} from '@projective3d/contracts';
import {equationMemo} from './equation-revision.ts';
import {Ring} from './ideal.ts';
import {coefficient,gcd,numeric,plus,times,type Polynomial,type Rational} from './polynomial.ts';
import {add,compare,decompose,difference,divide,encode,midpoint,negate,one,product,rootTest,zero,type Poly} from './roots.ts';
import {centralQuadric,ellipsoidChart} from './quadric-chart.ts';
import {radialPair} from './surface-radial-pair.ts';
import {radialStack} from './surface-radial-stack.ts';
import {previewSupport} from './common-surface.ts';
import {implicitPieces,isolatedFilter} from './implicit-pieces.ts';
import {thinEllipsoid} from './ellipsoid-preview.ts';
import {flatWell} from './surface-flat-well.ts';
import {tipSections} from './surface-tip-sections.ts';

type Mesh={vertices:number[];indices:number[];normals:number[];isolated?:DisplayVector3[]};
type Support={rayLayers?:DisplayRayLayers;meshes:Mesh[];pieces:Equation[];multiplicities:number[]};
const degree=([x,y,z]:readonly number[])=>x+y+z;

// In W=1 seek F = c P(H), H monic with no constant term and P monic
// of degree m. Above degree (m-1)d only H^m contributes. In graded
// order the next unknown term U contributes m LT(H)^(m-1) U first.
// Reject on any mismatch, including the entire lower-degree remainder.
function topPower(r:Ring,f:Polynomial,d:number,m:number){
  const lead=r.leading(f).powers;
  if(lead.some(k=>k%m))return;
  const top=lead.map(k=>k/m),h=r.term(top);
  const powers=[r.scalar(),h];
  for(let k=2;k<=m;k++)powers[k]=r.mul(powers[k-1],h);
  let rest=r.sub(f,powers[m]);
  while(rest.size){
    const {powers:q,value}=r.leading(rest);
    if(degree(q)<=d*(m-1))break;
    const shift=q.map((x,i)=>x-(m-1)*top[i]);
    if(shift.some(x=>x<0)||h.has(shift.join()))return;
    const coefficient=divide(value,[BigInt(m),1n]);
    // For a dense square subtract only the exact increment U*(2H+U).
    // Re-expanding the whole square for every newly recovered monomial
    // can exhaust the polynomial budget before the final comparison.
    if(m===2){
      const term=r.term(shift,coefficient);
      rest=r.sub(rest,r.mul(term,r.sum(r.scale(h,[2n,1n]),term)));
    }
    r.append(h,shift,coefficient);
    if(m>2){
      for(let k=2;k<=m;k++)powers[k]=r.mul(powers[k-1],h);
      rest=r.sub(f,powers[m]);
    }
  }
  return {top,h,powers,rest};
}

// F / leading(F) = H^2 + R. Even when R is not a function of H,
// positivity of R excludes the entire cell without resolving a flat
// valley of H^2 in the original expanded coordinates.
export function squareRemainder(e:Equation){
  if(e.degree%2)return;
  try{
    const r=new Ring(['x','y','z'],'grevlex'),input:Polynomial=new Map();
    for(const {powers,coefficient:c} of e.terms)r.append(input,powers.slice(0,3),coefficient(c));
    const part=topPower(r,r.monic(input),e.degree/2,2);
    if(!part?.rest.size)return;
    return [...part.rest.values()].map(({powers:[i,j,k],value})=>({i,j,k,c:numeric(encode(value))}));
  }catch{return;}
}

function compose(r:Ring,f:Polynomial,d:number,m:number){
  const part=topPower(r,f,d,m);
  if(!part)return;
  const {h,powers,top}=part;
  let {rest}=part;
  const p:Poly=Array(m).fill(zero);
  p.push(one);
  for(let i=m-1;i>=0&&rest.size;i--){
    const a=rest.get(top.map(x=>i*x).join());
    if(!a)continue;
    p[i]=a.value;
    rest=r.sub(rest,r.scale(powers[i],p[i]));
  }
  if(rest.size&&(d!==2||m<3||rest.size>48))return;
  const terms=[...h.values()].map(({powers,value})=>({powers:[...powers,d-degree(powers)],coefficient:encode(value)}));
  return {h:{degree:d,terms},p,rest};
}

// A common exponent stride is an injective substitution on monomials.
// Apply the ordinary bounded composition proof in that smaller ring,
// then lift H back to the original coordinates. This never takes a root
// of the input equation or removes a level with even multiplicity.
export function highComposition(e:Equation){
  if(e.frame||e.degree<=12||e.degree%2||e.terms.length>512||
    !e.terms.some(t=>!t.powers[3]&&t.powers.filter(Boolean).length>1))return;
  let step=BigInt(e.degree);
  for(const {powers} of e.terms)for(const k of powers)if(k)step=gcd(step,BigInt(k));
  const stride=Number(step),total=e.degree/stride;
  if(total<2||total>64)return;
  const r=new Ring(['x','y','z'],'grevlex'),input:Polynomial=new Map();
  for(const t of e.terms)r.append(input,t.powers.slice(0,3).map(k=>k/stride),coefficient(t.coefficient));
  const f=r.monic(input),sign=r.leading(input).value[0]>0n?1:-1;
  for(let m=Math.min(12,total);m>=2;m--){
    const d=total/m;
    if(!Number.isInteger(d)||(d*stride)%2)continue;
    const candidate=compose(r,f,d,m);
    if(!candidate||candidate.rest.size)continue;
    const terms=candidate.h.terms.map(t=>({...t,powers:t.powers.map(k=>k*stride)}));
    return {h:{degree:d*stride,terms},p:candidate.p,sign};
  }
}

// Shift the univariate polynomial exactly before isolation. Even a
// tiny positive radius squared can be far below an ulp of H(center).
function layers(h:Equation,p:Poly,sign:number){
  const q=h.degree===2?centralQuadric([h]):undefined;
  const chart=q&&q.axes.length===3&&q.axes.every(a=>a.weight[0]>0n)?q:undefined;
  const levels=layerLevels(p,sign,chart?times(chart.constant,[1n,2n]):undefined);
  if(levels)return {h,chart,levels};
}

export function layerLevels(p:Poly,sign:number,center?:Rational){
  if(center?.[0])p=p.reduceRight<Poly>((s,c)=>add(product(s,[center,one]),[c]),[]);
  const {roots,factors}=decompose(p);
  const tests=new Map(factors.map(f=>[f.multiplicity,rootTest(f.coefficients.map(coefficient))]));
  const levels=[];
  for(let i=roots.length-1;i>=0;i--){
    const {interval,multiplicity}=roots[i];
    // Right-hand sign gives the gradient orientation on a simple root
    // and a consistent coorientation when the gradient vanishes.
    const orientation=sign;
    if(multiplicity%2)sign=-sign;
    let [a,b]=interval;
    // A large rational denominator need not be recovered by interval
    // refinement. A linear square-free factor determines its level
    // exactly, including after an exact translation of a dense power.
    const linear=factors.find(f=>f.multiplicity===multiplicity&&f.coefficients.length===2);
    if(linear){
      const [c,d]=linear.coefficients.map(coefficient),value=divide(negate(c),d);
      if(compare(a,value)>0||compare(value,b)>0)return;
      a=b=value;
    }
    if(center&&a[0]<0n&&b[0]<=0n)continue;
    if(compare(a,b)){
      if(!center)return;
      const contains=tests.get(multiplicity)!;
      // Each interval contains exactly one distinct root. Tighten it
      // relative to its own scale instead of accepting an absolute gap.
      for(let j=0;a[0]<=0n||compare(difference(b,a),times(a,[1n,1n<<56n]))>0n;j++){
        if(j>=192)return;
        const t=midpoint(a,b);
        if(contains([a,t]))b=t;
        else a=t;
      }
    }
    levels.unshift({value:midpoint(a,b),multiplicity,orientation,rounded:compare(a,b)!==0n});
  }
  return levels;
}

function analyze(e:Equation){
  if(e.frame||e.degree<3||e.degree>12||!e.terms.length||e.terms.length>455)return;
  const maxima=[0,0,0];
  let total=0;
  for(const {powers} of e.terms){
    total=Math.max(total,degree(powers));
    for(let i=0;i<3;i++)maxima[i]=Math.max(maxima[i],powers[i]);
  }
  if(total!==e.degree)return;
  const r=new Ring(['x','y','z'],'grevlex');
  let f:Polynomial|undefined,sign=1;
  let radial:{stack:NonNullable<ReturnType<typeof compose>>;sign:number}|undefined;
  for(let d=1;d<=total/2;d++){
    const m=total/d;
    // Composition multiplies every partial degree by m.
    if(!Number.isInteger(m)||maxima.some(x=>x%m))continue;
    if(d===1){
      const count=maxima.filter(Boolean).length;
      const topTerms=count===3?(m+1)*(m+2)/2:count===2?m+1:1;
      if(e.terms.filter(t=>!t.powers[3]).length!==topTerms)continue;
    }
    if(!f){
      const input:Polynomial=new Map();
      for(const {powers,coefficient:c} of e.terms)r.append(input,powers.slice(0,3),coefficient(c));
      sign=r.leading(input).value[0]>0n?1:-1;
      f=r.monic(input);
    }
    const candidate=compose(r,f,d,m);
    if(candidate&&!candidate.rest.size)return layers(candidate.h,candidate.p,sign);
    // Keep the exact residual for the radial test, but continue looking
    // for a complete composition before trying a perturbed one.
    if(candidate&&maxima.every(x=>x===total)&&e.terms.every(t=>t.coefficient.length<=128))
      radial={stack:candidate,sign};
  }
  return radial;
}

// Cache algebraic analysis only. Mesh buffers and view clipping belong
// to the individual preview and the caller may combine meshes in place.
const supportAnalysis=equationMemo(e=>{
  try{return analyze(e);}catch{return;} // Budget exhaustion keeps the original grid.
});

type Group={factor:Equation;multiplicity:number};

// In characteristic zero S_j = rad(F_j) is the product of the factors
// occurring at least j times. F_(j+1) = F_j/S_j, and S_j/S_(j+1) has
// multiplicity exactly j. An inconclusive reduction cannot silently pass:
// a nonsquarefree residual cannot divide its squarefree predecessor.
function multiplicityGroups(e:Equation){
  if(e.frame||e.degree<3||e.degree>12||!e.terms.length||e.terms.length>455)return;
  const first=previewSupport(e);
  if(first.degree>=e.degree)return;
  const ring=new Ring(['x','y','z','w']);
  function polynomial(p:Equation):Polynomial{
    return new Map(p.terms.map(t=>[t.powers.join(),{powers:[...t.powers],value:coefficient(t.coefficient)}]));
  }
  function equation(p:Polynomial):Equation{
    const terms=[...p.values()].map(({powers,value})=>({powers,coefficient:encode(value)}));
    return {degree:terms[0].powers.reduce((a,b)=>a+b,0),terms};
  }
  function quotient(p:Polynomial,q:Polynomial){
    const {r,q:[result]}=ring.divide(p,[q]);
    if(r.size)throw new Error('显示支撑整除校验失败');
    return result;
  }
  const input=polynomial(e),sign=ring.leading(input).value[0]<0n?-1:1;
  let rest=ring.monic(input),current=ring.monic(polynomial(first));
  const groups:Group[]=[];
  for(let multiplicity=1;multiplicity<=e.degree;multiplicity++){
    rest=quotient(rest,current);
    const residual=equation(rest);
    const next=residual.degree?ring.monic(polynomial(previewSupport(residual))):ring.scalar();
    const exact=equation(quotient(current,next));
    if(exact.degree){
      const pieces=implicitPieces([exact])?.map(([p])=>p)??[exact];
      for(const p of pieces){
        const factor=ring.monic(polynomial(p));
        groups.push({factor:equation(sign<0?ring.scale(factor,[-1n,1n]):factor),multiplicity});
      }
    }
    if(groups.length>8)return;
    if(!residual.degree)return groups;
    current=next;
  }
}

// Reuse the exact split across view changes, never the mutable buffers.
const repeatedFactors=equationMemo(e=>{
  try{return multiplicityGroups(e);}catch{return;}
},rows=>rows?.map(x=>x.factor)??[]);

function sampleGroups(groups:Group[],radius:number,n:number):Support{
  const out:Support={meshes:[],pieces:[],multiplicities:groups.map(g=>g.multiplicity)};
  const isolated=isolatedFilter(groups.map(g=>[g.factor]));
  for(const {factor} of groups){
    const flat=flatWell(factor,radius,n,isolated);
    if(flat){out.meshes.push(...flat);continue;}
    // A tiny repeated ellipsoid need never straddle a grid edge. Its
    // exact completion of squares identifies a point, a shell or no level.
    const chart=factor.degree===2?centralQuadric([factor]):undefined;
    if(chart?.axes.length===3&&chart.axes.every(a=>a.weight[0]*chart.axes[0].weight[0]>0n)){
      if(!chart.constant[0]){
        const center=chart.center.map(c=>numeric(encode(c))) as [number,number,number];
        if(center.every(x=>Math.abs(x)<=radius)&&isolated(chart.center))
          out.meshes.push({vertices:[],normals:[],indices:[],isolated:[center]});
        continue;
      }
      if(chart.constant[0]*chart.axes[0].weight[0]>0n)continue;
      const local=ellipsoidChart(chart);
      const mesh=local&&thinEllipsoid(local,radius,n,true);
      if(mesh){out.meshes.push(mesh);continue;}
    }
    out.pieces.push(factor);
  }
  return out;
}

// Consult the original equation before any square-free display reduction.
// Dropping an even outer layer's multiplicity would invert an inner normal.
export function canSampleSupport(e:Equation){
  const result=supportAnalysis(e);
  return result&&'chart' in result?!!result.chart:!!repeatedFactors(e);
}

export function surfaceSupport(e:Equation,radius:number,n:number):Support|undefined{
  const result=supportAnalysis(e);
  if(!result||'stack' in result){
    const groups=repeatedFactors(e);
    if(groups)return sampleGroups(groups,radius,n);
    const flat=flatWell(e,radius,n);
    if(flat)return {meshes:flat,pieces:[],multiplicities:[1]};
    try{
      const tips=tipSections(e,radius,n);
      if(tips)return {meshes:[tips],pieces:[],multiplicities:[1]};
    }catch{/* An unverified or oversized profile retains the original grid. */}
    if(result)try{
      const meshes=radialStack(result.stack,result.sign,radius,n);
      if(meshes)return {meshes,pieces:[],multiplicities:meshes.map(()=>1)};
    }catch{/* Keep the bounded grid path when exact separation exhausts its budget. */}
    if(e.degree===4&&!e.frame&&e.terms.length&&e.terms.length<=35&&e.terms.every(t=>t.coefficient.length<=128)){
      const r=new Ring(['x','y','z'],'grevlex');
      const f:Polynomial=new Map();
      for(const t of e.terms)r.append(f,t.powers.slice(0,3),coefficient(t.coefficient));
      const part=topPower(r,r.monic(f),2,2);
      if(part?.rest.size){
        const meshes=radialPair(e,r,part.h,part.rest,radius,n);
        if(meshes)return {meshes,pieces:[],multiplicities:meshes.map(()=>1)};
      }
    }
    return;
  }
  const {h,chart,levels}=result;
  const out:Support={meshes:[],pieces:[],multiplicities:levels.map(l=>l.multiplicity)};
  if(!levels.length)return out;
  if(!chart){
    if(!levels.some(l=>l.multiplicity>1))return;
    for(const {value,orientation} of levels){
      const terms=[...h.terms];
      if(value[0])terms.push({powers:[0,0,0,h.degree],coefficient:encode(negate(value))});
      // Preserve further verified splits, e.g. (A B)^2 with two planes.
      // Multiplicity belongs to the level, before any subdivision.
      const layer={degree:h.degree,terms:orientation>0?terms:terms.map(t=>({
        powers:t.powers,coefficient:encode(negate(coefficient(t.coefficient))),
      }))};
      const flat=flatWell(layer,radius,n);
      if(flat){out.meshes.push(...flat);continue;}
      const pieces=implicitPieces([layer]);
      if(pieces)out.pieces.push(...pieces.map(p=>p[0]));
      else out.pieces.push(layer);
      if(out.pieces.length>8)return;
    }
    return out;
  }
  const center=chart.center.map(c=>numeric(encode(c))) as [number,number,number];
  out.rayLayers={
    center,
    terms:h.terms.filter(t=>!t.powers[3]).map(t=>({powers:t.powers.slice(0,3),c:numeric(t.coefficient)})),
    levels:levels.filter(l=>l.value[0]).map(l=>({value:numeric(encode(l.value)),orientation:l.orientation})),
  };
  let previous=0;
  for(const {value,orientation} of levels){
    if(!value[0]){
      if(center.some(x=>Math.abs(x)>radius))continue;
      out.meshes.push({vertices:[],indices:[],normals:[],isolated:[center]});
      continue;
    }
    const local=ellipsoidChart({...chart,constant:times(value,[-2n,1n])});
    if(!local)return;
    const extent=Math.max(...local.bounds.map(b=>b.extent));
    if(!(extent-previous>64*Number.EPSILON*Math.max(extent,...local.bounds.map(b=>Math.abs(b.center)))))
      throw new Error('二次层间距超出显示精度');
    previous=extent;
    const mesh=thinEllipsoid({...local,sign:orientation},radius,n,true);
    if(mesh)out.meshes.push(mesh);
    else{
      // The layer crosses the box. Give the clipped grid the single
      // centered level, never the expanded power with vanishing gradient.
      // Irrational levels use their refined midpoint in this preview only.
      const offset=plus(value,times(chart.constant,[1n,2n]));
      const terms=[...h.terms];
      if(offset[0])terms.push({powers:[0,0,0,2],coefficient:encode(negate(offset))});
      out.pieces.push({degree:2,terms:orientation>0?terms:terms.map(t=>({
        powers:t.powers,coefficient:encode(negate(coefficient(t.coefficient))),
      }))});
    }
  }
  return out;
}
