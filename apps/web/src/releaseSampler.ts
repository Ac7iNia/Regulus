import type {EvaluationTask,SampledMap} from '@projective3d/contracts';
import type {IncrementalEvaluator,ParameterUpdate} from '@projective3d/document';
import {packWeightLift,unpackWeightLift} from '@projective3d/library';

type Sample=Parameters<IncrementalEvaluator['refineDisplay']>[1];
type Job=Parameters<Sample>[0];
type Lift=NonNullable<ReturnType<typeof packWeightLift>>;
export type ReleaseRequest={id:number;job:Job;reuse?:undefined;lift?:undefined}|
  {id:number;job:Omit<Job,'equation'>;reuse:number;lift?:undefined}|
  {id:number;job:Omit<Job,'equation'>;lift:Lift;reuse?:undefined};
type Preview=Awaited<ReturnType<Sample>>;
export type ReleaseReply={id:number;mesh?:SampledMap;meshless?:Exclude<Preview,SampledMap>;failed?:true};

// A sampler receives serial requests. A small view-only packet may
// reference exactly its preceding input, never an earlier revision
// or a previous worker. The parent resets its reference on any failure.
export function releaseJobs(){
  let last:{id:number;equation:Job['equation']}|undefined;
  return (m:ReleaseRequest):Job=>{
    if(m.reuse!==undefined&&m.reuse!==last?.id)throw new Error('采样线程缺少上一方程');
    const equation=m.reuse!==undefined?last!.equation:m.lift?unpackWeightLift(m.lift):m.job.equation;
    last={id:m.id,equation};
    return {...m.job,equation};
  };
}

// One lazily started sampler per math worker. A child owns no document
// state. Terminating it can interrupt one long synchronous surface call
// without losing the parent's accepted DAG or installed personal tools.
export class ReleaseSampler{
  private create:()=>Worker;
  private worker?:Worker;
  private active?:{revision:number;stop:AbortController};
  private idle?:ReturnType<typeof setTimeout>;
  private serial=0;
  private previous?:{id:number;key:string};
  constructor(create:()=>Worker){this.create=create;}
  private close(){
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker=undefined;
    this.previous=undefined;
  }
  cancel(revision:number){
    if(this.active?.revision===revision)this.active.stop.abort();
  }
  private sample(job:Job,signal:AbortSignal):ReturnType<Sample>{
    return new Promise((resolve,reject)=>{
      if(signal.aborted){reject(new Error('精修线程已停止'));return;}
      clearTimeout(this.idle);
      const id=++this.serial,worker=this.worker??=this.create();
      let done=false;
      const finish=(failed:boolean,preview?:Preview)=>{
        if(done)return;
        done=true;
        signal.removeEventListener('abort',abort);
        worker.onmessage=worker.onerror=worker.onmessageerror=null;
        if(failed){
          this.close();
          reject(new Error('精修线程已停止'));
        }else{
          this.idle=setTimeout(()=>this.close(),3000);
          resolve(preview);
        }
      };
      const abort=()=>finish(true);
      worker.onmessage=({data}:MessageEvent<ReleaseReply>)=>{if(data.id===id)finish(!!data.failed,data.mesh??data.meshless);};
      worker.onerror=e=>{e.preventDefault();abort();};
      worker.onmessageerror=abort;
      signal.addEventListener('abort',abort,{once:true});
      try{
        const {equation,...view}=job;
        const packet=equation?.frame?packWeightLift(equation):undefined;
        const lift=packet?.denseWorld||packet?.spatialPower?packet:undefined;
        const key=lift?JSON.stringify(lift):equation?.terms.length>=256?JSON.stringify(equation):undefined;
        const reuse=key&&key===this.previous?.key?this.previous.id:undefined;
        this.previous=key&&key.length<=4_000_000?{id,key}:undefined;
        const request:ReleaseRequest=reuse!==undefined?{id,job:view,reuse}:lift?{id,job:view,lift}:{id,job};
        worker.postMessage(request);
      }
      catch{abort();}
    });
  }
  async evaluate(evaluator:IncrementalEvaluator,task:ParameterUpdate|EvaluationTask){
    this.active?.stop.abort();
    const stop=new AbortController();
    this.active={revision:task.revision,stop};
    try{
      return await evaluator.refineDisplay(task,job=>this.sample(job,stop.signal),stop.signal);
    }finally{
      if(this.active?.stop===stop)this.active=undefined;
    }
  }
}
