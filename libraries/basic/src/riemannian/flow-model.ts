import type {GeometryValue,KernelPort,MetricValue,NumericMode} from '@projective3d/contracts';
import {dd,ddDiv,ddMul,ddSqrt,displayVertices,numericParameter,
  type ChartTransition,type FlowChart,type JetProgram} from '@projective3d/library';
import {chartProgram as carrierProgram,jetFrame} from '../dg-curve-jet.ts';
import {FlowTape} from '@projective3d/library';
import {implicitDefinition,polynomialProgram,quadricExpansion,quadricJet} from './metric-jet.ts';
import {sphereAtlasRadius} from './analytic-cut.ts';
import {chartProgram} from './program.ts';

type Path=NonNullable<ReturnType<typeof numericParameter>>;
type Slots=readonly number[];
const indices=(n:number)=>Array.from({length:n},(_,i)=>i);

// Use the analytic map of this revision. Rational tetrahedral charts have
// already been converted by numericParameter, before any rounding.
function parameter(t:FlowTape,source:GeometryValue,path:Path,vars:Slots,kernel:KernelPort,mode:NumericMode){
  const n=path.ranges.length===2?1:2;
  if(n!==vars.length)throw new RangeError('参数维数不符');
  const terms=path.components??source.parameterMap?.polynomials;
  const program=terms?polynomialProgram(source,terms,n,2,mode):carrierProgram(source,n,2,mode);
  if(!program)throw new RangeError('需要可求导的参数式');
  const raw=t.inline(program,vars);
  if(raw.length===3)return raw;
  if(raw.length!==4)throw new RangeError('需要三分量或齐次四分量参数式');
  const frame=!path.components&&source.parameterMap?.frame?displayVertices(source.parameterMap.frame,kernel):jetFrame(source);
  const weight=frame?raw.reduce((s,a)=>t.add(s,a)):raw[3];
  return indices(3).map(k=>{
    const value=frame?t.dot(raw,frame.map(row=>t.constant(row[k]))):raw[k];
    return t.div(value,weight);
  });
}

function implicitProgram(source:GeometryValue,kernel:KernelPort,mode:NumericMode){
  const {program,equation}=implicitDefinition(source,kernel,mode);
  if(program)return program;
  const {degree,terms}=equation!;
  // A small translated sphere can lose its entire radius when its constant
  // coefficient is rounded. Complete diagonal squares once, computing the
  // Taylor coefficients exactly at the *represented* center before rounding.
  if(degree===2&&terms.every(t=>/^[+-]?\d+(?:\/\d+)?$/.test(t.coefficient)&&
    (t.powers[3]||t.powers.includes(2)))&&terms.some(t=>t.powers[3]===1)){
    const zero=dd(0),atZero=quadricJet(terms,[zero,zero,zero]);
    const axes=[4,7,9],origin=axes.map((slot,i)=>{
      if(!atZero[slot].hi)return zero;
      const q=ddDiv(ddMul(dd(-1),atZero[1+i]),atZero[slot]);
      return mode==='dd'?q:dd(q.hi);
    });
    const local=quadricExpansion(terms,origin),t=new FlowTape(),x=t.locals(3);
    const coefficient=(i:number,scale=1n)=>{
      const [num,d]=local[i],den=d*scale;
      return t.constant(ddDiv(dd(String(num)),dd(String(den))),den===1n?String(num):num+'/'+String(den));
    };
    let f=coefficient(0);
    for(let i=0;i<3;i++){
      const a=coefficient(axes[i],2n),b=coefficient(1+i);
      const dx=t.sub(x[i],t.constant(origin[i]));
      f=t.add(f,t.mul(dx,t.add(b,t.mul(a,dx))));
    }
    return t.program([f],3,2,mode);
  }
  return polynomialProgram(source,[terms],3,2,mode);
}

// Apply -Hess(F)(velocity,z) grad(F) / |grad(F)|^2 in world coordinates.
// This is the same operator for acceleration (z=v) and transport (z=W).
function constrained(t:FlowTape,f:number,v:Slots){
  const gradient=v.map((_,i)=>t.partial(f,i)),norm2=t.dot(gradient,gradient);
  const hv=gradient.map(a=>t.dot(v,v.map((_,j)=>t.partial(a,j))));
  return (z:Slots)=>{
    const factor=t.neg(t.div(t.dot(hv,z),norm2));
    return gradient.map(a=>t.mul(a,factor));
  };
}

function symmetric(t:FlowTape,n:number,entry:(i:number,j:number)=>number){
  const g=indices(n).map(()=>Array<number>(n).fill(t.zero));
  for(let i=0;i<n;i++)for(let j=i;j<n;j++)g[i][j]=g[j][i]=entry(i,j);
  return g;
}

