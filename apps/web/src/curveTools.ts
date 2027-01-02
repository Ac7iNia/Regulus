import type {ConstructionDefinition as D, ConstructionResult} from '@projective3d/contracts';
import {type AlgebraicReport,buildDefinition,descriptor,orderedInputs,toolCandidates,type ToolDescriptor} from '@projective3d/basic';

const base='[椭圆四次曲线 / 二次曲面束]';
const at=base+', [曲线上点]';
const slots:Record<string,[string,string,string]>={
  CurveTangent:['Tangent','切线','[曲线 / 圆 / 二次曲面束], [点]'],
  CurveOsculatingPlane:['OsculatingPlane','密切平面','[曲线 / 圆 / 二次曲面束], [点]'],
  Secant:['TwistedSecant','割线','[扭三次曲线 / 椭圆四次曲线 / 二次曲面束], [外点]'],
  BitangentPlane:['QuarticBitangentPlaneCurve','双切平面',at],
  HyperosculatingPlane:['QuarticHyperosculatingPlaneCurve','超密切平面',base],
  PencilVertex:['QuarticPencilVertexCurve','奇异锥顶',base],
  CayleyOctad:['CayleyOctadPoints','Cayley 八点组','[点] × 7 / [二次曲面网] / '+base+', [点 / 二次曲面]'],
  TangentMember:['QuarticTangentMemberCurve','切线所属曲面',at],
  ResidualPoint:['QuarticResidualPointCurve','平面第四交点',base+', [曲线上点] × 3'],
  PrincipalQuadrilateral:['QuarticPrincipalQuadrilateralCurve','主弦四边形',base],
  QuadricPencil:['QuadricPencilCurve','二次曲面束','[椭圆四次曲线] / [二次曲面或球] × 2'],
  QuadricNet:['QuadricNetQuadricQuadricQuadric','二次曲面网','[二次曲面] × 3 / [椭圆四次曲线 / 二次曲面束], [二次曲面] / [点] × 7'],
  QuadricSystem:['QuadricSystemQuadricQuadricQuadricQuadric','二次曲面系','[二次曲面] × 4']
};
export const curveGroups={
  spaceCurve:['CurveTangent','Secant','CurveOsculatingPlane','BitangentPlane','HyperosculatingPlane'],
  ellipticQuartic:['CayleyOctad','PencilVertex','TangentMember','ResidualPoint','PrincipalQuadrilateral'],
  quadric:['QuadricPencil','QuadricNet','QuadricSystem']
};
export function curveEntry(id:string){
  const [tool,label,signature]=slots[id];
  return {id,label,signature,description:descriptor(tool)!.description??label};
}
export function curveDescriptor(id:string):ToolDescriptor|undefined{
  if(!Object.hasOwn(slots,id))return;
  const group=curveGroups.spaceCurve.includes(id)?'spaceCurve':curveGroups.quadric.includes(id)?'quadric':'ellipticQuartic';
  const [tool,label]=slots[id];
  return {...descriptor(tool)!,id,label,group};
}
export function curveCandidates(id:string){
  if(!Object.hasOwn(slots,id))return;
  const source=slots[id][0];
  if(id==='QuadricSystem')return [descriptor(source)!];
  if(id==='CurveTangent'||id==='CurveOsculatingPlane')return toolCandidates(source);
  if(id==='CayleyOctad')return [...toolCandidates(id),...toolCandidates('SignOctad')];
  if(id==='QuadricPencil')return toolCandidates(id).filter(t=>t.kind==='quadricSystem');
  return toolCandidates(id).filter(t=>t.id==='TwistedSecant'||t.id.startsWith('Quartic')||id==='QuadricNet');
}

