import type {PublicationInfo,PublicationOptions,PublicationArt} from '@projective3d/render';
import {surfaceRimEnabled} from '@projective3d/contracts';
import {maxPdfPixels,vectorPdfSize} from './publishPdf.ts';

export const ratios={'1:1':[1,1],'4:3':[4,3],'16:9':[16,9],'3:4':[3,4],'9:16':[9,16]} as const;
export const paperSizes={
  A3:[297,420],'A3-wide':[420,297],A4:[210,297],'A4-wide':[297,210],
  A5:[148,210],'A5-wide':[210,148],B5:[176,250],'B5-wide':[250,176],
} as const;
export function isPaper(frame:unknown):frame is keyof typeof paperSizes{
  return typeof frame==='string'&&Object.hasOwn(paperSizes,frame);
}
export const fontSizes=[14,16,18,21,24,28,32];
export const texSizes=[5,6,7,8,9,10,10.95,11,12,14,14.4,17.28,20.74,24.88];
export const minLabelPt=1,maxLabelPt=144;
export function validLabelPt(value:unknown):value is number{
  return typeof value==='number'&&value>=minLabelPt&&value<=maxLabelPt;
}
// All coordinates in PublicationPage are PDF big points (72 per inch).
// A TeX point is 1/72.27 inch. Convert the entire em box once, including
// script shifts, rules and accents, independently of the stroke scale.
export function labelUnit({fontSize,labelSizePt}:{fontSize?:number;labelSizePt?:number},styleUnit:number,sourceSize:number){
  if(labelSizePt!==undefined){
    if(!validLabelPt(labelSizePt))throw Error('标签字号无效');
    return labelSizePt*72/72.27/sourceSize;
  }
  return fontSize===undefined||sourceSize===fontSize?styleUnit:styleUnit*fontSize/sourceSize;
}
type Insets={left:number;top:number;right:number;bottom:number};
type Crop={left:number;top:number;width:number;height:number};
// Centre in view fractions and size relative to the largest fitting sheet.
export type PaperCrop={x:number;y:number;size:number};
// The source image's top left in fractions of the uncropped view.
export type Placement={x:number;y:number;zoom:number};
export type DrawingWindow=Placement&{crop:Crop}; // x,y in crop-local CSS pixels
export const minZoom=.1,maxZoom=4;
export function fitPlacement({width,height}:PublicationInfo,crop:Crop,{zoom,x,y}:Placement):Placement{
  // Keep at least a strip of the source inside the frame, even on resize.
  function fit(p:number,start:number,length:number,total:number){
    const overlap=Math.min(length,zoom*total,8)/2;
    return Math.max((start+overlap)/total-zoom,Math.min(p,(start+length-overlap)/total));
  }
  return {zoom,x:fit(x,crop.left,crop.width,width),y:fit(y,crop.top,crop.height,height)};
}
function drawingWindow(info:PublicationInfo,crop:Crop,placement:Placement):DrawingWindow{
  const {x,y,zoom}=fitPlacement(info,crop,placement);
  const dx=x*info.width-crop.left,dy=y*info.height-crop.top;
  // Invert the preview transform. The projection worker requires an integral
  // viewport inside the camera. Keep the fractional remainder for page layout.
  const left=Math.max(0,Math.floor(-dx/zoom)),top=Math.max(0,Math.floor(-dy/zoom));
  const right=Math.min(info.width,Math.ceil((crop.width-dx)/zoom));
  const bottom=Math.min(info.height,Math.ceil((crop.height-dy)/zoom));
  return {crop:{left,top,width:right-left,height:bottom-top},x:dx+left*zoom,y:dy+top*zoom,zoom};
}
export type Framing='full'|keyof typeof ratios|keyof typeof paperSizes|Insets;
export type PrintOptions=Omit<PublicationOptions,'crop'|'vector'|'illustration'>&{
  /** Fixed TeX points for vector output. Absent in legacy pixel mode. */
  labelSizePt?:number;
  planeStyles?:boolean;
  fontSize:number;halo:boolean;format:'png'|'svg'|'pdf'|'litPdf'|'tikz'|'photoPdf'|'mixedSvg';framing:Framing;
  paperCrop?:PaperCrop;
  /** Absent follows the camera. Zero is the explicit publication diffuse finish. */
  gloss?:number;
  paperWidthMm?:number;dpi?:number;fixedStyle?:boolean;compatible?:boolean;fineLight?:boolean;placement?:Placement;
};
// Physical sizes and the error reference are independent of the raster device.
export function paperMetrics({width,height}:{width:number;height:number},
  {paperWidthMm,dpi=600,fixedStyle,framing,placement}:Pick<PrintOptions,'paperWidthMm'|'dpi'|'fixedStyle'|'placement'>&{framing?:Framing},split=0){
  const paper=isPaper(framing)?paperSizes[framing]:undefined;
  const pageWidthPt=paper?paper[0]*72/25.4:paperWidthMm===undefined?vectorPdfSize(width,height,1).width:paperWidthMm*72/25.4;
  const pageHeightPt=paper?paper[1]*72/25.4:pageWidthPt*height/width;
  const unit=(paper?Math.max(pageWidthPt/width,pageHeightPt/height)*(1-split):pageWidthPt*(1-split)/width)*(placement?.zoom??1);
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0)||!(split>=0&&split<1)||
     ![300,600,1200].includes(dpi)||![pageWidthPt,pageHeightPt].every(n=>n>0&&n<=14400)||
     !Number.isFinite(.75/unit))throw new Error('矢量页面尺寸或精度无效');
  return {pageWidthPt,pageHeightPt,dpi,scale:unit*dpi/72,pointScale:fixedStyle?.75/unit:1};
}
export function vectorFormat(format:PrintOptions['format']){
  return format==='litPdf'||format==='pdf'||format==='tikz'||format==='svg';
}
export function scalesFor(info:PublicationInfo,pdfCrop?:{width:number;height:number}){
  if(![info.width,info.height,info.maxDimension].every(n=>Number.isSafeInteger(n)&&n>0))return [];
  // The GPU draws the entire source before copying a crop. PDF encoding,
  // by contrast, only needs the cropped area.
  return [1,2,3,4].filter(n=>n*Math.max(info.width,info.height)<=info.maxDimension&&
    (!pdfCrop||n*n*pdfCrop.width*pdfCrop.height<=maxPdfPixels));
}
export function printDefaults(info:PublicationInfo):PrintOptions{
  const {labels,plane,axes}=info.options;
  return {scale:scalesFor(info).includes(2)?2:1,transparent:false,labels,plane,axes,fontSize:21,labelSizePt:10,halo:true,format:'png',framing:'full'};
}
export function insets({width,height}:PublicationInfo,frame:Framing,paperCrop?:PaperCrop):Insets{
  if(typeof frame==='object'){
    const fit=(n:number,span:number)=>Number.isFinite(n)?Math.max(0,Math.min(Math.round(n),span-1)):0;
    const left=fit(frame.left,width),top=fit(frame.top,height);
    return {left,top,right:fit(frame.right,width-left),bottom:fit(frame.bottom,height-top)};
  }
  if(isPaper(frame)){
    // Enclose the physical sheet in whole CSS pixels. The page clip trims
    // the subpixel excess without stretching the camera projection.
    const [w,h]=paperSizes[frame];
    const byWidth=width*h<=height*w;
    const span=Math.max(1,Math.round((byWidth?width:height)*(paperCrop?.size??1)));
    const dx=width-(byWidth?span:Math.ceil(span*w/h));
    const dy=height-(byWidth?Math.ceil(span*h/w):span);
    const left=paperCrop?Math.max(0,Math.min(dx,Math.round(width*(paperCrop.x-.5)+dx/2))):Math.floor(dx/2);
    const top=paperCrop?Math.max(0,Math.min(dy,Math.round(height*(paperCrop.y-.5)+dy/2))):Math.floor(dy/2);
    return {left,right:dx-left,top,bottom:dy-top};
  }
  if(frame!=='full'){
    const [w,h]=ratios[frame],count=Math.floor(Math.min(width/w,height/h));
    if(count>0){
      const dx=width-count*w,dy=height-count*h;
      return {left:Math.floor(dx/2),top:Math.floor(dy/2),right:Math.ceil(dx/2),bottom:Math.ceil(dy/2)};
    }
  }
  return {left:0,top:0,right:0,bottom:0};
}
export function printRequest(settings:PrintOptions,info:PublicationInfo){
  const {left,top,right,bottom}=insets(info,settings.framing,settings.paperCrop);
  const crop={left,top,width:info.width-left-right,height:info.height-top-bottom};
  const allowed=scalesFor(info,settings.format==='pdf'||settings.format==='photoPdf'?crop:undefined);
  // SVG retains the legacy raster preference for callers of printRequest.
  // Pure SVG, PDF and TiKZ use paperMetrics for actual projection.
  const scale=settings.format==='litPdf'||settings.format==='pdf'||settings.format==='tikz'?1:allowed.filter(n=>n<=settings.scale).at(-1)??1;
  const source=settings.placement?drawingWindow(info,crop,settings.placement):undefined;
  // Raster capture reads only the source portion intersecting the page.
  // Keep its pixel density separate from vector paper projection.
  const vector=vectorFormat(settings.format);
  // Resolve the live camera only for this request. Keep its rim out of the
  // persistent bitmap preference and include the resolved light in both caches.
  const followView=settings.gloss===undefined;
  const light=settings.format==='litPdf'?{
    followView,gloss:settings.gloss??0,transparent:!!settings.transparent,
    surfaceRim:followView&&surfaceRimEnabled(info.options??{}),twoSidedColor:followView&&!!info.options?.twoSidedColor,
    balanced:!settings.fineLight,meshMode:settings.compatible?4 as const:'auto' as const
  }:undefined;
  return {...settings,scale,crop,light,drawing:vector?source:undefined,rasterDrawing:vector?undefined:source};
}

