import type {Equation,SampledMap} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {evaluateWorld,orthantCaps,windowModel,windowPatches,type WindowPatch} from './bernstein-window.ts';
import {pullback,squareFreeForm,worldEquation} from './common-surface.ts';
import {isAlgebraicEquation} from './equations.ts';
import {Ring} from './ideal.ts';
import {rationalWords} from './numeric/binary-source.ts';
import {coefficient,numeric,type Rational as Q} from './polynomial.ts';
import {radialWindow} from './radial-window.ts';
import {compare,difference,divide,midpoint,negate,one,zero} from './roots.ts';
import {checkedPoint} from './support-residual.ts';
import {binaryWindowCoordinate} from './window-extrema.ts';
import {compactChart} from './sparse-preview.ts';

const axes=[0,1,2];
const abs=(x:bigint)=>x<0n?-x:x;
const real=(q:Q)=>rationalWords(q[0],q[1],false).hi;
const precision='窗口曲面超出显示精度';
class EdgePrecision extends Error {}
const word=new Float64Array(1),bits=new BigUint64Array(word.buffer);
function adjacent(x:number,step:number){
  if(x===0)return step*Number.MIN_VALUE;
  word[0]=x;
  bits[0]+=BigInt(Math.sign(x)*step);
  return word[0];
}
type Model=ReturnType<typeof windowModel>;
type Patch=WindowPatch&{corner?:true|'flat';scale:number[];terms:{powers:readonly number[];value:number}[]};
type Charts={model:Model;patches:Patch[];repeated?:boolean;radial?:boolean};
let previous:{key:string;charts?:Charts}|undefined;

// Scheduling only. Surfaces already changing sign across the interior
// use the ordinary visible grid. Every accepted case, including cells
// far from a candidate, still goes through an exact closed-box proof.
function candidate(e:Equation,r:number){
  const degrees=axes.map(i=>Math.max(...e.terms.map(t=>t.powers[i])));
  if(degrees.some(k=>!k))return false;
  if(!e.terms.some(t=>axes.filter(i=>t.powers[i]).length>1)){
    // Separable layers normally have a dedicated sampler. A stationary
    // corner needs at least two distinct positive powers on every axis.
    if(e.degree<=12||axes.some(i=>!e.terms.some(t=>t.powers[i]>0&&t.powers[i]<degrees[i])))return false;
    return 'stationary';
  }
  // An entire zero axis is neither an isolated contact nor a closed
  // shell. Reject it before spending any adaptive subdivision budget.
  if(axes.some(i=>!e.terms.some(t=>t.powers[i]+t.powers[3]===e.degree)))return false;
  const terms=e.terms.map(t=>({p:t.powers,c:numeric(t.coefficient)}));
  const center=Math.abs(terms.find(t=>t.p[3]===e.degree)?.c??0);
  let sign=0,positive=false,negative=false,near=false;
  function probe(x:number,y:number,z:number){
    let sum=0,total=0;
    for(const {p,c} of terms){
      const value=c*x**p[0]*y**p[1]*z**p[2];
      sum+=value;total+=Math.abs(value);
    }
    if(x&&y&&z&&center&&Math.abs(sum)*16<=center)near=true;
    return Math.abs(sum)>1e-10*total?Math.sign(sum):0;
  }
  for(const h of [r,-r,r/2,-r/2,r/4,-r/4,r/8,-r/8,r/16,-r/16]){
    for(const s of [probe(h,0,0),probe(0,h,0),probe(0,0,h)]){
      if(sign*s<0)return false;
      if(s)sign=s;
    }
  }
  for(const x of [-r,r])for(const y of [-r,r]){
    for(const s of [probe(x,y,0),probe(0,x,y),probe(y,0,x)]){
      if(sign*s<0)return false;
      if(s)sign=s;
    }
    for(const z of [-r,r]){
      const s=probe(x,y,z);
      if(s>0)positive=true;else if(s<0)negative=true;
    }
  }
  // Leave the existing two-axis even-degree completions and their
  // clipping guards in charge. A corner cut, an odd degree, or coupling
  // of every pair of axes has a distinct whole-window proof here.
  if(sign>0?negative:sign<0&&positive)return 'corner';
  const mixed=e.degree%2===1||axes.every(i=>terms.some(t=>t.p[i]&&t.p[(i+1)%3]));
  if(mixed&&near)return 'corner';
  // A nearly zero corner may round to either sign. Even one coupled
  // pair can have a flat contact. Only try the whole-orthant proof,
  // without enabling the general subdivision fallback for such inputs.
  if(near&&e.degree>12)return 'orthant';
  if(e.degree>64||degrees.reduce((s,d)=>s*(d+1),1)>4096)return false;
  // For two-axis couplings admit only an exact radial proof with
  // unequal lowest pure powers after translation. Do not broaden the
  // convexity or corner heuristics to ordinary two-axis completions.
  if(!mixed&&e.degree<=12&&terms.length<=96&&degrees.every(k=>k>=2)&&degrees.some(k=>k>2))
    return 'weighted';
  return mixed;
}

