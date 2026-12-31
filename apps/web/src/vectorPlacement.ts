import type {DrawingWindow} from './publicationSettings.ts';
import type {PageComposition} from './publishPage.ts';
import {vectorPdfSize} from './publishPdf.ts';

type Frame={
  width:number;height:number;pageWidthPt?:number;pageHeightPt?:number;fixedStyle?:boolean;
  drawing?:DrawingWindow;composition?:PageComposition;
};

// Both views use a camera-relative crop, followed by the same physical
// frame and text column. The returned origin belongs to the source crop.
export function drawingPlacement(request:Frame){
  const {width,height,pageWidthPt,fixedStyle,drawing,composition}=request;
  const split=composition?.texts.some(t=>t.visible!==false)?composition.split:0;
  const w=pageWidthPt??vectorPdfSize(width,height,1).width,h=request.pageHeightPt??height*(w/width);
  const unit=request.pageHeightPt===undefined?w/width:Math.max(w/width,h/height);
  if(![w,h].every(n=>Number.isFinite(n)&&n>0&&n<=14400)||!(split>=0&&split<1))
    throw new Error('矢量页面尺寸超出范围');
  const x=split*w,y=split*h*(composition?.vertical??0),k=unit*(1-split);
  const frame=request.pageHeightPt===undefined?{x,y,k}:
    {x:x+(w-width*unit)*(1-split)/2,y:y+(h-height*unit)*(1-split)/2,k};
  const pos=drawing?{x:frame.x+drawing.x*k,y:frame.y+drawing.y*k,k:k*drawing.zoom}:frame;
  const source=drawing?.crop??{left:0,top:0,width,height};
  const left=Math.max(x,pos.x),top=Math.max(y,pos.y);
  const right=Math.min(x+w*(1-split),pos.x+source.width*pos.k);
  const bottom=Math.min(y+h*(1-split),pos.y+source.height*pos.k);
  return {w,h,unit,split,pos,source,left,top,right,bottom,styleUnit:fixedStyle?.75:pos.k};
}
