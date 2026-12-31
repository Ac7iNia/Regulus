import type {DrawingWindow} from './publicationSettings.ts';

// The captured pixels and labels already share a coordinate system. Place
// them together, before composing page text, on a fixed-size output canvas.
export function placeRaster(source:HTMLCanvasElement,scale:number,crop:DrawingWindow['crop'],
  drawing:DrawingWindow|undefined,transparent:boolean,background='white'){
  if(!drawing)return source;
  const {x,y,zoom}=drawing;
  if(source.width!==drawing.crop.width*scale||source.height!==drawing.crop.height*scale||
    ![x,y,zoom].every(Number.isFinite)||zoom<=0)throw Error('输出尺寸已有变化, 请重新导出');
  const canvas=document.createElement('canvas');
  canvas.width=crop.width*scale;
  canvas.height=crop.height*scale;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('无法合成位图, 请降低倍率');
  if(!transparent){
    ctx.fillStyle=background;
    ctx.fillRect(0,0,canvas.width,canvas.height);
  }
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(source,x*scale,y*scale,source.width*zoom,source.height*zoom);
  return canvas;
}
