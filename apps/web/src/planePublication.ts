import type {PublicationInfo,PublicationOptions,PublicationLabel} from '@projective3d/render';
import type {WorkspaceScene} from './workspaceScene.ts';
import {maxPdfPixels} from './publishPdf.ts';
import {planeLabels,planePrimitives,planeRasterSvg} from './publishPlane.ts';
import {loadFormulaFonts} from './formulaFonts.ts';
import {formulaLatex} from './formulaMath.ts';
import {typesetFormula} from './formulaLayout.ts';
import {place,type Mark} from './publishFormula.ts';
import {framingUnit,paintLabels} from './publishLabels.ts';
import {labelUnit,type PrintOptions} from './publicationSettings.ts';
import {shiftedAnchor,type LabelShifts} from './publicationLabelPlacement.ts';

type LayerOptions=Pick<PublicationOptions,'plane'|'axes'|'labels'|'idealMarkers'|'multiplicityMarkers'>;
export type PlaneSource={
  info:PublicationInfo;
  current():boolean;
  readPlane(options:LayerOptions):ReturnType<typeof planePrimitives>;
  element:SVGSVGElement;
  markers?:(options:LayerOptions)=>PublicationLabel[];
};
type SheetLabel={text:string;color:string;x:number;y:number;size:number};
// Read the cached formula layout only after the export's fonts are ready.
// This also supports exporting labels hidden on the editing canvas.
export function recordSheetLabel(node:Element,mark:SheetLabel){
  const {text,size}=mark;
  planeLabels.set(node,{...mark,get marks(){
    return typesetFormula(formulaLatex(text),size)?.marks??[{text,italic:true,size,x:0,y:0}];
  }});
}

// Keep only mounted revisions in the scene they belong to. A project switch
// or a replacement with the same plane ID must invalidate completed proofs.
export const infinitySheet=Symbol('infinity');
type SheetId=string|typeof infinitySheet;
function createSources(){
  const listeners=new Set<()=>void>(),mounted=new Map<SheetId,PlaneSource>();
  const changed=()=>listeners.forEach(f=>f());
  return {
    get:(id:SheetId)=>mounted.get(id),
    subscribe(f:()=>void){listeners.add(f);return ()=>{listeners.delete(f);};},
    attach(id:SheetId,element:SVGSVGElement,width:number,height:number,options:PublicationInfo['options'],idle:()=>boolean,markers?:PlaneSource['markers']){
      const maxDimension=Math.min(16384,Math.floor(Math.max(width,height)*Math.sqrt(maxPdfPixels/(width*height))));
      const current=()=>mounted.get(id)===source&&element.isConnected&&idle();
      const source:PlaneSource={
        info:{width,height,maxDimension,options},element,current,markers,
        readPlane(layers){
          if(!current())throw Error('平面视图已变化, 请重新导出');
          const drawing=planePrimitives(element,layers);
          for(const mark of extraMarks(source,layers,21)){
            drawing.push({tag:'g',attrs:{},children:[],label:mark});
          }
          return drawing;
        }
      };
      mounted.set(id,source);changed();
      return ()=>{if(mounted.get(id)===source){mounted.delete(id);changed();}};
    }
  };
}
const scenes=new WeakMap<WorkspaceScene,ReturnType<typeof createSources>>();
export function planeSources(scene:WorkspaceScene){
  let sources=scenes.get(scene);
  if(!sources)scenes.set(scene,sources=createSources());
  return sources;
}

