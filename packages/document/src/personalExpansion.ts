import {partKey,type ConstructionDefinition as Definition,type ConstructionResult,type EvaluationTask,
  type KernelPort,type LibraryImport} from '@projective3d/contracts';
import {DependencyGraph} from '@projective3d/graph';
import {builtinReference,represented,sameLibrary,type ConstructionRegistry} from '@projective3d/library';
import {drawingDependencies} from './bundle.ts';
import {nameRecords} from './clipboard.ts';
import {IncrementalEvaluator} from './evaluator.ts';
import {installTool,personalOutput,readTool,type PersonalTool} from './personal.ts';
import {decodeDrawing,encodeDrawing} from './persistence.ts';
import {ConstructionDocument} from './store.ts';

type Value=Pick<Extract<ConstructionResult,{status:'valid'}>,'value'|'intersection'>;
export type ExpansionTask=EvaluationTask&{
  expandPersonal:string;personal:readonly PersonalTool[];imports:readonly LibraryImport[];expected:Value;
};
export type ExpansionReply={expandPersonal:string;revision:number}&(
  {changes:readonly Definition[];imports:readonly LibraryImport[]}|{error:string});

const personal=(d:Definition)=>d.tool.package.startsWith('projective3d.personal.');

// Keep the DAG, including repeated slots, rather than substituting a tree.
// A nested multi-output call can consume fewer arguments than its signature.
function required(defs:readonly Definition[],roots:Iterable<string>){
  const nodes=new Map(defs.map(d=>[d.id,d])),needed=new Set(roots);
  for(const id of needed)for(const input of nodes.get(id)?.inputs??[])needed.add(input);
  return defs.filter(d=>needed.has(d.id));
}

function expand(source:Definition,existing:readonly Definition[],tools:ReadonlyMap<string,PersonalTool>){
  const steps:Definition[]=[];
  function emit(call:Definition){
    if(!personal(call)){
      // Projections made inside a tool are independent copies of a member.
      // Never claim a native face/edge slot already owned by the input.
      steps.push(partKey(call)?{...call,partMode:'copy'}:call);
      return;
    }
    const tool=tools.get(call.tool.package);
    const output=tool&&personalOutput(tool,call.tool);
    if(!tool||!output||output.internal||output.kind!==call.kind||tool.args.length!==call.inputs.length)
      throw new Error('工具版本或输出不匹配, 请检查 '+call.tool.name+'@'+call.tool.version);
    const slots=new Map(call.inputs.map((id,i)=>[String(i),{id,member:call.parameters.inputMembers?.[i]}]));
    for(const node of required(tool.nodes,[output.id])){
      const result=node===output,id=result?call.id:crypto.randomUUID();
      const inputs=node.inputs.map(key=>{
        const slot=slots.get(key);
        if(!slot)throw new Error('个人工具的内部依赖不完整');
        return slot;
      });
      const members=inputs.map(({member},i)=>[member,node.parameters.inputMembers?.[i]].filter(Boolean).join('.')||null);
      const {partMode:_,...local}=node;
      const step:Definition={...(result?call:local),id,tool:builtinReference(node.tool),inputs:inputs.map(s=>s.id),
        parameters:{...node.parameters,...members.some(Boolean)&&{inputMembers:members},
          ...result&&call.parameters.extent&&{extent:call.parameters.extent}}};
      emit(step);
      slots.set(node.id,{id,member:undefined});
    }
  }
  emit(source);
  const live=required(steps,[source.id]);
  return [...nameRecords(existing,live.slice(0,-1)),live.at(-1)!];
}

// Compare the mathematical payload, including domains, ordered roots, units
// and certificates. No display coordinates, sample buffers or timings.
function record({value,intersection}:Value){
  return JSON.stringify([value,intersection],(_,v)=>{
    if(typeof v==='number'&&!Number.isFinite(v))throw new Error('数学结果包含非有限值');
    return v;
  });
}

// Runs with an isolated worker registry. Never replace the live evaluator's
// previous revision, tracking hints or accepted import set during validation.
export function stageExpansion(task:ExpansionTask,kernel:KernelPort,registry:ConstructionRegistry):ExpansionReply{
  const {expandPersonal:id,revision,definitions,imports,personal:catalog}=task;
  const request={expandPersonal:id,revision};
  try{
    const source=definitions.find(d=>d.id===id);
    if(!source||source.internal||!personal(source)||!imports.some(lib=>sameLibrary(source.tool,lib)))
      throw new Error('请选择已导入的个人工具输出');
    const dependencies=drawingDependencies(catalog,[],[source]);
    const missing=dependencies.find(item=>!item.tool);
    if(missing)throw new Error('请先安装 '+missing.library.package+'@'+missing.library.version);
    const affected=new DependencyGraph(definitions).affected([id]);
    const original=required(definitions,affected);
    const relevant=new Set(drawingDependencies(catalog,[],original).map(item=>item.library.package));
    const tools=new Map<string,PersonalTool>();
    // The installed catalog is already digest-verified and dependency-ordered.
    // Recheck hidden anchors, output slots and versioned signatures here.
    for(const t of catalog)if(relevant.has(t.library.package)){
      const tool=readTool(JSON.stringify(t),registry);
      installTool(registry,tool);
      tools.set(tool.library.package,tool);
    }
    const evaluator=new IncrementalEvaluator(registry,kernel);
    const before=new Map(evaluator.evaluate({...task,definitions:original}).results);
    const prior=before.get(id);
    if(prior?.status!=='valid')throw new Error(prior?.reason??'请先恢复有效构造');
    if(!represented(prior.value)&&prior.value.precision?.tier!=='certified-numeric')
      throw new Error('仅有预览, 无法核对展开结果');
    if(record(prior)!==record(task.expected))throw new Error('当前结果与原工具不一致, 未展开');

    const changes=expand(source,definitions,tools);
    if(source.kind==='list'&&source.parameters.scalars?.[1]!==changes.at(-1)!.parameters.scalars?.[1])
      throw new Error('列表元素类型缺失或不符, 无法保留原对象的历史记录');
    const doc=new ConstructionDocument(registry);
    doc.load(definitions,imports,task.defaultStyles,task.frameId);
    doc.replace(doc.definitions.flatMap(d=>d.id===id?changes:[d]));
    // Keep unrelated imports, including unused ones and shared nested tools.
    const remaining=drawingDependencies(catalog,[],doc.definitions);
    const next=imports.filter(lib=>!dependencies.some(item=>sameLibrary(item.library,lib))||
      remaining.some(item=>sameLibrary(item.library,lib)));
    const reopened=decodeDrawing(encodeDrawing(doc.definitions,next,task.defaultStyles,task.frameId));
    const after=new Map(evaluator.evaluate({...task,revision:revision+1,imports:reopened.imports,
      definitions:required(reopened.definitions,affected)}).results);
    for(const d of changes){
      const result=after.get(d.id);
      if(result?.status!=='valid')throw new Error(d.name+' 无法展开, '+(result?.reason??'内部依赖不完整'));
    }
    for(const key of affected){
      const a=before.get(key),b=after.get(key);
      if(a?.status!==b?.status||a?.status==='valid'&&b?.status==='valid'&&record(a)!==record(b))
        throw new Error('展开后对象或下游结果与原构造不一致, 未展开');
    }
    return {...request,changes,imports:next};
  }catch(error){
    return {...request,error:error instanceof Error?error.message:String(error)};
  }
}
