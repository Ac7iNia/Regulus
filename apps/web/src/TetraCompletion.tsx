import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {ConstructionDefinition as Def} from '@projective3d/contracts';
import {commitTetraCompletion,previewTetraCompletion,tetraCompletionInputs,
  type DocumentSession,type SessionState} from '@projective3d/document';
import {Formula} from './Formula';
import {Icon} from './Icon';
import './TetraCompletion.css';

type Props={
  state:SessionState;host:Def;target?:Def;names:ReadonlyMap<string,string>;
  perform(action:(session:DocumentSession)=>void):void;
  close():void;select(id:string):void;
};

function caption(d:Def,names:Props['names']){
  return d.name||names.get(d.id)||d.tool.name;
}

export function TetraCompletion(props:Props){
  const {host,target,names,close}=props;
  const dialog=useRef<HTMLDialogElement>(null);
  const preview=!!target;
  useLayoutEffect(()=>{
    const element=dialog.current!;
    if(preview)element.showModal();else element.show();
    return ()=>element.close();
  },[preview]);
  useLayoutEffect(()=>{
    if(preview)return;
    const cancel=(e:KeyboardEvent)=>{
      if(e.key!=='Escape'||e.isComposing||document.querySelector('dialog:modal,[role="menu"]:not([hidden]),.popup:not([hidden])'))return;
      e.preventDefault();e.stopPropagation();close();
    };
    window.addEventListener('keydown',cancel,true);
    return ()=>window.removeEventListener('keydown',cancel,true);
  },[preview,close]);
  return <dialog className="tetra-completion" ref={dialog} aria-label="对称补全" aria-modal={preview}
    onCancel={e=>{e.preventDefault();close();}}>
    <header>
      <strong>对称补全</strong>
      <span className="tetra-completion-host"><Formula>{caption(host,names)}</Formula></span>
      {!target&&<span>请选择要补全的对象</span>}
      <button type="button" className="icon-button" aria-label="关闭对称补全" onClick={close}><Icon name="close" size={16}/></button>
    </header>
    {target&&<CompletionPreview key={target.id} {...props} target={target}/>}
  </dialog>;
}

function CompletionPreview({state,host,target,names,perform,close,select}:Props&{target:Def}){
  const {definitions}=state,hostId=host.id,targetId=target.id;
  const [fixedIds,fix]=useState(new Set<string>()),[evenOnly,even]=useState(false),[error,warn]=useState('');
  const label=(d:Def)=>caption(d,names);
  const vertices=host.inputs.length===4?host.inputs.map(id=>definitions.find(d=>d.id===id)):undefined;
  const order=vertices?.every(d=>d?.kind==='point')?vertices.map(d=>label(d!)):['A_1','A_2','A_3','A_4'];
  const {plan,inputs,problem}=useMemo(()=>{
    try{
      const inputs=tetraCompletionInputs(definitions,targetId,hostId);
      const plan=previewTetraCompletion(definitions,{hostId,targetId,fixedIds,evenOnly});
      return {plan,inputs,problem:plan.branches.length===1?'当前构造在置换下不变':!plan.additions.length?'所有分支都已存在':''};
    }catch(e){
      return {inputs:[],problem:e instanceof Error?e.message:'无法补全当前构造'};
    }
  },[definitions,targetId,hostId,fixedIds,evenOnly]);
  const disabled=state.pending||!!state.error||!plan?.additions.length;
  return <form onSubmit={e=>{
      e.preventDefault();
      if(disabled||!plan)return;
      perform(model=>{
        try{
          model.change(doc=>commitTetraCompletion(doc,plan));
        }catch(failure){warn(failure instanceof Error?failure.message:'无法补全构造');return;}
        close();
        const first=plan.branches.find(b=>b.created.length);
        if(first)select(first.output.id);
      });
    }}>
      <div className="tetra-completion-controls">
        <span className="tetra-completion-target"><Formula>{label(target)}</Formula></span>
        <button className="compact" type="button" onClick={()=>select(hostId)}>重选对象</button>
        <label><input type="checkbox" checked={evenOnly} onChange={e=>{even(e.target.checked);warn('');}}/>仅偶置换</label>
      </div>
      {inputs.length>0&&<fieldset>
        <legend>保持不变的公共输入</legend>
        <div>{inputs.map(d=><label key={d.id} title={label(d)}>
          <input type="checkbox" aria-label={label(d)} checked={fixedIds.has(d.id)} onChange={e=>{
            const next=new Set(fixedIds);
            if(e.target.checked)next.add(d.id);else next.delete(d.id);
            fix(next);warn('');
          }}/><Formula>{label(d)}</Formula>
        </label>)}</div>
      </fieldset>}
      {plan&&<div className="tetra-completion-table">
        <table aria-label="对称补全预览">
          <thead><tr><th>顶点次序</th><th>结果</th><th>新增构造</th></tr></thead>
          <tbody>{plan.branches.map(({output,permutation,created})=><tr key={output.id}>
            <td>{permutation.map(i=><Formula key={i}>{order[i-1]}</Formula>)}</td>
            <td><Formula>{label(output)}</Formula></td>
            <td>{created.length?created.map(d=><Formula key={d.id}>{label(d)}</Formula>):output.id===targetId?'原构造':'已有'}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {(error||state.error||problem)&&<div role="alert">{error||state.error||problem}</div>}
      <footer>
        <button type="button" onClick={close}>取消</button>
        <button className="apply-button" type="submit" disabled={disabled}>
          {plan?.additions.length?'补全并新增 '+plan.additions.length+' 个对象':'补全'}
        </button>
      </footer>
    </form>;
}
