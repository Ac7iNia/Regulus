import type {DisplaySnapshot,KernelPort} from '@projective3d/contracts';
import {displaySnapshot,IncrementalEvaluator} from '@projective3d/document';
import {createBasicRegistry} from '@projective3d/basic';
import type {TraceFrame,TraceReplayTask} from './traceReplay.ts';

// A separate evaluator uses the original definitions, not the projected
// pointer or a line between solved images. Keep only discrete target ink.
export function* replayFrames(task:TraceReplayTask,kernel:KernelPort):Generator<TraceFrame>{
  const {definitions,targets,options,frameId,imports,defaultStyles}=task;
  const evaluator=new IncrementalEvaluator(createBasicRegistry(),kernel);
  const include=({id,ownerId}:{id:string;ownerId?:string})=>targets.includes(id)||!!ownerId&&targets.includes(ownerId);
  let meshBudget=2*1024*1024;
  for(const {index,definition} of task.samples){
    const revision=index+1;
    const sample=definitions.map(d=>d.id===definition.id?definition:d);
    const reply=evaluator.evaluate({...options,revision,definitions:sample,imports,frameId,defaultStyles});
    if(reply.error)return;
    const scene=displaySnapshot(revision,sample,new Map(reply.results),defaultStyles,frameId);
    const snapshot:DisplaySnapshot={revision,points:scene.points.filter(include),
      segments:scene.segments.filter(include),faces:scene.faces.filter(include),
      circles:scene.circles?.filter(include),spheres:scene.spheres?.filter(include),
      surfaces:scene.surfaces?.filter(include),maps:scene.maps?.filter(map=>{
        if(!include(map))return false;
        const size=8*(map.vertices.length+map.indices.length+map.normals.length)+
          (map.curveParameters?.t.byteLength??0)+(map.curveParameters?.power.byteLength??0);
        if(size>meshBudget)return false;
        meshBudget-=size;
        return true;
      })};
    yield {index,snapshot};
  }
}
