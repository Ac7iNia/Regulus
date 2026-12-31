import type {ConstructionDefinition as Definition,ConstructionResult,GeometryValue,KernelPort,MetricValue,NumericMode,TensorValue,ToolSpecification} from '@projective3d/contracts';
import {assertSameTangentSpace,chartTransitionAt,contractTensor,lowerIndex,metricAngle,metricLength,
  inverseDiagnostics,numericCertificate,numericParameter,raiseIndex,reduceLattice,validatedInverse,sectionalCurvature,tensorProduct,transformChart,type DD,type ExtensionTool} from '@projective3d/library';
import {jetHasRoundedInput} from '../dg-curve-jet.ts';
import {scalarOf,numberOf} from '../quantities.ts';
import {flowTool,intrinsicInputs} from './catalog.ts';
import {chartProgram} from './program.ts';
import {evaluateMetric,inducedChart} from './metric-jet.ts';
import {tissot} from './tissot.ts';

import {constant,vector,position} from './arguments.ts';
import {calculateFlow} from './flow-commands.ts';
import {exactCutCarrier,exactCover,makeFlatTorus,makePlane,makeSphereAtlas,sphereAtlasRadius} from './analytic-cut.ts';
// A short round-trip decimal is insufficient when parsed as a DD literal.
function decimal(x:number){
  const [base,exp]=Math.abs(x).toExponential(39).split('e');
  const digits=base.replace('.',''),p=Number(exp)+1;
  return '('+(x<0?'-':'')+(p<=0?'0.'+'0'.repeat(-p)+digits:p>=digits.length?digits.padEnd(p,'0'):digits.slice(0,p)+'.'+digits.slice(p))+')';
}
function bind(d:Definition,refs:readonly GeometryValue[]){
  return (d.parameters.expressions??d.parameters.scalars??[]).map(s=>s.replace(/@(\d+)/g,(_,index)=>{
    const v=scalarOf(refs[+index]);
    if(v.dimension!==0)throw new RangeError('图坐标参数需要无量纲实标量');
    if(v.exact)return '('+v.exact+')';
    if(v.piFactor)return '(pi*('+v.piFactor+'))';
    if(v.numericPair)return '('+decimal(v.numericPair.hi)+'+'+decimal(v.numericPair.lo)+')';
    const [base,exp]=String(numberOf(v)).split('e');
    if(!exp)return '('+base+')';
    const digits=base.replace('-','').replace('.',''),p=Number(exp)+1;
    return '('+(base.startsWith('-')?'-':'')+(p<=0?'0.'+'0'.repeat(-p)+digits:p>=digits.length?digits.padEnd(p,'0'):digits.slice(0,p)+'.'+digits.slice(p))+')';
  }));
}
function bounds(values:readonly string[],mode:NumericMode){
  if(!values.length)return;
  const domain=values.map(s=>constant(s,mode).hi);
  if(!domain.every((x,i)=>Number.isFinite(x)&&(i%2===0||x>domain[i-1])))throw new RangeError('坐标图上下界无效');
  return domain;
}
function makeMetric(d:Definition,objects:readonly GeometryValue[],s:string[],kernel:KernelPort,refs:readonly GeometryValue[]):MetricValue{
  const id=d.tool.name,p=d.parameters,n=p.metricDimension??2,chartId=p.metricChartName??'(u,v)',mode=p.precisionMode??'f64';
  const base={source:'custom',dimension:n,signature:p.metricSignature??'riemannian',mode,chartId,charts:[chartId]} as const;
  if(id.startsWith('ChartTransition')){
    const g=objects[0].metric!;
    if(g.dimension!==n)throw new RangeError('坐标图维度不符');
    const charts=g.charts??[g.chartId],from=charts.at(-1)!,to='图'+(charts.length+1);
    const forward=s.slice(0,n),inverse=s.slice(n,2*n),tail=s.slice(2*n);
    const quality=tail.length%2?tail.pop():undefined;
    chartProgram(forward,n,2,g.mode);chartProgram(inverse,n,1,g.mode);
    if(quality)chartProgram([quality],n,1,g.mode);
    return {...g,baseId:g.baseId??d.inputs[0],charts:[...charts,to],transitions:[...g.transitions??[],
      {from,to,fromKey:g.transitions?.find(c=>c.to===from)?.toKey,toKey:d.id,forward,inverse,quality,bounds:bounds(tail,g.mode)}]};
  }
  if(id==='SphereAtlas'){
    const r=constant(s[0],mode);
    if(!(r.hi>0))throw new RangeError('球半径须为正');
    return makeSphereAtlas(base,s[0],refs,kernel);
  }
  if(id.startsWith('FlatTorus'))return makeFlatTorus(base,objects,s,refs,kernel);
  const carrier=objects[0],info=carrier?{carrier,carrierId:d.inputs[0]}:{};
  if(id.startsWith('InducedMetric')){
    const chartId=inducedChart(carrier,kernel,mode);
    if(chartId)return {...base,...info,source:'induced',chartId,charts:[chartId]};
    return {...base,...info,source:'induced'};
  }
  if(carrier&&!numericParameter(carrier,kernel))throw new RangeError('自定义曲面度量需要参数曲面');
  const size=n*(n+1)/2,expressions=s.slice(0,size);
  chartProgram(expressions,n,2,mode);
  return makePlane({...base,...info,expressions,bounds:bounds(s.slice(size),mode)},refs);
}

