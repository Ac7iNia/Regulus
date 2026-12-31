import {createMathKernel} from '@projective3d/kernel';
import kernelUrl from '../../../packages/kernel/generated/math_kernel.wasm?url';
import {createLineAnalyzer,type AtlasRequest} from './lineStudy.ts';
const init=fetch(kernelUrl).then(r=>r.arrayBuffer()).then(createMathKernel).then(createLineAnalyzer);
self.onmessage=async({data:{request,revision}}:MessageEvent<{request:AtlasRequest;revision:number}>)=>{
  try{self.postMessage({revision,study:(await init)(request)});}
  catch{self.postMessage({revision,study:{cards:[],points:{},warning:'本次直线分析无法完成'}});}
};
