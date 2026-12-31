import {automaticName,basicReference} from '@projective3d/basic';
import {planeLocalInputs,readPlaneLocalFrame,type ConstructionDefinition,type PlaneLocalFrame} from '@projective3d/contracts';

export const planeModeNames={cartesian:'局部直角',affine:'仿射',homogeneous:'平面齐次',barycentric:'三角形重心'} as const;
export const planeFields=(mode:PlaneLocalFrame['mode'])=>
  mode==='barycentric'?['a','b','c']:mode==='homogeneous'?['u','v','t']:['u','v'];

export function localPointDefinition(carrier:ConstructionDefinition,frame:PlaneLocalFrame,values:readonly string[],
  definitions:readonly ConstructionDefinition[],frameId?:string):ConstructionDefinition{
  const {kind}=carrier;
  if(!['plane','triangle','polygon'].includes(kind)||!readPlaneLocalFrame(frame)||
    values.length!==planeFields(frame.mode).length||values.some(v=>!v.trim()))throw new Error('请选择标架并输入完整坐标');
  const coordinates=values.map(v=>v.trim());
  const {mode,unit,orientation,basis}=frame;
  const tool='LocalPoint'+kind[0].toUpperCase()+kind.slice(1)+('triangle' in basis?'Triangle':'Points');
  const scalars=mode==='cartesian'?[mode,unit,String(orientation),...coordinates]:[mode,...coordinates];
  return {id:crypto.randomUUID(),name:automaticName('point',definitions,frameId),kind:'point',tool:basicReference(tool),
    inputs:planeLocalInputs(carrier.id,basis),parameters:{scalars}};
}

export function originalPlaneFrame(d:ConstructionDefinition){
  if(d.kind!=='point'||d.tool.package!=='projective3d.basic'||!/^LocalPoint(Plane|Triangle|Polygon)(Triangle|Points)$/.test(d.tool.name))return;
  const [mode,unit,orientation]=d.parameters.scalars??[];
  const basis=d.inputs.length===2?{triangle:d.inputs[1]}:{points:d.inputs.slice(1)};
  return readPlaneLocalFrame({mode,basis,unit:mode==='cartesian'?unit:'1',orientation:mode==='cartesian'?Number(orientation):1});
}
