import {mathLimits} from '@projective3d/contracts';
import type {HomogeneousInput} from '@projective3d/contracts';
import type {StudyReport,StudyRequest} from '@projective3d/library';
import type {Family,MetricInput,studyMetric} from '@projective3d/basic/tetrahedron';

export type StudyTaskRequest=StudyRequest|{mode:'metric';family:Family;source:string;values:string[];metricInput:MetricInput}|
  {mode:'measure';points:readonly HomogeneousInput[]};
type Answer<T>=T extends {mode:'measure'}?string[]:T extends {mode:'metric'}?ReturnType<typeof studyMetric>:StudyReport;
export type StudyTask={terminate:()=>void};

// One owned worker per pending request. Stop on replacement, on unmount,
// or when arithmetic exceeds the interactive time budget. An old message
// already queued before termination cannot update the new editor.
export function runStudyTask<T extends StudyTaskRequest>(slot:{current:StudyTask|null},request:T,
  accept:(result:Answer<T>)=>void,fail:(message:string)=>void,timeout=20000){
  slot.current?.terminate();
  const source=JSON.stringify(request);
  if(source.length>mathLimits.requestBytes||new TextEncoder().encode(source).length>mathLimits.requestBytes){fail('请求过大, 请缩短输入');return;}
  let worker:Worker;
  try{worker=new Worker(new URL('./study.worker.ts',import.meta.url),{type:'module'});}
  catch{fail('无法启动研究计算');return;}
  const task:StudyTask={terminate(){
    clearTimeout(timer);
    if(slot.current===task)slot.current=null;
    worker.terminate();
  }};
  slot.current=task;
  function reject(message:string){
    if(slot.current!==task)return;
    task.terminate();fail(message);
  }
  const timer=setTimeout(()=>reject('计算超时, 结论未决. 请减少变量或拆分条件.'),timeout);
  worker.onmessage=({data})=>{
    if(slot.current!==task)return;
    if(data?.error){reject(data.error);return;}
    const result=request.mode==='measure'?data?.values:data?.report;
    if(!result){reject('研究计算没有返回结果');return;}
    task.terminate();
    try{accept(result);}catch(e){fail((e as Error).message);}
  };
  worker.onerror=()=>reject('研究计算中断, 结论未决');
  worker.onmessageerror=()=>reject('无法读取研究结果');
  try{worker.postMessage(request);}catch{reject('无法发送研究输入');}
}