// The extra schedule for even two-axis couplings is limited to a
// genuinely flat direction at a near-level corner. Leave ordinary
// transverse cuts (including tiny nonbinary cuts) to their prior path.
function flatCorner(model:Model,r:Q,stationary=false){
  const origin=model.rows.find(t=>t.powers[3]===model.degree);
  if(!origin)return false;
  const limit=abs(origin.n)*r[1]**BigInt(model.degree),ends=[r,negate(r)];
  for(const x of ends)for(const y of ends)for(const z of ends){
    const {value,gradient}=evaluateWorld(model,[x,y,z]);
    if(abs(value)*16n<=limit&&(stationary?gradient.every(g=>!g):gradient.some(g=>!g)))return true;
  }
  return false;
}

// A signless shell may be a repeated real support. Require the actual
// power identity before using the support for residuals and normals.
function repeated(e:Equation){
  if(e.degree<6||e.degree>12||e.degree%2||axes.some(i=>Math.max(...e.terms.map(t=>t.powers[i]))%2))return;
  const q=squareFreeForm(e,{left:50000});
  if(q.degree<3||e.degree%q.degree||e.degree/q.degree%2||q.terms.length>96)return;
  const ring=new Ring([...'xyzw']);
  function read(f:Equation){
    const p=new Map();
    for(const t of f.terms)ring.append(p,t.powers.slice(),coefficient(t.coefficient));
    return ring.monic(p);
  }
  const root=read(q);
  let product=root;
  for(let k=q.degree;k<e.degree;k+=q.degree)product=ring.mul(product,root);
  if(!ring.sub(product,read(e)).size)return q;
}

// Translate in Q before rounding. The normalized constant for a patch
// with a nonempty interior is -1 regardless of equation orientation.
function translate(e:Equation,chart:WindowPatch):Patch{
  const {center,level}=chart;
  if(!level[0])return {...chart,terms:[],scale:[]};
  const rows=axes.map(i=>[...axes.map(j=>i===j?one:zero),center[i]]);
  const shifted=pullback(e,[...rows,[zero,zero,zero,one]]);
  // Balance the three ray coordinates with exact powers of two. A
  // constant such as 10^-360 need never pass through binary64, and a
  // shallow cap needs much shorter normal than tangential coordinates.
  const exponents=[0,0,0];
  const raw=shifted.terms.map(({powers,coefficient:c})=>{
    const q=divide(coefficient(c),negate(level));
    const i=axes.find(j=>powers[j]&&powers[j]+powers[3]===e.degree);
    if(i!==undefined){
      const bits=abs(q[0]).toString(2).length-q[1].toString(2).length;
      exponents[i]=Math.max(exponents[i],Math.floor(bits/powers[i]));
    }
    return {powers,q};
  });
  const scale=exponents.map(k=>2**-k);
  // Preserve the exact patch even if a display axis underflows. The
  // sampling guard needs that proof to distinguish it from an empty box.
  if(scale.some(x=>!x))return {...chart,terms:[],scale};
  const terms=raw.map(({powers,q})=>{
    const shift=exponents.reduce((s,k,i)=>s+k*powers[i],0);
    if(shift>8192)throw new Error(precision);
    const value=real([q[0],q[1]<<BigInt(shift)]);
    if(!Number.isFinite(value))throw new Error(precision);
    return {powers,value};
  });
  if(!terms.some(t=>t.powers[3]===e.degree&&t.value===-1))throw new Error(precision);
  return {...chart,terms,scale};
}

