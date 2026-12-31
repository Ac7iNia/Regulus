import {createMathKernel} from '@projective3d/kernel';
import {IncrementalEvaluator} from '@projective3d/document';
import kernelUrl from '../../../packages/kernel/generated/math_kernel.wasm?url';
import {createRegistry} from './toolkit.ts';
import {sampleDetail} from './detailSampling.ts';
import type {DetailReply} from './viewDetail.ts';
import {unpackDetailRequest,type DetailPacket} from './weightTransfer.ts';

const scope=globalThis as unknown as {
  onmessage:(event:MessageEvent<{id:number;request:DetailPacket}>)=>void;
  postMessage:(message:DetailReply,transfer?:ArrayBuffer[])=>void;
};
const registry=createRegistry();
const ready=fetch(kernelUrl).then(r=>r.arrayBuffer()).then(createMathKernel);
scope.onmessage=async({data:{id,request:packet}})=>{
  try{
    const request=unpackDetailRequest(packet);
    const sampledMap=sampleDetail(request,await ready,registry);
    if(sampledMap){
      const {value}=request.source;
      const {reply,transfer}=IncrementalEvaluator.prepareTransfer({revision:id,computed:[],results:[
        [request.source.id,{status:'valid',value,display:[],sampledMap}]
      ]});
      const result=reply.results[0][1];
      if(result.status==='valid'){scope.postMessage({id,mesh:result.sampledMap},transfer);return;}
    }
  }catch{/* Keep the current display when the refining chart is unavailable. */}
  scope.postMessage({id});
};
