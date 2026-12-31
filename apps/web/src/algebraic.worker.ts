import {inspectAlgebraic} from '@projective3d/basic';
import {createMathKernel} from '@projective3d/kernel';
import type {GeometryValue} from '@projective3d/contracts';
import url from '../../../packages/kernel/generated/math_kernel.wasm?url';

export type AlgebraicReport=ReturnType<typeof inspectAlgebraic>;
export type AlgebraicRequest={inspectAlgebraic:true;revision:number;objectId:string;value:GeometryValue;
  completed?:AlgebraicReport['completed']};
export type AlgebraicReply=Pick<AlgebraicRequest,'objectId'|'revision'>&
  ({report:AlgebraicReport;partial?:boolean}|{error:string});

// A separate worker is disposable even during synchronous exact elimination.
// It never owns the document evaluator or any of its pending drag replies.
self.onmessage=async({data}:{data:AlgebraicRequest})=>{
  const {revision,objectId,value}=data;
  try{
    const response=await fetch(url);
    if(!response.ok)throw new Error('数学内核加载失败');
    const kernel=await createMathKernel(await response.arrayBuffer());
    const report=inspectAlgebraic(value,kernel,true,partial=>{
      self.postMessage({revision,objectId,report:partial,partial:true} satisfies AlgebraicReply);
    },data.completed);
    self.postMessage({revision,objectId,report} satisfies AlgebraicReply);
  }catch(e){
    self.postMessage({revision,objectId,error:e instanceof Error?e.message:'无法认证'} satisfies AlgebraicReply);
  }
};