// On a corner ray each monomial is its exact value at the corner
// times prod(1-u_i*t)^p_i. Work with the change from the centre
// instead of expanding hundreds of nearly cancelling translated terms.
function cornerPatch(model:Model,patch:WindowPatch):Patch{
  if(!patch.level[0])return {...patch,terms:[],scale:[]};
  // Orthant corners have coordinates +/-r with the same denominator.
  // Keep a single integer scale through the low-order cancellations:
  // rounding individual terms first can turn an exactly zero slope into
  // a large spurious slope when the level is tiny.
  const h=patch.center[0][1],den=model.den*h**BigInt(model.degree);
  const base=abs(patch.level[0])*(den/patch.level[1]);
  const exact=model.rows.map(({powers,n})=>{
    let top=n*BigInt(patch.sign)*h**BigInt(powers[3]);
    for(const i of axes)if(powers[i])top*=patch.center[i][0]**BigInt(powers[i]);
    return {powers,top};
  });
  const terms=exact.map(({powers,top})=>({powers,value:real([top,base])}));
  // A zero first derivative is a poor length scale for a flat cap.
  // Estimate a starting step from the next few axial Taylor terms.
  // These estimates affect only the proposed mesh, not the certificate.
  let flat=false;
  const scale=axes.map(i=>{
    for(let k=1;k<=4;k++){
      const c=exact.reduce((s,t)=>{
        let a=1;
        for(let j=0;j<k;j++)a=a*(t.powers[i]-j)/(j+1);
        return s+BigInt(a)*t.top;
      },0n);
      if(abs(c)>base){flat||=k>1;return real([base,abs(c)])**(1/k);}
    }
    return 1;
  });
  return {...patch,corner:flat?'flat':true,terms,scale};
}

function cornerRay(patch:Patch,origin:number[],v:number[]){
  const [a,b,c]=v.map((x,i)=>Math.abs(x)*patch.scale[i]);
  let lo=0,hi=1/Math.max(a,b,c),t=patch.corner==='flat'?Math.min(hi/2,1/Math.hypot(...v)):0;
  for(let step=0;step<72;step++){
    const x=Math.log1p(-t*a),y=Math.log1p(-t*b),z=Math.log1p(-t*c);
    const dx=a/(1-t*a),dy=b/(1-t*b),dz=c/(1-t*c);
    let q=-1,g=0;
    for(const {powers:[i,j,k],value} of patch.terms){
      const change=Math.expm1(i*x+j*y+k*z);
      q+=value*change;
      g-=value*(change+1)*(i*dx+j*dy+k*dz);
    }
    if(!Number.isFinite(q))throw new Error(precision);
    if(Math.abs(q)<1e-13)break;
    if(q>0)hi=t;else lo=t;
    const next=t-q/g;
    const candidate=next>lo&&next<hi?next:(lo+hi)/2;
    if(candidate===t)break;
    t=candidate;
  }
  return [origin[0]*(1-a*t),origin[1]*(1-b*t),origin[2]*(1-c*t)];
}

function charts(e:Equation,r:number){
  // A lift and the corresponding world expression differ in term
  // order. Compare the complete signed rational coefficients, ignoring
  // order alone, and never reuse a sampled mesh.
  const key=[r,e.degree,...e.terms.map(t=>t.powers.join()+'='+t.coefficient).sort()].join('|');
  if(key.length>65536)return;
  if(previous?.key===key)return previous.charts;
  previous={key};
  const mode=candidate(e,r);
  if(!mode)return;
  if(mode==='weighted'){
    const model=windowModel(e),cells=radialWindow(e,model,boxRadius(r),true);
    if(!cells)return;
    return previous.charts={model,patches:cells.map(c=>translate(e,c)),radial:true};
  }
  if(mode==='corner'||mode==='orthant'||mode==='stationary'){
    const model=windowModel(e),radius=boxRadius(r);
    if(mode!=='corner'&&!flatCorner(model,radius,mode==='stationary'))return;
    const pieces=orthantCaps(model,radius);
    if(pieces)return previous.charts={model,patches:pieces.map(p=>cornerPatch(model,p))};
    if(mode!=='corner'||e.degree>64)return;
  }
  const support=repeated(e)??e;
  const model=windowModel(support),radius=boxRadius(r);
  let cells:WindowPatch[],radial=false;
  try{cells=windowPatches(model,radius);}
  catch{
    const proof=radialWindow(support,model,radius);
    if(!proof)return;
    cells=proof;
    radial=true;
  }
  const patches=cells.map(c=>translate(support,c));
  return previous.charts={model,patches,repeated:support!==e,radial};
}

