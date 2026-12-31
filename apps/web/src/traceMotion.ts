import type {ConstructionDefinition as Definition,DisplayPoint,DisplayVector3 as Vec} from '@projective3d/contracts';
import type {DocumentSession,SessionState} from '@projective3d/document';
import {DependencyGraph} from '@projective3d/graph';
import type {DrawingTraces,TraceProjection} from './drawingTraces.ts';
import {TraceReplay,traceReplayLimit} from './traceReplay.ts';

type Input={p:Vec;order:number;build:(p:Vec)=>Definition|undefined};
interface Gesture{
  id:string;free:boolean;initial:SessionState;targets:string[];
  order:number;submitted:number;last?:Vec;missing:Input[];
  release?:number;options:DocumentSession['evaluationOptions'];
}
// Decimate a bounded set of *driver inputs*, retaining the ends and bends.
// Never interpolate images of downstream objects across a gap.
function trim(inputs:Input[]){
  let min=Infinity,index=1;
  for(let i=1;i+1<inputs.length;i++){
    const a=inputs[i-1].p,b=inputs[i].p,c=inputs[i+1].p;
    const score=(2*b[0]-a[0]-c[0])**2+(2*b[1]-a[1]-c[1])**2+(2*b[2]-a[2]-c[2])**2;
    if(score<min){min=score;index=i;}
  }
  inputs.splice(index,1);
}

// One instance per DocumentSession. Synchronous publications may never get
// their own React commit when a waiting pointer move starts another solve.
export class TraceMotion{
  private readonly traces:DrawingTraces;
  private readonly replay:TraceReplay;
  private gesture?:Gesture;
  private backfill?:number;
  constructor(traces:DrawingTraces,replay=new TraceReplay()){
    this.traces=traces;
    this.replay=replay;
  }
  begin(model:DocumentSession,driver:DisplayPoint,project?:TraceProjection){
    this.stop();
    if(!this.traces.tracking)return;
    const initial=model.state,id=driver.id;
    const def=initial.definitions.find(d=>d.id===id);
    const free=!!def&&!def.inputs.length&&!driver.attached&&!driver.bary&&!driver.constraint&&!driver.specialApex&&
      (def.tool.name==='Point'||def.tool.name==='HomogeneousPoint');
    const candidates=this.traces.ids().filter(key=>!free||key!==id);
    const affected=candidates.length?new DependencyGraph(initial.definitions).affected([id]):undefined;
    const targets=candidates.filter(key=>affected?.has(key));
    this.gesture={id,free,initial,targets,order:0,submitted:0,missing:[],options:model.evaluationOptions};
    this.traces.begin(id,project);
  }
  input(p:Vec,build:Input['build']){
    const g=this.gesture;
    if(!g||g.release!==undefined||!p.every(Number.isFinite)||g.last?.every((x,i)=>x===p[i]))return;
    if(g.free&&this.traces.enabled(g.id)){
      // Match the live input check (axis locks, coordinate range, plane solve).
      try{if(build(p)?.id!==g.id)return;}
      catch{return;}
    }
    g.last=[...p];g.order++;
    if(g.free)this.traces.preview(g.id,g.last,g.order);
    if(!g.targets.length)return;
    g.missing.push({order:g.order,p:g.last,build});
    if(g.missing.length>traceReplayLimit)trim(g.missing);
  }
  publish(next:SessionState){
    const revision=next.contentRevision;
    if(revision===undefined)return;
    if(this.backfill!==undefined&&this.backfill!==revision){
      this.replay.cancel();this.backfill=undefined;
    }
    const g=this.gesture;
    if(g?.release!==undefined&&revision!==g.release)this.stop();
    if(next.error){this.stop(true);return;}
    if(next.pending){
      if(this.gesture)this.gesture.submitted=this.gesture.order;
      return;
    }
    const order=this.gesture?.submitted??0;
    this.traces.update(next.snapshot,next.definitions,revision,performance.now(),order);
    if(!this.gesture)return;
    const i=this.gesture.missing.findIndex(s=>s.order===order);
    if(i>=0)this.gesture.missing.splice(i,1);
    if(this.gesture.release!==undefined)this.commit(this.gesture);
  }
  end(cancel:boolean,model:DocumentSession){
    const g=this.gesture;
    if(!g)return;
    if(cancel){
      this.traces.rollback(model.document.contentRevision);
      this.gesture=undefined;
      return;
    }
    if(model.state.error){this.stop(true);return;}
    g.release=model.document.contentRevision;
    if(!model.state.pending)this.commit(g);
  }
  private commit(g:Gesture){
    this.gesture=undefined;
    const fill=this.traces.finish(false);
    if(!fill||!g.targets.length||!g.missing.length)return;
    const inputs:Definition[]=[],orders:number[]=[];
    for(const s of g.missing){
      if(s.order===g.order)continue;
      try{
        const d=s.build(s.p);
        if(d&&d.id===g.id){inputs.push(d);orders.push(s.order);}
      }catch{/* An unavailable seed cannot be used to reconstruct a sample. */}
    }
    if(!inputs.length)return;
    this.backfill=g.release;
    this.replay.run(g.initial,g.options,g.targets,inputs,(i,snapshot)=>fill(orders[i],snapshot));
  }
  private stop(cancel=false){
    this.replay.cancel();this.backfill=undefined;
    if(this.gesture)this.traces.finish(cancel,this.gesture.release!==undefined);
    this.gesture=undefined;
  }
  dispose(){
    this.stop(true);this.replay.dispose();this.traces.reset();
  }
}
