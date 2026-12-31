import {dd,ddAdd as add,ddSub as sub,ddMul as mul,ddDiv as div,ddHypot,ddSin,ddCos,type DD} from '../numeric/dd.ts';
import {brentDD} from '../numeric/brent.ts';
import {isolateJacobi,type JacobiWindow} from './jacobi-isolation.ts';
import type {OdeOptions} from '../numeric/ode.ts';
import type {FlowChart} from './flow-types.ts';
import {orthonormal,worldPoint} from './expmap.ts';
import {solveJacobi,type JacobiResult} from './jacobi.ts';
import {solveGeodesic} from './geodesic.ts';

const tau=2*Math.PI,half=dd(.5),zero=dd(0);
const diff=(x:number)=>x-tau*Math.round(x/tau);
const square=(x:DD)=>mul(x,x);
type Phase={angle:number;sin:DD};
// Use the phase relative to -1. Retain DD imaginary parts for Brent:
// subtraction of two rounded angles near pi would lose the low word.
function phase(real:DD,imag:DD):Phase{
  const sin=sub(zero,imag);
  return {angle:Math.atan2(sin.hi,-real.hi),sin};
}
function phases({u,v}:ReturnType<JacobiResult['matrix']>){
  if(u.length===1){
    const d=add(square(u[0]),square(v[0]));
    return [phase(div(sub(square(u[0]),square(v[0])),d),div(mul(dd(2),mul(u[0],v[0])),d))];
  }
  // W=(U+iV) adj(U-iV) / conj(det(U+iV)). Remove the common
  // phase q=det(U+iV)/|det|. The remaining SU(2) eigenvalues are
  // a +/- i hypot(b,c), also at a double crossing (no acos subtraction).
  const real=(i:number,j:number)=>add(mul(u[i],u[j]),mul(v[i],v[j]));
  const imag=(i:number,j:number)=>sub(mul(v[i],u[j]),mul(u[i],v[j]));
  const detR=sub(sub(mul(u[0],u[3]),mul(v[0],v[3])),sub(mul(u[1],u[2]),mul(v[1],v[2])));
  const detI=sub(add(mul(u[0],v[3]),mul(v[0],u[3])),add(mul(u[1],v[2]),mul(v[1],u[2])));
  const d=add(square(detR),square(detI));
  if(!(d.hi>0))throw new RangeError('Cayley 矩阵奇异');
  const a=sub(real(0,3),real(1,2)),b=sub(imag(0,3),imag(1,2));
  const c=add(imag(1,0),imag(2,3));
  const r=ddHypot(b,c);
  const slack=Math.abs(div(sub(add(square(a),square(r)),d),d).hi);
  if(!(slack<1e-7))throw new RangeError('平行标架中 Cayley 酉性误差过大');
  return [r,sub(zero,r)].map(y=>phase(div(sub(mul(a,detR),mul(y,detI)),d),
    div(add(mul(a,detI),mul(y,detR)),d)));
}

function match(a:Phase[],b:Phase[]){
  const cost=(i:number,j:number)=>Math.abs(diff(a[i].angle-b[j].angle));
  return a.length===2&&cost(0,1)+cost(1,0)<cost(0,0)+cost(1,1)?[b[1],b[0]]:b;
}
export type ConjugateEvent={time:DD;multiplicity:number;width:number;endpoint?:boolean;
  /** If present, multiplicity counts the whole unresolved cluster. */
  clusterCount?:number;distinctCount?:number};
