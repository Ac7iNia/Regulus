import type {ConstructionDefinition,GeometryValue,KernelPort,ScalarValue,ViewOptions} from '@projective3d/contracts';
import {checkedConstruction,featureKey,featureName,geometryRequest} from '@projective3d/library';
import {numericalFeature} from './numeric-members.ts';
import {projectiveCoordinates} from './numeric-projective.ts';
import {DomainError,scalarOf} from './quantities.ts';

const slots=/(@(?:0|[1-9]\d*)\.|#)([a-zA-Z_0-9]+)|@(?:0|[1-9]\d*)/g;
export const hasFrameSlots=(s:string)=>/#|@\d+\./.test(s);
export const baryWeights=(name:string)=>/^Bary(Point|Plane|Line|Quadric)(Points)?$/.test(name);

export function readableSlots(d:ConstructionDefinition,definitions:readonly ConstructionDefinition[],count:number,notation?:ViewOptions['frameNotation'],aliases?:ReadonlyMap<string,string>){
  const names=new Map(definitions.map(v=>[v.id,v.internal?
    v.programLocal?'脚本中间量':v.kind==='scalar'&&v.parameters.literal?'('+v.parameters.literal[0]+')':'已冻结常量':v.name]));
  const taken=new Set(names.values());
  return d.parameters.expressions?.map(source=>source.replace(/\bv([xyz])\(@/g,'$1(@').replace(slots,(token,_,key)=>{
    if(!key){
      const slot=count+Number(token.slice(1)),id=d.inputs[slot],alias=aliases?.get(id);
      const member=d.parameters.inputMembers?.[slot];
      if(member)return (names.get(id)??'?')+'.'+member;
      if(alias&&/^A[₁-₄]$/.test(alias))return 'A_'+('₁₂₃₄'.indexOf(alias[1])+1);
      return names.get(id)??'?';
    }
    const name=featureName(key,notation);
    return taken.has(name)?featureName(key,notation==='numbers'?'letters':'numbers'):name;
  }));
}

// @n references an ordinary argument, @n.key reads a feature at that frame.
// #key uses the geometric anchor of a Bary... tool (one frame or four points).
// Only the compact, ordinary scalar slots below reach the expression evaluator.
type Slot={index:number;key?:string};
export function framePlan(tool:string,raw:readonly string[]){
  const values:Slot[]=[],indices=new Map<string,number>();
  const expressions=raw.map(s=>s.replace(slots,(token,prefix,key)=>{
    if(key&&featureKey(key)!==key)throw new Error('四面体符号无效');
    const own=prefix==='#';
    if(own&&!tool.startsWith('Bary'))throw new Error('缺少四面体标架');
    const index=own?-1:Number((prefix??token).slice(1,key?-1:undefined));
    let i=indices.get(token);
    if(i===undefined){
      if(index>=64||values.length>=64)throw new Error('公式引用过多');
      i=values.length;
      indices.set(token,i);values.push({index,key});
    }
    return '@'+i;
  }));
  return {values,expressions};
}

const cache=new WeakMap<GeometryValue,Map<string,GeometryValue>>();
function readFeature(kernel:KernelPort,frame:GeometryValue,key:string):GeometryValue{
  let saved=cache.get(frame);
  if(!saved){saved=new Map();cache.set(frame,saved);}
  const old=saved.get(key);
  if(old)return old;
  if(frame.kind!=='tetrahedron'||frame.points.length!==4)throw new DomainError('标架需要四点');
  const angle=/^(theta|alpha)_/.test(key);
  const symbol=angle?key.replace(/^[^_]+/,'c'):key;
  const indices=symbol.split('_')[1];
  if(indices&&new Set(indices).size!==indices.length)throw new DomainError('特征量的顶点须互异');
  const response=kernel.evaluate(geometryRequest('Measure',[frame],[symbol]));
  if(response.status!=='exact'){
    if(response.status==='unsupported')throw new Error('特征量超出当前精确数域');
    if(key==='k_op')throw new DomainError('k 需要三组对棱乘积相等');
    throw new DomainError('无法计算 '+key+', 请检查顶点和标架');
  }
  const exact=scalarOf(response.value as GeometryValue);
  let scalar=exact;
  if(angle){
    // Use atan2 rather than acos on a cosine rounded to +/-1. Keep the
    // cosine for exact trigonometry, including a pole at a right angle.
    const sine2=kernel.evaluate({protocolVersion:1,op:'real',source:'1-('+exact.exact+')^2'});
    const s=sine2.status==='exact'?(sine2.value as ScalarValue).approximation:null;
    if(s===null||s<=0||exact.approximation===null)throw new Error('角度超出可用数值精度');
    scalar={dimension:0,angleCosine:exact,approximation:Math.atan2(Math.sqrt(s),exact.approximation),...(exact.exact==='0'?{piFactor:'1/2'}:{})};
  }
  const value:GeometryValue={kind:'scalar',points:[],scalar,approximate:!scalar.exact};
  saved.set(key,value);return value;
}
export function resolveFrameSlots(kernel:KernelPort,tool:string,raw:readonly string[],objects:readonly GeometryValue[],refs:readonly GeometryValue[]){
  const plan=framePlan(tool,raw);
  const anchor=objects.length===1?objects[0]:{kind:'tetrahedron' as const,points:objects.map(o=>o.coordinates!)};
  return {expressions:plan.expressions,refs:plan.values.map(({index,key})=>{
    if(!key)return refs[index];
    const owners=index===-1?objects:[refs[index]];
    if(projectiveCoordinates(tool)&&owners.some(v=>v.approximate)){
      const r=checkedConstruction(numericalFeature(owners,kernel,key),owners);
      if(r.status!=='valid')throw new Error(r.reason);
      return r.value;
    }
    return readFeature(kernel,index===-1?anchor:refs[index],key);
  })};
}