const previousKey='projective3d.publication.v1',preferencesKey='projective3d.publication.v2';
export function readArt(data?:Partial<PublicationArt>|null):PublicationArt|undefined{
  if(data?.preset!=='pearl'&&data?.preset!=='mint')return;
  const {preset,rotation,gloss,originalColors,preserveOpacity}=data;
  return {preset,
    ...(typeof rotation==='number'&&Number.isFinite(rotation)&&Math.abs(rotation)<=180&&{rotation}),
    ...(typeof gloss==='number'&&gloss>=0&&gloss<=1&&{gloss}),
    ...(typeof originalColors==='boolean'&&{originalColors}),
    ...(typeof preserveOpacity==='boolean'&&{preserveOpacity})};
}

export function changeArt(current:PrintOptions,preset?:PublicationArt['preset']):PrintOptions{
  const {art,...base}=current;
  if(!preset)return base;
  return {...base,art:{...art,preset}};
}

function readPreferences(data:string|null,info:PublicationInfo):PrintOptions|undefined{
  if(!data)return;
  try{
    const {scale,transparent,labels,idealMarkers,multiplicityMarkers,surfaceRim,plane,axes,fontSize,planeStyles,labelSizePt,halo,format,framing,width,height,art:raw,paperWidthMm,dpi,fixedStyle,version,gloss,compatible,fineLight,placement,paperCrop}=JSON.parse(data);
    if(version!==undefined&&version!==2)return;
    const art=readArt(raw);
    if(![1,2,3,4].includes(scale)||!fontSizes.includes(fontSize)||!['png','svg','pdf','litPdf','tikz','photoPdf','mixedSvg'].includes(format)
        ||![transparent,labels,plane,axes,halo].every(v=>typeof v==='boolean'))return;
    let frame:Framing;
    if(typeof framing==='string'){
      if(framing!=='full'&&!Object.hasOwn(ratios,framing)&&!isPaper(framing))return;
      frame=framing as Framing;
    }else{
      const {left,right,top,bottom}=framing;
      if(![width,height,left,right,top,bottom].every(v=>Number.isSafeInteger(v)&&v>=0)
        ||left+right>=width||top+bottom>=height)return;
      // Custom borders are entered in CSS pixels but restored proportionally on another view.
      frame=insets(info,{left:left/width*info.width,right:right/width*info.width,
        top:top/height*info.height,bottom:bottom/height*info.height});
    }
    return {scale,transparent,labels,plane,axes,fontSize,halo,format,framing:frame,...(art&&{art}),
      ...(isPaper(frame)&&paperCrop&&[paperCrop.x,paperCrop.y,paperCrop.size].every(n=>Number.isFinite(n)&&n>=0&&n<=1)&&paperCrop.size>0&&
        {paperCrop:{x:paperCrop.x,y:paperCrop.y,size:paperCrop.size}}),
      ...(typeof surfaceRim==='boolean'&&{surfaceRim}),
      ...(typeof idealMarkers==='boolean'&&{idealMarkers}),
      ...(typeof multiplicityMarkers==='boolean'&&{multiplicityMarkers}),
      ...(typeof planeStyles==='boolean'&&{planeStyles}),
      ...(validLabelPt(labelSizePt)&&{labelSizePt}),
      ...(placement&&[placement.x,placement.y,placement.zoom].every(Number.isFinite)&&placement.zoom>=minZoom&&placement.zoom<=maxZoom&&
        {placement:{x:placement.x,y:placement.y,zoom:placement.zoom}}),
      ...(paperWidthMm>0&&Number.isFinite(paperWidthMm)&&{paperWidthMm}),...([300,600,1200].includes(dpi)&&{dpi}),
      ...(typeof fixedStyle==='boolean'&&{fixedStyle}),
      ...(version===2&&typeof gloss==='number'&&gloss>=0&&gloss<=1&&{gloss}),
      ...(version===2&&typeof fineLight==='boolean'&&{fineLight}),
      ...(version===2&&typeof compatible==='boolean'&&{compatible})};
  }catch{return;}
}

