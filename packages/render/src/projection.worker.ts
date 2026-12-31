import {runProjection} from './publicationRun.ts';
import {ContourError,type ProjectionRequest} from './publicationJob.ts';
import {meshStorage,packInk} from './publicationPacked.ts';

self.onmessage=({data}:MessageEvent<ProjectionRequest>)=>{
  const {jobId,light}=data;
  const initial={...light?.pool};
  function consumed(){
    const work={...initial};
    for(const k of Object.keys(work) as (keyof typeof work)[])work[k]=initial[k]!-light!.pool![k]!;
    return work;
  }
  try{
    const result=runProjection(data);
    const {ink,...rest}=result;
    // All mesh buffers were created for this job, never by the viewport.
    const transfer=meshStorage(ink);
    const packed=data.coordinated?packInk(ink):undefined;
    if(packed)transfer.push(packed.points.buffer);
    self.postMessage({jobId,consumed:consumed(),...packed?{...rest,packed}:result},{transfer});
  }catch(error){self.postMessage({jobId,consumed:consumed(),retryContour:error instanceof ContourError,error:error instanceof Error?error.message:String(error)});}
};
