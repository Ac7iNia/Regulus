import {independentDefinition,inspectPlaneLocal} from '@projective3d/basic';
import type {PlaneLocalQuery} from '@projective3d/contracts';
import { createMathKernel } from '@projective3d/kernel';
import { IncrementalEvaluator, installTool, type ParameterUpdate, type PersonalTool } from '@projective3d/document';
import { createRegistry } from './toolkit';
import {stageProgram} from './commandProgramWorker';
import {stageExpansion,type ExpansionReply,type ExpansionTask} from './personalExpansion';
import type {ProgramTask,ProgramReply} from './commandProgramClient';
import type {ImageValidationTask} from './projectiveValidation';
import {diagnose} from './commandEditing';
import type {ShapeGuideTask,ShapeGuideReply} from './workspaceScene';
import {evaluateLandmarks,type SnapTask,type SnapReply} from './snapEvaluation';
import {projectiveGrid,type GridTask,type GridReply} from './projectiveGrid';
import {ReleaseSampler} from './releaseSampler.ts';
import {packWeightReply} from './weightTransfer.ts';
import type { PointEditTask,PointEditReply,GeometryValue,BindPointTask, BindPointReply, DetachSlotTask, DetachSlotReply, DetachTask, DetachReply, EvaluationReply, EvaluationTask,KernelRequest } from '@projective3d/contracts';
import {pointInspection,editPointDefinition,type PointInspection,bindPointDefinition,type Inspection} from '@projective3d/basic/tetrahedron';
import kernelUrl from '../../../packages/kernel/generated/math_kernel.wasm?url';

type InspectPoint={inspectPoint:number;point:GeometryValue;frame?:GeometryValue};
export type PointInfoReply={inspectPoint:number;result:PointInspection};
type InspectTask={inspect:number;request:KernelRequest};
export type PlaneLocalTask={inspectPlane:PlaneLocalQuery;revision:number;port:MessagePort};
export type InspectReply={inspect:number;result:Inspection};
const worker = globalThis as unknown as { onmessage: ((event: MessageEvent<EvaluationTask|ExpansionTask|ParameterUpdate|PointEditTask|InspectPoint|InspectTask|ImageValidationTask|PlaneLocalTask|BindPointTask|DetachSlotTask|DetachTask|ProgramTask|ShapeGuideTask|SnapTask|GridTask|{install:PersonalTool}|{cancelRefinement:number}>) => void) | null; postMessage(value: SnapReply | ShapeGuideReply | ProgramReply | ExpansionReply | PointInfoReply | PointEditReply | BindPointReply | DetachSlotReply | DetachReply | EvaluationReply | InspectReply | { ready: true }, transfer?:ArrayBuffer[]): void };
const releases=new ReleaseSampler(()=>new Worker(new URL('./releaseSampler.worker.ts',import.meta.url),{type:'module'}));
const runtime = fetch(kernelUrl).then(async response => {
  if (!response.ok) throw new Error('数学内核加载失败');
  const kernel=await createMathKernel(await response.arrayBuffer());
  const registry=createRegistry();
  return {kernel,registry,evaluator:new IncrementalEvaluator(registry,kernel)};
});
worker.onmessage = async event => {
  const task = event.data;
  // A cancellation received during cold startup must run after the
  // preceding task has installed its AbortController.
  if('cancelRefinement' in task){
    await runtime.then(()=>releases.cancel(task.cancelRefinement),()=>{});
    return;
  }
  try {
    const {kernel,evaluator,registry}=await runtime;
    if('validateImages' in task){
      task.port.postMessage(task.quartic?evaluator.previewQuartic(task.revision,task.validateImages[0]):
        evaluator.previewImageBatch(task.revision,task.validateImages));
      task.port.close();return;
    }
    if('inspectPlane' in task){
      task.port.postMessage({revision:task.revision,...inspectPlaneLocal(kernel,task.inspectPlane)});
      task.port.close();return;
    }
    if('gridMatrix' in task){
      task.port.postMessage({revision:task.revision,...projectiveGrid(task.gridMatrix,task.step,kernel)} satisfies GridReply);
      task.port.close();return;
    }
    if('snapBatch' in task){worker.postMessage(evaluateLandmarks(task,evaluator));return;}
    if('expandPersonal' in task){worker.postMessage(stageExpansion(task,kernel,registry));return;}
    if('program' in task){worker.postMessage(stageProgram(task,kernel));return;}
    if('shapeGuide' in task){
      const {shapeGuide,revision,definitions}=task;
      worker.postMessage({shapeGuide,revision,...evaluator.previewShape(revision,definitions)});
      return;
    }
    if('install' in task){installTool(registry,task.install);return;}
    if('editPoint' in task)worker.postMessage(evaluator.preparePointEdit(task,editPointDefinition));
    else if('inspectPoint' in task)worker.postMessage({inspectPoint:task.inspectPoint,result:pointInspection(kernel,task.point,task.frame)});
    else if('bind' in task)worker.postMessage(evaluator.prepareBinding(task,bindPointDefinition));
    else if('detachSlot' in task)worker.postMessage(evaluator.prepareDetachSlot(task,independentDefinition));
    else if('detach' in task)worker.postMessage(evaluator.prepareDetach(task,independentDefinition));
    else if('inspect' in task){
      const reply=kernel.evaluate(task.request);
      worker.postMessage({inspect:task.inspect,result:reply.status==='exact'?reply.value as Inspection:
        {error:'reason' in reply&&reply.reason.includes('finite real')?'标架需要四个有限实点':'当前标架或数域不支持此计算'}});
    }else{
      const result=await releases.evaluate(evaluator,task);
      const {reply,transfer}=IncrementalEvaluator.prepareTransfer(result);
      worker.postMessage('compactWeights' in task?packWeightReply(reply):reply,transfer);
    }
  }catch(error){
    if('install'in task)throw error;
    const message=error instanceof Error?error.message:String(error);
    if('validateImages' in task){
      task.port.postMessage(message);
      task.port.close();return;
    }
    if('inspectPlane' in task){
      task.port.postMessage({revision:task.revision,error:message});
      task.port.close();
    }else if('gridMatrix' in task){
      task.port.postMessage({revision:task.revision,original:[[],[],[]],reason:message} satisfies GridReply);
      task.port.close();
    }else if('snapBatch' in task)worker.postMessage({snapBatch:task.snapBatch,revision:task.revision,hits:[]});
    else if('shapeGuide' in task)worker.postMessage({shapeGuide:task.shapeGuide,revision:task.revision});
    else if('expandPersonal' in task)worker.postMessage({expandPersonal:task.expandPersonal,revision:task.revision,error:message});
    else if('program' in task)worker.postMessage({program:task.program,revision:task.revision,error:diagnose(task.lines[0],message)});
    else if('inspectPoint' in task)worker.postMessage({inspectPoint:task.inspectPoint,result:{affine:null,error:'无法换算点坐标'}});
    else if('detachSlot' in task||'detach' in task||'bind' in task||'editPoint' in task)worker.postMessage({...task,error:message});
    else if('inspect' in task)worker.postMessage({inspect:task.inspect,result:{error:message}});
    else worker.postMessage({revision:task.revision,results:[],computed:[],error:message});
  }
};
void runtime.then(() => worker.postMessage({ ready: true })).catch(() => {});
