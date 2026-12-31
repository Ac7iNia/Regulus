import type {PublicationFrame} from '@projective3d/render';
import {formulaLatex} from './formulaMath.ts';
import {typesetFormula} from './formulaLayout.ts';
import {labelInFrame,labelMarks,type Mark} from './publishFormula.ts';
import {labelUnit,paperMetrics,type PrintOptions} from './publicationSettings.ts';
import {shiftedAnchor,type LabelShifts} from './publicationLabelPlacement.ts';

export const labelFont=(size:number,italic:boolean,family='KaTeX_Main',bold=false)=>
  (italic?'italic ':'')+(bold?'bold ':'')+size+'px '+family+',serif';
export function layoutLabels(frame:PublicationFrame,fontSize:number,halo:boolean,parsed?:ReadonlyMap<string,Element>){
  if(!frame.labels.length)return [];
  const ctx=frame.canvas.getContext('2d');
  if(!ctx)throw new Error('无法合成公式标签');
  return measureLabels(ctx,frame.labels,frame.canvas.width/frame.scale,frame.canvas.height/frame.scale,fontSize,halo,parsed);
}
export function measureLabels(ctx:CanvasRenderingContext2D,labels:PublicationFrame['labels'],width:number,height:number,
  fontSize:number,halo:boolean,parsed?:ReadonlyMap<string,Element>,keep?:(i:number)=>boolean){
  const cache=new Map<string,TextMetrics>();
  const bounds=(text:string,size:number,italic:boolean,family?:string,bold?:boolean)=>{
    const font=labelFont(size,italic,family,bold),key=font+' '+text;
    const known=cache.get(key);
    if(known)return known;
    ctx.font=font;
    const box=ctx.measureText(text);
    cache.set(key,box);return box;
  };
  const measure=(text:string,size:number,italic:boolean)=>bounds(text,size,italic).width;
  ctx.save();
  try{
    ctx.textAlign='left';ctx.textBaseline='alphabetic';
    return labels.map(label=>{
      const math=parsed?parsed.get(label.text):typesetFormula(formulaLatex(label.text),label.axis?fontSize*19/21:fontSize);
      return {label,color:label.color,marks:labelMarks(label,math,measure,fontSize)};
    })
      .filter(({marks},i)=>keep?.(i)||labelInFrame(marks,width,height,fontSize,halo,bounds));
  }finally{ctx.restore();}
}
export function composeLabels(frame:PublicationFrame,fontSize:number,halo:boolean){
  if(!frame.labels.length)return;
  const ctx=frame.canvas.getContext('2d');
  if(!ctx)throw new Error('无法合成公式标签');
  paintLabels(ctx,layoutLabels(frame,fontSize,halo),frame.scale,fontSize,halo);
}
// Use one typographic coordinate system for the framing canvas and page
// outlines. Only the projected anchor follows the geometric transform.
export function vectorLabels(ctx:CanvasRenderingContext2D,labels:PublicationFrame['labels'],
  {width,height}:{width:number;height:number},settings:Pick<PrintOptions,'fontSize'|'labelSizePt'|'halo'>,
  projectionUnit:number,styleUnit:number,keep?:(i:number)=>boolean){
  const fontSize=settings.labelSizePt===undefined?settings.fontSize:21;
  const unit=labelUnit(settings,styleUnit,fontSize),ratio=projectionUnit/unit;
  const anchors=labels.map(l=>({...l,x:l.x*ratio,y:l.y*ratio}));
  const records=measureLabels(ctx,anchors,width*ratio,height*ratio,fontSize,settings.halo,undefined,keep);
  return {records,fontSize,unit};
}
export function framingUnit(settings:PrintOptions,crop:{width:number;height:number},zoom:number,split:number){
  const {scale,dpi}=paperMetrics(crop,{...settings,placement:{x:0,y:0,zoom}},split);
  return scale*72/dpi;
}
export function framingLabelSize(settings:PrintOptions,crop:{width:number;height:number},zoom:number,split=0){
  const projection=framingUnit(settings,crop,zoom,split);
  return labelUnit(settings,settings.fixedStyle?.75:projection,1)/projection;
}
export function composeFramingLabels(frame:PublicationFrame,settings:PrintOptions,crop:{width:number;height:number},
  zoom:number,split=0,shifts?:LabelShifts){
  if(!frame.labels.length)return;
  const ctx=frame.canvas.getContext('2d');
  if(!ctx)throw new Error('无法合成公式标签');
  const projection=framingUnit(settings,crop,zoom,split);
  const size={width:frame.canvas.width/frame.scale,height:frame.canvas.height/frame.scale};
  const labels=shifts?frame.labels.map(l=>l.axis?l:shiftedAnchor(l,l,projection,shifts)):frame.labels;
  const {records,fontSize,unit}=vectorLabels(ctx,labels,size,settings,projection,settings.fixedStyle?.75:projection);
  paintLabels(ctx,records,frame.scale*unit/projection,fontSize,settings.halo);
}
export function paintLabels(ctx:CanvasRenderingContext2D,labels:readonly {marks:Mark[];color:string}[],scale:number,fontSize:number,halo:boolean,legacyPlane=false){
  function paint(mark:Mark,color:string,outline:boolean){
    ctx.strokeStyle=outline?'white':color;
    ctx.fillStyle=color;
    if('text' in mark){
      ctx.font=labelFont(mark.size,mark.italic,mark.family,mark.bold);
      ctx.lineWidth=legacyPlane?3.5:mark.size*.14;
      if(outline)ctx.strokeText(mark.text,mark.x,mark.y);
      else ctx.fillText(mark.text,mark.x,mark.y);
    }else if(mark.accent){
      const [[x,y],[r,b]]=mark.points;
      ctx.save();
      try{
        ctx.beginPath();ctx.rect(x,y,r-x,b-y);ctx.clip();ctx.translate(x,y);
        ctx.transform(...mark.accent.matrix as [number,number,number,number,number,number]);
        for(const d of mark.accent.paths)ctx.fill(new Path2D(d));
      }finally{ctx.restore();}
    }else{
      ctx.lineWidth=mark.weight+(outline?fontSize*.14:0);
      ctx.beginPath();
      mark.points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
      ctx.stroke();
    }
  }
  ctx.save();
  try{
    ctx.scale(scale,scale);
    ctx.lineJoin=ctx.lineCap='round';
    ctx.textAlign='left';ctx.textBaseline='alphabetic';
    for(const {marks,color} of labels){
      if(halo)for(const mark of marks)paint(mark,color,true);
      for(const mark of marks)paint(mark,color,false);
    }
  }finally{ctx.restore();}
}
