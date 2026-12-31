import {useCallback,useEffect,useRef,type RefObject} from 'react';
import type {WorkspaceScene} from './workspaceScene';
import './workspaceHover.css';

export function hoverTargetSelector(id:string){
  const key=typeof CSS!=='undefined'&&CSS.escape?CSS.escape(id):id.replace(/["\\]/g,'\\$&');
  return '[data-card-id="'+key+'"],.plane-sheet [data-object="'+key+'"],[data-ref-id="'+key+'"]';
}

export function hoverObjectId(target:EventTarget|null):string|null{
  if(!(target instanceof Element))return null;
  const owner=target.closest('.object-list [data-card-id],.object-list [data-carrier-id],[data-ref-id]');
  return owner?.getAttribute('data-card-id')??owner?.getAttribute('data-carrier-id')??owner?.getAttribute('data-ref-id')??null;
}

export function focusRefObjectId(target:EventTarget|null):string|null{
  if(!(target instanceof Element))return null;
  return target.closest('[data-ref-id]')?.getAttribute('data-ref-id')??null;
}

// Keep pointer motion out of React and out of the drawing's undo history.
// A composite geometry may own multiple SVG primitives, cards and text references.
export function useWorkspaceHover(host:RefObject<HTMLElement|null>,scene:WorkspaceScene,paused=false){
  const current=useRef<string|null>(null),marked=useRef<Element[]>([]);
  const preselect=useCallback((id:string|null)=>{
    if(paused)id=null;
    if(current.current===id)return;
    current.current=id;
    for(const node of marked.current)node.removeAttribute('data-preselected');
    marked.current=[];
    scene.setPreselection(id);
    if(!id||!host.current)return;
    marked.current=Array.from(host.current.querySelectorAll(hoverTargetSelector(id)));
    for(const node of marked.current)node.setAttribute('data-preselected','');
  },[host,scene,paused]);
  useEffect(()=>{
    const node=host.current!;
    const clear=()=>preselect(null);
    function over(e:PointerEvent){
      if(e.buttons||e.pointerType==='touch'||!e.isPrimary)return;
      const id=hoverObjectId(e.target);
      if(id)preselect(id);
    }
    function out(e:PointerEvent){
      if(hoverObjectId(e.target)&&!hoverObjectId(e.relatedTarget))clear();
    }
    function focusIn(e:FocusEvent){
      const id=focusRefObjectId(e.target);
      if(id)preselect(id);
    }
    function focusOut(e:FocusEvent){
      if(focusRefObjectId(e.target)&&!focusRefObjectId(e.relatedTarget))clear();
    }
    node.addEventListener('pointerover',over);
    node.addEventListener('pointerout',out);
    node.addEventListener('focusin',focusIn);
    node.addEventListener('focusout',focusOut);
    node.addEventListener('pointerdown',clear,true);
    node.addEventListener('pointerleave',clear);
    window.addEventListener('blur',clear);
    return()=>{
      node.removeEventListener('pointerover',over);
      node.removeEventListener('pointerout',out);
      node.removeEventListener('focusin',focusIn);
      node.removeEventListener('focusout',focusOut);
      node.removeEventListener('pointerdown',clear,true);
      node.removeEventListener('pointerleave',clear);
      window.removeEventListener('blur',clear);clear();
    };
  },[host,preselect]);
  return preselect;
}
