import {encodePageAsync} from './vectorDocument.ts';
import {completeLayout} from './vectorCoordinator.ts';

self.onmessage=async({data})=>{
  const {jobId,page,target,proof}=data;
  try{
    if(data.layout)completeLayout(page,data.layout);
    const blob=await encodePageAsync(page,target);
    const preview=proof?await encodePageAsync(page,'tikzProof'):undefined;
    self.postMessage({jobId,blob,preview});
  }catch(error){
    const cause=error instanceof Error?error.cause:undefined;
    const statistics=cause&&typeof cause==='object'&&'failedStage' in cause?cause:undefined;
    self.postMessage({jobId,statistics,error:error instanceof Error?error.message:'矢量编码失败'});
  }
};
