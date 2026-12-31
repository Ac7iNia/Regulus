import {study} from '@projective3d/library';
import {measureMetric,studyMetric} from '@projective3d/basic/tetrahedron';
import {formulaText} from '@projective3d/basic';
import type {StudyTaskRequest} from './studyTask';
import {createMathKernel} from '@projective3d/kernel';
import kernelUrl from '../../../packages/kernel/generated/math_kernel.wasm?url';

self.onmessage=async(event:MessageEvent<StudyTaskRequest>)=>{
  try{
    const request=event.data;
    if(request.mode==='measure'){
      const response=await fetch(kernelUrl);
      if(!response.ok)throw new Error('无法读取数学内核');
      const kernel=await createMathKernel(await response.arrayBuffer());
      self.postMessage({values:measureMetric(kernel,request.points)});return;
    }
    const report=request.mode==='metric'?studyMetric(request.family,
      request.source.includes('\\')?formulaText(request.source):request.source,request.values,request.metricInput):study(request);
    if(JSON.stringify(report).length>262144)throw new Error('结果过长, 请分段研究');
    self.postMessage({report});
  }
  catch(error){self.postMessage({error:error instanceof Error?error.message:String(error)});}
};
