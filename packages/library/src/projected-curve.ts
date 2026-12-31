import type {DisplayVector3 as V,Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {bivariateExactQuotient,bivariateGcd} from './bivariate-gcd.ts';
import {splitEquations,previewSupport} from './common-surface.ts';
import {fiberPartition,fiberSection} from './fiber-curve.ts';
import {constant,independent,Ring} from './ideal.ts';
import {exactPairs} from './projected-pairing.ts';
import {ProjectionRing,type Meter} from './section-elimination.ts';
import {coefficient,numeric,times,type Rational as Q,type Polynomial} from './polynomial.ts';
import {common,encode,midpoint,negate,one,zero,type Poly} from './roots.ts';

type Point=[number,number,number];
type Slice=ReturnType<ReturnType<typeof fiberSection>['fiber']>;
type Cut=ReturnType<typeof fiberPartition>[number];
type TraceStats={cells:number;depth:number;elimination?:Meter};
const distance=(p:V,q:V)=>Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);

// The interpolation parameter is graded at both ends. Its midpoint can
// move far along an almost straight chord even for a small normal error.
// Keep the length and minimum-depth tests, and measure the closed segment.
function chordError(x:Point,y:Point,p:Point){
  const a=y[0]-x[0],b=y[1]-x[1],c=y[2]-x[2];
  const s=a*a+b*b+c*c;
  if(!(s>0))return distance(x,p);
  const u=Math.max(0,Math.min(1,((p[0]-x[0])*a+(p[1]-x[1])*b+(p[2]-x[2])*c)/s));
  return Math.hypot(x[0]+u*a-p[0],x[1]+u*b-p[1],x[2]+u*c-p[2]);
}

// Quotients by a common surface can still contain components supported
// entirely on that surface. Eliminate s from (F/H, G/H, s*H - 1).
// This takes the closure away from H and keeps genuine crossings with H.
// All resulting constraints stay on the display copy.
function residual(pair:Equation[],common:Equation,meter?:Meter):Equation[]{
  const r=new ProjectionRing(['s','x','y','z'],meter);
  const form=(e:Equation)=>{
    const p:Polynomial=new Map();
    for(const t of e.terms)r.append(p,[0,...t.powers.slice(0,3)],coefficient(t.coefficient));
    return p;
  };
  const inverse=r.sub(r.mul(r.variable(0),form(common)),r.scalar());
  const basis=r.basis([...pair.map(form),inverse]).filter(p=>independent(p,1));
  if(basis.some(constant))return [];
  if(basis.length<2||basis.length>12)throw new Error('余曲线约束超出预算');
  return basis.map(p=>{
    const list=[...p.values()];
    const degree=Math.max(...list.map(({powers:[,x,y,z]})=>x+y+z));
    if(degree>12||list.length>64)throw new Error('余曲线约束超出预算');
    const terms=list.map(({powers:[,x,y,z],value})=>({
      powers:[x,y,z,degree-x-y-z],coefficient:encode(value),
    }));
    return {degree,terms};
  });
}

// Eliminate the two transverse coordinates separately. A nonconstant
// content can include an entire vertical component. Do not divide it out
// and forget it: choose a different projection instead.
function transverse(r:ProjectionRing,f:Polynomial,g:Polynomial,k:number){
  // If a row is already in (t,s), its resultant is just a power of
  // that row. Avoid expanding the power before square-free reduction.
  const independent=(p:Polynomial)=>[...p.values()].every(({powers})=>!powers[3-k]);
  if(independent(f)&&independent(g))throw new Error('投影缺少约束');
  // For f(u^m),g(u^m), the resultant in u is the mth power
  // of the resultant in u^m. Compute the latter only. Real signs
  // and depth pairing are still checked in both original forms.
  let step=0;
  for(const p of [f,g])for(const {powers} of p.values()){
    let n=powers[3-k];
    while(n)[step,n]=[n,step%n];
  }
  const compress=(p:Polynomial)=>{
    if(step<=1)return p;
    const out:Polynomial=new Map();
    for(const {powers,value} of p.values()){
      const q=powers.slice();
      q[3-k]/=step;
      r.append(out,q,value);
    }
    return out;
  };
  const resultant=independent(f)?f:independent(g)?g:r.resultant(compress(f),compress(g),3-k);
  if(!resultant.size||resultant.size>90)throw new Error('投影退化');
  const b=new Ring(['t','s']),p:Polynomial=new Map();
  for(const {powers,value} of resultant.values())b.append(p,[powers[0],powers[k]],value);
  const derivative=b.derivative(p,1);
  if(!derivative.size)throw new Error('投影不存在有限层');
  const rows=(form:Polynomial)=>{
    const result:Poly[]=[];
    for(const {powers:[i,j],value} of form.values()){
      while(result.length<=j)result.push([]);
      const a=result[j];
      while(a.length<=i)a.push(zero);
      a[i]=value;
    }
    return result;
  };
  if(rows(p).reduce(common).length>1)throw new Error('存在垂直分量');
  const limits={meter:r.meter};
  const support=bivariateExactQuotient(p,bivariateGcd(p,derivative,limits),limits);
  if(!support)throw new Error('未能去除重复投影');
  const result=rows(b.monic(support));
  if(result.length>13||result.some(a=>a.length>25))throw new Error('投影超出次数预算');
  return result;
}

