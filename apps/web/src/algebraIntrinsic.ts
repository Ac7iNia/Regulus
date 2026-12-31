import type {MetricValue,NumericPair,TensorValue,NumericCertificate} from '@projective3d/contracts';
import {assertSameTangentSpace,contractTensor,lowerIndex,metricAngle,metricLength,raiseIndex,tensorProduct,
  validatedInverse,inverseDiagnostics,numericCertificate,propagateCertificate} from '@projective3d/library';
import {normalizeExpression,type AlgebraValue} from '@projective3d/basic/algebra';
import type {FormulaRow} from './algebraDocument.ts';
import type {Drawing} from './algebraGeometry.ts';
import {matrixLatex} from './algebraMatrix.ts';

// A real chart is independent of the worksheet's exact coefficient field.
// Never create a scalar or matrix with decimal text in its exact entries.
type Intrinsic=AlgebraValue&{
  family:'intrinsic';approximate:true;detail:string;precision?:NumericCertificate;
  tensor?:TensorValue;metric?:MetricValue;metricSignature?:MetricValue['signature'];
  drawingName?:string;drawingId?:string;
};
export function isIntrinsic(v?:AlgebraValue):v is Intrinsic{return v?.family==='intrinsic';}
const numeric={family:'intrinsic',approximate:true} as const;
function decimal({hi,lo}:NumericPair){
  if(!Number.isFinite(hi+lo))throw new Error('张量分量超出有限范围');
  return String(hi+lo);
}
function location(t:TensorValue){
  return t.chartId+' ('+t.point.map(decimal).join(', ')+')';
}
function certified(value:Intrinsic,precision:NumericCertificate):Intrinsic{
  const label=precision.errorKind==='estimate'?'误差估计':'误差界';
  const detail=value.detail+' · '+precision.mode+' · 残差 '+precision.residual+' · '+label+' '+precision.errorBound;
  return {...value,precision,detail};
}
function component(x:NumericPair,detail:string):Intrinsic{
  return {...numeric,kind:'numericComponent',component:x,detail,display:'≈ '+decimal(x)};
}
function tensorValue(t:TensorValue):Intrinsic{
  const [p,q]=t.rank,n=t.dimension,order=p+q;
  if(t.components.length!==n**order||t.components.some(x=>!Number.isFinite(x.hi+x.lo)))
    throw new Error('张量分量无效');
  const detail=location(t);
  const kind=t.tensorKind==='connection'?'connection':'geometricTensor';
  const display=!order?'≈ '+decimal(t.components[0]):order===1?'≈ ('+t.components.map(decimal).join(',')+')':
    '≈ '+(kind==='connection'?'Γ':'T')+'('+p+','+q+')';
  return {...numeric,kind,display,detail,tensor:t};
}
function matrix(t:TensorValue,detail:string):Intrinsic{
  if(t.rank[0]+t.rank[1]!==2)throw new Error('请选择二阶张量');
  const n=t.dimension;
  const rows=Array.from({length:n},(_,i)=>t.components.slice(i*n,i*n+n).map(decimal));
  const latex='\\approx '+matrixLatex(rows.map(r=>r.join('&')).join('\\\\'),n);
  return {...numeric,kind:'numericMatrix',display:'≈ [['+rows.map(r=>r.join(',')).join('],[')+']]',latex,detail,tensor:t};
}

// Unrelated drawing edits must not rebuild large tensor products. Compare
// the immutable geometry and definition, including any metric signature.
export function sameIntrinsicSource(row:FormulaRow,before?:Drawing,after?:Drawing){
  const id=row.bindings?.__metric??row.bindings?.__tensor;
  if(!id||row.fixed||!before||!after)return false;
  const prior=before.results.get(id),next=after.results.get(id);
  if(prior?.status!=='valid'||next?.status!=='valid'||prior.value!==next.value)return false;
  const source=before.definitions.find(d=>d.id===id);
  if(!source||source!==after.definitions.find(d=>d.id===id))return false;
  const metric=next.value.tensor?.metricId;
  if(metric&&(source.tool.name==='MetricTensor'||source.tool.name==='TransformChart')){
    const old=before.results.get(metric),current=after.results.get(metric);
    return old?.status==='valid'&&current?.status==='valid'&&old.value===current.value;
  }
  return true;
}

