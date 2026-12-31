import type {DisplayVector3,Equation} from '@projective3d/contracts';
import {cylinderChart,type CylinderChart} from './lifted-curve.ts';
import {sheetCoefficients} from './lifted-sheets.ts';
import {numeric,type Rational as Q} from './polynomial.ts';
import {add,compare,decompose,divide,encode,midpoint,negate,one,product,rootTest,scale,valueAt,zero,type Poly} from './roots.ts';

function real(q:Q){
  const x=numeric(encode(q));
  if(!Number.isFinite(x)||(!x&&q[0]))throw new Error('折返点超出显示精度');
  return x;
}

// On the elliptic cylinder v² = H(u), reduce the discriminant over Q.
// A univariate remainder gives four independent lifts on each interval
// with H>0 and D>0. Keep the coefficient of s² constant and nonzero.
function project(chart:CylinderChart,i:number){
  const raw=sheetCoefficients(chart);
  if(!raw||raw.a.size!==1||!raw.a.has('0,0'))return;
  const j=1-i,h=chart.squared[j],H=[h,zero,negate(divide(h,chart.squared[i]))];
  const powers:Poly[]=[[one]];
  let D:Poly=[];
  for(const {powers:p,value} of raw.d.values())if(value[0]){
    if(p[j]%2||p[i]+p[j]>12)return;
    while(powers.length<=p[j]/2)powers.push(product(powers.at(-1)!,H));
    D=add(D,[...Array<Q>(p[i]).fill(zero),...scale(powers[p[j]/2],value)]);
  }
  if(D.length<2||[...D,...H].some(c=>c.some(k=>k.toString(2).length>512)))return;
  const A=real(raw.a.get('0,0')!.value);
  const B=[...raw.b.values()].map(({powers:p,value})=>({u:p[i],v:p[j],c:real(value)}));
  return {A,B,H,D,i,j};
}
type Profile=NonNullable<ReturnType<typeof project>>;

function partition({H,D}:Profile){
  const f=product(H,D),isEnd=rootTest(H),hasRoot=rootTest(f);
  const roots=decompose(f).roots.map(({interval,multiplicity})=>{
    let [a,b]=interval;
    // Additional bits protect the other coordinate at a very narrow
    // interval. Every refinement stays in the original isolating interval.
    for(let k=0;k<24&&compare(a,b);k++){
      const m=midpoint(a,b);
      if(hasRoot([a,m]))b=m;else a=m;
    }
    return {at:midpoint(a,b),end:isEnd(interval),multiplicity,exact:compare(a,b)===0n};
  });
  const events=roots.slice(roots.findIndex(r=>r.end),roots.findLastIndex(r=>r.end)+1);
  if(events.length<3||!events[0].end||!events.at(-1)!.end)return;
  const positive=events.slice(1).map((r,k)=>valueAt(D,midpoint(events[k].at,r.at))[0]>0n);
  // A common root of H and D, a repeated fold with incident arcs or
  // unresolved singularities need another chart. Only exact isolated
  // fibers (both sides negative) may have a multiple root here.
  for(const [k,r] of events.entries())if(r.multiplicity!==1&&
      (r.end||!r.exact||positive[k-1]||positive[k]))return;
  return {events,positive};
}

// Homogeneous Horner under u=a*(1-t)+b*t. Form all coefficients over Q
// before conversion to avoid subtracting large nearly equal numbers on a
// tiny interval. Decline signed control nets to avoid cancellation.
function onArc(p:Poly,a:Q,b:Q,left:boolean,right:boolean){
  let row=[p.at(-1)!],unit=[one];
  for(let i=p.length-2;i>=0;i--){
    unit=product(unit,[one,one]);
    row=add(product(row,[a,b]),scale(unit,p[i]));
  }
  while(row.length<p.length)row.push(zero);
  if(left)row[0]=zero;
  if(right)row[row.length-1]=zero;
  if(row.some(x=>x[0]<0n)||!row.some(x=>x[0]))throw new Error('折返区间未分离');
  const coeff=row.map(real);
  return (x:number,y:number)=>{
    let z=coeff[0],t=1;
    for(let k=1;k<coeff.length;k++){t*=y;z=z*x+t*coeff[k];}
    return Math.sqrt(z);
  };
}

function prepare(chart:CylinderChart,axis:number){
  const profile=project(chart,axis);
  const split=profile&&partition(profile);
  if(!profile||!split)return;
  const {events,positive}=split,{H,D}=profile;
  const intervals=positive.map((active,k)=>{
    if(!active)return;
    const l=events[k],r=events[k+1];
    return {v:onArc(H,l.at,r.at,l.end,r.end),root:onArc(D,l.at,r.at,!l.end,!r.end)};
  });
  return {...profile,events,intervals};
}
// Camera and resolution changes do not alter the isolated fibers.
const cache=new WeakMap<CylinderChart,Map<number,ReturnType<typeof prepare>>>();

