import type {ConstructionDefinition,ConstructionResult,ObjectKind,SphereFamilyData} from '@projective3d/contracts';
import {kindNames,orderedInputs,type ToolDescriptor} from '@projective3d/basic';
import {dimension,lieRow} from '@projective3d/basic/lie';
import {compatibleKind} from '@projective3d/library';
import {toolCandidates} from './toolkit.ts';

const carriers='点 / 球 / 平面 / 定向球';
const normals='球 / 平面 / 定向球';
const signatures:Readonly<Record<string,string>>={
  OrientedSphere:'[球心], [有向半径] 或 [球 / 平面]',
  FlipSphere:'[球 / 平面 / 定向球 / 定向平面]',
  SphereSeries:'['+carriers+'] × 3 或 [直线 / 圆 / 非退化球列]',
  TangentSpheres:'['+carriers+'] × 1 至 5',
  OrthogonalSpheres:'['+normals+'] × 1 至 4',
  AngleComplex:'['+normals+'], [夹角 (rad)]',
  LieCenter:'[点 / 球 / 定向球]',
  AsSphere:'[定向球 / 定向平面 / 点球]',
  AsPlane:'[平面 / 定向平面]',
  SphereSpan:'[球族] × 2 或 [球族], ['+carriers+']',
  SphereMember:'[球族], [序号或参数]',
  PointCircle:'[直线 / 圆]',
  DoubleInversion:'[原像], [反演球或平面] × 2',
  DupinCyclide:'['+carriers+'] × 3 或 [球族]'
};
function sphereToolSignature(t:ToolDescriptor){
  if(signatures[t.id])return signatures[t.id];
  const slots=t.inputs.map(kind=>'['+(kind==='lieSphere'?carriers:kindNames[kind])+']');
  const inputs=slots.length>1&&slots.every(s=>s===slots[0])?[slots[0]+' × '+slots.length]:slots;
  return [...inputs,...(t.fields??[]).map(field=>'['+field+']')].join(', ');
}
const pickerText:Record<string,{label:string;description:string}>={
  PointCircle:{label:'点球列',description:'选择一条直线或圆, 取其上全部点球.'},
  FlipSphere:{label:'定向/反向',description:'选择普通球或平面赋予定向. 选择已有定向的球或平面反转方向.'},
  SphereSeries:{label:'线性球列',description:'选择三个球张成球列, 选择直线或圆作过它的球列, 或选择非退化球列作相应球列.'},
  AsSphere:{label:'提取',description:'从定向球, 定向平面或点球提取对应的普通球, 平面或点.'}
};
export function sphereToolEntry(t:ToolDescriptor){
  const {label,description}=pickerText[t.id]??t;
  return {id:t.id,label,description:description??'',signature:sphereToolSignature(t)};
}

// The same Lie object can change carrier when its dependencies move.
// Bind the output kind to the certified value at the time of picking.
export function spherePickerTarget(tool:string,input:ConstructionDefinition,result:ConstructionResult|undefined){
  if(tool==='SphereSeries'&&input.kind==='sphereFamily'){
    const f=result?.status==='valid'&&result.value.sphereFamily;
    if(!f||f.unions||f.basis.length!==3||f.signature[2])return {error:'请选择非退化球列'};
    return {id:'OppositeSphereSeries'};
  }
  if((tool!=='AsSphere'&&tool!=='FlipSphere')||input.kind!=='lieSphere')return;
  if(result?.status!=='valid')return {error:'请选择已求值的定向对象'};
  try{
    const [,,,w,,r]=lieRow(result.value);
    if(!w&&!r)return {error:'无穷远点球没有有限载体或方向'};
    if(tool==='FlipSphere')return r?{id:tool}:{error:'点球没有方向'};
    return {id:!w?'AsPlane':r?'AsSphere':'AsPoint'};
  }catch{return {error:'无法确定定向对象的载体'};}
}

export function variableSphereTool(id:string|null):id is 'TangentSpheres'|'OrthogonalSpheres'{
  return id==='TangentSpheres'||id==='OrthogonalSpheres';
}

