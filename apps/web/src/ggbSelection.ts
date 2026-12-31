import {partKey} from '@projective3d/contracts';
import type {ProgramReply} from './commandProgramClient.ts';

type Staged=Extract<ProgramReply,{changes:unknown}>;

// Select roots by their resolved names, then close over native IDs. Named
// output parts travel with their owner, even when only one edge was picked.
export function selectGgb(reply:Staged,selected:ReadonlySet<string>):Staged{
  const byId=new Map(reply.changes.map(d=>[d.id,d]));
  const parts=new Map<string,string[]>(),live=new Set<string>();
  for(const d of reply.changes){
    if(!d.internal&&selected.has(d.name))live.add(d.id);
    if(partKey(d)){
      const group=parts.get(d.inputs[0])??[];
      group.push(d.id);
      parts.set(d.inputs[0],group);
    }
  }
  const ggbTexts=reply.ggbTexts?.filter(t=>t.name&&selected.has(t.name));
  for(const text of ggbTexts??[])for(const ref of text.references??[])live.add(ref.id);
  for(const id of live){
    const d=byId.get(id);
    if(!d)throw new Error('缺少导入所需的上游对象');
    for(const input of d.inputs)live.add(input);
    for(const part of parts.get(id)??[])live.add(part);
  }
  const changes=reply.changes.filter(d=>live.has(d.id));
  if(!changes.length&&!ggbTexts?.length)throw new Error('请选择要导入的对象');
  let ggbView=reply.ggbView;
  const workspace=ggbView?.workspace;
  if(ggbView&&workspace?.localHidden){
    const localHidden=workspace.localHidden.map(entry=>({...entry,hidden:entry.hidden.filter(id=>live.has(id))}))
      .filter(entry=>entry.hidden.length);
    ggbView={...ggbView,workspace:{...workspace,localHidden:localHidden.length?localHidden:undefined}};
  }
  return {...reply,changes,ggbTexts,ggbView};
}