// A safeguarded scalar solve only proposes a display point. The exact
// argument for existence, uniqueness and incidence is in windowPatches.
function ray(patch:Patch,degree:number){
  if(patch.scale.some(x=>!x))throw new Error(precision);
  const origin=patch.center.map(real);
  if(patch.corner)return (v:number[])=>cornerRay(patch,origin,v);
  const spans=patch.box.map(([l,h],i)=>[real(difference(patch.center[i],l)),real(difference(h,patch.center[i]))]);
  const coefficients=Array<number>(degree+1);
  return (v:number[])=>{
    let hi=Infinity;
    for(const i of axes)if(v[i])hi=Math.min(hi,spans[i][Number(v[i]>0)]/(Math.abs(v[i])*patch.scale[i]));
    coefficients.fill(0);
    for(const {powers:[i,j,k],value} of patch.terms)
      coefficients[i+j+k]+=value*v[0]**i*v[1]**j*v[2]**k;
    let lo=0,t=hi;
    for(let i=1;i<=degree;i++)if(coefficients[i]>0)t=Math.min(t,coefficients[i]**(-1/i));
    for(let step=0;step<80;step++){
      let q=coefficients[degree],g=0;
      for(let j=degree-1;j>=0;j--){g=g*t+q;q=q*t+coefficients[j];}
      if(!Number.isFinite(q)||!(t>0))throw new Error(precision);
      if(Math.abs(q)<1e-13)break;
      if(q>0)hi=t;else lo=t;
      const next=t-q/g;
      t=next>lo&&next<hi?next:(lo+hi)/2;
    }
    return axes.map(i=>origin[i]+v[i]*t*patch.scale[i]);
  };
}

function direction(actual:Q[],origin:Q[],v:number[]){
  const d=actual.map((q,i)=>difference(q,origin[i]));
  const den=d.reduce((a,q)=>a>q[1]?a:q[1],1n);
  const delta=d.map(([n,h],i)=>{
    if(v[i]?n*BigInt(v[i])<=0n:!!n)throw new Error(precision);
    return n*(den/h); // differences of binary words have dyadic denominators
  });
  return {delta,den};
}
function determinant(a:bigint[],b:bigint[],c:bigint[]){
  return a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
}