function calculate(tool:ExtensionTool,d:Definition,inputs:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  const args=inputs.slice(0,tool.inputs.length),s=bind(d,inputs.slice(tool.inputs.length)),name=tool.command;
  const rounded=inputs.some(v=>v.scalar&&!v.scalar.exact&&!v.scalar.piFactor&&!v.scalar.numericPair);
  if(flowTool(tool.id))return calculateFlow(tool,d,args,s,kernel,rounded);
  if(tool.kind==='metric'){
    const metric=makeMetric(d,args,s,kernel,inputs.slice(args.length));
    const {carrier}=metric;
    const limited=rounded||!!carrier&&!!(carrier.previewBall||carrier.previewQuadric||jetHasRoundedInput(carrier));
    // A symbolic carrier or lattice defines the metric exactly. Pointwise jets
    // and integrations still issue their own numerical certificates.
    const exact=!limited&&inputs.every(v=>!v.approximate&&(!v.precision||v.precision.tier==='exact'))&&
      (exactCover(metric)||!!sphereAtlasRadius(metric)||!!exactCutCarrier(metric,kernel));
    const precision=exact?{tier:'exact' as const,mode:metric.mode,residual:0,errorBound:0,certified:true}:
      numericCertificate(limited?'f64':metric.mode,0,limited?Number.EPSILON:0);
    return {status:'valid',value:{kind:'metric',metric,points:[],approximate:!exact,precision},display:[],sampledMap:tissot(metric,kernel)};
  }
  const a=args[0],b=args[1],t=a.tensor,g=a.metric??b?.metric;
  const mode=t?.mode??g!.mode;
  const numericCarrier=g?.carrier?.previewBall||g?.carrier?.previewQuadric;
  const index=(i:number)=>{
    const x=constant(s[i],mode);
    if(!Number.isSafeInteger(x.hi)||x.lo)throw new RangeError('指标须为整数');
    return x.hi;
  };
  let residual=0,condition=1;
  function result(tensor:TensorValue|undefined,scalar?:DD):ConstructionResult{
    const unit=mode==='dd'&&!numericCarrier?2**-105:Number.EPSILON;
    // The evaluator adds each original input bound once. Supply only the
    // extra amplification from the implicit chart here.
    const extra=numericCarrier?(condition-1)*inputs.reduce((s,v)=>s+(v.precision?.errorBound??0),0):0;
    const precision=numericCertificate(rounded||numericCarrier?'f64':mode,residual,residual+unit*32*condition+extra+(rounded?Number.EPSILON:0));
    if(!precision.certified)throw new RangeError('此处度量的条件数或残差超出精度预算');
    const base={points:[],approximate:true,precision};
    const value:GeometryValue=tensor?{...base,kind:'tensor',tensor}:{...base,kind:'scalar',scalar:{approximation:scalar!.hi,numericPair:scalar,dimension:0}};
    return {status:'valid',display:[],value};
  }
  if(name==='TensorProduct')return result(tensorProduct(t!,b.tensor!));
  if(name==='Contract')return result(contractTensor(t!,index(0),index(1)));
  if(!g)throw new RangeError('缺少度量');
  const metricId=g.baseId??d.inputs[t?1:0];
  if(t&&t.metricId!==metricId)throw new RangeError('张量与度量不匹配');
  type Transition=NonNullable<MetricValue['transitions']>[number];
  const change=({forward,inverse,quality,...info}:Transition,mode=g.mode)=>({...info,
    forward:chartProgram(forward,g.dimension,2,mode),inverse:chartProgram(inverse,g.dimension,1,mode),
    quality:quality?chartProgram([quality],g.dimension,1,mode):undefined});
  if(name==='TransformChart'){
    const transition=g.transitions?.findLast(c=>c.from===t!.chartId&&c.fromKey===t!.chartKey);
    if(!transition)throw new RangeError('没有从该坐标图出发的过渡映射');
    const map=change(transition);
    const check=chartTransitionAt(map,t!.point);
    residual=check.residual;
    if(mode==='f64'){
      const reference=chartTransitionAt(change(transition,'dd'),t!.point);
      for(const k of ['point','jacobian','inverse','hessian'] as const)
        check[k].forEach((x,i)=>{
          const y=reference[k][i].hi;
          residual=Math.max(residual,Math.abs(x.hi-y)/Math.max(1,Math.abs(y)));
        });
    }
    const returning=transition.to===g.chartId&&t!.chartOrigin;
    if(returning)check.point.forEach((x,i)=>{
      residual=Math.max(residual,Math.abs(x.hi-returning[i].hi)/Math.max(1,Math.abs(x.hi)));
    });
    return result({...transformChart(t!,map),...returning&&{point:returning},chartKey:transition.toKey,
      chartOrigin:transition.to===g.chartId?undefined:t!.chartOrigin??t!.point});
  }
  const anchor=t??b.tensor;
  const point=anchor?.point??(g.lattice?reduceLattice(g.lattice,position(b,g,kernel)):position(b,g,kernel));
  const origin=anchor?.chartOrigin??point;
  const e=evaluateMetric(g,origin,kernel);
  residual=e.residual;condition=e.condition;
  // Inverse residuals cannot detect cancellation in the defining expressions.
  // Cross-check pointwise values, never the display samples.
  if(mode==='f64'&&g.source==='custom'){
    const reference=evaluateMetric({...g,mode:'dd'},origin,kernel);
    for(const k of ['g','christoffel','riemann','ricci'] as const)
      e[k].forEach((x,i)=>{
        const y=reference[k][i].hi;
        residual=Math.max(residual,Math.abs(x.hi-y)/Math.max(1,Math.abs(y)));
      });
    residual=Math.max(residual,Math.abs(e.scalar.hi-reference.scalar.hi)/Math.max(1,Math.abs(reference.scalar.hi)));
  }
  const value=(rank:TensorValue['rank'],components:readonly DD[],tensorKind:TensorValue['tensorKind']='tensor'):TensorValue=>
    ({mode,metricId,chartId:e.chartId,point:origin,...g.lattice&&{periodic:true},dimension:g.dimension,rank,components,tensorKind});
  let metric=value([0,2],e.g),curvature=value([0,4],e.riemann),inverse=e.inverse;
  if(anchor?.chartOrigin){
    // Chart labels may coincide. Rebuild the path by transition identity.
    const path:Transition[]=[];
    let id=anchor.chartId,key=anchor.chartKey;
    while(id!==g.chartId||key){
      const step=g.transitions?.find(c=>c.to===id&&c.toKey===key);
      if(!step||path.length>=g.transitions!.length)throw new RangeError('度量图册不含该坐标图');
      path.push(step);id=step.from;key=step.fromKey;
    }
    for(const step of path.reverse()){
      const map=change(step);
      metric=transformChart(metric,map);
      if(name==='SectionalCurvature')curvature=transformChart(curvature,map);
    }
    metric={...metric,chartKey:anchor.chartKey};
    inverse=validatedInverse(metric.components,g.dimension,g.signature);
    const diagnostics=inverseDiagnostics(metric.components,inverse,g.dimension);
    condition=Math.max(condition,diagnostics.condition);
    residual=Math.max(residual,diagnostics.residual);
  }
  if(anchor)assertSameTangentSpace(anchor,metric);
  switch(name){
    case 'MetricTensor':return result(metric);
    case 'Christoffel':return result(value([1,2],e.christoffel,'connection'));
    case 'RiemannTensor':return result(value([0,4],e.riemann));
    case 'RicciTensor':return result(value([0,2],e.ricci));
    case 'ScalarCurvature':return result(undefined,e.scalar);
    case 'Tensor':{
      const rank=d.parameters.tensorRank!;
      if(g.dimension**(rank[0]+rank[1])!==s.length)throw new RangeError('分量数与张量的维数和阶数不匹配');
      return result(value(rank,s.map(x=>constant(x,mode))));
    }
    case 'RaiseIndex':return result(raiseIndex(t!,index(0),inverse));
    case 'LowerIndex':return result(lowerIndex(t!,index(0),metric.components));
    default:{
      if(name!=='SectionalCurvature'&&g.signature!=='riemannian')throw new RangeError('长度和夹角需要黎曼度量');
      const [x,y]=args.slice(b.tensor?1:2).map(v=>{
        if(!v.tensor)return vector(v,g.dimension,mode);
        assertSameTangentSpace(v.tensor,metric);
        if(v.tensor.rank[0]!==1||v.tensor.rank[1]!==0)throw new RangeError('请选择切向量');
        return v.tensor.components;
      });
      return result(undefined,name==='MetricAngle'?metricAngle(metric.components,x,y):name==='MetricLength'?
        metricLength(metric.components,x):sectionalCurvature({...e,g:metric.components,riemann:curvature.components},x,y));
    }
  }
}
export function intrinsicSpec(tool:ExtensionTool):ToolSpecification{
  return {reference:{package:tool.library.package,version:tool.library.version,name:tool.id},
    inputs:tool.inputs,output:tool.kind,acceptsNumeric:true,acceptsPreview:true,guarantee:'dynamic-expression',
    domain:tool.description,degeneracy:'逐点检查实性, 坐标图和度量非退化性',expressionInputs:intrinsicInputs,
    evaluate(d,values,kernel){
      try{return calculate(tool,d,values,kernel);}
      catch(error){
        const reason=error instanceof Error?error.message:String((error as {reason?:string})?.reason??'无法计算此度量');
        return {status:error instanceof RangeError?'invalid':'unsupported',reason};
      }
    }};
}