function projection(world:Equation[],axis:number,basis:'axis'|'shear'|'diagonal',radius:number,meter?:Meter,folded=false){
  const diagonal=basis==='diagonal',shear=basis==='shear';
  const half:Q=[1n,2n];
  const r=new ProjectionRing(['t','u','v'],meter);
  const order=[axis,(axis+1)%3,(axis+2)%3];
  // Besides an ordinary shear, try the rational chart t=x+y, u=x-y.
  // Both original clipping coordinates are affine in (t,u), so their
  // exact face events still belong to the first projected section.
  const T=r.variable(0),U=r.variable(1),V=r.variable(2);
  const coordinates=diagonal?[r.scale(r.sum(T,U),half),r.scale(r.sub(T,U),half),V]:
    [shear?r.sub(T,U):T,U,V];
  const forms=world.map(e=>{
    const form:Polynomial=new Map();
    for(const {powers,coefficient:c} of e.terms){
      let product=r.scalar(coefficient(c));
      for(let i=0;i<3;i++)for(let j=0;j<powers[order[i]];j++)product=r.mul(product,coordinates[i]);
      for(const {powers,value} of product.values())r.append(form,powers,value);
    }
    return form;
  });
  const [f,g]=forms;
  const bound=boxRadius(radius*(basis==='axis'?1:2));
  const make=(k:number)=>{
    const rows=transverse(r,f,g,k);
    const O:Poly[]=k===2?[[],[],[]]:diagonal?[[zero,half],[zero,half],[]]:[[zero,one],[],[]];
    const D:Q[]=k===2?[zero,zero,one]:diagonal?[half,negate(half),zero]:[shear?negate(one):zero,one,zero];
    return {...fiberSection({O,W:[one],D,rows,bound,closed:false},radius,meter),rows};
  };
  const A=make(1),B=make(2);
  const events=[...A.events,...B.events];
  // The two inverse square roots meet only at t=0. Make this an
  // explicit event even when both transverse roots are regular there.
  if(folded)events.push([zero,one]);
  const all=fiberPartition(events,bound,Math.max(48,A.bits,B.bits));
  const cuts=folded?all.filter(c=>c.t[0]>=0n):all;
  if(folded&&cuts[0]?.t[0]!==0n)throw new Error('平方换元未分离零点');
  if(cuts.length>80)throw new Error('投影事件过多');
  function slice(t:Q,cut?:Cut,counts?:number[]){
    const a=A.fiber(t,cut,counts?.[0]),b=B.fiber(t,cut,counts?.[1]);
    const coordinate=numeric(encode(t));
    const parameter=folded?Math.sqrt(radius*coordinate):coordinate;
    function point(i:number,j:number){
      const u=a.roots[i],v=b.roots[j],p:Point=[0,0,0];
      p[order[0]]=diagonal?(parameter+u)*.5:parameter-(shear?u:0);
      p[order[1]]=diagonal?(parameter-u)*.5:u;
      p[order[2]]=v;
      return p;
    }
    return {a,b,point,t,cut};
  }
  return {A,B,cuts,slice,forms};
}

