import type {ConstructionDefinition,DefaultStyles,LibraryImport} from '@projective3d/contracts';
import type {ConstructionDocument,PersonalTool,PageText} from '@projective3d/document';
import type {GgbPlan} from './ggbTypes.ts';
import type {CommandLine,Diagnostic} from './commandEditing.ts';

export type ProgramTask={
  program:string;revision:number;lines:readonly CommandLine[];
  importMode?:'ggb'|'latex';ggbPlan?:GgbPlan;toolExtraction?:true;
  precision?:Pick<import('@projective3d/contracts').ViewOptions,'precisionMode'|'allowNumericFallback'|'requireDD'>;
  definitions:readonly ConstructionDefinition[];imports:readonly LibraryImport[];
  frameId?:string;personal:readonly PersonalTool[];defaultStyles?:DefaultStyles;
};
type Changes={changes:readonly ConstructionDefinition[];imports:readonly LibraryImport[];
  ggbPartial?:boolean;
  ggbView?:import('./workspaceViews.ts').FileView;
  ggbTexts?:readonly PageText[];
  ggbCommands?:Record<string,string>;
  ggbIssues?:{label:string;reason:string}[];
  groups?:readonly {name:string;ids:readonly string[]}[]};
export type ProgramReply={program:string;revision:number}&(Changes|{error:Diagnostic});

// A single ordered replace preserves existing IDs, appearance and definitions
// untouched by the program. A reply never overwrites a newer drawing.
export function commitProgram(doc:ConstructionDocument,reply:ProgramReply){
  if('error' in reply)return reply.error.message;
  if(doc.revision!==reply.revision||doc.editing)return '绘图已更改, 请重新执行';
  const updates=new Map(reply.changes.map(d=>[d.id,d]));
  const next=doc.definitions.map(d=>{
    const updated=updates.get(d.id);
    updates.delete(d.id);
    return updated??d;
  });
  doc.begin();
  try{
    doc.setImports(reply.imports);
    if(reply.changes.length)doc.replace([...next,...updates.values()]);
    if(reply.ggbTexts?.length)doc.setPageTexts([...doc.pageTexts,...reply.ggbTexts]);
    if(reply.groups?.length){
      const groups=new Map(doc.collections.map(g=>[g.name,g]));
      for(const {name,ids} of reply.groups){
        const prior=groups.get(name);
        groups.set(name,{name,id:prior?.id??crypto.randomUUID(),ids:[...new Set([...(prior?.ids??[]),...ids])]});
      }
      doc.setCollections([...groups.values()]);
    }
    doc.end();
  }catch(error){
    // Report only after DocumentSession.change publishes any rollback revision.
    doc.end(true);
    return error instanceof Error?error.message:String(error);
  }
}

export function requestProgram(worker:Worker,task:ProgramTask,signal?:AbortSignal){
  return requestConstruction<ProgramReply>(worker,task,data=>data.program===task.program,signal);
}

export class ConstructionTimeout extends Error {
  constructor(){super('处理超时, 已取消本次操作');}
}

// Isolated workers also send a ready notification before their result.
export function requestConstruction<T>(worker:Worker,task:unknown,accept:(data:T)=>boolean,signal?:AbortSignal){
  return new Promise<T>((resolve,reject)=>{
    if(signal?.aborted){reject(new Error('已取消执行'));return;}
    const timer=setTimeout(()=>{clear();reject(new ConstructionTimeout());},15000);
    function cancel(){clear();reject(new Error('已取消执行'));}
    const clear=()=>{
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      worker.removeEventListener('message',receive);
      worker.removeEventListener('error',fail);
    };
    function receive(e:MessageEvent<T>){
      if(!accept(e.data))return;
      clear();resolve(e.data);
    }
    function fail(){clear();reject(new Error('计算引擎意外中断, 请刷新页面重试'));}
    worker.addEventListener('message',receive);
    worker.addEventListener('error',fail);
    signal?.addEventListener('abort',cancel,{once:true});
    try{worker.postMessage(task);}catch(error){clear();reject(error);}
  });
}