export function sphereConstraintCandidate(tool:string,d:ConstructionDefinition,result?:ConstructionResult){
  if(d.internal||!compatibleKind(d.kind,'lieSphere')||!sphereSlotAllowed(tool,0,d.kind)||result?.status!=='valid')return false;
  const {approximate,precision,lieSphere}=result.value;
  // Point spheres (including the point at infinity) have no normal.
  if((tool==='OrthogonalSpheres'||tool==='AngleComplex')&&d.kind==='lieSphere'&&!lieSphere?.[5])return false;
  return precision?.tier!=='preview-only'&&(!approximate||precision?.tier==='certified-numeric'&&precision.certified);
}

// The common input kind also accepts point spheres. Mirrors and angular
// constraints require a normal. Leave actual Lie coordinates to evaluation.
export function sphereSlotAllowed(id:string,index:number,kind:ObjectKind){
  switch(id){
    case 'DoubleInversion':return index===0||kind!=='point';
    case 'AngleComplex':
    case 'FlipSphere':
    case 'OrthogonalSpheres':return kind!=='point';
    case 'LieCenter':return kind!=='plane';
    case 'AsSphere':return kind==='sphere'||kind==='lieSphere';
    case 'AsPlane':return kind==='plane'||kind==='lieSphere';
    default:return true;
  }
}

// Each partial solution also admits another constraint. Keep the current
// inputs editable until the user finishes or reaches the last overload.
export function pendingSphereMatch(id:string|null,inputs:readonly ConstructionDefinition[],confirm=false){
  if(!variableSphereTool(id)||!inputs.length)return;
  const choices=toolCandidates(id);
  if(confirm||choices.some(t=>t.inputs.length>inputs.length&&orderedInputs(t,inputs,true)))
    return choices.find(t=>orderedInputs(t,inputs));
}

export function sphereToolPrompt(meta:ToolDescriptor,inputs:readonly ConstructionDefinition[]){
  const n=inputs.length;
  let prompt:string;
  if(variableSphereTool(meta.id)&&n)prompt='已选 '+n+' 个对象, '+
    (toolCandidates(meta.id).some(t=>t.inputs.length>n)?'完成作图或继续选择':'可替换或移除后再创建');
  else if(meta.id==='OrthogonalSpheres'||meta.id==='AngleComplex')prompt='请选择球, 平面或定向球';
  else if(meta.id==='AsPlane')prompt='请选择平面或定向平面';
  else if(meta.id==='AsSphere')prompt='请选择定向球, 定向平面或点球';
  else if(meta.id==='FlipSphere')prompt='请选择球或平面定向, 或选择定向对象反向';
  else if(meta.id==='LieCenter')prompt='请选择有限球或点球';
  else if(meta.id==='PointCircle')return '点球列 | 请选择直线或圆';
  else if(meta.id==='OrientedSphere')prompt='请选择球心, 已有球或平面';
  else if(meta.id==='SphereSeries'&&!n)prompt='请选择三个球, 一条直线或圆, 或一个非退化球列';
  else if(meta.id==='DupinCyclide'&&!n)prompt='请选择三个球或一个球族';
  else if(meta.id==='SphereSpan')prompt=n&&inputs[0].kind!=='sphereFamily'?'请选择球族':'请选择球族或球';
  else if(meta.id==='DoubleInversion')prompt=!n?'请选择原像':n===1?'请选择第一反演球或平面':'请选择第二反演球或平面';
  else{
    const next=meta.inputs[n];
    const target=next==='lieSphere'?'点, 球, 平面或定向球':kindNames[next];
    prompt=(meta.inputs.length>1?n+'/'+meta.inputs.length+', ':'')+'请选择'+target;
  }
  return (pickerText[meta.id]?.label??meta.label)+' | '+prompt;
}

// A finite family uses a one-based index. A split section additionally
// needs a component number after its continuous parameters.
export type SphereMemberForm={id:string;finite:boolean;split:boolean};
export function sphereMemberForm(family:SphereFamilyData):SphereMemberForm|undefined{
  const d=dimension(family);
  if(d<0)return;
  const split=d>0&&family.signature[0]===1&&family.signature[1]===1;
  const count=Math.max(1,d+Number(split));
  return {id:count===1?'SphereMember':'SphereMember'+count,finite:d===0,split};
}

export function checkSphereMemberForm(form:SphereMemberForm,result:ConstructionResult|undefined){
  const next=result?.status==='valid'&&result.value.sphereFamily&&sphereMemberForm(result.value.sphereFamily);
  if(!next||form.id!==next.id||form.finite!==next.finite||form.split!==next.split)
    throw new Error('球族参数已改变, 请重新选择球族');
}