// The two ordered roots are a local label only on an open interval
// between consecutive cuts. At either end, take both one-sided limits
// before assigning the 3D vertex. A crossing in just one projection
// cannot connect two arcs with different remaining coordinates.
function trace(profile:ReturnType<typeof projection>,equations:Equation[],radius:number,n:number,stats?:TraceStats){
  const {A,B,cuts,slice}=profile;
  const fields=equations.map(e=>e.terms.map(({powers,coefficient:c})=>({powers,c:numeric(c)})));
  const inside=(p:V)=>p.every(x=>Math.abs(x)<=radius);
  const snap=(p:Point)=>p.map(x=>Math.abs(Math.abs(x)-radius)<128*Number.EPSILON*radius?
    Math.sign(x)*radius:x) as Point;
  const compatible=([x,y,z]:V)=>{
    for(const field of fields){
      let sum=0,size=0;
      for(const {powers:[i,j,k],c} of field){
        const value=c*x**i*y**j*z**k;
        sum+=value;size+=Math.abs(value)+Math.abs(c);
      }
      if(!Number.isFinite(size+sum)||Math.abs(sum)>size*1e-10)return false;
    }
    return true;
  };
  const vertices:number[]=[],indices:number[]=[],isolated:V[]=[];
  const vertex=(p:Point)=>{
    if(!inside(p)||!compatible(p))throw new Error('投影点回代超限');
    vertices.push(...p);
    return vertices.length/3-1;
  };
  let fuel=32768,depth=0;
  function candidates(s:ReturnType<typeof slice>){
    const points=new Map<string,{point:Point;id?:number;valid:()=>boolean}>();
    let valid:ReturnType<typeof exactPairs>|undefined;
    for(let i=0;i<s.a.roots.length;i++)for(let j=0;j<s.b.roots.length;j++){
      const p=snap(s.point(i,j));
      if(inside(p))points.set(i+','+j,{point:p,valid(){
        valid??=exactPairs(profile.forms,A.rows,B.rows,s.t,[s.a.roots.length,s.b.roots.length],s.cut);
        return valid(i,j);
      }});
    }
    return points;
  }
  const ends=cuts.map(cut=>{
    const s=slice(cut.t,cut),points=candidates(s);
    function attach(a:Slice,b:Slice,i:number,j:number){
      const x=A.branchAt(s.a,a,i),y=B.branchAt(s.b,b,j);
      const entry=points.get(x+','+y);
      if(!entry)throw new Error('单侧邻接未通过原式核验');
      entry.id??=vertex(entry.point);
      return {p:entry.point,id:entry.id,order:Math.max(s.a.order,s.b.order)};
    }
    return {points,attach};
  });

  for(let k=1;k<cuts.length;k++){
    const l=cuts[k-1].t,h=cuts[k].t;
    const mid=slice(midpoint(l,h));
    for(const [key,{point:p,valid}] of candidates(mid)){
      if(!valid())continue;
      const [i,j]=key.split(',').map(Number);
      const a=ends[k-1].attach(mid.a,mid.b,i,j),b=ends[k].attach(mid.a,mid.b,i,j);
      const size=Math.max(distance(a.p,p),distance(b.p,p));
      const maxChord=18/n;
      if(size>fuel*maxChord)throw new Error('提升弧跨度超出预算');
      const tol=.04*Math.min(1,size)/(n*n);
      if(!(tol>64*Number.EPSILON*Math.max(1,...p.map(Math.abs))))throw new Error('分支间距超出精度');
      const q=BigInt(Math.max(a.order,b.order));
      function sample(u:number,d:number){
        if(--fuel<0)throw new Error('提升采样超过预算');
        const x=BigInt(u)**q,y=BigInt(d-u)**q;
        const s=slice([l[0]*h[1]*y+h[0]*l[1]*x,l[1]*h[1]*(x+y)],undefined,[mid.a.roots.length,mid.b.roots.length]);
        if(s.a.roots.length!==mid.a.roots.length||s.b.roots.length!==mid.b.roots.length)throw new Error('投影层数变化');
        const p=snap(s.point(i,j));
        if(!inside(p)||!compatible(p))throw new Error('两投影不相容');
        return p;
      }
      function link(u:number,d:number,x:Point,y:Point,start:number,end?:number):number{
        depth=Math.max(depth,Math.log2(d));
        const m=sample(2*u+1,2*d);
        if(d<8||distance(x,y)>maxChord||chordError(x,y,m)>tol){
          if(d>=2**22)throw new Error('投影细分未收敛');
          const next=link(2*u,2*d,x,m,start);
          return link(2*u+1,2*d,m,y,next,end);
        }
        const next=end??vertex(y);
        indices.push(start,next);
        return next;
      }
      link(0,1,a.p,b.p,a.id,b.id);
    }
  }
  for(const {points} of ends)for(const {id,point,valid} of points.values()){
    if(id===undefined&&compatible(point)&&valid())isolated.push(point);
  }
  if(stats){stats.cells+=32768-fuel;stats.depth=Math.max(stats.depth,depth);}
  return {vertices,indices,normals:[] as number[],...isolated.length&&{isolated}};
}

