import type {KernelPort} from '@projective3d/contracts';
import type {ProgramTask,ProgramReply} from './commandProgramClient.ts';
import {stageProgram as stageText} from './commandProgramWorker.ts';
import {stageGeogebra,type GgbProgress} from './ggbStage.ts';

export * from './commandProgramClient.ts';

// The live math worker only imports commandProgramWorker. File converters
// execute in the disposable exchange worker, never on the live drawing.
export function stageProgram(task:ProgramTask,kernel:KernelPort,onStep?:GgbProgress):ProgramReply{
  if(task.importMode!=='ggb'||!task.ggbPlan)return stageText(task,kernel);
  try{return stageGeogebra(task,task.ggbPlan,kernel,onStep);}
  catch(error){
    const message=error instanceof Error?error.message:'GGB 构造失败';
    return {program:task.program,revision:task.revision,error:{line:1,column:1,offset:0,length:1,message}};
  }
}
