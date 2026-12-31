import {dd,ddSub,ScalarPool,type DD} from '../numeric/dd.ts';
import {evaluateDegree,JetBasis,JetWorkspace} from '../numeric/jet-nd.ts';
import type {JetProgram} from '../numeric/jet-program.ts';
import {DensePath,OdeDomainError,OdeSolver,type OdeOptions} from '../numeric/ode.ts';
import type {FlowChart,FlowResult} from './flow-types.ts';

/** Parallel transport along a prescribed analytic curve. Its position and
 * velocity are not integrated or corrected. Only W is an ODE state. */
export function solveTransport(chart:FlowChart,program:JetProgram,path:JetProgram,initial:readonly DD[],
  t0:DD,tMax:DD,options:OdeOptions={}):FlowResult {
  const {n,implicit,metric,bounds}=chart;
  if(initial.length!==n||path.results.length!==n||path.inputs>1||metric.results.length!==n*n||metric.inputs>n||
    (bounds&&bounds.length!==2*n)||(implicit&&(n!==3||implicit.results.length!==1||implicit.inputs>n)))
    throw new RangeError('平行移动的路径, 向量或度量维数不匹配');
  const mode=options.interactive?'f64':options.mode??metric.mode,roundoff=mode==='dd'?2**-104:Number.EPSILON;
  const curve=new JetWorkspace(path.registers,new JetBasis(implicit?1:0,1),n,mode);
  const g=new JetWorkspace(metric.registers,new JetBasis(0,1),n*n,mode);
  const field=implicit&&new JetWorkspace(implicit.registers,new JetBasis(3,2),1,mode);
  // Private scratch survives the solver's Cholesky factorization. Slots
  // 0..2, 3..5, 6..8 hold alpha, d alpha / dt and the implicit gradient.
  const q=new ScalarPool(12,mode);
  const speed=(k:number)=>Math.hypot(q.hi[k],q.hi[k+1],q.hi[k+2]);
  const norm2=9,dot=10,temp=11;
  let drift=0;
  function againstNormal(p:ScalarPool,x:number,out:number){
    q.set(out,0);
    for(let i=0;i<3;i++){
      q.scale(temp,6+i,p.hi[x+i],p.lo[x+i]);q.add(out,out,temp);
    }
  }
  function locate(p:ScalarPool,time:number){
    evaluateDegree(curve,path.results,0,p.hi,undefined,p.lo,undefined,time);
    for(let i=0;i<n;i++){
      const k=i*curve.basis.width,v=curve.hi[k],lo=curve.lo[k];
      if(bounds&&(v<bounds[2*i]||v>bounds[2*i+1]||v===bounds[2*i]&&lo<0||v===bounds[2*i+1]&&lo>0))
        throw new OdeDomainError('平行移动路径离开坐标图定义域');
      q.set(i,v,lo);
      if(implicit)q.set(3+i,curve.hi[k+1],curve.lo[k+1]);
    }
    if(!field||!implicit)return;
    evaluateDegree(field,implicit.results,0,q.hi,undefined,q.lo);
    for(let i=0;i<3;i++)q.set(6+i,field.hi[1+i],field.lo[1+i]);
    const length=speed(6),radius=speed(0);
    let scale=0;
    for(let i=4;i<10;i++)scale=Math.max(scale,Math.abs(field.hi[i]));
    if(!(length>128*roundoff*scale*radius))throw new RangeError('平行移动路径经过曲面奇点');
    againstNormal(q,6,norm2);
    againstNormal(q,3,dot);
    const local=scale?Math.min(Math.max(1,radius),length/scale):Math.max(1,radius);
    const residual=Math.max(Math.abs(field.hi[0])/length/local,
      Math.abs(q.hi[dot])/length/(speed(3)||1));
    if(!(residual<=1024*roundoff))throw new RangeError('平行移动路径偏离隐式曲面或路径速度不相切');
    drift=Math.max(drift,residual);
  }
  function tangent(p:ScalarPool,x:number,start:boolean){
    againstNormal(p,x,dot);
    const relative=Math.abs(q.hi[dot])/speed(6)/(Math.hypot(p.hi[x],p.hi[x+1],p.hi[x+2])||1);
    if(start){
      if(relative>(mode==='dd'?1e-23:1e-10))throw new RangeError('平行移动初始向量不在曲面切平面内');
    }else{
      q.div(dot,dot,norm2);
      for(let i=0;i<3;i++){
        q.mul(temp,dot,6+i);
        q.set(3+i,p.hi[x+i],p.lo[x+i]);q.sub(3+i,3+i,temp);
        p.set(x+i,q.hi[3+i],q.lo[3+i]);
      }
    }
    return relative;
  }
  const dense=options.path??new DensePath();
  const result=new OdeSolver().solve({
    initial,t0,tMax,program,blockSize:n,referenceBlocks:[0],
    metric(p,time,_x,out){
      locate(p,time);
      evaluateDegree(g,metric.results,0,q.hi,undefined,q.lo);
      for(let k=0;k<n*n;k++)p.set(out+k,g.hi[k],g.lo[k]);
    },
    // The solver evaluates the metric immediately before these two checks.
    // Use the unmodified g entries for the invariant <W,W>.
    invariant(p,_time,x,out,_chart,scratch){
      p.set(out,0);
      for(let i=0;i<n;i++)for(let j=0;j<n;j++){
        const k=i*n+j;
        p.scale(scratch,x+i,g.hi[k],g.lo[k]);p.mul(scratch,scratch,x+j);p.add(out,out,scratch);
      }
    },
    residual:implicit?(p,_time,x,_chart,_scratch,start)=>start?Math.max(drift,tangent(p,x,true)):drift:undefined,
    project:implicit?(p,time,x)=>{locate(p,time);return tangent(p,x,false);}:undefined,
  },{...options,mode,path:dense});
  const sample=new ScalarPool(n+1,mode);
  const same=(a:DD,b:DD)=>mode==='f64'?a.hi===b.hi:!ddSub(a,b).hi;
  return {...result,at(t:DD){
    if(same(t,result.end))return {chart:0,state:result.state};
    if(same(t,t0))return {chart:0,state:mode==='dd'?initial:initial.map(x=>dd(x.hi))};
    dense.read(t,sample,0);
    if(implicit){sample.load(n,t);locate(sample,n);tangent(sample,0,false);}
    return {chart:0,state:Array.from({length:n},(_,i)=>sample.read(i))};
  }};
}