// Internal high-degree experiment only. If every power of one coordinate
// is even, t=x²/R maps the positive half of [-R,R] onto [0,R]. Exact
// projection and pairing use t. Chord refinement and the final residual
// tests use the original world coordinates, including near the fold.
function foldedProjection(world:Equation[],radius:number,n:number,axis:number,meter:Meter){
  if(world.some(e=>e.terms.some(({powers:p})=>p[axis]%2||p[(axis+1)%3]>2||p[(axis+2)%3]>2)))return;
  const r=boxRadius(radius),scales:Q[]=[one];
  const compressed=world.map(e=>{
    const terms=e.terms.map(({powers,coefficient:c})=>{
      const p=powers.slice(0,3);
      const k=p[axis]/=2;
      while(scales.length<=k)scales.push(times(scales.at(-1)!,r));
      meter(k+1,e.degree);
      return {powers:p,coefficient:encode(times(coefficient(c),scales[k]))};
    });
    const degree=Math.max(...terms.map(({powers:[x,y,z]})=>x+y+z));
    for(const {powers:p} of terms)p.push(degree-p[0]-p[1]-p[2]);
    return {degree,terms};
  });
  if(compressed.some(e=>e.degree>24||e.terms.some(t=>t.coefficient.length>96)))return;
  const profile=projection(compressed,axis,'axis',radius,meter,true);
  const local={cells:0,depth:0};
  const mesh=trace(profile,world,radius,n,local);
  const {vertices,indices,isolated}=mesh;
  // Reflection is an exact symmetry of both input fields. Share only
  // vertices on the fixed plane, never weld spatially close sheets.
  const reflected:number[]=[];
  for(let i=0,count=vertices.length/3;i<count;i++){
    if(!(i%128))meter(1,0);
    const p=vertices.slice(3*i,3*i+3);
    reflected.push(p[axis]===0?i:vertices.length/3);
    if(p[axis]){p[axis]*=-1;vertices.push(...p);}
  }
  for(let i=0,count=indices.length;i<count;i+=2){
    const a=indices[i],b=indices[i+1];
    if(reflected[a]!==a||reflected[b]!==b)indices.push(reflected[a],reflected[b]);
  }
  if(isolated)for(const point of isolated.slice())if(point[axis]){
    const p:Point=[...point];
    p[axis]*=-1;isolated.push(p);
  }
  return {mesh,local};
}

export function projectedCurve(world:Equation[],radius:number,n:number,stats?:TraceStats){
  if(world.length!==2||!(radius>0&&Number.isFinite(radius)&&n>0&&n<=256))return;
  if(world.some(e=>e.frame||e.degree>32||e.terms.length>(e.degree>12?12:40)||e.terms.some(t=>t.coefficient.length>96)))return;
  // Hard cancellation and experiment budgets are not chart failures.
  let interrupted=false;
  const meter=stats?.elimination&&((ops:number,degree:number)=>{
    interrupted=true;
    stats.elimination!(ops,degree);
    interrupted=false;
  });
  if(world.some(e=>e.degree>24)){
    if(!meter||!stats)return;
    for(const axis of [0,1,2]){
      let result;
      try{result=foldedProjection(world,radius,n,axis,meter);}
      catch(error){if(interrupted)throw error;continue;}
      if(!result)continue;
      stats.cells+=result.local.cells;
      stats.depth=Math.max(stats.depth,result.local.depth);
      return result.mesh;
    }
    return;
  }
  const split=splitEquations(world[0],world[1]);
  if(split.status==='unknown')return;
  const pair=split.status==='shared'?[...split.quotients]:world;
  if(pair.some(e=>!e.degree))return;
  let support=pair.map(previewSupport);
  if(split.status==='shared'){
    try{
      const basis=residual(support,split.common,meter);
      if(!basis.length)return {indices:[] as number[],vertices:[] as number[],normals:[] as number[]};
      // For larger ideals keep both carrier projections, then require all
      // additional equations in the exact pairing and world residuals.
      support=basis.length===2?basis:[...support,...basis];
    }catch(error){if(interrupted)throw error;return;}
  }
  // High powers of t need not increase the Sylvester matrix. Admit
  // sparse higher-degree carriers only in charts of small transverse
  // degree. Bound the two resultants before doing any expansion.
  const high=support.some(e=>e.degree>6);
  const dense=high&&support.some(e=>e.terms.length>16);
  for(const basis of ['axis','shear','diagonal'] as const)for(const axis of [0,1,2]){
    if(high){
      if(basis!=='axis')continue;
      const [[a,b],[c,d]]=support.slice(0,2).map(e=>[1,2].map(k=>
        Math.max(...e.terms.map(t=>t.powers[(axis+k)%3]))));
      if(a+c>6||b+d>6||a*d+b*c>12||!(a+c&&b+d))continue;
      // A dense univariate parameter coefficient adds many terms but
      // need not enlarge either transverse system. Only use the direct
      // chart when at least one projection is an original equation,
      // and keep the other resultant at most quadratic in each input.
      if(dense&&(a*b*c*d||Math.max(a,b,c,d)>2))continue;
    }
    const local={cells:0,depth:0};
    let mesh;
    try{
      const profile=projection(support,axis,basis,radius,meter);
      mesh=trace(profile,[...new Set([...support,...pair,...world])],radius,n,local);
    }catch(error){
      if(interrupted)throw error;
      continue;
    }
    if(stats){stats.cells+=local.cells;stats.depth=Math.max(stats.depth,local.depth);}
    return mesh;
  }
}
