import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {defaultSteps,limits,selectedSteps,type RestoreRequest,type StepCounts} from './workspaceHistoryFile';
import {Icon} from './Icon';
import './workspaceHistory.css';

function HistoryDialog({title,close,children}:{title:string;close():void;children:ReactNode}){
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();return()=>el.close();
  },[]);
  return <dialog className="workspace-history" ref={dialog} aria-label={title} aria-modal="true" onCancel={close}>
    <header><strong>{title}</strong>
      <button className="icon-button" aria-label="关闭" onClick={close}><Icon name="close"/></button>
    </header>
    {children}
  </dialog>;
}

export function WorkspaceBackup({range,save,close}:{range:StepCounts;save(steps:StepCounts):void;close():void}){
  const [input,setInput]=useState(()=>defaultSteps(range)),[error,setError]=useState('');
  const steps=selectedSteps(input,range);
  return <HistoryDialog title="保存历史备份" close={close}>
    <form onSubmit={e=>{
      e.preventDefault();if(!steps)return;
      try{save(steps);close();}catch(reason){setError(reason instanceof Error?reason.message:'历史备份失败');}
    }}>
      <p>备份可能包含已删除的对象和修改前的内容.</p>
      {([['undo','撤销步数'],['redo','重做步数']] as const).map(([key,name])=>
        <label key={key}>{name}
          <input type="number" min={0} max={Math.min(range[key],limits.steps)} step={1} required disabled={!range[key]}
            aria-label={name} value={input[key]} onFocus={e=>e.target.select()}
            onChange={e=>{setInput({...input,[key]:e.target.value});setError('');}}/>
          <span>/ {range[key]}</span>
        </label>)}
      {error?<div role="alert">{error}</div>:!steps||range.undo+range.redo>limits.steps?
        <div role="status">合计选择 1 到 {limits.steps} 步</div>:null}
      <footer>
        <button type="button" className="subtle" onClick={close}>取消</button>
        <button className="accent" disabled={!steps}><Icon name="save" size={16}/>保存备份</button>
      </footer>
    </form>
  </HistoryDialog>;
}

export function WorkspaceRestore({request,restore,close}:{request:RestoreRequest;restore():void;close():void}){
  const {undo,redo,missing}=request.summary;
  return <HistoryDialog title="恢复历史备份" close={close}>
    <section>
      <p>{request.name}</p>
      <div>可撤销 {undo} 步, 可重做 {redo} 步.</div>
      {!!missing.length&&<div role="alert">缺少以下工具库或版本, 相关对象暂时无法计算.
        <ul>{missing.map(id=><li key={id}>{id}</li>)}</ul>
      </div>}
      <footer>
        <button type="button" className="subtle" onClick={close}>取消</button>
        <button className="accent" onClick={restore}><Icon name="open" size={16}/>恢复备份</button>
      </footer>
    </section>
  </HistoryDialog>;
}
