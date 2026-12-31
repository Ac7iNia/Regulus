import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {ConstructionDefinition} from '@projective3d/contracts';
import type {WorkspaceScene} from './workspaceScene';
import {changeHidden,openHidden,savedHidden,type HiddenViews,type LocalHidden} from './workspaceVisibility';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {placeToolPopup} from './toolPopup';
import './localVisibility.css';

export function useLocalVisibility(scene:WorkspaceScene,definitions:readonly ConstructionDefinition[],
  cameras:readonly {id:string}[],planeIds:readonly string[]){
  const [stored,update]=useState<HiddenViews>(()=>new Map());
  const masks=useMemo(()=>openHidden(stored,cameras,planeIds),[stored,cameras,planeIds]);
  useLayoutEffect(()=>{
    // A closed plane can be reopened with its local mask. Never reuse a
    // removed camera's mask for a later camera with the same short ID.
    if(masks!==stored&&[...stored.keys()].some(id=>!id.startsWith('plane-')&&!masks.has(id)))
      update(new Map([...stored].filter(([id])=>id.startsWith('plane-')||masks.has(id))));
    scene.setLocalHidden(masks);
  },[stored,masks,scene]);
  const localHidden=useMemo(()=>savedHidden(stored,definitions),[stored,definitions]);
  function restoreHidden(saved:LocalHidden=[]){
    update(new Map(saved.map(({id,hidden})=>[id,new Set(hidden)])));
  }
  function changeVisibility(view:string,ids:readonly string[],hide:boolean){
    update(views=>changeHidden(views,view,ids,hide));
  }
  return {localHidden,restoreHidden,masks,changeVisibility};
}

type Props={
  disabled:boolean;hidden?:ReadonlySet<string>;selected:readonly string[];
  definitions:readonly ConstructionDefinition[];names:ReadonlyMap<string,string>;
  change(ids:readonly string[],hide:boolean):void;
};
export function LocalVisibility({disabled,hidden,selected,definitions,names,change}:Props){
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null);
  const menu=useId();
  const items=useMemo(()=>hidden?.size?definitions.filter(d=>hidden.has(d.id)):[],[definitions,hidden]);
  const canHide=selected.some(id=>!hidden?.has(id));
  const empty=!canHide&&!items.length;
  function close(){
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  }
  useLayoutEffect(()=>{
    if(!open)return;
    const box=popup.current!,button=trigger.current!;
    placeToolPopup(button,box,'header');
    box.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true});
    function outside(e:Event){
      if(!button.contains(e.target as Node)&&!box.contains(e.target as Node))setOpen(false);
    }
    function keys(e:KeyboardEvent){
      if(e.key==='Escape'){
        e.preventDefault();e.stopPropagation();close();return;
      }
      if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();e.stopPropagation();return;}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      const list=[...box.querySelectorAll<HTMLButtonElement>('button:enabled')];
      if(!list.length)return;
      const index=list.indexOf(document.activeElement as HTMLButtonElement);
      const next=e.key==='Home'?0:e.key==='End'?list.length-1:(index+(e.key==='ArrowDown'?1:-1)+list.length)%list.length;
      list[next]?.focus();
    }
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside);
    window.addEventListener('resize',close);
    window.addEventListener('keydown',keys,true);
    return()=>{
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('focusin',outside);
      window.removeEventListener('resize',close);
      window.removeEventListener('keydown',keys,true);
    };
  },[open]);
  useEffect(()=>{if(disabled||empty)setOpen(false);},[disabled,empty]);
  function apply(ids:readonly string[],hide=false){
    change(ids,hide);close();
  }
  return <>
    <button className="icon-button local-visibility" aria-label="本视图显隐" disabled={disabled||empty}
      data-filtered={!!items.length||undefined} title={empty?'先选择要在本视图隐藏的对象':items.length?'本视图显隐, 有局部隐藏的对象':'本视图显隐'}
      aria-expanded={open} aria-controls={open?menu:undefined} ref={trigger} onClick={()=>setOpen(!open)}>
      <Icon name={items.length?'hidden':'view'} size={16}/>
    </button>
    {open&&createPortal(<div id={menu} ref={popup} className="popup local-visibility-menu" role="group" aria-label="本视图显隐">
      <button className="menu-item" disabled={!canHide} onClick={()=>apply(selected,true)}>
        <Icon name="hidden" size={16}/>在本视图隐藏所选
      </button>
      {selected.some(id=>hidden?.has(id))&&<button className="menu-item" onClick={()=>apply(selected)}>
        <Icon name="view" size={16}/>在本视图恢复所选
      </button>}
      <button className="menu-item" disabled={!items.length} onClick={()=>apply(items.map(d=>d.id))}>
        <Icon name="refresh" size={16}/>取消全部局部隐藏
      </button>
      {!!items.length&&<><hr/>{items.map(d=>{
        const name=names.get(d.id)??d.name,title='取消局部隐藏 '+name;
        return <button key={d.id} className="menu-item" title={title} aria-label={title} onClick={()=>apply([d.id])}>
          <Icon name="hidden" size={15}/><span className="object-name"><Formula>{name}</Formula></span>
          {d.appearance?.visible===false&&<span className="global-hidden">全局隐藏</span>}
        </button>;
      })}</>}
    </div>,document.body)}
  </>;
}
