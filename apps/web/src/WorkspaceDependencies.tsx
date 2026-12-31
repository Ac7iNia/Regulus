import {useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {ConstructionDefinition,DefaultStyles} from '@projective3d/contracts';
import {objectTypeName,type ObjectResults} from './objectTypes';
import {DependencyGraph,type DependencyNode} from './DependencyCanvas';
import {placeToolPopup} from './toolPopup';
import {Formula} from './Formula';
import {Icon} from './Icon';
import './workspaceDependencies.css';

type Props={
  nodes?:readonly DependencyNode[];
  definitions:readonly ConstructionDefinition[];
  results?:ObjectResults;
  styles?:DefaultStyles;
  names:ReadonlyMap<string,string>;
  initial:string;
  close():void;
  locate(id:string):void;
};

export function WorkspaceDependencies({definitions,nodes,names,initial,close,locate,results,styles}:Props){
  const dialog=useRef<HTMLDialogElement>(null),chooser=useRef<HTMLButtonElement>(null);
  const menu=useRef<HTMLDivElement>(null),listId=useId();
  const [id,setId]=useState(initial);
  const choices=useMemo(()=>nodes??definitions.filter(d=>!d.internal).map(d=>({
    id:d.id,name:names.get(d.id)??d.name,typeLabel:objectTypeName(d,results?.get(d.id))
  })),[definitions,nodes,names,results]);
  const current=choices.find(item=>item.id===id);
  const search=useRef({text:'',time:0});
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  useLayoutEffect(()=>{chooser.current?.focus();},[id]);
  function visit(next:string){
    menu.current?.hidePopover();
    setId(next);
    chooser.current?.focus();
  }
  function open(){
    const list=menu.current!,anchor=chooser.current!;
    if(list.matches(':popover-open')){list.hidePopover();return;}
    search.current={text:'',time:0};
    list.style.minWidth=anchor.getBoundingClientRect().width+'px';
    list.showPopover();
    placeToolPopup(anchor,list,'header');
    list.style.maxHeight='min(360px,65dvh,'+list.style.maxHeight+')';
    const selected=list.querySelector<HTMLButtonElement>('[aria-selected=true]');
    selected?.focus({preventScroll:true});
    selected?.scrollIntoView({block:'nearest'});
  }
  return <dialog className="dependency-dialog" aria-label="依赖图" aria-modal="true" ref={dialog} onCancel={close}>
    <header>
      <strong>依赖图</strong>
      {current&&<>
        <button className="dependency-object" type="button" ref={chooser} title={current.name}
          aria-label="查看对象的依赖" aria-haspopup="listbox" aria-controls={listId} popoverTarget={listId}
          onClick={e=>{e.preventDefault();open();}}
          onKeyDown={e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();open();}}}>
          <span><Formula>{current.name}</Formula></span>
          <span>{current.typeLabel}</span>
          <Icon name="down" size={15}/>
        </button>
        <div ref={menu} id={listId} popover="auto" role="listbox" aria-label="依赖对象" className="dependency-choices"
          onKeyDown={e=>{
            e.stopPropagation();
            const list=e.currentTarget;
            if(e.key==='Escape'||e.key==='Tab'){
              if(e.key==='Escape')e.preventDefault();
              list.hidePopover();chooser.current?.focus();return;
            }
            const active=document.activeElement as HTMLButtonElement;
            if(e.key==='Enter'||e.key===' '){
              e.preventDefault();
              if(active.parentElement===list)visit(active.value);
              return;
            }
            let next:Element|null=null;
            if(e.key==='ArrowDown')next=active.nextElementSibling;
            else if(e.key==='ArrowUp')next=active.previousElementSibling;
            else if(e.key==='Home')next=list.firstElementChild;
            else if(e.key==='End')next=list.lastElementChild;
            else if(e.key.length===1&&e.key!==' '&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
              const typed=search.current;
              typed.text=(e.timeStamp-typed.time<700?typed.text:'')+e.key.toLowerCase();
              typed.time=e.timeStamp;
              const index=choices.findIndex(item=>item.name.toLowerCase().startsWith(typed.text));
              next=list.children.item(index);
            }else return;
            e.preventDefault();
            if(next instanceof HTMLButtonElement)next.focus();
          }}>
          {choices.map(item=><button type="button" key={item.id} role="option" value={item.id}
            aria-selected={item.id===id} aria-label={item.name+' | '+item.typeLabel} tabIndex={-1}
            onClick={()=>visit(item.id)}>
            <span><Formula>{item.name}</Formula></span><span>{item.typeLabel}</span>
          </button>)}
        </div>
        <button className="subtle" onClick={()=>locate(id)} aria-label={'定位到对象栏 '+current.name}>
          <Icon name="focus" size={16}/>定位对象
        </button>
      </>}
      <button className="icon-button" aria-label="关闭依赖图" onClick={close}><Icon name="close"/></button>
    </header>
    {current?<DependencyGraph root={id} nodes={nodes} definitions={definitions} names={names} results={results}
      styles={styles} locate={visit}/>:<p role="status">对象已移除</p>}
  </dialog>;
}