function sample(chart:CylinderChart,profile:NonNullable<ReturnType<typeof prepare>>,radius:number,n:number){
  const {events,intervals,A,B,H,D,i,j}=profile;
  const vertices:number[]=[],indices:number[]=[],isolated:DisplayVector3[]=[];
  const columns=[chart.U,chart.V];
  const U=columns[i].map(x=>x/chart.scale[i]),V=columns[j].map(x=>x/chart.scale[j]);
  let budget=16000;
  function lift(u:number,v:number,root:number):DisplayVector3{
    let b=0;
    for(const term of B)b+=term.c*u**term.u*v**term.v;
    const s=(b+root)/A;
    const coordinate=(k:number)=>chart.O[k]+U[k]*u+V[k]*v+chart.D[k]*s;
    const p:DisplayVector3=[coordinate(0),coordinate(1),coordinate(2)];
    if(!p.every(x=>Math.abs(x)<radius))throw new Error('折返曲线需要裁剪');
    return p;
  }
  for(const [k,l] of events.entries()){
    if(l.multiplicity>1){
      const u=real(l.at),v=Math.sqrt(real(valueAt(H,l.at)));
      isolated.push(lift(u,v,0),lift(u,-v,0));
    }
    const interval=intervals[k];
    if(!interval)continue;
    const r=events[k+1],a=real(l.at),b=real(r.at);
    if(!(b>a))return;
    const {v,root}=interval;
    // The squared endpoint spacing regularizes both square-root folds.
    // All four runs use the same abscissas, so they cannot swap between
    // adjacent samples. Share indices only at the matching exact events.
    function station(t:number){
      if(--budget<0)throw new Error('折返曲线采样超出预算');
      const left=(1-t)**2,right=t*t,x=left/(left+right),y=right/(left+right);
      const u=a*x+b*y,h=v(x,y),s=root(x,y);
      const row=[lift(u,h,s),lift(u,h,-s),lift(u,-h,s),lift(u,-h,-s)];
      return {t,u,row};
    }
    type Station=ReturnType<typeof station>;
    function emit({t,row}:Station){
      const seam=t===0?l:t===1?r:undefined;
      const ids:number[]=[];
      for(let z=0;z<4;z++){
        const own=seam?z&(seam.end?1:2):z;
        if(own!==z)ids.push(ids[own]);
        else{
          // An unresolved separation is not an additional fold.
          for(let m=0;m<z;m++)if(row[z].every((x,k)=>x===row[m][k]))
            throw new Error('折返分支超出显示精度');
          ids.push(vertices.length/3);vertices.push(...row[z]);
        }
      }
      return ids;
    }
    const start=station(0),finish=station(1),center=station(.5);
    const span=Math.max(...center.row.map((p,z)=>Math.hypot(...p.map((x,k)=>x-start.row[z][k]))),
      ...center.row.map((p,z)=>Math.hypot(...p.map((x,k)=>x-finish.row[z][k]))));
    const tol=3.5e-5*Math.min(1,span)*(36/n)**2;
    if(!(tol>64*Number.EPSILON*Math.max(1,...center.row.flat().map(Math.abs))))return;
    let last=emit(start);
    function connect(p:Station,q:Station,depth:number):boolean{
      if(depth>18||!(p.u<q.u))return false;
      const m=station((p.t+q.t)/2);
      for(let z=0;z<4;z++){
        let error=0;
        for(let k=0;k<3;k++)
          error+=(m.row[z][k]-(p.row[z][k]+q.row[z][k])/2)**2;
        if(error>tol*tol)return connect(p,m,depth+1)&&connect(m,q,depth+1);
      }
      const next=emit(q);
      for(let z=0;z<4;z++)indices.push(last[z],next[z]);
      last=next;
      return true;
    }
    const steps=Math.max(H.length,D.length,Math.ceil(n/2));
    let prev=start;
    for(let step=1;step<=steps;step++){
      const next=step===steps?finish:station(step/steps);
      if(!connect(prev,next,0))return;
      prev=next;
    }
  }
  if(vertices.length||isolated.length)
    return {vertices,indices,normals:[] as number[],...isolated.length&&{isolated}};
}

export function liftedFolds(world:Equation[],radius:number,n:number){
  if(world.length!==2||world.some(e=>e.frame||e.degree<2))return;
  if(!Number.isFinite(radius)||radius<=0||!Number.isFinite(n)||n<=0||n>512)return;
  for(const k of [0,1]){
    let chart;
    try{chart=cylinderChart(world[k],world[1-k]);}catch{continue;}
    if(!chart)continue;
    let axes=cache.get(chart);
    if(!axes)cache.set(chart,axes=new Map());
    for(const i of [0,1])try{
      if(!axes.has(i))axes.set(i,prepare(chart,i));
      const p=axes.get(i),m=p&&sample(chart,p,radius,n);
      if(m)return m;
    }catch{/* Preserve the general path on unsupported or clipped lifts. */}
  }
}
