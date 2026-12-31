import type {DisplayVector3} from '@projective3d/contracts';
import type {CurveTask} from './curvePicking.ts';

export type PickBatch=CurveTask[]&{remaining:number};
export type PickResults=(DisplayVector3|undefined)[]&{pending?:number[]};

// One deferred pointer query at most per viewport. A changing camera or
// document may invalidate the request while BigInt subdivision is busy.
export function curvePickRetry(create=()=>new Worker(new URL('./curvePick.worker.ts',import.meta.url),{type:'module'})){
  let worker:Worker|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  function cancel(){
    worker?.terminate();worker=undefined;
    clearTimeout(timer);timer=undefined;
  }
  function run(tasks:CurveTask[],finish:(hits:(DisplayVector3|undefined)[])=>void){
    cancel();
    try{
      const job=worker=create();
      const settle=(hits:(DisplayVector3|undefined)[])=>{
        if(worker!==job)return;
        cancel();finish(hits);
      };
      // Bound the structured clone per message. A single worker shares
      // the isolation deadline and answers in the original depth order.
      const hits:(DisplayVector3|undefined)[]=[],pending:number[]=[];
      let replay=0;
      const send=()=>{
        const remaining=tasks.length-hits.length;
        const batch=remaining?tasks.slice(hits.length,hits.length+32):pending.slice(replay,replay+32).map(i=>tasks[i]);
        try{job.postMessage(Object.assign(batch,{remaining}) satisfies PickBatch);}
        catch{settle(hits);}
      };
      job.onmessage=({data}:MessageEvent<PickResults>)=>{
        if(worker!==job)return;
        const first=hits.length<tasks.length;
        const expected=Math.min(32,first?tasks.length-hits.length:pending.length-replay);
        if(first){
          for(const i of data.pending??[])pending.push(hits.length+i);
          hits.push(...data);
        }else for(const p of data)hits[pending[replay++]]=p;
        // Only use spare time for one ordered retry of interrupted
        // isolations. A short reply ends both passes immediately.
        if(data.length<expected||hits.length===tasks.length&&replay===pending.length)settle(hits);
        else send();
      };
      job.onmessageerror=job.onerror=()=>settle(hits);
      timer=setTimeout(()=>settle(hits),2000);
      send();
    }catch{cancel();finish([]);}
  }
  return {cancel,run};
}
