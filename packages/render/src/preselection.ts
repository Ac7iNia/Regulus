import {Color} from 'three';
import {dragThresholdPx} from '@projective3d/interaction';
export {pickDepth,pickThrough,tiedDepth} from './pickDepth.ts';

export const selectedPointRadius=(radius:number)=>radius*1.2;
export const pointOutlineRadius=(radius:number)=>Math.ceil(selectedPointRadius(radius)+3);

export function extendPick(toolActive:boolean,multiple:boolean,event:Pick<MouseEvent,'ctrlKey'|'metaKey'>){
  return !toolActive&&(multiple||event.ctrlKey||event.metaKey);
}

// A sticky document selection must never consume ordinary tool inputs.
export function referencePick(toolActive:boolean,event:Pick<MouseEvent,'ctrlKey'|'metaKey'>){
  return toolActive&&(event.ctrlKey||event.metaKey);
}

export function pieceOwners(...groups:ReadonlyArray<readonly {id:string;ownerId?:string;compositeId?:string}[]>){
  const owners=new Map<string,string>();
  for(const pieces of groups)for(const p of pieces){
    const parent=p.compositeId??p.ownerId;
    if(parent)owners.set(p.id,parent);
  }
  return owners;
}

export function pieceSelected(id:string,selected:string|null,picked:ReadonlySet<string>,owners:ReadonlyMap<string,string>){
  if(id===selected||picked.has(id))return true;
  const owner=owners.get(id);
  return owner!==undefined&&(owner===selected||picked.has(owner));
}

// Keep named members as the primary hits. In selection mode only, allow
// choosing their body too when an overlap already requires disambiguation.
export function pickChoices(primary:string,hits:Iterable<string>,owners?:ReadonlyMap<string,string>){
  const ids=new Set([primary,...hits]);
  if(owners&&ids.size>1){
    for(const id of [...ids]){
      const owner=owners.get(id);
      if(owner)ids.add(owner);
    }
  }
  return [...ids];
}

export function layerWheel(e:WheelEvent){
  return e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.buttons&&!e.defaultPrevented&&Math.abs(e.deltaY)>Math.abs(e.deltaX);
}

// Keep only a provisional ID. Each turn and the eventual click use the
// current hit test, including tool restrictions and transparent objects.
export function overlapCycle(highlight:(id:string|null)=>void){
  let active:{x:number;y:number;id:string;source:object;tool:boolean}|undefined;
  let last=0,direction=0,distance=0;
  function clear(){
    if(!active)return;
    active=undefined;
    highlight(null);
  }
  function at(e:Pick<MouseEvent,'clientX'|'clientY'>,source:object,tool:boolean){
    if(active&&(active.source!==source||active.tool!==tool||
      Math.hypot(e.clientX-active.x,e.clientY-active.y)>=dragThresholdPx))clear();
    return active?.id;
  }
  function turn(e:WheelEvent,source:object,tool:boolean,ids:readonly string[]){
    if(ids.length<2){clear();return false;}
    const current=at(e,source,tool),index=current===undefined?-1:ids.indexOf(current);
    const step=Math.sign(e.deltaY);
    // Match the native select controls: the first notch is immediate,
    // then accumulate small trackpad deltas within the same gesture.
    const fresh=index<0||e.timeStamp-last>180||step!==direction;
    direction=step;last=e.timeStamp;
    distance+=Math.abs(e.deltaY);
    if(!fresh&&e.deltaMode===0&&distance<40)return true;
    distance=0;
    const id=ids[(Math.max(0,index)+step+ids.length)%ids.length];
    active={x:e.clientX,y:e.clientY,id,source,tool};
    highlight(id);
    return true;
  }
  return {clear,at,turn,get active(){return !!active;}};
}

// Selection still uses each object's own tint and its ordinary fade.
export function preselectionColor(original:string,id:string,owner:string|undefined,hover:string|null,selected:boolean){
  return !selected&&hover!==null&&(hover===id||hover===owner)?'#7352d8':original;
}

// SVG overlays need the sRGB result of the same linear-light tint as a 3D stroke.
const white=new Color('#fff');
export function selectionColor(color:string){
  return '#'+new Color(color).lerp(white,.55).getHexString();
}

// Coalesce expensive ray hits. A queued sample must never run after the
// pointer leaves, begins an orbit or starts dragging a point.
export function hoverQueue(pick:(event:PointerEvent)=>void,clear:()=>void){
  const queue=pointerQueue(pick,clear);
  return {cancel:queue.cancel,move(e:PointerEvent){
    if(!e.buttons&&e.isPrimary&&e.pointerType!=='touch')queue.move(e);
  }};
}

export function pointerQueue<T>(pick:(event:T)=>void,clear:()=>void){
  let latest:T|undefined,frame:number|undefined;
  function cancel(){
    if(frame!==undefined)cancelAnimationFrame(frame);
    frame=undefined;latest=undefined;clear();
  }
  function move(e:T){
    latest=e;
    frame??=requestAnimationFrame(()=>{
      frame=undefined;
      const event=latest;latest=undefined;
      if(event)pick(event);
    });
  }
  return {move,cancel};
}
