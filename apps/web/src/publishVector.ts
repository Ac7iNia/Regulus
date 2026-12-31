import type {PublicationFrame} from '@projective3d/render';
import {layoutTransfer,packInk,type PackedInk} from '@projective3d/render/publication-packed';
import type {LayoutJob} from './vectorCoordinator.ts';
import type {PublicationPage} from '@projective3d/contracts';
import type {PageComposition} from './publishPage.ts';
import type {DrawingWindow} from './publicationSettings.ts';
import {loadFormulaFonts} from './formulaFonts.ts';
import {vectorLabels} from './publishLabels.ts';
import {drawingPlacement} from './vectorPlacement.ts';
import {placeInk,placeText} from './vectorLayout.ts';
import {labelKey,labelPainter,type LabelLayout} from './vectorLabelLayout.ts';
import {pageBuilder,rectangle,validatePublicationPage} from './vectorModel.ts';
import {vectorPdfSize} from './publishPdf.ts';
import {encodePageAsync,type VectorTarget} from './vectorDocument.ts';

export {vectorPdfSize};

const largePages=new WeakMap<PublicationPage,{owned:ArrayBuffer[];layout?:LayoutJob}>();
export function isLargePage(page:PublicationPage){return largePages.has(page);}

type Request={
  labelLayout?:LabelLayout;
  issues?:readonly {objectId:string;reason:string;bounds:readonly [number,number,number,number]}[];
  width:number;height:number;dpi?:number;pageWidthPt?:number;pageHeightPt?:number;fixedStyle?:boolean;
  drawing?:DrawingWindow;
  ink:NonNullable<PublicationFrame['ink']>;labels:PublicationFrame['labels'];
  fontSize:number;labelSizePt?:number;halo:boolean;transparent:boolean;composition?:PageComposition;
};
export function buildPublicationPage(request:Request,signal:AbortSignal){
  return buildPage(request,signal);
}
export async function buildPreparedPage(request:Request,signal:AbortSignal){
  signal.throwIfAborted();
  return buildPage(request,signal,typeof Worker==='undefined'?undefined:packInk(request.ink));
}
async function buildPage(request:Request,signal:AbortSignal,packed?:PackedInk){
  signal.throwIfAborted();
  const {fixedStyle,ink,labels,halo,transparent,composition}=request;
  const {w,h,unit,pos,source,styleUnit,left,top,right,bottom}=drawingPlacement(request);
  const builder=pageBuilder(w,h),{page}=builder;
  if(request.dpi!==undefined)page.dpi=request.dpi;
  if(!transparent)builder.paint(page.root,builder.path(rectangle(0,0,w,h)),{part:'paper'},{color:'white'});
  for(const {objectId,reason,bounds:[l,t,r,b]} of request.issues??[]){
    page.diagnostics.push({origin:{objectId},reason,boundsPt:[pos.x+l*pos.k,pos.y+t*pos.k,pos.x+r*pos.k,pos.y+b*pos.k]});
  }
  // Keep ink, labels and mesh patches out of the margins and text column.
  const clip=rectangle(left,top,right-left,bottom-top);
  const scene=builder.group({part:'drawing'},[builder.clip(builder.path(clip))]);
  page.root.items.push(scene);
  const owned=packed?layoutTransfer(ink,packed):placeInk(builder,scene,ink,pos,styleUnit);
  if(labels.length){
    await loadFormulaFonts();
    signal.throwIfAborted();
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=1;
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('无法测量公式标签');
    const shifts=request.labelLayout?.shifts;
    const {records,fontSize,unit:labelScale}=vectorLabels(ctx,labels,source,request,pos.k,styleUnit,
      shifts?i=>!!shifts[labelKey(labels[i])]:undefined);
    const drawLabel=labelPainter(builder,request.labelLayout,[left,top,right,bottom]);
    for(const {label,marks,color} of records)await drawLabel(label.axis?{}:label,scene,{part:'label'},
      marks,color,{...pos,k:labelScale},halo,fontSize,signal);
  }
  const shrink=await placeText(builder,composition,fixedStyle?.75:unit,signal);
  signal.throwIfAborted();
  if(packed)largePages.set(page,{owned,layout:{packed,pos,styleUnit}});
  else if(validatePublicationPage(page).pageBytes>=1024*1024)largePages.set(page,{owned});
  return {page,shrink};
}

type Output={blob:Blob;preview?:Blob};
let nextJob=0;
async function workerJob(page:PublicationPage,target:VectorTarget,signal:AbortSignal,
  transfer:ArrayBuffer[]=[],proof=false,layout?:LayoutJob):Promise<Output>{
  signal.throwIfAborted();
  const jobId=++nextJob;
  const worker=new Worker(new URL('./vectorEncode.worker.ts',import.meta.url),{type:'module'});
  let abort:()=>void;
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await new Promise<Output>((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      timer=setTimeout(()=>reject(Error('矢量编码超时 (180000 ms)')),180000);
      signal.addEventListener('abort',abort,{once:true});
      worker.onerror=worker.onmessageerror=()=>reject(new Error('矢量编码失败'));
      worker.onmessage=({data})=>{
        if(data?.jobId!==jobId||signal.aborted)return;
        if(data.error){
          const {statistics}=data;
          if(statistics?.largest)Object.freeze(statistics.largest);
          reject(new Error(data.error,statistics?{cause:Object.freeze(statistics)}:undefined));
        }
        else if(!data.blob?.size||proof&&!data.preview?.size)reject(new Error('矢量编码结果不完整'));
        else resolve({blob:data.blob,preview:data.preview});
      };
      worker.postMessage({jobId,page,target,proof,layout},transfer);
    });
  }finally{
    clearTimeout(timer);
    signal.removeEventListener('abort',abort!);
    worker.onmessage=worker.onerror=worker.onmessageerror=null;
    worker.terminate();
  }
}

// Public encoding never consumes a caller's page. Only a dialog-owned page
// that has left the cache can give up its layout allocations.
export async function encode(page:PublicationPage,target:VectorTarget,signal:AbortSignal):Promise<Blob>{
  signal.throwIfAborted();
  if(typeof Worker==='undefined')return encodePageAsync(page,target);
  return (await workerJob(page,target,signal)).blob;
}

export async function encodePreparedPage(page:PublicationPage,target:VectorTarget,signal:AbortSignal,
  release:()=>void,proof?:Blob):Promise<Output>{
  signal.throwIfAborted();
  const prepared=largePages.get(page);
  if(prepared&&typeof Worker!=='undefined'){
    const {owned,layout}=prepared;
    if(layout){
      release();
      return workerJob(page,target,signal,owned,target==='tikz',layout);
    }
    if(target==='pdf'&&owned.length){
      release();
      return workerJob(page,target,signal,owned);
    }
    if(target==='tikz'&&!proof)return workerJob(page,target,signal,[],true);
  }
  const blob=await encode(page,target,signal);
  const preview=target==='tikz'?proof??await encode(page,'tikzProof',signal):undefined;
  return {blob,preview};
}
