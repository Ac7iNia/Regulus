import {createMathKernel} from '@projective3d/kernel';
import kernelUrl from '../../../packages/kernel/generated/math_kernel.wasm?url';
import type {ProgramTask,ProgramReply} from './commandProgramClient';
import {ggbTimeout} from './ggbTypes';
import {stageProgram} from './commandProgram';
import {MAX_GGB_BYTES,readGeogebra,type GeogebraItem} from './geogebra';
import {extractGgbTools,type GgbToolExtraction} from './ggbTools';
import {previewLatex,type LatexPreview} from './latexImport';

type Input=Pick<ProgramTask,'revision'|'frameId'|'imports'|'defaultStyles'|'precision'>&{file?:File;source:string;names:string[];textNames?:string[];baseOnly?:boolean;extract?:boolean};
export type ExchangePreview={
  items:(GeogebraItem|LatexPreview['items'][number])[];
  issues:LatexPreview['issues'];
  timedOut?:boolean;
  tools?:Awaited<ReturnType<typeof readGeogebra>>['tools'];
  extraction?:Pick<GgbToolExtraction,'tools'|'bundle'>;
  reply?:Extract<ProgramReply,{changes:unknown}>;
};

async function loadKernel(){
  const response=await fetch(kernelUrl);
  if(!response.ok)throw new Error('数学内核加载失败');
  return createMathKernel(await response.arrayBuffer());
}

async function previewGeogebra(file:File,{names,revision,imports,defaultStyles,precision,textNames,baseOnly,extract}:Input):Promise<ExchangePreview>{
  if(file.size>MAX_GGB_BYTES)throw new Error('文件大小不能超过 16 MiB');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(extract){
    const {tools,bundle,issues,scripts}=await extractGgbTools(bytes,await loadKernel());
    if(scripts)issues.push({label:'脚本或宏',reason:'已忽略, 未执行'});
    return {items:[],issues,extraction:{tools,bundle}};
  }
  const {items,issues,plan,tools}=await readGeogebra(bytes,names,textNames,baseOnly);
  if(!items.length)return {items,issues,tools};
  const kernel=await loadKernel();
  // Only names cross into source resolution. The current drawing and its
  // active frame are never visible to the imported construction.
  const reply=stageProgram({program:crypto.randomUUID(),revision,imports,defaultStyles,precision,
    definitions:[],personal:[],lines:[],importMode:'ggb',ggbPlan:plan},kernel);
  if('error' in reply)return {items:[],tools,timedOut:reply.error.message===ggbTimeout,issues:[...issues,{label:'构造',reason:reply.error.message}]};
  const {ggbCommands,ggbIssues=[],...staged}=reply;
  const accepted=new Set(staged.changes.filter(d=>!d.internal).map(d=>d.name));
  for(const text of staged.ggbTexts??[])if(text.name)accepted.add(text.name);
  const verified=items.filter(item=>accepted.has(item.label)).map(item=>
    ggbCommands&&Object.hasOwn(ggbCommands,item.label)?{...item,command:ggbCommands[item.label]}:item);
  return {items:verified,timedOut:staged.ggbPartial,issues:[...issues,...ggbIssues],tools,reply:staged};
}

const worker=globalThis as unknown as {
  onmessage:(event:MessageEvent<Input>)=>void;
  postMessage(value:ExchangePreview):void;
};
worker.onmessage=async({data})=>{
  const {file,source,names,frameId}=data;
  try{
    worker.postMessage(file?await previewGeogebra(file,data):previewLatex(source,frameId,names));
  }catch(error){
    worker.postMessage({items:[],issues:[{label:file?'GeoGebra':'LaTeX',reason:error instanceof Error?error.message:'无法读取'}]});
  }
};
