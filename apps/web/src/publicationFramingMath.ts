import type {PublicationInfo} from '@projective3d/render';
import {fitPlacement,maxZoom,minZoom,type DrawingWindow,type PaperCrop,type Placement} from './publicationSettings.ts';

// Project a corner drag onto the sheet diagonal. Edge drags keep the
// opposite edge fixed and resize symmetrically on the other axis.
export function dragPaperCrop({width,height}:PublicationInfo,paper:readonly [number,number],crop:DrawingWindow['crop'],
  handle:string,dx:number,dy:number):PaperCrop{
  const w=crop.width,h=crop.height,cx=crop.left+w/2,cy=crop.top+h/2;
  // Recover the original span from the limiting axis: only the other
  // dimension was rounded up to cover the entire sheet.
  const size=width*paper[1]<=height*paper[0]?w/width:h/height;
  if(handle==='pan')return {
    x:Math.max(w/2,Math.min(width-w/2,cx+dx))/width,
    y:Math.max(h/2,Math.min(height-h/2,cy+dy))/height,size
  };
  const u=handle.includes('e')?w:handle.includes('w')?-w:0;
  const v=handle.includes('s')?h:handle.includes('n')?-h:0;
  const room=(span:number,center:number,side:number)=>side>0?span-center+side/2:side<0?center-side/2:2*Math.min(center,span-center);
  const factor=Math.max(1/Math.min(w,h),Math.min(1+(dx*u+dy*v)/(u*u+v*v),
    room(width,cx,u)/w,room(height,cy,v)/h));
  return {x:(cx+u*(factor-1)/2)/width,y:(cy+v*(factor-1)/2)/height,size:Math.min(1,size*factor)};
}

// One ordinary detent is about 100-120 CSS pixels or three lines. Retain
// fractional trackpad movement until display instead of rounding each event.
export function wheelZoom(deltaY:number,mode:number){
  const pixels=deltaY*(mode===1?36:mode===2?108:1);
  return Number.isFinite(pixels)?Math.exp(-Math.max(-324,Math.min(324,pixels))*.00042):1;
}

export function zoomAt(info:PublicationInfo,crop:DrawingWindow['crop'],placement:Placement,
  next:number,cx=(crop.left+crop.width/2)/info.width,cy=(crop.top+crop.height/2)/info.height){
  const current=fitPlacement(info,crop,placement);
  const zoom=Math.min(maxZoom,Math.max(minZoom,next));
  if(zoom===current.zoom)return current;
  const ratio=zoom/current.zoom;
  return fitPlacement(info,crop,{zoom,x:cx+(current.x-cx)*ratio,y:cy+(current.y-cy)*ratio});
}
