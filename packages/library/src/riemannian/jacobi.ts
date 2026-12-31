import {dd,ddAdd as add,ddSub as sub,ddMul as mul,ddDiv as div,ddSqrt,type DD} from '../numeric/dd.ts';
import type {OdeOptions} from '../numeric/ode.ts';
import {solveGeodesic} from './geodesic.ts';
import {flowValue,orthonormal} from './expmap.ts';
import type {FlowChart} from './flow-types.ts';
import {jacobiProgram} from './jacobi-program.ts';
import {bindJacobiSymmetry,checkJacobiConnection} from './jacobi-symmetry.ts';
import type {TaylorEnclosure} from '../numeric/validated-taylor.ts';

type Row=readonly DD[];
const zero=dd(0),one=dd(1);
type Frame={charts:readonly FlowChart[];base:number;m:number};
const sources=new WeakMap<TaylorEnclosure,{matrix:unknown;offset?:number;frame?:Frame;
  mappedRange:TaylorEnclosure['mappedRange'];end:DD}>();
export function jacobiSource(box:TaylorEnclosure,path:JacobiResult){
  const source=sources.get(box);
  if(!source||source.matrix!==path.matrix||source.offset!==path.scalarOffset||source.mappedRange!==box.mappedRange||
    source.frame?.m!==path.validationFrame?.m||source.frame?.base!==path.validationFrame?.base||
    sub(path.end,source.end).hi||sub(box.end,source.end).hi)
    throw new RangeError('共轭区间轨迹, 终点或标架不符');
  return source;
}
const scale=(a:Row,b:DD)=>a.map(x=>mul(x,b));
const dot=(a:Row,b:Row)=>a.reduce((s,x,i)=>add(s,mul(x,b[i])),zero);
function product(c:FlowChart,x:Row){
  const g=flowValue(c.metric,x);
  return (a:Row,b:Row)=>dot(a,b.map((_,i)=>dot(g.slice(i*c.n,(i+1)*c.n),b)));
}

function normalFrame(c:FlowChart,x:Row,v:Row){
  const inner=product(c,x),speed=ddSqrt(inner(v,v));
  if(!(speed.hi>0))throw new RangeError('Jacobi 场需要非零速度');
  const unit=scale(v,div(one,speed));
  if(c.n===2||c.implicit){
    const [a,b]=orthonormal(c,x),s=inner(unit,a),t=inner(unit,b);
    return [a.map((e,i)=>sub(mul(s,b[i]),mul(t,e)))];
  }
  const basis=[unit],axes=v.map((_,i)=>v.map((_,j)=>i===j?one:zero));
  while(basis.length<3){
    const vectors=axes.map(a=>basis.reduce((z,e)=>{
      const p=inner(z,e);return z.map((y,i)=>sub(y,mul(p,e[i])));
    },a));
    const z=vectors.reduce((a,b)=>inner(a,a).hi>inner(b,b).hi?a:b);
    const len=ddSqrt(inner(z,z));
    if(!len.hi)throw new RangeError('正交标架退化');
    basis.push(scale(z,div(one,len)));
  }
  return basis.slice(1);
}

export type JacobiOptions=OdeOptions&{field?:readonly [Row,Row];reduced?:boolean};
export function solveJacobi(charts:readonly FlowChart[],initial:Row,end:DD,options:JacobiOptions={}){
  if(options.validate)initial=initial.map(x=>dd(x.hi,x.lo));
  const c=charts[0],n=c.n,x=initial.slice(0,n),v=initial.slice(n);
  if(options.initialRadii?.some(r=>r!==0))throw new RangeError('验证 Jacobi 初值需要精确指定速度和初始标架');
  if(v.length!==n||options.field?.some(a=>a.length!==n))throw new RangeError('Jacobi 场维数不符');
  const frame=normalFrame(c,x,v),m=frame.length,base=(2+m)*n;
  const scalar=m===1&&!options.field&&options.reduced!==false;
  const columns=options.field?1:m;
  const seed=scalar?[zero,one,...n===3?[zero]:[]]:options.field?options.field.flat():frame.flatMap(e=>[...e.map(()=>zero),...e]);
  const verifyConnection=options.validate&&!options.field&&!c.implicit;
  if(verifyConnection)charts.forEach(checkJacobiConnection);
  const programs=charts.map(c=>jacobiProgram(verifyConnection?{...c}:c,columns,scalar));
  const knots:DD[]=[zero];
  const state=[...initial,...frame.flat(),...seed];
  const path=solveGeodesic(charts,state,end,{...options,onStep(step){
    knots.push(add(step.pool.read(step.time),step.pool.read(step.h)));options.onStep?.(step);
  }},{programs,scalar});
  if(path.enclosure&&charts.length===1&&m===2&&!options.field)
    bindJacobiSymmetry(path.enclosure,programs[0]);
  function field(time:DD,col=0){
    const sample=path.at(time),s=sample.state,i=base+2*col*n;
    const e=s.slice(2*n,3*n);
    return {...sample,j:scalar?scale(e,s[base]):s.slice(i,i+n),p:scalar?scale(e,s[base+1]):s.slice(i+n,i+2*n)};
  }
  function matrix(time:DD){
    if(options.field)throw new RangeError('任意初值不能确定指数映射微分');
    const {state:s,chart}=path.at(time);
    if(scalar)return {u:[s[base]],v:[s[base+1]]};
    const inner=product(charts[chart],s.slice(0,n));
    const project=(k:number)=>frame.flatMap((_,b)=>frame.map((_,a)=>{
      const j=base+(2*a+k)*n;
      return inner(s.slice(j,j+n),s.slice((2+b)*n,(3+b)*n));
    }));
    return {u:project(0),v:project(1)};
  }
  if(path.enclosure){
    // The interval projection reads metric registers, not a mutable public
    // chart supplied after integration. Keep the validated layout private.
    const metrics=charts.map(c=>({...c,metric:structuredClone(c.metric)}));
    sources.set(path.enclosure,{matrix,offset:scalar?base:undefined,
      frame:!scalar&&!options.field?{charts:metrics,base,m}:undefined,
      mappedRange:path.enclosure.mappedRange,end:{...path.enclosure.end}});
  }
  return {...path,knots,field,matrix,scalarOffset:scalar?base:undefined,
    validationFrame:path.enclosure&&!scalar&&!options.field?{charts,base,m}:undefined};
}
export type JacobiResult=ReturnType<typeof solveJacobi>;