type Matrix=ReturnType<JacobiResult['matrix']>;
// A phase difference modulo 2*pi cannot see a complete turn. In a parallel
// frame U'=V independently of the Cayley transform. Compare a trapezoidal
// displacement and the variation of V with the scale of each column.
function unresolved(a:Matrix,b:Matrix,h:number){
  const n=a.u.length===1?1:2;
  for(let column=0;column<n;column++){
    let scale=0,defect=0,variation=0;
    for(let i=column;i<a.u.length;i+=n){
      const u=a.u[i].hi,w=b.u[i].hi,v=a.v[i].hi,z=b.v[i].hi;
      scale=Math.max(scale,Math.abs(u),Math.abs(w),h*Math.abs(v),h*Math.abs(z));
      defect=Math.max(defect,Math.abs((w-u)-h*(v+z)/2));
      variation=Math.max(variation,h*Math.abs(v-z));
    }
    if(defect>.35*scale||variation>.9*scale)return true;
  }
  return false;
}
// Check the kernel of U itself. A double root of det(U) alone is not
// evidence of a two-dimensional kernel.
function checkNullity({u,v}:Matrix,event:ConjugateEvent,width:number){
  const norm=(x:DD[])=>Math.hypot(...x.map(a=>a.hi));
  const size=norm(u),limit=8*width*Math.max(1,norm(v));
  const determinant=u.length===4?Math.abs(sub(mul(u[0],u[3]),mul(u[1],u[2])).hi):0;
  if(event.multiplicity>(u.length===1?1:2)||(event.multiplicity===2||u.length===1?
    size>limit:determinant>limit*size))throw new RangeError('共轭重数与 Jacobi 场核维数不一致');
}

function byPhase(path:JacobiResult,width:number){
  const high=path.certificate.mode==='dd';
  const tol=high?1e-29:2e-14;
  // At -1 the phase has slope -2. A one-sided terminal crossing
  // inside the time resolution cannot be distinguished from the endpoint.
  const resolution=Math.max(tol,path.certificate.errorBound);
  const sample=(t:DD)=>phases(path.matrix(t));
  let start=zero,previous=path.matrix(start),current=phases(previous),turn=0;
  const times:DD[]=[];
  function advance(end:DD,depth:number){
    const matrix=path.matrix(end),next=match(current,phases(matrix));
    if(end===path.end)next.forEach((p,i)=>{
      if(p.angle>0&&p.angle<=2*resolution&&current[i].angle>p.angle&&current[i].angle<Math.PI/4)
        next[i]={angle:0,sin:zero};
    });
    const delta=next.map((p,i)=>diff(p.angle-current[i].angle));
    if(delta.some(x=>Math.abs(x)>=Math.PI/4)||unresolved(previous,matrix,sub(end,start).hi)){
      if(depth>=24)throw new RangeError('共轭相位步长无法分离');
      advance(mul(half,add(start,end)),depth+1);
      advance(end,depth+1);
      return;
    }
    // The determinant of W supplies a separate total phase lift.
    turn+=diff(next.reduce((s,p,i)=>s+p.angle-current[i].angle,0));
    current.forEach((p,i)=>{
      if(p.angle<=0||next[i].angle>0||delta[i]>=0)return;
      if(next[i].angle===0){times.push(end);return;}
      const f=(t:DD)=>match(current,sample(t))[i].sin;
      times.push(brentDD(f,start,end,{tolerance:tol,residualTolerance:tol*32*Math.max(1,end.hi)}).root);
    });
    start=end;current=next;previous=matrix;
  }
  for(let i=1;i<path.knots.length;i++)advance(i===path.knots.length-1?path.end:path.knots[i],0);
  const remainder=current.reduce((s,p)=>s+p.angle-(p.angle>0?tau:0),0);
  const index=Math.round((remainder-turn)/tau)||0;
  if(index!==times.length)throw new RangeError('共轭重数与 Morse 指数不一致');
  const events:ConjugateEvent[]=[];
  times.sort((a,b)=>sub(a,b).hi);
  for(const time of times){
    const prev=events.at(-1);
    if(prev&&sub(time,prev.time).hi<=width){
      prev.multiplicity++;prev.width=sub(time,prev.time).hi;
    }else events.push({time,multiplicity:1,width:0});
    if(sub(path.end,time).hi<=resolution)events.at(-1)!.endpoint=true;
  }
  for(const event of events)checkNullity(path.matrix(event.time),event,width);
  const isolations=isolateJacobi(path,events,width);
  return {events,index,width,isolations};
}

