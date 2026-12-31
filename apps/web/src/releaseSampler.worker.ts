import {implicitPreview} from '@projective3d/library';
import {releaseJobs,type ReleaseRequest,type ReleaseReply} from './releaseSampler.ts';

const scope=globalThis as unknown as {
  onmessage:(event:MessageEvent<ReleaseRequest>)=>void;
  postMessage:(message:ReleaseReply,transfer?:ArrayBuffer[])=>void;
};
const resolveJob=releaseJobs();
function sample(request:ReleaseRequest){
  const {id}=request,job=resolveJob(request);
  const {equation,resolution,radius,surfaceFocus,surfacePreview}=job;
  const result=implicitPreview({kind:'surface',points:[],equations:[equation]},resolution,radius,undefined,surfaceFocus,surfacePreview);
  if(result.status==='valid'&&!result.sampledMap){
    // The parent owns the construction and its exact value. Transfer
    // only the display outcome, including a valid empty intersection.
    const {display,displayReason}=result;
    scope.postMessage({id,meshless:{display,displayReason}});
    return;
  }
  if(result.status==='valid'&&result.sampledMap){
    // Copy out of the sampler's own cache. World coordinates stay f64
    // until the ordinary math worker applies its edge rounding guard.
    const m=result.sampledMap,vertices=new Float64Array(m.vertices),indices=new Uint32Array(m.indices);
    const normals=new Float32Array(m.normals);
    for(let i=0;i<normals.length;i++)if(!Number.isFinite(normals[i]))return scope.postMessage({id});
    scope.postMessage({id,mesh:{...m,vertices,normals,indices}},[vertices.buffer,normals.buffer,indices.buffer]);
    return;
  }
  scope.postMessage({id});
}
scope.onmessage=({data})=>{
  try{sample(data);}
  catch{scope.postMessage({id:data.id,failed:true});}
};
