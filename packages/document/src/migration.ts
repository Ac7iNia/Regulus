import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import {DependencyGraph} from '@projective3d/graph';
import {sameLibrary} from '@projective3d/library';
import {outputReference,personalOutput,type PersonalTool} from './personal.ts';
import type {ConstructionDocument} from './store.ts';

// Structural comparison only. Both DAGs share one interning table so a long
// chain of steps with repeated arguments never expands into an exponential tree.
function structure(tool:PersonalTool,keys:Map<string,number>){
  function intern(parts:unknown[]){
    const key=JSON.stringify(parts);
    if(!keys.has(key))keys.set(key,keys.size);
    return keys.get(key)!;
  }
  const slots=tool.args.map(a=>intern(['arg',a.name,a.kind]));
  for(const d of tool.nodes){
    const parameters=Object.entries(d.parameters).filter(([,v])=>v!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0);
    slots.push(intern(['node',d.kind,d.tool.package,d.tool.version,d.tool.name,parameters,d.inputs.map(id=>slots[Number(id)])]));
  }
  return slots;
}

export function outputNodes(tool:PersonalTool){
  return tool.outputs.map(id=>tool.nodes[Number(id)-tool.args.length]);
}

// A preview is bound to one drawing revision. Only the explicit commit
// operation may import another tool or write definitions to the drawing.
export function previewMigration(doc:ConstructionDocument,source:PersonalTool,target:PersonalTool,alias=target.library.alias){
  const revision=doc.revision;
  const errors=new Set<string>(),notes=new Set<string>();
  if(source.library.alias!==target.library.alias)errors.add('请选用同名工具');
  if(sameLibrary(source.library,target.library))errors.add('请选择不同的工具包');
  if(!doc.hasInstalledLibrary(source.library)||!doc.hasInstalledLibrary(target.library))errors.add('请先安装源工具和目标工具');
  const imported=doc.imports.find(i=>sameLibrary(i,target.library));
  const targetImport=imported??{...target.library,alias};
  if(!imported&&(!/^[A-Za-z]\w{0,39}$/.test(alias)||doc.imports.some(i=>i.alias===alias)))errors.add('目标调用名无效或已占用');
  const direct=doc.definitions.filter(d=>sameLibrary(d.tool,source.library));
  if(!direct.length)errors.add('当前绘图没有使用此版本的对象');
  const ids=new Set(direct.map(d=>d.id));
  const affected=new DependencyGraph(doc.definitions).affected(ids);
  const downstream=doc.definitions.filter(d=>affected.has(d.id)&&!ids.has(d.id));
  const order=target.args.map(a=>source.args.findIndex(b=>a.name===b.name&&a.kind===b.kind));
  const compatibleInputs=order.length===source.args.length&&!order.includes(-1);
  if(!compatibleInputs)errors.add('输入名称, 数量或类型改变, 无法逐一对应');
  else if(order.some((n,i)=>n!==i))notes.add('输入顺序改变, 将按原名称重排引用');
  const prior=outputNodes(source),next=outputNodes(target);
  const keys=new Map<string,number>();
  const oldKeys=structure(source,keys),newKeys=structure(target,keys);
  const changed=(a:Definition,b:Definition)=>oldKeys[Number(a.id)]!==newKeys[Number(b.id)];
  const used=new Set(direct.map(d=>personalOutput(source,d.tool)?.name));
  if(used.has(undefined))errors.add('绘图含有无法识别的旧输出');
  for(const [i,before] of prior.entries()){
    const j=next.findIndex(d=>d.name===before.name),after=next[j];
    const reason=!after?'已移除':before.kind!==after.kind?'类型改变':
      compatibleInputs&&changed(before,after)?'构造或参数改变, 不能确认数学语义一致':'';
    if(reason){
      if(used.has(before.name))errors.add('输出 '+before.name+' '+reason);
      else notes.add('未使用的输出 '+before.name+' '+reason);
    }else if(i!==j)notes.add('输出位置改变, 将按原名称对应');
  }
  for(const after of next)if(!prior.some(d=>d.name===after.name))notes.add('新增输出 '+after.name+' 不会补建');
  const replacements=new Map<string,Definition>();
  if(!errors.size){
    for(const d of direct){
      const before=personalOutput(source,d.tool)!;
      const j=next.findIndex(n=>n.name===before.name);
      if(d.kind!==before.kind||d.inputs.length!==order.length){errors.add(d.name+' 的旧调用不匹配');continue;}
      replacements.set(d.id,{...d,inputs:order.map(i=>d.inputs[i]),tool:outputReference(target,j)});
    }
  }
  const steps=(tool:PersonalTool,local:number[],other:number[])=>{
    const available=new Set(other);
    return tool.nodes.map(node=>({node,changed:!available.has(local[Number(node.id)])}));
  };
  return {
    revision,source,target,targetImport,needsImport:!imported,
    direct,downstream,errors:[...errors],notes:[...notes],
    before:steps(source,oldKeys,newKeys),after:steps(target,newKeys,oldKeys),
    commit(current:ConstructionDocument){
      if(current!==doc||doc.revision!==revision||doc.editing)throw new Error('绘图已变化, 请重新预览');
      if(errors.size)throw new Error([...errors].join('. '));
      doc.begin();
      try{
        if(!imported)doc.setImports([...doc.imports,targetImport]);
        doc.replace(doc.definitions.map(d=>replacements.get(d.id)??d));
        doc.end();
      }catch(error){doc.end(true);throw error;}
    }
  };
}
export type MigrationPreview=ReturnType<typeof previewMigration>;