export function curveSourceAllowed(id:string,input:D,result:ConstructionResult|undefined){
  const v=result?.status==='valid'?result.value:undefined;
  if(input.kind==='quadricSystem'){
    const dim=v?.quadricSystem?.projectiveDimension;
    return dim===1||id==='CayleyOctad'&&dim===2;
  }
  if(input.kind!=='curve'||!Object.hasOwn(slots,id)||id==='CurveTangent'||id==='CurveOsculatingPlane')return true;
  return !!v?.ellipticQuartic||id==='Secant'&&!!v?.cubic;
}
export function curveMatch(id:string,inputs:readonly D[],results:ReadonlyMap<string,ConstructionResult>){
  const source=inputs.find(d=>d.kind==='curve'||d.kind==='quadricSystem');
  const r=source&&results.get(source.id),v=r?.status==='valid'?r.value:undefined;
  if(source&&!curveSourceAllowed(id,source,r))return;
  if(id==='CayleyOctad'&&v?.quadricSystem?.projectiveDimension===2&&inputs.length>1)return;
  return curveCandidates(id)?.find(t=>{
    if(!orderedInputs(t,inputs))return false;
    if(id==='Secant'&&source?.kind==='curve')return t.id==='TwistedSecant'?!!v?.cubic:!!v?.ellipticQuartic;
    if(id==='CayleyOctad'&&inputs.length===1)return v?.quadricSystem?.projectiveDimension===2;
    return true;
  });
}

const counts:Record<string,number>={PencilVertex:4,Secant:2,BitangentPlane:4,HyperosculatingPlane:16,PrincipalQuadrilateral:6};
export function featureCount(tool:string){
  const command=descriptor(tool)?.command;
  return tool.startsWith('Quartic')&&command&&Object.hasOwn(counts,command)?counts[command]:undefined;
}
export function buildFeatures(tool:string,inputs:D[],indices:number[],existing:readonly D[],cones=false,frame=false,points=false){
  const count=featureCount(tool),command=descriptor(tool)?.command;
  if(!count||!indices.length||new Set(indices).size!==indices.length||indices.some(i=>!Number.isInteger(i)||i<1||i>count))
    throw new Error('请选择有效序号');
  const created:D[]=[];
  const suffix=inputs.some(d=>d.kind==='quadricSystem')?'QuadricSystem':'Curve';
  const add=(name:string,i?:number)=>created.push(...buildDefinition(name,inputs,i?[String(i)]:[],[...existing,...created]));
  for(const i of indices){
    add(tool,i);
    if(command==='PencilVertex'&&cones)add('QuarticSingularMember'+suffix,i);
    if(command==='HyperosculatingPlane'&&points)add('QuarticHyperosculatingPoint'+suffix,i);
  }
  if(command==='PencilVertex'&&frame)add('QuarticSelfPolarTetrahedron'+suffix);
  return created;
}

export function buildOctad(tool:string,inputs:D[],existing:readonly D[]){
  if(tool==='CayleyOctadPoints')return buildDefinition('CayleyPoint',inputs,[],existing);
  const created=buildDefinition(tool,inputs,[],existing);
  for(let i=1;i<=8;i++)created.push(...buildDefinition('OctadPoint',[created[0]],[String(i)],[...existing,...created]));
  return created;
}

/** Build one undoable batch from an action advertised for the current revision. */
export function buildAlgebraicExtraction(source:D,action:NonNullable<AlgebraicReport['actions']>[number],
  existing:readonly D[],selected?:readonly number[],frameId?:string){
  if(!existing.some(d=>d.id===source.id&&d.kind===source.kind))throw new Error('原对象已变更');
  const indices=selected??action.indices;
  if(!indices)return buildDefinition(action.tool,[source],[],existing,undefined,undefined,frameId);
  if(!indices.length||new Set(indices).size!==indices.length||indices.some(i=>!action.indices?.includes(i)))
    throw new Error('请选择诊断中有效的序号');
  const created:D[]=[];
  for(const i of indices)created.push(...buildDefinition(action.tool,[source],[String(i)],[...existing,...created],undefined,undefined,frameId));
  return created;
}
