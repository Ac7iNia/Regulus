import {createMathKernel} from '@projective3d/kernel';
import kernelUrl from '../../../packages/kernel/generated/math_kernel.wasm?url';
import {replayFrames} from './traceReplayCompute.ts';
import type {TraceFrame,TraceReplayTask} from './traceReplay.ts';

const scope=globalThis as unknown as {
  onmessage:(event:MessageEvent<TraceReplayTask>)=>void;
  postMessage:(message:TraceFrame|{done:true})=>void;
};
scope.onmessage=async({data})=>{
  try{
    const response=await fetch(kernelUrl);
    if(!response.ok)return;
    const kernel=await createMathKernel(await response.arrayBuffer());
    const start=performance.now();
    for(const frame of replayFrames(data,kernel)){
      scope.postMessage(frame);
      if(performance.now()-start>500)break;
    }
  }catch{/* Optional display work must not interrupt the live calculation. */}
  finally{scope.postMessage({done:true});}
};
