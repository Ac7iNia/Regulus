import type {ConstructionDocument,SessionState} from '@projective3d/document';
import {applyMemberStyle} from './memberStyles.ts';
import {isSlider} from './objectBranches.ts';
import {hasDrawing} from './selectionIds.ts';
import type {Track} from './workspacePlayback.ts';

type Workspace=Pick<SessionState,'definitions'|'collections'>;
export function widgetTargets({definitions,collections}:Workspace){
  const objects=new Map(definitions.filter(d=>!d.internal&&(hasDrawing(d.kind)||isSlider(d))).map(d=>[d.id,d]));
  const groups=new Map(collections?.map(g=>[g.id,g]));
  return {objects,groups};
}
export function widgetVisibility(state:Workspace,target:string,targets=widgetTargets(state)){
  const group=targets.groups.get(target);
  const ids=(group?.ids??[target]).filter(id=>targets.objects.has(id));
  let count=0;
  for(const id of ids){
    const d=targets.objects.get(id)!;
    if(isSlider(d)?d.appearance?.visible===true:d.appearance?.visible!==false)count++;
  }
  return {ids,checked:count>0,mixed:count>0&&count<ids.length};
}
export function toggleWidget(doc:ConstructionDocument,target:string){
  const {ids,checked}=widgetVisibility(doc,target);
  if(ids.length)doc.replace(applyMemberStyle(doc.definitions,ids,{visible:!checked}));
}
export function padTicks(tracks:readonly Track[],x:number,y:number){
  // Up is increasing y. Clamp captured pointer motion beyond all four edges.
  return tracks.map(({id,ticks},i)=>({id,tick:Math.round(Math.max(0,Math.min(1,i===0?x:1-y))*ticks)}));
}
