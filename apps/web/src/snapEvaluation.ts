import type {DisplayVector3 as Vec} from '@projective3d/contracts';
import type {IncrementalEvaluator} from '@projective3d/document';
import {basicReference} from '@projective3d/basic';
import {sampleSection} from './snapSection.ts';

export type SnapJob={tool:string;ids:string[];branch?:string;section?:boolean};
export type SnapResult=SnapJob&{position:Vec;end?:Vec;strokes?:ReturnType<typeof sampleSection>};
export type SnapTask={snapBatch:number;revision:number;jobs:SnapJob[]};
export type SnapReply={snapBatch:number;revision:number;hits:SnapResult[]};

export function evaluateLandmarks({snapBatch,revision,jobs}:SnapTask,engine:IncrementalEvaluator):SnapReply{
  const hits:SnapResult[]=[];
  for(const job of jobs){
    const {tool,ids,branch}=job;
    if(job.section){
      const strokes=sampleSection(revision,job,engine);
      if(strokes?.length)hits.push({...job,position:strokes[0].a,strokes});
      continue;
    }
    const definition={tool:basicReference(tool),inputs:ids,id:'',name:'',
      kind:tool==='ConicDirectrix'||tool==='CommonPerpendicular'?'line' as const:'point' as const,parameters:branch?{scalars:[branch]}:{}};
    if(tool.startsWith('Root_')){
      for(const root of engine.previewRoots(revision,definition))hits.push({...job,...root});
      continue;
    }
    const result=engine.previewLandmark(revision,definition);
    if(result)hits.push({...job,position:result[0],end:result[1]});
  }
  return {snapBatch,revision,hits};
}
