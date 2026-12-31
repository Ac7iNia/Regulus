import {OrthographicCamera,PerspectiveCamera,Vector3} from 'three/webgpu';
import type {DisplaySegment,DisplaySnapshot,SurfaceFocus,ViewOptions} from '@projective3d/contracts';
import type {Crop,PublicationFrame,PublicationOptions} from './publication.ts';
import type {LightOptions} from './publicationLighting';
import type {LayerIssue,CoverageCache} from './publicationSurfaces.ts';
import {samplingProjection} from './cameraScale.ts';
import {parallelProjection,shadingSlots} from './publicationParallel.ts';
import {unpackInk} from './publicationPacked.ts';
import {contourLimits,type ContourPool} from './publicationContours.ts';
import {publicationFootprint} from './publicationFootprint.ts';

type Camera=OrthographicCamera|PerspectiveCamera;
export type VectorOptions=PublicationOptions&{crop:Crop;light?:LightOptions;lighting?:boolean;pointScale:number;coordinated?:boolean};
export type Refine=(snapshot:DisplaySnapshot,focus:SurfaceFocus,radius:number,signal:AbortSignal)=>Promise<DisplaySnapshot|undefined>;
export type ProjectionResult={ink:NonNullable<PublicationFrame['ink']>;issues:LayerIssue[];coverage?:CoverageCache;gridIssues?:number};
export type ProjectionRequest={
  coordinated?:boolean;jobId?:number;
  pass?:'coverage'|'marks'|'shade';
  snapshot:DisplaySnapshot;camera:ReturnType<typeof freezeCamera>;width:number;height:number;
  options:ViewOptions;axes:readonly DisplaySegment[];spacing:number;target:number[];
  crop:Crop;scale:number;light?:LightOptions;lighting?:boolean;pointScale:number;
};
export type CaptureVector=(options:VectorOptions,refine:Refine|undefined,signal:AbortSignal,progress?:(fraction:number)=>void)=>
  Promise<ProjectionResult&{labels:PublicationFrame['labels'];current:()=>boolean}>;

export function freezeCamera(camera:Camera){
  camera.updateMatrixWorld();
  return {eye:camera instanceof PerspectiveCamera,near:camera.near,far:camera.far,
    projection:camera.projectionMatrix.toArray(),world:camera.matrixWorld.toArray(),
    coordinateSystem:camera.coordinateSystem,zoom:camera.zoom};
}
export function restoreProjection(data:ProjectionRequest['camera']){
  const camera=data.eye?new PerspectiveCamera():new OrthographicCamera();
  camera.near=data.near;camera.far=data.far;camera.zoom=data.zoom;
  camera.coordinateSystem=data.coordinateSystem;
  camera.projectionMatrix.fromArray(data.projection);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.matrix.fromArray(data.world);
  camera.matrix.decompose(camera.position,camera.quaternion,camera.scale);
  camera.matrixAutoUpdate=false;camera.updateMatrixWorld(true);
  return camera;
}

// Restrict the sampling frustum to the crop without changing the off-axis
// rays of the original camera. The sampler uses the local homogeneous depth.
export function paperProjection(camera:Camera,target:Vector3,width:number,height:number,crop:Crop,scale:number){
  const {left,top,width:w,height:h}=crop;
  if(![width,height,left,top,w,h].every(Number.isSafeInteger)||left<0||top<0||w<=0||h<=0||
     left+w>width||top+h>height||!(scale>0&&Number.isFinite(scale)))throw Error('矢量裁边尺寸无效');
  const p=samplingProjection(camera,target,width*scale,height*scale);
  const clip=p.clip.slice();
  for(let i=0;i<16;i+=4){
    clip[i]=(width*clip[i]+(width-2*left-w)*clip[i+3])/w;
    clip[i+1]=(height*clip[i+1]+(2*top+h-height)*clip[i+3])/h;
  }
  const focus:SurfaceFocus={center:p.center,clip,viewport:[w*scale,h*scale],unitsPerPixel:1/p.scale};
  return {focus,radius:p.radius};
}

