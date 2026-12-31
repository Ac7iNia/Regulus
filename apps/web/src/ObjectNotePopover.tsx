import {useLayoutEffect,useRef,useState} from 'react';
import {objectNoteLimit} from '@projective3d/document';
import {Formula} from './Formula';
import {Icon} from './Icon';

export type ObjectNotePopoverProps={
  objectId:string;
  title:string;
  initial:string;
  x:number;
  y:number;
  disabled?:boolean;
  onSave(id:string,text:string):void;
  close():void;
};

export function ObjectNotePopover({objectId,title,initial,x,y,disabled,onSave,close}:ObjectNotePopoverProps){
  const dialog=useRef<HTMLDialogElement>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const [draft,setDraft]=useState(initial);
  const [error,setError]=useState('');
  useLayoutEffect(()=>{
    const el=dialog.current;
    if(!el)return;
    if(!el.open)el.showModal();
    el.style.left=Math.max(6,Math.min(x-el.offsetWidth+22,window.innerWidth-el.offsetWidth-6))+'px';
    el.style.top=Math.max(6,Math.min(y+4,window.innerHeight-el.offsetHeight-6))+'px';
    const field=input.current;
    if(field){
      field.focus();
      field.setSelectionRange(field.value.length,field.value.length);
    }
    return ()=>{if(el.open)el.close();};
  },[x,y]);
  function commit(next=draft){
    if(disabled)return;
    try{
      onSave(objectId,next);
      close();
    }catch(reason){
      setError(reason instanceof Error?reason.message:'无法保存笔记');
    }
  }
  return <dialog ref={dialog} className="object-note-popover" aria-label={'对象笔记 '+title} aria-modal="true"
    onCancel={e=>{e.preventDefault();close();}}
    onPointerDown={e=>{if(e.target===e.currentTarget)close();}}
    onKeyDown={e=>{
      e.stopPropagation();
      if(e.nativeEvent.isComposing)return;
      if(e.key==='Escape'){e.preventDefault();close();return;}
      if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key==='Enter'){
        e.preventDefault();
        if(!e.repeat)commit();
      }
    }}>
    <div className="object-note-head">
      <Icon name="note" size={15}/>
      <span className="object-name" title={title}><Formula>{title}</Formula></span>
      <button type="button" className="icon-button" aria-label="关闭笔记" title="关闭 (Esc)" onClick={close}>
        <Icon name="close" size={16}/>
      </button>
    </div>
    <textarea ref={input} className="object-note-input" aria-label="研究笔记"
      placeholder="输入对象研究笔记" rows={5} maxLength={objectNoteLimit}
      disabled={disabled} value={draft}
      onChange={e=>{setDraft(e.target.value);setError('');}}/>
    {error&&<div role="alert" className="object-note-error">{error}</div>}
    <div className="object-note-actions">
      {initial&&<button type="button" className="subtle" disabled={disabled} onClick={()=>commit('')}>清除</button>}
      <button type="button" className="subtle" onClick={close}>取消</button>
      <button type="button" className="accent" title="保存 (Ctrl+Enter)" disabled={disabled} onClick={()=>commit()}>保存</button>
    </div>
  </dialog>;
}
