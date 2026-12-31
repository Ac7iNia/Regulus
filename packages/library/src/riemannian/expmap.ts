import type {NumericCertificate} from '@projective3d/contracts';
import {dd,ddAdd as add,ddSub as sub,ddMul as mul,ddDiv as div,ddSqrt,ddSin,ddCos,type DD} from '../numeric/dd.ts';
import type {OdeOptions} from '../numeric/ode.ts';
import type {JetProgram} from '../numeric/jet-program.ts';
import {JetBasis,JetWorkspace,evaluateDegree} from '../numeric/jet-nd.ts';
import {solveGeodesic} from './geodesic.ts';
import type {FlowChart,FlowSample} from './flow-types.ts';
import {validatedInverse} from './metric.ts';
import {implicitResidual} from './implicit-incidence.ts';

type Row=readonly DD[];
const zero=dd(0),one=dd(1),tau=dd('6.283185307179586476925286766559005768');
const dot=(a:Row,b:Row)=>a.reduce((s,v,i)=>add(s,mul(v,b[i])),zero);
const scale=(a:Row,x:DD)=>a.map(v=>mul(v,x));
const minus=(a:Row,b:Row)=>a.map((x,i)=>sub(x,b[i]));
function cross(a:Row,b:Row){
  return [0,1,2].map((_,i)=>{
    const j=(i+1)%3,k=(i+2)%3;
    return sub(mul(a[j],b[k]),mul(a[k],b[j]));
  });
}
function unit(a:Row){
  const length=ddSqrt(dot(a,a));
  if(!length.hi)throw new RangeError('切平面退化');
  return a.map(v=>div(v,length));
}
const spaces=new WeakMap<JetProgram,JetWorkspace>();
// Sampling a display point does not require the embedding's spatial 3-jet.
export function flowValue(program:JetProgram,x:Row){
  let work=spaces.get(program);
  if(!work){
    work=new JetWorkspace(program.registers,new JetBasis(0,1),program.results.length,program.mode);
    spaces.set(program,work);
  }
  evaluateDegree(work,program.results,0,x.map(v=>v.hi),undefined,x.map(v=>v.lo));
  return program.results.map((_,i)=>dd(work.hi[i],work.lo[i]));
}
export function worldPoint(charts:readonly FlowChart[],sample:FlowSample){
  const c=charts[sample.chart];
  return flowValue(c.world,sample.state.slice(0,c.n));
}
function differential(chart:FlowChart,x:Row){
  const {world,n}=chart;
  const work=world.evaluate(world.workspace(),x.map(v=>v.hi),undefined,x.map(v=>v.lo));
  return Array.from({length:n},(_,i)=>[0,1,2].map(k=>{
    const j=k*world.width+i+1;return dd(work.hi[j],work.lo[j]);
  }));
}
export function worldVector(c:FlowChart,x:Row,v:Row){
  if(c.implicit)return [...v];
  const columns=differential(c,x);
  return [0,1,2].map(i=>dot(columns.map(row=>row[i]),v));
}
function normal(c:FlowChart,x:Row){
  if(!c.implicit){
    const [a,b]=differential(c,x);
    return unit(cross(a,b));
  }
  const f=c.implicit,w=f.evaluate(f.workspace(),x.map(v=>v.hi),undefined,x.map(v=>v.lo));
  const grad=[1,2,3].map(i=>dd(w.hi[i],w.lo[i]));
  const length=ddSqrt(dot(grad,grad)).hi;
  const hessian=Math.max(...w.hi.subarray(4,10).map(Math.abs));
  const distance=Math.hypot(...x.map(y=>y.hi));
  implicitResidual(w.hi[0],length,hessian,distance,f.mode);
  return unit(grad);
}
/** Only the explicit projection tool is allowed to remove a normal component. */
export function tangentInput(c:FlowChart,x:Row,world:Row,project=false,inputError=0){
  const basis=normal(c,x),h=dot(world,basis);
  if(project)return minus(world,scale(basis,h));
  const roundoff=c.world.mode==='dd'?1e-23:128*Number.EPSILON;
  if(Math.abs(h.hi)>Math.max(roundoff,Math.min(inputError,1e-10))*ddSqrt(dot(world,world)).hi)
    throw new RangeError('输入向量不在曲面切平面内, 请先使用 ProjectTangent');
  if(c.implicit)return [...world];
  const [a,b]=differential(c,x),ab=dot(a,b);
  const inverse=validatedInverse([dot(a,a),ab,ab,dot(b,b)],2,'riemannian');
  const rhs=[dot(a,world),dot(b,world)];
  return [dot(inverse.slice(0,2),rhs),dot(inverse.slice(2),rhs)];
}
export function flowNorm(c:FlowChart,x:Row,v:Row){
  const a=flowValue(c.metric,x);
  validatedInverse(a,c.n,'riemannian');
  return ddSqrt(dot(v,v.map((_,i)=>dot(a.slice(i*c.n,(i+1)*c.n),v))));
}
export function orthonormal(c:FlowChart,x:Row){
  if(c.implicit){
    const n=normal(c,x),a=unit(cross(n,Math.abs(n[0].hi)<0.8?[one,zero,zero]:[zero,one,zero]));
    return [a,unit(cross(n,a))];
  }
  if(c.n!==2)throw new RangeError('测地极坐标需要二维度量');
  const a=flowValue(c.metric,x);
  validatedInverse(a,2,'riemannian');
  const h=div(a[1],a[0]),k=div(one,ddSqrt(sub(a[3],mul(a[1],h))));
  return [[div(one,ddSqrt(a[0])),zero],[sub(zero,mul(h,k)),k]];
}
export function polarNet(charts:readonly FlowChart[],point:Row,radius:DD,grid:boolean,options:OdeOptions){
  if(!(radius.hi>0))throw new RangeError('测地半径须为正');
  const [u,v]=orthonormal(charts[0],point);
  // Every ray shares the calling object's budget. Sample intermediate
  // rings from the same dense solutions, never by solving a second time.
  const rays=options.interactive?24:96,divisions=grid?32:1;
  const rings=Array.from({length:grid?4:1},()=>[] as DD[][]);
  const lines:DD[][][]=[],endpoints:FlowSample[]=[];
  let steps=0,switches=0,precision:NumericCertificate|undefined,method;
  for(let i=0;i<rays;i++){
    const a=mul(tau,div(dd(i),dd(rays))),cos=ddCos(a),sin=ddSin(a);
    const velocity=u.map((x,j)=>add(mul(x,cos),mul(v[j],sin)));
    const path=solveGeodesic(charts,[...point,...velocity],radius,options);
    if(path.termination)throw new RangeError('outside-domain: 测地圆越出坐标图');
    if(!options.interactive&&!path.certificate.certified)throw new RangeError('径向测地线未达到目标精度');
    steps+=path.steps;switches+=path.resets;method=path.method;
    const q:NumericCertificate=path.certificate;
    precision=!precision?q:{...q,residual:Math.max(precision.residual,q.residual),errorBound:Math.max(precision.errorBound,q.errorBound)};
    const radial=grid&&i%(rays/12)===0;
    const line:DD[][]=[];
    for(let k=radial?0:divisions/rings.length;k<=divisions;k+=radial?1:divisions/rings.length){
      const sample=k===divisions?path:path.at(mul(radius,dd(k/divisions)));
      const p=worldPoint(charts,sample);
      if(radial)line.push(p);
      if(k&&k%(divisions/rings.length)===0)rings[k*rings.length/divisions-1].push(p);
    }
    if(radial)lines.push(line);
    endpoints.push({chart:path.chart,state:path.state});
  }
  for(const ring of rings)lines.push([...ring,ring[0]]);
  return {lines,steps,switches,precision:precision!,method:method!,endpoints};
}