function customMetric(t:FlowTape,program:JetProgram,x:Slots,changed:boolean){
  const upper=t.inline(program,x);
  if(upper.length!==x.length*(x.length+1)/2)throw new RangeError('度量上三角分量数不匹配');
  let k=0;
  const g=symmetric(t,x.length,()=>upper[k++]);
  if(!changed)return g;
  // Pull back by D(phi^-1) before differentiating the metric. Hence the
  // non-tensorial Hessian term is included even for a flat base chart.
  const columns=x.map((_,i)=>x.map(a=>t.partial(a,i)));
  const product=columns.map(col=>g.map(row=>t.dot(row,col)));
  return symmetric(t,x.length,(i,j)=>t.dot(columns[i],product[j]));
}

// An independent positive metric cannot turn a collapsed parametrization
// into an immersion. For its 2x2 Gram matrix the relative eigenvalue test
// lambdaMin > tol*lambdaMax is det(g)/tr(g)^2 > tol/(1+tol)^2.
function regularCarrier(t:FlowTape,[u,v]:number[][]){
  const a=t.dot(u,u),b=t.dot(u,v),c=t.dot(v,v),trace=t.add(a,c);
  const off=t.div(b,trace),det=t.sub(t.mul(t.div(a,trace),t.div(c,trace)),t.mul(off,off));
  const tol=1e-12;
  return t.positive(t.sub(det,t.constant(tol/(1+tol)**2)));
}

function intrinsic(t:FlowTape,g:number[][],v:Slots,tangent?:number[][]){
  const axes=indices(v.length);
  const half=t.constant(.5);
  // C_lij = g_lk Gamma^k_ij. On an induced chart use <r_l,r_ij>,
  // so compiling these terms needs at most second derivatives of r.
  const lowered=axes.map(l=>axes.map(j=>t.dot(v,axes.map(i=>
    tangent?t.dot(tangent[l],tangent[j].map(a=>t.partial(a,i))):
      t.mul(half,t.sub(t.add(t.partial(g[j][l],i),t.partial(g[i][l],j)),t.partial(g[i][j],l)))))));
  // Eliminate with the positive leading pivots of g, avoiding powers of
  // the scale in det(g). The solver checks positive definiteness at RHS calls.
  return (z:Slots)=>{
    const a=g.map(row=>row.slice()),b=lowered.map(row=>t.neg(t.dot(row,z)));
    for(let i=0;i<v.length;i++)for(let j=i+1;j<v.length;j++){
      const f=t.div(a[j][i],a[i][i]);
      for(let k=i+1;k<v.length;k++)a[j][k]=t.sub(a[j][k],t.mul(f,a[i][k]));
      b[j]=t.sub(b[j],t.mul(f,b[i]));
    }
    for(let i=v.length-1;i>=0;i--){
      for(let j=i+1;j<v.length;j++)b[i]=t.sub(b[i],t.mul(a[i][j],b[j]));
      b[i]=t.div(b[i],a[i][i]);
    }
    return b;
  };
}

function sphereWorld(t:FlowTape,metric:JetProgram,[u,v]:Slots,south:boolean,source?:string){
  const origin=metric.evaluate(metric.workspace(),[0,0]);
  const twiceR=ddSqrt(dd(origin.hi[0],origin.lo[0]));
  const radius=t.constant(ddDiv(twiceR,dd(2)),source&&/^\d+(?:\/\d+)?$/.test(source)?source:undefined);
  const square=t.add(t.mul(u,u),t.mul(v,v)),scale=t.div(radius,t.add(t.one,square));
  const z=south?t.sub(t.one,square):t.sub(square,t.one);
  return [t.mul(t.constant(2),u),t.mul(t.constant(2),v),z].map(a=>t.mul(a,scale));
}

function chartBounds(t:FlowTape,path:Path|undefined,outputs:Slots,bounds?:readonly number[]){
  if(!path)return bounds;
  const limits=path.ranges.slice();
  for(let axis=0;axis<2;axis++){
    const k=2*axis;
    if(limits[k+1]-limits[k]>=2*Math.PI&&t.periodic(outputs,axis)){
      limits[k]=-Infinity;limits[k+1]=Infinity;
    }
    if(bounds){
      limits[k]=Math.max(limits[k],bounds[k]);
      limits[k+1]=Math.min(limits[k+1],bounds[k+1]);
      if(!(limits[k]<limits[k+1]))throw new RangeError('参数面与度量的定义域没有重叠');
    }
  }
  return limits.some(Number.isFinite)?limits:undefined;
}

const cache=new WeakMap<MetricValue,Map<NumericMode,{kernel:KernelPort;charts:FlowChart[]}>>();

