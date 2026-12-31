import {readPlaneLocalFrame,readPlaneTypography,sheetLimits,type PlaneLocalFrame,type PlaneTypography,type ConstructionDefinition} from '@projective3d/contracts';
import {readRect,type WindowRect} from './workspaceLayout.ts';
import {maxPlaneWindows,type SavedViews} from './workspaceViews.ts';

export type PlaneCamera={x:number;y:number;span:number;angle?:number;flipped?:boolean};
export type PlaneSettings={localFrame?:PlaneLocalFrame;typography?:PlaneTypography;camera:PlaneCamera;grid:boolean;labels:boolean};
type Preference={open:boolean;rect?:WindowRect;settings?:PlaneSettings};
export const planeLayoutKey='projective3d.plane-windows.v1';
export function sheetCamera(x:number,y:number,span:number):PlaneCamera{
  const coordinate=(n:number)=>Math.max(-sheetLimits.coordinate,Math.min(sheetLimits.coordinate,n));
  return {x:coordinate(x),y:coordinate(y),span:Math.max(sheetLimits.min,Math.min(sheetLimits.max,span))};
}
function settings(value:unknown):PlaneSettings|undefined{
  if(!value||typeof value!=='object')return;
  const {camera,grid,labels}=value as PlaneSettings;
  if(typeof grid!=='boolean'||typeof labels!=='boolean'||!camera)return;
  const {x,y,span,angle,flipped}=camera;
  const localFrame=readPlaneLocalFrame((value as PlaneSettings).localFrame),typography=readPlaneTypography((value as PlaneSettings).typography);
  if(angle!==undefined&&!Number.isFinite(angle)||flipped!==undefined&&typeof flipped!=='boolean')return;
  if([x,y,span].every(Number.isFinite)&&Math.abs(x)<=sheetLimits.coordinate&&Math.abs(y)<=sheetLimits.coordinate&&span>=sheetLimits.min&&span<=sheetLimits.max)
    return {...localFrame&&{localFrame},...typography&&{typography},camera:{x,y,span,...angle!==undefined&&{angle},...flipped!==undefined&&{flipped}},grid,labels};
}

// Keep local preferences even when a carrier disappears temporarily. A file
// with the same names but different IDs must never inherit those windows.
export class PlaneWindows{
  private windows=new Map<string,Preference>();
  constructor(raw:string|null){
    if(!raw)return;
    try{
      const list=JSON.parse(raw);
      if(!Array.isArray(list))return;
      for(const item of list.slice(-maxPlaneWindows)){
        if(!item||typeof item.id!=='string'||!item.id||item.id.length>4096||typeof item.open!=='boolean')continue;
        this.windows.set(item.id,{open:item.open,rect:readRect(item.rect),settings:settings(item.settings)});
      }
    }catch{/* Invalid layout data does not affect the drawing. */}
  }
  static fromDrawing(records:SavedViews['planes']){
    const windows=new PlaneWindows(null);
    for(const {id,rect,settings,closed} of records)windows.update(id,{open:!closed,rect,settings});
    return windows;
  }
  snapshot(ids:readonly string[]):SavedViews['planes']{
    return ids.map(id=>{
      const {rect,settings}=this.windows.get(id)??{};
      return {id,rect,settings};
    });
  }
  // Keep closed windows out of the live dock tree while retaining their pose.
  forFile(ids:readonly string[],definitions:readonly Pick<ConstructionDefinition,'id'|'kind'>[]):SavedViews['planes']{
    const live=new Set(definitions.map(d=>d.id));
    const closed=[...this.windows].filter(([id,w])=>!w.open&&live.has(id)&&w.settings);
    const records=this.snapshot(ids);
    for(const [id,w] of closed.reverse().slice(0,Math.max(0,maxPlaneWindows-ids.length)))
      records.push({id,closed:true,settings:w.settings,rect:w.rect});
    return records.map(r=>{
      const styles=r.settings?.typography;
      if(!styles?.overrides)return r;
      return {...r,settings:{...r.settings!,typography:{...styles,overrides:styles.overrides.filter(x=>live.has(x.id))}}};
    });
  }
  get(id:string){return this.windows.get(id);}
  update(id:string,patch:Partial<Preference>){
    const previous=this.get(id);
    this.windows.set(id,{open:false,...previous,...patch});
  }
  active(definitions:readonly Pick<ConstructionDefinition,'id'|'kind'>[]){
    const live=new Set(definitions.filter(o=>o.kind==='plane'||o.kind==='triangle'||o.kind==='polygon').map(o=>o.id));
    return Array.from(this.windows).filter(([id,w])=>w.open&&live.has(id)).map(([id])=>id);
  }
  reset(ids:readonly string[]){for(const id of ids)this.windows.delete(id);}
  serialize(){
    return JSON.stringify(Array.from(this.windows).slice(-maxPlaneWindows).map(([id,w])=>({id,...w})));
  }
}
