import {independentDefinition} from '@projective3d/basic';
import type {KernelPort} from '@projective3d/contracts';
import {ConstructionDocument,IncrementalEvaluator,installTool} from '@projective3d/document';
import {bindPointDefinition} from '@projective3d/basic/tetrahedron';
import {createRegistry,parseAction,parseCommand} from './toolkit.ts';
import {diagnose,type CommandLine} from './commandEditing.ts';
import {expandProgram,type ExpandedLine} from './programLanguage.ts';
import type {ProgramTask,ProgramReply} from './commandProgramClient.ts';

// Keep the main evaluator's previous results, branch tracking and revision intact.
// This staging document is discarded after each run, including on a bad line.
export function stageProgram(task:ProgramTask,kernel:KernelPort):ProgramReply{
  const {program,revision}=task;
  let current=task.lines[0]??{text:'',column:1,offset:0,line:1};
  try{
    if(!task.lines.length)throw new Error('请选择要执行的命令');
    const source=new Map(task.lines.map(line=>[line.offset,line]));
    // Exchange inputs are individual built-in constructions. Never interpret
    // an imported label or formula as a script, a library call or an edit.
    if(task.importMode&&task.lines.length>512)throw new Error('一次最多导入 512 项');
    const commands:readonly ExpandedLine[]=task.importMode?task.lines:
      expandProgram(task.lines,task.definitions.map(d=>d.name));
    const deadline=performance.now()+12000;
    function checkTime(){
      if(performance.now()>deadline)throw new Error('脚本运行超过 12 秒, 请缩小运行范围');
    }
    const registry=createRegistry();
    for(const tool of task.personal)installTool(registry,tool);
    const doc=new ConstructionDocument(registry);
    doc.load(task.definitions,task.imports,task.defaultStyles,task.frameId);
    const evaluator=new IncrementalEvaluator(registry,kernel);
    const authored=new Map<string,ExpandedLine>();
    const groups=new Map<string,Set<string>>();
    let created=0;
    function record(id:string,line:ExpandedLine){
      const previous=authored.get(id)?.style;
      authored.set(id,previous?{...line,style:{...previous,...line.style}}:line);
      if(!line.group||line.temporary)return;
      let ids=groups.get(line.group);
      if(!ids)groups.set(line.group,ids=new Set());
      ids.add(id);
    }
    const evaluate=()=>{
      const result=evaluator.evaluate({revision:doc.revision,definitions:doc.definitions,imports:doc.imports});
      if(result.error)throw new Error(result.error);
      return new Map(result.results);
    };
    doc.begin();
    for(const line of commands){
      current=source.get(line.offset)??line;
      checkTime();
      const action=task.importMode?
        parseCommand(line.text,doc.definitions,doc.imports,task.importMode==='ggb'?undefined:doc.frameId):
        parseAction(line.text,doc.definitions,doc.imports,doc.frameId,task.personal);
      if(task.importMode){
        const name=/^([A-Za-z][A-Za-z0-9_]{0,39})=/.exec(line.text)?.[1];
        if(!name||!('definitions' in action)||action.definitions.length!==1||action.definitions[0].name!==name)
          throw new Error('导入仅允许单行新建一个具名对象');
        const createdHere=new Set(action.definitions.map(d=>d.id));
        for(const d of action.definitions){
          if(task.importMode==='latex'&&!/^(Bary)?Implicit/.test(d.tool.name))
            throw new Error('请逐行输入多项式方程');
          if(d.inputs.some(id=>!createdHere.has(id)&&!authored.has(id)&&
            !(task.importMode==='latex'&&id===doc.frameId)))
            throw new Error('导入对象不能引用工程内的其它对象');
        }
      }
      const target='replacement' in action?action.replacement.id:'bind' in action?action.bind:
        'detach' in action?action.detach:undefined;
      if(target&&authored.get(target)?.temporary)throw new Error('不能改写脚本中间量');
      if((line.style||line.group||line.temporary)&&!('definitions' in action||'replacement' in action))
        throw new Error('仅构造对象时可以使用样式, 集合或局部名称');
      if('imports' in action)doc.setImports(action.imports);
      else if('definitions' in action){
        if(action.definitions.some(d=>d.name.length>4096))throw new Error('对象名称超过 4096 个字符');
        if((created+=action.definitions.length)>1024)throw new Error('脚本最多新增 1024 个对象');
        if(line.temporary&&action.definitions.some(d=>d.partMode))
          throw new Error('含独立成员的整体请在顶层命名');
        doc.add(action.definitions);
        for(const d of action.definitions)record(d.id,line);
      }else if('replacement' in action){
        if(action.replacement.name.length>4096)throw new Error('对象名称超过 4096 个字符');
        if(line.temporary)throw new Error('局部构造不能重定义原有对象');
        doc.redefine(action.replacement.id,action.replacement);
        record(action.replacement.id,line);
      }else{
        evaluate();
        if('bind' in action){
          const result=evaluator.prepareBinding({...action,revision:doc.revision},bindPointDefinition);
          if('error' in result)throw new Error(result.error);
          doc.redefine(action.bind,result.definition);
          record(action.bind,line);
        }else{
          const result=evaluator.prepareDetach({...action,revision:doc.revision},independentDefinition);
          if('error' in result)throw new Error(result.error);
          doc.end();
          doc.detach(action.detach,result.definition);
          doc.begin();
          record(action.detach,line);
        }
      }
    }
    doc.end();
    const changed=doc.definitions.filter(d=>authored.has(d.id));
    if(changed.length){
      const results=evaluate();
      for(const d of changed){
        const result=results.get(d.id);
        if(result?.status==='valid')continue;
        const row=authored.get(d.id)!;
        current=source.get(row.offset)??row;
        throw new Error(d.name+' 计算失败. '+(result?.reason??'请检查输入条件.'));
      }
    }
    checkTime();
    // Resolve names in the staged document first. Persist only the live
    // construction graph. Local names and source code never enter the file.
    const locals=new Map(changed.filter(d=>authored.get(d.id)?.temporary).map(d=>[d.id,d]));
    const needed=new Set(changed.flatMap(d=>locals.has(d.id)?[]:d.inputs));
    for(const id of needed)for(const input of locals.get(id)?.inputs??[])needed.add(input);
    const changes=changed.filter(d=>!locals.has(d.id)||needed.has(d.id)).map(d=>{
      if(locals.has(d.id))return {...d,internal:true as const,programLocal:true as const,
        name:'$'+d.id,appearance:{visible:false}};
      const style=authored.get(d.id)?.style;
      return style?{...d,appearance:{...d.appearance,...style}}:d;
    });
    return {program,revision,changes,imports:doc.imports,
      ...groups.size&&{groups:Array.from(groups,([name,ids])=>({name,ids:[...ids]}))}};
  }catch(error){
    if(error instanceof Error&&'line' in error&&task.lines.includes(error.line as CommandLine))current=error.line as CommandLine;
    return {program,revision,error:diagnose(current,error)};
  }
}
