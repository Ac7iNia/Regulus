import type {ConstructionDefinition,ObjectKind} from '@projective3d/contracts';
import {DependencyGraph} from '@projective3d/graph';
import {compatibleKind,sameLibrary,type ConstructionRegistry} from '@projective3d/library';
import {libraries} from './toolkit.ts';

export function inputCaption(d:ConstructionDefinition){
  if(!d.internal)return d.name;
  if(d.programLocal)return '脚本中间量';
  const {coordinates,literal,scalars}=d.parameters;
  const summary=(coordinates??literal??scalars)?.join(', ');
  return '已冻结常量'+(summary?' ('+(summary.length>55?summary.slice(0,52)+'...':summary)+')':'');
}
export type RewireRequest={source:ConstructionDefinition;slot:number;target:string};
type Inputs={kinds:readonly ObjectKind[]}|{reason:string};

// Only fixed positional dependencies of an imported built-in tool are
// editable. In particular an expression's ID table is not an argument list.
export function rewireInputs(source:ConstructionDefinition,registry:ConstructionRegistry,slots=false):Inputs{
  const p=source.parameters;
  if(slots&&source.inputs.length){
    const spec=registry.resolve(source.tool);
    if(spec&&spec.output===source.kind){
      const kinds=[...spec.inputs,...(spec.expressionInputs?.(source)??[])];
      if(kinds.length===source.inputs.length)return {kinds};
    }
  }
  if(source.tool.package.startsWith('projective3d.personal.'))return {reason:'个人工具的输入只读'};
  if(p.literal||p.coordinates||p.shape)return {reason:'独立对象的输入只读'};
  if(p.expressions||p.tick!==undefined)return {reason:'公式引用只读'};
  if(p.indices)return {reason:'组合对象的子项只读'};
  if(!source.inputs.length)return {reason:'没有可改接的输入'};
  const tool=registry.resolve(source.tool);
  if(!tool||!libraries.some(lib=>sameLibrary(source.tool,lib)))return {reason:'工具不可用, 输入只读'};
  if(tool.output!==source.kind||source.inputs.length!==tool.inputs.length)return {reason:'非固定输入只读'};
  // Explicit branch numbers, catalogue numbers and fixed rational weights
  // can travel with the definition. Never infer a reference from scalar text.
  if(p.scalars?.some(s=>!/^[-+]?(?:\d+|\d*\.\d+)(?:\/[1-9]\d*)?$/.test(s.trim())))
    return {reason:'含公式的构造只读'};
  return {kinds:tool.inputs};
}

export function inputCandidates(definitions:readonly ConstructionDefinition[],source:ConstructionDefinition,
  kind:ObjectKind,slot:number){
  const blocked=new DependencyGraph(definitions).affected([source.id]);
  return definitions.filter(d=>!d.internal&&d.id!==source.inputs[slot]&&!blocked.has(d.id)&&compatibleKind(d.kind,kind));
}

export function rewireDefinition(definitions:readonly ConstructionDefinition[],registry:ConstructionRegistry,
  {source,slot,target}:RewireRequest):ConstructionDefinition{
  if(definitions.find(d=>d.id===source.id)!==source)throw new Error('构造已变化, 请重新选择输入');
  const policy=rewireInputs(source,registry,definitions.some(d=>d.internal&&d.id===source.inputs[slot]));
  if('reason' in policy)throw new Error(policy.reason);
  if(!Number.isInteger(slot)||slot<0||slot>=policy.kinds.length)throw new Error('输入位置无效');
  if(source.inputs[slot]===target)throw new Error('请选择不同的输入');
  if(!compatibleKind(definitions.find(d=>!d.internal&&d.id===target)?.kind,policy.kinds[slot]))throw new Error('输入对象不存在或类型不匹配');
  if(new DependencyGraph(definitions).affected([source.id]).has(target))throw new Error('改接会产生循环依赖');
  const members=source.parameters.inputMembers?.map((s,i)=>i===slot?null:s);
  return {...source,inputs:source.inputs.map((id,i)=>i===slot?target:id),
    parameters:members?{...source.parameters,inputMembers:members.some(Boolean)?members:undefined}:source.parameters};
}
