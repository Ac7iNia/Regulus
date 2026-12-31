import type {WindowRect,Available} from './workspaceLayout.ts';
import {readRect} from './workspaceLayout.ts';

export type CommandPlacement={floating:boolean;collapsed:boolean;rect?:WindowRect;dockHeight:number};
export const commandKey='projective3d.commandWindow.v1';
export const commandDefault:CommandPlacement={floating:false,collapsed:false,dockHeight:39};
export const headerHeight=37;
const limit=(n:number,low:number,high:number)=>Math.min(high,Math.max(Math.round(n),low));

export function readCommandPlacement(source:string|null):CommandPlacement{
  try{
    const data=JSON.parse(source??'null');
    const rect=readRect(data?.rect);
    const height=data?.dockHeight;
    return {floating:data?.floating===true,collapsed:data?.collapsed===true,
      dockHeight:Number.isSafeInteger(height)?limit(height,39,214):39,...(rect?{rect}:{})};
  }catch{return commandDefault;}
}

export function commandRect(room:Available,preferred?:WindowRect):WindowRect{
  const width=limit(preferred?.width??Math.round(room.width*.56),328,room.width);
  const height=limit(preferred?.height??46,41,Math.min(260,room.height-headerHeight));
  return {
    left:limit(preferred?.left??(room.width-width)/2,0,room.width-width),
    top:limit(preferred?.top??room.height-height-42,headerHeight,room.height-height),
    width,height
  };
}

export type Adjustment='move'|'resize'|'dock';
export function adjustCommand(room:Available,rect:WindowRect,how:Adjustment,dx:number,dy:number){
  if(how==='move')return commandRect(room,{...rect,left:rect.left+dx,top:rect.top+dy});
  if(how==='dock'){
    const height=limit(rect.height-dy,39,Math.min(214,room.height*.35));
    return {...rect,top:room.height-height,height};
  }
  return commandRect(room,{...rect,width:Math.min(room.width-rect.left,rect.width+dx),height:Math.min(room.height-rect.top,rect.height+dy)});
}

export function suggestionsPlacement(room:Available,rect:WindowRect){
  const above=rect.top-headerHeight,below=room.height-rect.top-rect.height;
  const down=below>above;
  const available=down?below:above;
  return {down,maxHeight:Math.max(48,Math.min(336,available-59))};
}
