import type {DisplayPoint,ViewOptions} from '@projective3d/contracts';
import type {VectorInk} from './publicationLines';

export type FrameSize={width:number;height:number;maxDimension:number};
export type Crop={left:number;top:number;width:number;height:number};
export type PublicationArt={
  preset:'pearl'|'mint';
  /** Rotation of the studio lights around the view axis, in degrees. */
  rotation?:number;
  /** Strength of the studio and nearby surface reflections, from 0 to 1. */
  gloss?:number;
  originalColors?:boolean;
  preserveOpacity?:boolean;
};
export const publicationArtBackground=(art:PublicationArt)=>art.preset==='mint'?'#15191d':'#e1edf3';
export type PublicationOptions={scale:number;transparent:boolean;labels:boolean;axes:boolean;plane:boolean;idealMarkers?:boolean;multiplicityMarkers?:boolean;surfaceRim?:boolean;vector?:boolean;illustration?:boolean;crop?:Crop;art?:PublicationArt};
export type PublicationLabel={text:string;color:string;x:number;y:number;axis:boolean;objectId?:string;direction?:string};
export type PublicationFrame={canvas:HTMLCanvasElement;labels:PublicationLabel[];scale:number;ink?:VectorInk[]};
export type PublicationInfo=FrameSize&{options:ViewOptions};

// A camera may still have the last displayed preview after the tool closes.
// Reject this frame before either raster capture or the vector fast path.
const temporary=Symbol('construction point');
export function stageDisplayPoint(p:DisplayPoint):DisplayPoint{
  const staged={...p,[temporary]:true};
  return staged;
}
export function checkPublication(points:readonly DisplayPoint[],constructing:boolean){
  if(constructing||points.some(p=>temporary in p))throw new Error('请先完成作图');
}

// The secondary camera can finish initialization or resize without a React
// render in the main window. Notify an open dialog only on a real change.
export function publicationSource(){
  const listeners=new Set<()=>void>();
  let info:PublicationInfo|undefined;
  return {
    read:()=>info,
    watch(listener:()=>void){
      listeners.add(listener);
      return ()=>{listeners.delete(listener);};
    },
    update(next?:PublicationInfo){
      if(info===next||info&&next&&info.width===next.width&&info.height===next.height&&
        info.maxDimension===next.maxDimension&&info.options===next.options)return;
      info=next;
      for(const listener of listeners)listener();
    }
  };
}

export function rasterSize(size:FrameSize,scale:number){
  const width=size.width*scale,height=size.height*scale;
  if(![size.width,size.height,size.maxDimension,scale,width,height].every(n=>Number.isSafeInteger(n)&&n>0)||
    Math.max(width,height)>size.maxDimension)throw new Error('导出尺寸超出设备上限, 请降低倍率');
  return {width,height};
}

export function rasterCrop(size:FrameSize,scale:number,crop?:Crop){
  const source=rasterSize(size,scale);
  const {left,top,width,height}=crop??{left:0,top:0,width:size.width,height:size.height};
  if(![left,top,width,height].every(Number.isSafeInteger)||left<0||top<0||width<1||height<1||
    left+width>size.width||top+height>size.height)throw new Error('裁边超出绘图范围');
  return {source,left:left*scale,top:top*scale,width:width*scale,height:height*scale};
}
export function labelPosition(x:number,y:number,offset:readonly [number,number]|undefined,width:number,height:number,crop?:Crop){
  return {x:(x+1)*width/2+(offset?.[0]??0)-(crop?.left??0),y:(1-y)*height/2+(offset?.[1]??0)-(crop?.top??0)};
}

// Copy before WebGPU presents the drawing buffer. No async work is allowed
// between drawing the clean frame and restoring the interactive one.
export function copyFrame(renderer:{domElement:HTMLCanvasElement;getPixelRatio():number;setPixelRatio(scale:number):void},
  scale:number,destination:CanvasRenderingContext2D,draw:()=>void,restore:()=>void,crop?:ReturnType<typeof rasterCrop>){
  const ratio=renderer.getPixelRatio();
  try{
    renderer.setPixelRatio(scale);
    draw();
    const source=crop?.source??destination.canvas;
    if(renderer.domElement.width!==source.width||renderer.domElement.height!==source.height||
      crop&&(crop.width!==destination.canvas.width||crop.height!==destination.canvas.height))
      throw new Error('绘制尺寸和输出尺寸不匹配, 请重新导出');
    if(crop)destination.drawImage(renderer.domElement,crop.left,crop.top,crop.width,crop.height,0,0,crop.width,crop.height);
    else destination.drawImage(renderer.domElement,0,0);
  }finally{
    try{renderer.setPixelRatio(ratio);}
    finally{restore();}
  }
}
