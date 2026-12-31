import type {DocumentSession,ExpansionReply,ExpansionTask,PersonalTool} from '@projective3d/document';
import {sameLibrary} from '@projective3d/library';
export {stageExpansion,type ExpansionTask,type ExpansionReply} from '@projective3d/document';

function currentOutput(model:DocumentSession,id:string,revision:number){
  const {document:doc,state}=model;
  if(doc.editing||state.pending||state.error||state.snapshot.revision!==revision||doc.revision!==revision)
    throw new Error('绘图已变化或仍在计算, 请稍后重新展开');
  const output=doc.definitions.find(d=>d.id===id);
  if(!output||output.internal||!output.tool.package.startsWith('projective3d.personal.'))
    throw new Error('请选择个人工具输出');
  const library=doc.imports.find(lib=>sameLibrary(output.tool,lib));
  if(!library||!doc.hasInstalledLibrary(library))
    throw new Error('请先安装并导入 '+output.tool.package+'@'+output.tool.version);
  return output;
}

export function expansionRequest(model:DocumentSession,id:string,personal:readonly PersonalTool[]):ExpansionTask{
  const {document:doc}=model;
  currentOutput(model,id,doc.revision);
  const result=model.state.results.get(id);
  if(result?.status!=='valid')throw new Error(result?.reason??'请先恢复有效构造');
  return {expandPersonal:id,revision:doc.revision,definitions:doc.definitions,imports:doc.imports,
    frameId:doc.frameId,defaultStyles:doc.defaultStyles,personal,...model.evaluationOptions,
    expected:{value:result.value,intersection:result.intersection}};
}

export function commitExpansion(model:DocumentSession,reply:ExpansionReply){
  const source=currentOutput(model,reply.expandPersonal,reply.revision);
  if('error' in reply)throw new Error(reply.error);
  const target=reply.changes.at(-1);
  if(target?.id!==source.id||target.kind!==source.kind||target.internal||target.name!==source.name||
    reply.changes.some(d=>d.tool.package.startsWith('projective3d.personal.')))
    throw new Error('展开结果与原对象不匹配');
  let failure:unknown;
  model.change(doc=>{
    doc.begin();
    try{
      doc.replace(doc.definitions.flatMap(d=>d===source?reply.changes:[d]));
      doc.setImports(reply.imports);
      doc.end();
    }catch(error){
      doc.end(true);
      failure=error;
    }
  });
  // Let the session publish any rollback revision before reporting the error.
  if(failure)throw failure;
}
