import type {ConstructionDefinition as Definition,DisplaySnapshot,EvaluationTask} from '@projective3d/contracts';
import type {DocumentSession,SessionState} from '@projective3d/document';

type Options=DocumentSession['evaluationOptions'];
type Context=Pick<SessionState,'definitions'|'imports'|'defaultStyles'|'frameId'>;
export const traceReplayLimit=32;
const maxNodes=192,maxTargets=16;
export type TraceReplayTask=Pick<EvaluationTask,'definitions'|'imports'|'defaultStyles'|'frameId'>&{
  options:Options;
  targets:string[];
  samples:{index:number;definition:Definition}[];
};
export type TraceFrame={index:number;snapshot:DisplaySnapshot};

// The disposable worker owns a basic registry, never a copy of the main
// evaluator, personal tools, or the complete drawing and its old results.
export function traceReplayTask(initial:Context,options:Options,targets:readonly string[],
  samples:readonly Definition[]):TraceReplayTask|undefined{
  if(!samples.length||!targets.length)return;
  const byId=new Map(initial.definitions.map(d=>[d.id,d]));
  const source=byId.get(samples[0].id);
  if(!source)return;
  const count=Math.min(samples.length,traceReplayLimit);
  const chosen=Array.from({length:count},(_,i)=>{
    const index=count===1?0:Math.round(i*(samples.length-1)/(count-1));
    return {index,definition:samples[index]};
  });
  if(chosen.some(({definition:d})=>d.id!==source.id||d.kind!==source.kind||
    d.tool.package!==source.tool.package||d.tool.version!==source.tool.version||
    // Dragging a twisted cubic converts its scalar chart to a projective pair.
    d.tool.name!==source.tool.name&&!(source.tool.name==='CubicPoint'&&d.tool.name==='CubicPointPair')||
    d.inputs.length!==source.inputs.length||d.inputs.some((key,i)=>key!==source.inputs[i])))return;

  function ancestors(id:string){
    const ids=new Set([id]);
    for(const key of ids){
      const d=byId.get(key);
      if(!d||d.tool.package!=='projective3d.basic'||ids.size>maxNodes)return;
      // Filtered replays cannot establish the identity of a moving root
      // from an independently sampled point set.
      if(key!==id&&d.kind==='pointSet')return;
      for(const parent of d.inputs)ids.add(parent);
      const range=d.appearance?.localRange??initial.defaultStyles?.[d.kind]?.localRange;
      if(range&&range!=='unlimited'&&range.centerPoint)ids.add(range.centerPoint);
      for(const clip of d.appearance?.regionClips??[])ids.add(clip.id);
    }
    return ids;
  }
  const {frameId,defaultStyles}=initial;
  const needed=frameId?ancestors(frameId):new Set<string>();
  if(!needed)return;
  const active:string[]=[];
  for(const id of new Set(targets)){
    // A partial orbit cannot resolve display suppression against other
    // coincident representatives outside the selected dependency closure.
    const name=byId.get(id)?.tool.name;
    if(name==='TetraOrbit'||name==='FullTetraOrbit')continue;
    const ids=ancestors(id);
    if(!ids?.has(source.id))continue;
    for(const key of ids)needed.add(key);
    if(needed.size>maxNodes)return;
    active.push(id);
    if(active.length===maxTargets)break;
  }
  if(!active.length)return;
  return {definitions:initial.definitions.filter(d=>needed.has(d.id)),frameId,defaultStyles,
    imports:initial.imports?.filter(i=>i.package==='projective3d.basic'),options,targets:active,samples:chosen};
}

// There is at most one short batch. Termination interrupts even an expensive
// synchronous WASM call. Identity also guards replies already on the event loop.
export class TraceReplay{
  private worker?:Worker;
  private timer?:ReturnType<typeof setTimeout>;
  private closed=false;
  private create:()=>Worker;
  constructor(create=()=>new Worker(new URL('./traceReplay.worker.ts',import.meta.url),{type:'module'})){
    this.create=create;
  }
  run(initial:SessionState,options:Options,targets:readonly string[],samples:readonly Definition[],
    onResult:(index:number,snapshot:DisplaySnapshot)=>void){
    this.cancel();
    if(this.closed)return;
    const task=traceReplayTask(initial,options,targets,samples);
    if(!task)return;
    try{
      const worker=this.worker=this.create();
      const stop=()=>{if(this.worker===worker)this.cancel();};
      let next=0;
      worker.onmessage=({data}:MessageEvent<TraceFrame|{done:true}>)=>{
        if(this.worker!==worker)return;
        if('done' in data){stop();return;}
        if(data.index!==task.samples[next]?.index)return;
        next++;
        onResult(data.index,data.snapshot);
      };
      worker.onerror=e=>{e.preventDefault();stop();};
      worker.onmessageerror=stop;
      this.timer=setTimeout(stop,3000);
      worker.postMessage(task);
    }catch{this.cancel();}
  }
  cancel(){
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker=undefined;
  }
  dispose(){this.closed=true;this.cancel();}
}