function extraMarks(source:PlaneSource,options:LayerOptions,size:number){
  if(!options.idealMarkers&&!options.multiplicityMarkers)return [];
  // Sheet primitive coordinates always refer to the uncropped source.
  const {labels,axes,plane,idealMarkers,multiplicityMarkers}=options;
  return (source.markers?.({labels,axes,plane,idealMarkers,multiplicityMarkers})??[]).map(({text,x,y,color})=>{
    const marks=typesetFormula(formulaLatex(text),size)?.marks??[{text,italic:true,size,x:0,y:0}];
    return {marks,x:x+13,y:y-7,color,size};
  });
}
export function planeMarks(element:SVGSVGElement,fontSize:number,crop={left:0,top:0},source?:PlaneSource,options?:LayerOptions,follow=false){
  const marks:{color:string;marks:Mark[]}[]=[];
  if(source&&options)for(const {marks:items,x,y,color} of extraMarks(source,options,fontSize))
    marks.push({color,marks:place({marks:items,width:0,above:0,below:0},x-crop.left,y-crop.top)});
  if(options&&!options.labels)return marks;
  for(const node of element.querySelectorAll('[data-label]')){
    const label=planeLabels.get(node);
    if(!label)continue;
    const {text,color,x,y}=label;
    const dx=x-crop.left,dy=y-crop.top;
    if(follow){
      marks.push({color,marks:place({marks:label.marks,width:0,above:0,below:0},dx,dy)});
      continue;
    }
    const box=typesetFormula(formulaLatex(text),fontSize);
    marks.push({color,marks:box?place(box,dx,dy):[{text,italic:true,size:fontSize,x:dx,y:dy}]});
  }
  return marks;
}

// Reuse the same source marks and per-label scale as buildPlanePage. Only
// the anchor follows the drawing when the font has a fixed physical size.
export function paintPlaneFramingLabels(ctx:CanvasRenderingContext2D,source:PlaneSource,settings:PrintOptions,
  crop:{width:number;height:number},zoom:number,split:number,shifts?:LabelShifts){
  const projection=framingUnit(settings,crop,zoom,split);
  const font={labelSizePt:settings.labelSizePt,fontSize:settings.planeStyles===false?settings.fontSize:undefined};
  const legacy=font.labelSizePt===undefined&&font.fontSize===undefined;
  function draw({x,y}:{x:number;y:number},label:{size:number;color:string;marks:Mark[]}){
    const scale=labelUnit(font,settings.fixedStyle?.75:projection,label.size)/projection;
    ctx.save();
    try{
      ctx.translate(x,y);
      paintLabels(ctx,[label],scale,label.size,settings.halo,legacy);
    }finally{ctx.restore();}
  }
  if(settings.labels)for(const node of source.element.querySelectorAll('[data-label]')){
    const label=planeLabels.get(node);
    if(!label)continue;
    const identity={objectId:node.getAttribute('data-object')??undefined,text:label.text,
      direction:node.getAttribute('data-direction')??undefined};
    draw(shiftedAnchor({x:label.x,y:label.y},identity,projection,shifts),label);
  }
  for(const mark of extraMarks(source,settings,21))draw(mark,mark);
}

export async function planeRaster(source:PlaneSource,options:PublicationOptions,signal:AbortSignal){
  signal.throwIfAborted();
  const {scale,transparent,labels}=options,{info,element}=source;
  const {width,height,maxDimension}=info,crop=options.crop??{left:0,top:0,width,height};
  if(!source.current())throw Error('平面视图已变化, 请重新导出');
  if(!Number.isSafeInteger(scale)||scale<1||scale*Math.max(width,height)>maxDimension||
    ![crop.left,crop.top,crop.width,crop.height].every(Number.isSafeInteger)||crop.width<1||crop.height<1||
    crop.left<0||crop.top<0||crop.left+crop.width>width||crop.top+crop.height>height)
    throw Error('输出尺寸无效, 请降低倍率');
  if(labels||options.idealMarkers||options.multiplicityMarkers)await loadFormulaFonts();
  signal.throwIfAborted();
  const blob=planeRasterSvg(element,options,width,height,crop,scale,transparent);
  const image=new Image(),url=URL.createObjectURL(blob);
  const abort=()=>image.removeAttribute('src');
  signal.addEventListener('abort',abort,{once:true});
  try{
    image.src=url;
    await image.decode();
    signal.throwIfAborted();
    if(!source.current())throw Error('平面视图已变化, 请重新导出');
    const canvas=document.createElement('canvas');
    canvas.width=crop.width*scale;canvas.height=crop.height*scale;
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('无法生成平面位图, 请降低倍率');
    ctx.drawImage(image,0,0);
    return {canvas,scale,sheet:source};
  }finally{
    signal.removeEventListener('abort',abort);
    URL.revokeObjectURL(url);
  }
}