// Only an explicit source command can resolve a drawing label. Replay uses
// its original ID even after a rename or an unrelated object takes the name.
export function intrinsicSource(input:string,drawing?:Drawing,saved?:FormulaRow){
  if(input.length>16384||!/(?:Metric|Tensor)Value/.test(input))return;
  const call=/^(?:([a-zA-ZΑ-Ωα-ωϕϵϑϱ][a-zA-ZΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*)\s*:=\s*)?(MetricValue|TensorValue)\s*\(\s*([^,()]+?)\s*\)\s*=?$/u.exec(normalizeExpression(input));
  if(!call)return;
  const [,name,operation,label]=call;
  const kind=operation==='MetricValue'?'metric':'tensor',key='__'+kind;
  const d=drawing?.definitions.find(item=>item.kind===kind&&!item.internal&&
    (saved?item.id===saved.bindings?.[key]:item.name===label));
  if(!d)return {name,error:'请重新选择绘图'+(kind==='tensor'?'张量':'度量')};
  if(drawing?.pending)return {name,error:'等待几何更新'};
  const result=drawing?.results.get(d.id);
  if(result?.status!=='valid')return {name,error:d.name+' 暂不可用'};
  const {metric,tensor,precision}=result.value;
  const source={drawingId:d.id,drawingName:d.name};
  try{
    let value:Intrinsic;
    if(precision&&(precision.tier==='preview-only'||!precision.certified||
      ![precision.errorBound,precision.residual].every(x=>x>=0&&Number.isFinite(x))))throw new Error('几何输入未经认证');
    if(kind==='metric'&&metric){
      const {dimension,chartId,mode}=metric;
      value={...numeric,...source,kind:'metric',metric,precision,display:'g('+ (dimension===2?'u,v':'u,v,w')+')',
        detail:chartId+' · '+(metric.source==='custom'?'自定义度量':'诱导度量')+' · '+(precision?.mode??mode)};
    }else if(kind==='tensor'&&tensor&&precision){
      const data=tensorValue(tensor);
      const signature=drawing?.results.get(tensor.metricId);
      // A change of chart preserves the metric. Other (0,2) tensors, even
      // symmetric ones, are not automatically entitled to raise indices.
      let sourceDef=d;
      if(d.tool.name==='TransformChart'){
        const definitions=new Map(drawing!.definitions.map(item=>[item.id,item]));
        for(let i=0;sourceDef.tool.name==='TransformChart'&&i<definitions.size;i++){
          const parent=definitions.get(sourceDef.inputs[0]);
          if(!parent)break;
          sourceDef=parent;
        }
      }
      const metricSignature=sourceDef.tool.name==='MetricTensor'&&signature?.status==='valid'?signature.value.metric?.signature:undefined;
      value=certified({...data,...source,metricSignature},precision);
    }else throw new Error('缺少度量或已认证的张量');
    return {name,value,bindings:{[key]:d.id},operation};
  }catch(error){
    return {name,error:error instanceof Error?error.message:'几何输入无效'};
  }
}

// Dispatch only when the leading operand is a chart value. In particular,
// TensorProduct on vector spaces and abstract tensors keeps its own rules.
export function intrinsicFormula(input:string,resolve:(name:string)=>AlgebraValue|undefined){
  if(input.length>16384||!/TensorProduct|TensorMatrix|Component|Contract|RaiseIndex|LowerIndex|MetricLength|MetricAngle|⊗|\\otimes/.test(input))return;
  const text=normalizeExpression(input).replace(/^(?:([\p{L}\d_]+\s*:=\s*))?([\p{L}\d_]+)\s*(?:⊗|\\otimes\s+)\s*([\p{L}\d_]+)\s*=?$/u,'$1TensorProduct($2,$3)');
  const call=/^(?:([a-zA-ZΑ-Ωα-ωϕϵϑϱ][a-zA-ZΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*)\s*:=\s*)?(TensorProduct|TensorMatrix|Component|Contract|RaiseIndex|LowerIndex|MetricLength|MetricAngle)\s*\(([^()]*)\)\s*=?$/u.exec(text);
  if(!call)return;
  const [,name,operation,body]=call;
  const [first,...args]=body.split(',').map(s=>s.trim());
  const a=resolve(first);
  if(!isIntrinsic(a))return;
  function index(s:string){
    if(!/^[1-9]\d*$/.test(s)||!Number.isSafeInteger(Number(s)))throw new Error('指标须为从 1 开始的整数');
    return Number(s);
  }
  try{
    const t=a.tensor;
    if(!t||a.kind==='numericMatrix'&&operation!=='Component')throw new Error('请选择绘图张量');
    const [i,j]=args;
    const certificates=[a.precision];
    let residual=0,condition=1;
    function checkMetric(g:TensorValue,signature:MetricValue['signature']){
      const inverse=validatedInverse(g.components,g.dimension,signature);
      ({residual,condition}=inverseDiagnostics(g.components,inverse,g.dimension));
      return inverse;
    }
    function operand(key:string){
      const value=resolve(key);
      if(isIntrinsic(value))certificates.push(value.precision);
      return value;
    }
    let value:Intrinsic;
    if(operation==='Component'){
      if(args.length!==t.rank[0]+t.rank[1])throw new Error('指标数与张量阶数不符');
      let at=0;
      for(const token of args){
        const k=index(token);
        if(k>t.dimension)throw new Error('指标超出坐标图维数');
        at=at*t.dimension+k-1;
      }
      value=component(t.components[at],location(t));
    }else if(operation==='TensorMatrix'&&!args.length){
      value=matrix(t,location(t));
    }else if(operation==='TensorProduct'&&args.length===1){
      const b=operand(i);
      if(!isIntrinsic(b)||!b.tensor||b.kind==='numericMatrix')throw new Error('请选择同一点的张量');
      value=tensorValue(tensorProduct(t,b.tensor));
    }else if(operation==='Contract'&&args.length===2){
      value=tensorValue(contractTensor(t,index(i),index(j)));
    }else if((operation==='RaiseIndex'||operation==='LowerIndex')&&args.length===2){
      const [metric,slot]=/^\d+$/.test(i)?[j,i]:[i,j];
      const b=operand(metric);
      if(!isIntrinsic(b)||!b.tensor||!b.metricSignature)throw new Error('请选择同一点的度量张量');
      const g=b.tensor;
      assertSameTangentSpace(t,g);
      const inverse=checkMetric(g,b.metricSignature);
      value=tensorValue(operation==='RaiseIndex'?
        raiseIndex(t,index(slot),inverse):
        lowerIndex(t,index(slot),g.components));
    }else if(operation==='MetricLength'&&args.length===1||operation==='MetricAngle'&&args.length===2){
      if(a.metricSignature!=='riemannian')throw new Error('请选择正定度量张量');
      checkMetric(t,a.metricSignature);
      const vector=(name:string)=>{
        const v=operand(name);
        if(!isIntrinsic(v)||!v.tensor||v.tensor.rank[0]!==1||v.tensor.rank[1]!==0)throw new Error('请选择切向量');
        assertSameTangentSpace(t,v.tensor);
        return v.tensor.components;
      };
      const x=operation==='MetricLength'?metricLength(t.components,vector(i)):metricAngle(t.components,vector(i),vector(j));
      value=component(x,location(t));
    }else throw new Error('张量运算参数数量不符');
    const cost=operation==='Component'||operation==='TensorMatrix'?0:32;
    const local=numericCertificate(t.mode,residual,residual+cost*(t.mode==='dd'?2**-105:Number.EPSILON)*condition);
    const precision=propagateCertificate(certificates,local);
    if(!precision.certified)throw new Error('误差累计超出当前数值精度');
    return {name,operation,value:certified(value,precision),recognized:text};
  }catch(error){
    return {name,error:error instanceof Error?error.message:'张量运算失败'};
  }
}
