import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {collectionNameLimit} from '@projective3d/document';
import {sameMembers} from './objectGroups';
import {Icon} from './Icon';
import {matchesObject} from './objectBranches';
import {findMembers} from './memberStyles';

import {type Edit,type Model,type Content,MemberName} from './WorkspaceGroups';
export function CollectionEditor({model,selection,state,names,editing,open}:Content&{
  model:Model;selection:readonly string[];editing:Edit;open:(id:string)=>void;
}){
  const {draft,create}=editing;
  const ref=useRef<HTMLDialogElement>(null),field=useRef<HTMLInputElement>(null);
  const [name,rename]=useState(draft.name),[ids,update]=useState(draft.ids);
  const [filter,search]=useState(''),[error,warn]=useState('');
  const chosen=useMemo(()=>new Set(ids),[ids]);
  const [chosenOnly,limit]=useState(false);
  const query=filter.trim().toLowerCase();
  const members=useMemo(()=>{
    const source=chosenOnly?findMembers(ids,model.byId):state.definitions;
    return query?source.filter(d=>matchesObject(d,names,query,state.results.get(d.id))):source;
  },[chosenOnly,ids,model.byId,state.definitions,state.results,names,query]);
  useLayoutEffect(()=>{
    const el=ref.current!;
    el.showModal();field.current?.select();
    return ()=>el.close();
  },[]);
  const close=()=>model.edit(undefined);
  const title=create?'新建集合':'编辑集合';
  const changes=selection.length>0&&!sameMembers(selection,ids);
  return <dialog className="collection-dialog" ref={ref} aria-modal="true" aria-label={title}
    onCancel={e=>{e.preventDefault();close();}}>
    <form onSubmit={e=>{
      e.preventDefault();
      try{model.save({...draft,name,ids});open(draft.id);}
      catch(failure){warn(failure instanceof Error?failure.message:'无法保存集合');}
    }}>
      <header><Icon name="layers" size={17}/>{title}
        <button type="button" className="icon-button" aria-label="关闭集合编辑" onClick={close}><Icon name="close" size={16}/></button>
      </header>
      <label className="collection-name">名称<input ref={field} maxLength={collectionNameLimit} value={name}
        aria-label="集合名称" autoComplete="off" onChange={e=>{rename(e.target.value);warn('');}}/></label>
      <div className="collection-filter">
        <label><Icon name="search" size={15}/><input placeholder="按名称或类型搜索" aria-label="搜索集合成员" type="search"
          value={filter} onChange={e=>search(e.target.value)}/></label>
        <button type="button" aria-pressed={chosenOnly} onClick={()=>limit(!chosenOnly)}>仅看成员</button>
      </div>
      <div className="collection-picker" role="group" aria-label="选择集合成员">
        {members.map(d=><label key={d.id} data-checked={chosen.has(d.id)||undefined}>
          <input type="checkbox" aria-label={'成员 '+(names.get(d.id)??d.name)} checked={chosen.has(d.id)}
            onChange={e=>update(e.target.checked?[...ids,d.id]:ids.filter(id=>id!==d.id))}/>
          <MemberName d={d} model={model} names={names} state={state}/>
        </label>)}
        {!members.length&&<div className="no-match">{query?'没有匹配的对象':'尚未选择成员'}</div>}
      </div>
      {error&&<div role="alert">{error}</div>}
      <footer>
        {!create&&changes&&<button type="button" onClick={()=>update(selection)}>用所选替换</button>}
        <button type="button" onClick={close}>取消</button>
        <button type="submit" className="apply-button" disabled={!name.trim()||create&&!ids.length}>{create?'创建集合':'保存集合'}</button>
      </footer>
    </form>
  </dialog>;
}