export class ContourError extends Error {}
let nextId=0;
const counters=Object.keys(contourLimits) as (keyof typeof contourLimits)[];

// The single-worker path reserves the sum of the marks and coverage pools.
// Shade-only workers never trace contours. A retry reuses what remains;
// interrupted passes without a final report cannot return unused work.
function projectionBudget(cloneBytes:number){
  let sent=0;
  const pools=new Map<ProjectionRequest['pass'],ContourPool>();
  return (job:ProjectionRequest)=>{
    const {pass}=job;
    let pool=pools.get(pass);
    if(!pool){
      const factor=pass==='shade'?0:pass?1:2;
      pool={};
      for(const k of counters)pool[k]=factor*contourLimits[k];
      pools.set(pass,pool);
    }
    const bytes=publicationFootprint(job,cloneBytes-sent);
    sent+=bytes;
    if(sent>cloneBytes)throw Error('矢量投影复制超出任务预算 ('+sent+' / '+cloneBytes+' B)');
    const request={...job,jobId:++nextId,light:{...job.light,pool:{...pool}}};
    function settle(consumed?:ContourPool){
      for(const k of counters){
        const used=consumed?consumed[k]??0:pool![k]!;
        pool![k]=Math.max(0,pool![k]!-used);
      }
    }
    return {request,settle};
  };
}

export async function projectInWorker(request:ProjectionRequest,signal:AbortSignal,
  create=()=>new Worker(new URL('./projection.worker.ts',import.meta.url),{type:'module'}),progress?:(fraction:number)=>void,
  {timeoutMs=180000,cloneBytes=512*1024*1024}={}):Promise<ProjectionResult>{
  signal.throwIfAborted();
  const slots=shadingSlots(request);
  const reserve=projectionBudget(cloneBytes);
  const controller=new AbortController();
  const abort=()=>controller.abort(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(()=>controller.abort(Error('矢量投影超时 ('+timeoutMs+' ms)')),timeoutMs);
  const run=(job:ProjectionRequest,stop:AbortSignal)=>singleProjection(reserve(job),stop,create);
  const attempt=(job:ProjectionRequest)=>slots?parallelProjection(job,controller.signal,slots,run,progress):run(job,controller.signal);
  try{
    return await attempt(request);
  }catch(error){
    controller.signal.throwIfAborted();
    if(!(error instanceof ContourError)||!request.light?.balanced)throw error;
    // Recompute the entire topology once at tighter tolerance. Do not
    // publish the new outline under the compact profile's cache key.
    const {ink,issues}=await attempt({...request,light:{...request.light,balanced:false,coverage:{issues:[]}}});
    return {ink,issues};
  }finally{
    clearTimeout(timer);
    signal.removeEventListener('abort',abort);
    controller.abort();
  }
}

async function singleProjection({request,settle}:ReturnType<ReturnType<typeof projectionBudget>>,signal:AbortSignal,create:()=>Worker){
  signal.throwIfAborted();
  const worker=create();
  let consumed:ContourPool|undefined;
  let stop:()=>void;
  try{
    return await new Promise<ProjectionResult>((resolve,reject)=>{
      stop=()=>reject(signal.reason);
      signal.addEventListener('abort',stop,{once:true});
      worker.onmessage=({data})=>{
        if(signal.aborted||!data||(request.coordinated||data.jobId!==undefined)&&request.jobId!==data.jobId)return;
        const {jobId:_,consumed:work,packed,...rest}=data;
        consumed=work??{};
        if(data.error)return reject(data.retryContour?new ContourError(data.error):new Error(data.error));
        if(!packed)return resolve(rest);
        try{resolve({...rest,ink:unpackInk(packed,true)});}
        catch(error){reject(error);}
      };
      worker.onmessageerror=worker.onerror=()=>reject(new Error('矢量投影失败'));
      // No transfer list. Display buffers remain live in the viewport.
      worker.postMessage(request);
    });
  }finally{
    signal.removeEventListener('abort',stop!);
    settle(consumed);
    worker.onmessage=()=>{};
    worker.onerror=worker.onmessageerror=null;
    worker.terminate();
  }
}
