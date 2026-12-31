import type {ConstructionDefinition as Definition,FrameDirection,PlaneLabelOffset} from '@projective3d/contracts';
import type {ConstructionDocument} from '@projective3d/document';

export type PlaneLabelTarget={id:string;direction?:FrameDirection;offset?:readonly number[]};
export type PlaneLabelAction='independent'|'reset'|'share';
type Offset=PlaneLabelOffset['offset'];
const key=(id:string,direction?:FrameDirection)=>(direction??'-')+id;
const layout=(carrier?:Definition)=>new Map(carrier?.appearance?.planeLabels?.map(t=>[key(t.id,t.direction),t]));
function pair(offset:readonly number[]):Offset{
  if(offset.length!==2||!offset.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000))throw Error('平面标签位置无效');
  return [offset[0],offset[1]];
}

/** Resolve a single sheet once, then look up marks without scanning its layout. */
export function planeLabelOffsets(carrier?:Definition){
  const local=layout(carrier);
  return (id:string,shared?:readonly number[],direction?:FrameDirection):Offset|undefined=>
    local.get(key(id,direction))?.offset??(shared&&pair(shared));
}
export function planeLabelIndependent(carrier:Definition|undefined,id:string,direction?:FrameDirection){
  return carrier?.appearance?.planeLabels?.some(t=>t.id===id&&t.direction===direction)??false;
}

// No view IDs or label state live outside the owning drawing. One edit replaces
// only the carrier, even when the action applies to all marks in the sheet.
function edit(doc:ConstructionDocument,planeId:string,action:PlaneLabelAction|'move',targets?:readonly PlaneLabelTarget[]){
  const objects=new Map(doc.definitions.map(d=>[d.id,d]));
  const carrier=objects.get(planeId);
  if(!carrier||carrier.kind!=='plane'&&carrier.kind!=='triangle'&&carrier.kind!=='polygon')return false;
  const local=layout(carrier);
  let changed=false;
  for(const t of targets??carrier.appearance?.planeLabels??[]){
    const {id,direction}=t,k=key(id,direction),old=local.get(k);
    if(action==='share'){
      if(local.delete(k))changed=true;
      continue;
    }
    const owner=objects.get(id);
    if(!owner||owner.internal||action==='independent'&&old)continue;
    const shared=direction?owner.appearance?.frameLabels?.[direction]?.offset:owner.appearance?.labelOffset;
    const offset=pair(action==='reset'?[0,0]:t.offset??shared??[0,0]);
    if(old&&old.offset[0]===offset[0]&&old.offset[1]===offset[1])continue;
    local.set(k,{id,...direction&&{direction},offset});
    changed=true;
  }
  if(!changed)return false;
  const {planeLabels:_,...appearance}=carrier.appearance??{};
  doc.redefine(planeId,{...carrier,appearance:local.size?{...appearance,planeLabels:[...local.values()]}:appearance});
  return true;
}

/** For an entire sheet, pass its marks to capture inherited offsets. With no
 * targets, share/reset also reaches overrides on temporarily hidden marks. */
export function editPlaneLabels(doc:ConstructionDocument,planeId:string,action:PlaneLabelAction,targets?:readonly PlaneLabelTarget[]){
  return edit(doc,planeId,action,targets);
}
export function movePlaneLabel(doc:ConstructionDocument,planeId:string,id:string,offset:readonly number[],direction?:FrameDirection){
  return edit(doc,planeId,'move',[{id,direction,offset}]);
}