/** With a window, count directly on the validated flow without a phase
 * or candidate list. The initial zero is excluded. Other window endpoints
 * must be proved regular; uncertain boundary membership is not rounded. */
export function conjugatePoints(path:JacobiResult,comparison?:JacobiResult,window?:JacobiWindow){
  const width=Math.max(path.certificate.mode==='dd'?1e-26:1e-11,8*path.certificate.errorBound)*
    Math.max(1,Math.abs(path.end.hi));
  const range=window??{from:zero,to:path.end};
  const from=dd(range.from.hi,range.from.lo),to=dd(range.to.hi,range.to.lo);
  const interval=sub(from,to).hi>0?{from:to,to:from}:{from,to};
  function count(){
    if(!window&&(!path.enclosure||path.end.hi>=0)){
      try{return byPhase(path,width);}
      catch(e){
        if(!(e instanceof RangeError)||!path.enclosure||e.message.includes('预算'))throw e;
      }
    }
    const events:ConjugateEvent[]=[],isolations=isolateJacobi(path,events,width,interval);
    if(!isolations)throw new RangeError('共轭区间查询需要完整的变分方程区间包围');
    const index=events.reduce((s,e)=>s+e.multiplicity,0);
    return {events,index,width,isolations};
  }
  const {events,index,isolations}=count();
  if(comparison){
    const other=conjugatePoints(comparison,undefined,window);
    if(sub(comparison.end,path.end).hi||events.length!==other.events.length||
      events.some((event,i)=>event.multiplicity!==other.events[i].multiplicity||
        Math.abs(sub(event.time,other.events[i].time).hi)>width+other.width))
      throw new RangeError('独立变分方程的共轭时刻或重数不一致');
  }
  return {events,index,width,...isolations&&{isolations,coverage:{...interval,complete:true as const}}};
}

export function geodesicRay(charts:readonly FlowChart[],x:readonly DD[],angle:number,radius:number,options:OdeOptions={}){
  const [a,b]=orthonormal(charts[0],x),c=ddCos(dd(angle)),s=ddSin(dd(angle));
  const v=a.map((y,i)=>add(mul(c,y),mul(s,b[i])));
  const path=solveJacobi(charts,[...x,...v],dd(radius),options);
  if(!options.interactive&&!path.certificate.certified)throw new RangeError('径向变分误差超限');
  const conjugate=conjugatePoints(path).events[0]?.time.hi;
  const end=conjugate??path.end.hi,hi=(z:DD)=>z.hi;
  return {angle,end,conjugate,boundary:!conjugate&&!!path.termination,
    error:Math.max(path.certificate.errorBound,path.certificate.residual),
    // Reintegrate the unaugmented IVP up to the actual collision time.
    // A new step sequence and a different state dimension avoid using the
    // same Jacobi interpolant both to locate and to validate an arrival.
    verify(t:number){
      if(!(t>=0&&t<=end))throw new RangeError('射线参数超出搜索范围');
      const other=solveGeodesic(charts,[...x,...v],dd(t),{...options,path:undefined,onStep:undefined,
        method:path.method==='dopri5'?'dop853':'auto'});
      if(other.termination||!other.certificate.certified)throw new RangeError('独立测地线重算未通过误差核验');
      const n=charts[0].n;
      return {x:other.state.slice(0,n).map(hi),v:other.state.slice(n,2*n).map(hi),j:Array<number>(n).fill(0),
        world:worldPoint(charts,other).map(hi),chart:other.chart};
    },
    at(t:number){
      if(t<0||t>end)throw new RangeError('射线参数超出搜索范围');
      const y=path.field(t===path.end.hi?path.end:dd(t)),n=charts[0].n;
      return {x:y.state.slice(0,n).map(hi),v:y.state.slice(n,2*n).map(hi),j:y.j.map(hi),
        world:worldPoint(charts,y).map(hi),chart:y.chart};
    }};
}