export function publicationPreferences(storage:()=>Pick<Storage,'getItem'|'setItem'|'removeItem'>){
  const cameras=new Map<string,PrintOptions>();
  return {
    forCamera(id:string,info:PublicationInfo){
      let saved:PrintOptions|undefined;
      try{saved=readPreferences(storage().getItem(preferencesKey)??storage().getItem(previousKey),info);}catch{/* Private storage may be unavailable. */}
      return {preferred:cameras.get(id)??saved??printDefaults(info),remember:!!saved,warning:''};
    },
    update(id:string,info:PublicationInfo,preferred:PrintOptions,remember:boolean,wasRemembered:boolean){
      cameras.set(id,preferred);
      let warning='';
      try{
        if(remember){
          const {width,height}=info;
          const {scale,transparent,labels,plane,axes,fontSize,labelSizePt,halo,format,framing,paperWidthMm,dpi,fixedStyle,gloss,compatible,fineLight}=preferred;
          storage().setItem(preferencesKey,JSON.stringify({version:2,planeStyles:preferred.planeStyles,gloss,compatible,fineLight,width,height,scale,transparent,labels,plane,axes,fontSize,labelSizePt,halo,format,paperWidthMm,dpi,fixedStyle,placement:preferred.placement,art:readArt(preferred.art),
            paperCrop:isPaper(framing)?preferred.paperCrop:undefined,
            surfaceRim:preferred.surfaceRim,idealMarkers:preferred.idealMarkers,multiplicityMarkers:preferred.multiplicityMarkers,
            framing:typeof framing==='object'?insets(info,framing):framing}));
        }else if(wasRemembered){storage().removeItem(preferencesKey);storage().removeItem(previousKey);}
      }catch{
        warning=remember?'无法记住设置':'无法清除已保存的设置';
        remember=wasRemembered;
      }
      return {preferred,remember,warning};
    },
  };
}
export function encodePng(canvas:HTMLCanvasElement){
  return new Promise<Blob>((resolve,reject)=>{
    canvas.toBlob(blob=>blob?.size&&blob.type==='image/png'?resolve(blob):reject(new Error('无法生成 PNG, 请降低倍率')),'image/png');
  });
}

