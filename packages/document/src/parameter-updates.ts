import type {ConstructionDefinition as Definition,EvaluationTask} from '@projective3d/contracts';
import type {ConstructionRegistry} from '@projective3d/library';
import {sameSurfaceFocus} from './bounds.ts';

export type ParameterUpdate=Pick<EvaluationTask,'revision'|'interactive'|'planeIds'|'reduceSurfacePreview'>&{
  readonly baseRevision:number;
  readonly parameterUpdates:readonly Pick<Definition,'id'|'parameters'>[];
};

// Only compare immutable records issued by ConstructionDocument. Reordering,
// styling or renaming must still reach the worker as a full snapshot.
export function sameSource(a:Definition,b:Definition){
  if(a.id!==b.id||a.kind!==b.kind||a.name!==b.name||a.preferName!==b.preferName||a.partMode!==b.partMode)return false;
  const equal=(x:unknown,y:unknown)=>x===y||JSON.stringify(x)===JSON.stringify(y);
  return equal(a.worksheet,b.worksheet)&&equal(a.tool,b.tool)&&equal(a.inputs,b.inputs)&&equal(a.appearance,b.appearance)&&
    equal(a.partStyles,b.partStyles)&&equal(a.vertexStyleOrder,b.vertexStyleOrder);
}

// Wrap the *send* callback, after the scheduler has coalesced mouse events.
// A superseded, failed or cross-document revision forces a full request.
// baseRevision is also the last reply installed in the UI.
export function incrementalRequests(registry:ConstructionRegistry){
  let previous:EvaluationTask|undefined,tools=0;
  return (task:EvaluationTask):EvaluationTask|ParameterUpdate=>{
    const last=previous,count=tools;
    previous=task;tools=registry.size;
    if(!last||task.baseRevision!==last.revision||task.revision<=last.revision||
      task.precisionMode!==last.precisionMode||task.odeSolver!==last.odeSolver||
      task.requireDD!==last.requireDD||task.allowNumericFallback!==last.allowNumericFallback||
      count!==tools||task.frameId!==last.frameId||task.imports!==last.imports||task.defaultStyles!==last.defaultStyles||
      task.samplingRadius!==last.samplingRadius||task.magnified!==last.magnified||
      !sameSurfaceFocus(task.surfaceFocus,last.surfaceFocus)||task.definitions.length!==last.definitions.length)return task;
    // On release the worker already has this exact immutable graph. Its
    // static update pass refines both provisional values and display meshes.
    if(!task.interactive){
      if(!last.interactive||task.definitions!==last.definitions)return task;
      return {revision:task.revision,baseRevision:last.revision,interactive:false,planeIds:task.planeIds,parameterUpdates:[]};
    }
    const parameterUpdates:ParameterUpdate['parameterUpdates'][number][]=[];
    for(let i=0;i<task.definitions.length;i++){
      const a=last.definitions[i],b=task.definitions[i];
      if(a===b)continue;
      if(!sameSource(a,b))return task;
      parameterUpdates.push({id:b.id,parameters:b.parameters});
    }
    return {revision:task.revision,baseRevision:last.revision,interactive:true,...task.reduceSurfacePreview&&{reduceSurfacePreview:true},planeIds:task.planeIds,parameterUpdates};
  };
}