export function flowCharts(g:MetricValue,kernel:KernelPort,mode:NumericMode):FlowChart[]{
  if(g.signature!=='riemannian')throw new RangeError('测地线和平行移动需要黎曼度量');
  const hit=cache.get(g)?.get(mode);
  if(hit?.kernel===kernel)return hit.charts;
  const {carrier,dimension}=g,path=carrier&&numericParameter(carrier,kernel);
  if(carrier&&dimension!==2)throw new RangeError('曲面载体需要二维度量');
  if(!carrier&&g.source==='induced')throw new RangeError('诱导度量缺少载体');
  if(carrier&&!path&&g.source!=='induced')throw new RangeError('自定义曲面度量需要参数曲面');
  const implicit=carrier&&!path?implicitProgram(carrier,kernel,mode):undefined;
  const n=implicit?3:dimension;
  const custom=g.source==='custom'?chartProgram(g.expressions??[],dimension,1,mode):undefined;
  const ids=g.charts??[g.chartId],sphere=!carrier&&n===2&&ids[0]==='north'&&ids[1]==='south';
  if(implicit&&ids.length>1)throw new RangeError('隐式曲面使用世界坐标约束方程');
  const changes:ChartTransition[]=(g.transitions??[]).map(({from,to,forward,inverse,quality,bounds})=>({
    from,to,bounds,forward:chartProgram(forward,dimension,2,mode),inverse:chartProgram(inverse,dimension,1,mode),
    quality:quality?chartProgram([quality],dimension,1,mode):undefined,
  }));
  const charts=ids.map((id,index):FlowChart=>{
    const t=new FlowTape(),x=t.locals(n),v=t.locals(n,n),w=t.locals(n,2*n);
    let coordinates=x;
    const base=sphere&&index>0?1:0;
    for(let j=index;j>base;j--){
      const change=changes.find(c=>c.from===ids[j-1]&&c.to===ids[j]);
      if(!change)throw new RangeError('坐标图缺少逆映射');
      coordinates=t.inline(change.inverse,coordinates);
    }
    const world=sphere?sphereWorld(t,custom!,coordinates,base===1,sphereAtlasRadius(g)):
      carrier&&path?parameter(t,carrier,path,coordinates,kernel,mode):n===2?[...coordinates,t.zero]:coordinates;
    const display=t.program(world,n,3,mode);
    const tangent=carrier&&path?x.map((_,i)=>world.map(a=>t.partial(a,i))):undefined;
    const gSlots=custom?customMetric(t,custom,coordinates,index!==base):
      symmetric(t,n,(i,j)=>tangent?t.dot(tangent[i],tangent[j]):i===j?t.one:t.zero);
    const metric=gSlots.flat(),bounds=index===0?chartBounds(t,path,[...world,...metric],g.bounds):undefined;
    const guards=custom&&tangent?[...world,regularCarrier(t,tangent)]:carrier?world:[];
    const metricTape=t.program(metric,n,1,mode,guards);
    const rate=implicit?constrained(t,t.inline(implicit,x)[0],v):intrinsic(t,gSlots,v,custom?undefined:tangent);
    const rhs=[...v,...rate(v)],full=[...rhs,...rate(w)];
    const transitions=changes.filter(c=>c.from===id);
    return {
      n,id,implicit,bounds,transitions,quality:transitions.find(c=>c.quality)?.quality,
      world:display,metric:metricTape,
      geodesic:t.program(rhs,1,1,mode,metric),transport:t.program(full,1,1,mode,[...metric,...w]),
    };
  });
  let byMode=cache.get(g);
  if(!byMode)cache.set(g,byMode=new Map());
  byMode.set(mode,{kernel,charts});
  return charts;
}

/** Compose the transport operator with an analytic parameter path. The
 * time variable follows W in the ODE, while the independent path uses t alone. */
export function transportAlong(g:MetricValue,kernel:KernelPort,mode:NumericMode,curve:GeometryValue):
  {program:JetProgram;path:JetProgram;range:[number,number]}{
  const source=numericParameter(curve,kernel);
  if(!source||source.ranges.length!==2)throw new RangeError('请选择有参数式的曲线');
  const [{n,transport}]=flowCharts(g,kernel,mode);
  const p=new FlowTape(),xyz=parameter(p,curve,source,p.locals(1),kernel,mode);
  if(n===2&&xyz[2]!==p.zero)throw new RangeError('二维参数曲线的第三分量须为零');
  const path=p.program(xyz.slice(0,n),1,1,mode);
  const t=new FlowTape(),w=t.locals(n),time=t.locals(1,n);
  const x=t.inline(path,time),v=x.map(a=>t.partial(a,n));
  const rate=t.inline(transport,[...x,...v,...w]).slice(-n);
  const program=t.program(rate,1,1,mode,[...x,...v,...w,...time]);
  return {program,path,range:[source.ranges[0],source.ranges[1]]};
}