export type ExportImage={blob:Blob;width:number;height:number;layers?:string;preview?:Blob;diagnostics?:string[];current?:()=>boolean;
  labelProof?:import('./vectorLabelLayout.ts').LabelPreview;
  displayOrder?:readonly (readonly [string,string,string])[]};
// A late encoder must not replace the next camera's preview. Revoke each URL
// on replacement and never allocate one for an already discarded result.
export function previewJob(render:(signal:AbortSignal)=>Promise<HTMLCanvasElement|ExportImage>,
  ready:(url:string,width:number,height:number,layers?:string,previewUrl?:string,diagnostics?:string[])=>void,
  failed:(message:string)=>void){
  const abort=new AbortController(),urls:string[]=[];
  let started=false;
  function reference(blob:Blob){
    const url=URL.createObjectURL(blob);urls.push(url);return url;
  }
  function release(){while(urls.length)URL.revokeObjectURL(urls.pop()!);}
  async function run(){
    if(started||abort.signal.aborted)return;
    started=true;
    try{
      const canvas=await render(abort.signal);
      if(abort.signal.aborted)return;
      const blob='blob' in canvas?canvas.blob:await encodePng(canvas);
      if(abort.signal.aborted)return;
      if(!blob.size)throw new Error('未能生成图像, 请降低倍率');
      const url=reference(blob);
      if('blob' in canvas&&canvas.diagnostics?.length)ready(url,canvas.width,canvas.height,canvas.layers,canvas.preview?reference(canvas.preview):undefined,canvas.diagnostics);
      else if('blob' in canvas&&canvas.preview)ready(url,canvas.width,canvas.height,canvas.layers,reference(canvas.preview));
      else ready(url,canvas.width,canvas.height,'blob' in canvas?canvas.layers:undefined);
    }catch(e){
      release();
      if(!abort.signal.aborted)failed(e instanceof Error?e.message:'导出失败');
    }
  }
  return {run,cancel(){abort.abort();release();}};
}