function sample(e:Equation,{model,patches,repeated}:Charts,radius:number,n:number):SampledMap{
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const isolated:ReturnType<typeof checkedPoint>[]=[];
  const m=Math.max(6,Math.ceil(n/3));
  const even=axes.map(i=>model.rows.every(t=>t.powers[i]%2===0));
  const images=new Map<number,{inward:number[];first:number;last:number;face:number;end:number}>();
  let work=4000000;
  for(const patch of patches){
    const {center,level,inward,sign}=patch;
    if(!level[0]){
      const p=checkedPoint(e,center);
      for(const i of axes){
        if(inward[i]){
          if(p[i]!==-radius*inward[i])throw new Error(precision);
        }else{
          const x=binaryWindowCoordinate(p[i]);
          if(compare(x,patch.box[i][0])<=0n||compare(x,patch.box[i][1])>=0n)throw new Error(precision);
        }
      }
      isolated.push(p);continue;
    }
    // Only full orthant charts are related by reflection. Every term
    // is even on each reflected axis, so the rounded image has the
    // identical exact residual, slope and incidence. Both its gradient
    // and oriented cones transform by the same signed isometry.
    const image=patch.corner==='flat'&&even.some(Boolean)?
      axes.reduce((s,i)=>s|(!even[i]&&inward[i]<0?1<<i:0),0):undefined;
    const face=indices.length,start=vertices.length/3;
    if(image!==undefined){
      const source=images.get(image);
      if(source){
        const reflect=inward.map((s,i)=>s*source.inward[i]);
        const flip=reflect[0]*reflect[1]*reflect[2]<0;
        const offset=start-source.first;
        for(let i=3*source.first;i<source.last;i++){
          vertices.push(vertices[i]*reflect[i%3]);
          normals.push(normals[i]*reflect[i%3]||0);
        }
        for(let i=source.face;i<source.end;i+=3){
          indices.push(indices[i]+offset,indices[i+(flip?2:1)]+offset,indices[i+(flip?1:2)]+offset);
        }
        continue;
      }
    }
    const point=ray(patch,model.degree),origin=center.map(x=>binaryWindowCoordinate(real(x)));
    const directions:bigint[][]=[],keys=new Map<string,number>();
    function checked(p:number[],v:number[]){
      work-=patch.terms.length+model.rows.length+model.degree;
      if(work<0)throw new Error('窗口网格超出预算');
      if(p.some(x=>!(Math.abs(x)<=radius)))throw new Error(precision);
      const actual=p.map(binaryWindowCoordinate),{delta,den:h}=direction(actual,origin,v);
      for(const i of axes){
        if(inward[i]&&!v[i]){
          if(p[i]!==-radius*inward[i])throw new Error(precision);
        }else if(compare(actual[i],patch.box[i][0])<=0n||compare(actual[i],patch.box[i][1])>=0n)
          throw new Error(precision);
      }
      // Check the actual binary64 vertex against the original equation.
      // The tolerance is relative to the local level, not to world terms
      // that can be many orders of magnitude larger after translation.
      const {value,den,gradient}=evaluateWorld(model,actual);
      const slope=gradient.reduce((s,g,i)=>s+g*delta[i],0n)*BigInt(sign);
      if(slope<=0n)throw new Error(precision);
      return {actual,delta,h,slope,value,den,gradient};
    }
    function fit(v:number[],proposal=v){
      let p=point(proposal),q=checked(p,v);
      for(let step=0;(abs(q.value)*level[1]<<21n)>abs(level[0])*q.den;step++){
        // A flat corner can lose its low orders in floating evaluation.
        // Correct along the actual displacement delta/h. The common
        // dyadic denominator D is also the ratio of the value and
        // gradient denominators in evaluateWorld. Limit each Newton
        // correction to half a radius and recheck every rounded point.
        if(patch.corner!=='flat')throw new Error(precision);
        const {actual,delta,h,slope,value}=q;
        const D=actual.reduce((s,a)=>s>a[1]?s:a[1],1n);
        if(2n*abs(value)*h>=D*slope)throw new Error(precision);
        const next=actual.map(([a,b],i)=>real([a*(D/b)*slope-BigInt(sign)*value*delta[i],D*slope]));
        if(step<3&&next.some((x,i)=>x!==p[i])){
          p=next;
          q=checked(p,v);
          continue;
        }
        // Independent rounding can stall a radial correction. Try one
        // adjacent word toward a smaller residual on each free axis.
        // Never release a window-face coordinate or accept by distance.
        const active=axes.filter(i=>v[i]);
        for(const i of active)if(q.gradient[i]){
          const step=(value>0n)===(q.gradient[i]>0n)?-1:1;
          const x=adjacent(p[i],step);
          if(!(Math.abs(x)<radius&&Math.sign(x)===-inward[i]))continue;
          const near=p.with(i,x),r=checked(near,v);
          if((abs(r.value)*level[1]<<21n)<=abs(level[0])*r.den)return {p:near,q:r};
          // Two consecutive binary words bracket the unique edge root,
          // yet neither passes the exact residual check.
          if(active.length===1&&(value>0n)!==(r.value>0n))throw new EdgePrecision(precision);
        }
        return;
      }
      return {p,q};
    }
    function vertex(v:number[]){
      const key=v.join(),known=keys.get(key);
      if(known!==undefined)return known;
      let result=fit(v);
      if(!result){
        // A tangent lattice direction can miss every nearby word. Move
        // inside the same face of the direction simplex by at most 1/32
        // of one grid interval. Grow by 3/2 to avoid repeatedly hitting
        // the same dyadic lattice alignment. The cone test below still
        // uses the actual rounded displacement of every vertex.
        retry:for(let h=1/4096;h<=1/32;h*=1.5){
          for(const i of axes)if(v[i])for(const j of axes)if(v[j]&&i!==j){
            result=fit(v,v.with(i,v[i]+Math.sign(v[i])*h).with(j,v[j]-Math.sign(v[j])*h));
            if(result)break retry;
          }
        }
        if(!result)throw new Error(precision);
      }
      const {p,q}=result;
      const {delta,gradient}=q;
      const shift=BigInt(Math.max(0,...gradient.map(g=>abs(g).toString(2).length-55)));
      const normal=gradient.map(g=>Number(g>>shift)),length=Math.hypot(...normal);
      if(!(length>0&&Number.isFinite(length)))throw new Error(precision);
      const index=vertices.length/3;
      keys.set(key,index);
      directions.push(delta);
      vertices.push(...p);normals.push(...normal.map(x=>(repeated?sign:1)*x/length));
      return index;
    }
    // Triangulate the allowed octants of the direction sphere. Each
    // integer ray has one ID, including on seams. The exact determinant
    // check preserves every oriented cone after rounding to binary64.
    const signs=inward.map(x=>x?[x]:[-1,1]);
    for(const a of signs[0])for(const b of signs[1])for(const c of signs[2]){
      const at=(i:number,j:number)=>vertex([a*i,b*j,c*(m-i-j)]);
      function triangle(i:number,j:number,k:number){
        const s=a*b*c;
        if(determinant(directions[i-start],directions[j-start],directions[k-start])*BigInt(s)<=0n)
          throw new Error(precision);
        if(s*(repeated?1:sign)>0)indices.push(i,j,k);else indices.push(i,k,j);
      }
      for(let i=0;i<m;i++)for(let j=0;j<m-i;j++){
        const u=at(i+1,j),v=at(i,j+1);
        triangle(at(i,j),u,v);
        if(i+j+1<m)triangle(u,at(i+1,j+1),v);
      }
    }
    if(image!==undefined)images.set(image,{inward,first:start,last:vertices.length,face,end:indices.length});
  }
  return {vertices,normals,indices,...(isolated.length&&{isolated}),
    preserveVertexPrecision:true,coverage:{status:'verified',unresolved:0}};
}

