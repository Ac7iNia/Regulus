import type {ConstructionDefinition,ConstructionResult} from '@projective3d/contracts';
import {hasDrawing,sphereFamilyHasDrawing} from '@projective3d/document';
export {hasDrawing};

export function selectObject(current:readonly string[],id:string|null,extend=false):readonly string[]{
  if(!id)return [];
  if(!extend)return [id];
  return current.includes(id)?current.filter(item=>item!==id):[...current,id];
}
export function selectedObjects(ids:readonly string[],definitions:readonly ConstructionDefinition[]){
  if(!ids.length)return ids;
  const live=new Set(definitions.map(d=>d.id));
  return ids.every(id=>live.has(id))?ids:ids.filter(id=>live.has(id));
}
// A line-space layer has a style but no object visibility or label control
// in physical 3D. Its visibility in line space is managed by the view.
export function lineSpaceLayer(kind:ConstructionDefinition['kind']){
  return kind==='lineFamily'||kind==='kleinQuadric';
}
// A family may still use its style and label in sphere space without
// having any geometry controlled by the ordinary visibility switch.
export function hasWorldDrawing(kind:ConstructionDefinition['kind'],result?:ConstructionResult){
  if(kind==='sphereFamily'&&result?.status==='valid'&&result.value.sphereFamily)
    return sphereFamilyHasDrawing(result.value.sphereFamily);
  return hasDrawing(kind);
}
export function drawableIds(ids:readonly string[],definitions:readonly ConstructionDefinition[]){
  const selected=new Set(ids);
  return definitions.filter(d=>selected.has(d.id)&&hasDrawing(d.kind)).map(d=>d.id);
}
