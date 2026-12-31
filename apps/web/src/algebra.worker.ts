import type {AlgebraTask} from './algebraCompute.ts';
import {runAlgebraTask} from './algebraComputeTask.ts';
import {worksheetReady} from './worksheetKernel.ts';

self.onmessage=async({data}:MessageEvent<AlgebraTask>)=>{
  await worksheetReady;
  self.postMessage(runAlgebraTask(data));
};