// The exact chart has a unique intersection on every permitted ray.
// If two axial intersections lie strictly inside the same binary64
// rounding cell they cannot be distinct mesh vertices at any resolution.
// This does not claim that the entire surface has no representable point.
function collapsed({model,patches}:Charts){
  function edge(x:number,step:number){
    return midpoint(binaryWindowCoordinate(x),binaryWindowCoordinate(adjacent(x,step)));
  }
  try{
    for(const {level,center,inward,box,sign} of patches){
      if(!level[0])continue;
      const cells=center.map(q=>[edge(real(q),-1),edge(real(q),1)]);
      if(center.some((q,i)=>compare(cells[i][0],q)>=0n||compare(q,cells[i][1])>=0n))continue;
      let count=0;
      for(const i of axes)for(const j of [0,1]){
        if(inward[i]===1-2*j)continue;
        const end=cells[i][j],bound=box[i][j];
        if(compare(end,bound)*BigInt(2*j-1)>0n)continue;
        const {value}=evaluateWorld(model,center.with(i,end));
        if(value*BigInt(sign)>0n&&++count>=2)return true;
      }
    }
  }catch{/* An unproved collapse leaves the ordinary fallback available. */}
  return false;
}

function computeWindow(input:Equation,radius:number,n:number,mode:'probe'|'preview'){
  if(!Number.isSafeInteger(n)||n<1||!Number.isFinite(radius)||radius<=0){
    if(mode==='preview')throw new Error('窗口采样参数无效');
    return;
  }
  if(input.degree<3||input.degree>128||n>160)return;
  let data:Charts|undefined;
  try{
    // A rejected compact high-degree lift must not trigger a second,
    // potentially dense exact expansion just to look for hidden patches.
    const e=input.degree<=12?worldEquation(input):
      input.degree%2||input.degree>64?compactChart(input):input;
    if(e.frame||e.terms.length>192||isAlgebraicEquation(e))return;
    data=charts(e,radius);
    if(!data)return;
    if(data.patches.length)return sample(e,data,radius,n);
  }catch(error){
    if(data&&error instanceof Error&&error.message===precision&&
      (data.radial||mode==='preview'&&(error instanceof EdgePrecision||collapsed(data))))throw error;
    return;
  }
  throw new Error('显示窗口内没有实点');
}

/** A probe may decline a patch when its sampled vertices collapse. */
export function certifiedWindow(input:Equation,radius:number,n:number){
  return computeWindow(input,radius,n,'probe');
}

/** Keep a proved collapse out of coarser display samplers. */
export function windowPreview(input:Equation,radius:number,n:number){
  return computeWindow(input,radius,n,'preview');
}
