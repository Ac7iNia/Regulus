import {useLayoutEffect,useMemo,useRef,type FocusEvent,type KeyboardEvent,type PointerEvent,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import type {AlgebraSheet} from './algebraSheets';
import type {MathDraft,MathInputHandle} from './MathInput';
import {Icon} from './Icon';
import {useCommandCompletion} from './CommandCompletion';
import {algebraCatalog,worksheetLatex} from './algebraCommandCatalog';
import './algebraCompletion.css';

const editor='math-field,.math-input input,textarea';

// The paper scrolls independently. Keep the popup outside its clipping
// boundary and use whichever side of the current editor has more space.
function usePopupPosition(visible:boolean){
  const anchor=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const field=anchor.current?.closest('.algebra-writing'),box=panel.current;
    if(!visible||!field||!box)return;
    const paper=field.closest('.algebra-paper');
    const place=()=>{
      const rect=field.getBoundingClientRect(),bounds=paper?.getBoundingClientRect();
      box.hidden=!!bounds&&(rect.bottom<bounds.top||rect.top>bounds.bottom);
      const width=Math.min(580,Math.max(rect.width,340),window.innerWidth-16);
      const above=rect.top>window.innerHeight-rect.bottom;
      const room=above?rect.top:window.innerHeight-rect.bottom;
      box.style.width=width+'px';
      box.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-width-8))+'px';
      box.style.top=above?'auto':rect.bottom+3+'px';
      box.style.bottom=above?window.innerHeight-rect.top+3+'px':'auto';
      box.style.setProperty('--command-list-height',Math.min(264,Math.max(60,room-64))+'px');
    };
    place();
    const observer=new ResizeObserver(place);
    observer.observe(field);
    window.addEventListener('resize',place);
    paper?.addEventListener('scroll',place);
    return ()=>{
      observer.disconnect();
      window.removeEventListener('resize',place);
      paper?.removeEventListener('scroll',place);
    };
  },[visible]);
  return {anchor,panel};
}

export function useAlgebraCompletion(sheet:AlgebraSheet,input:RefObject<MathInputHandle|null>,current:MathDraft){
  const objects=sheet.scope.objects;
  const catalog=useMemo(()=>algebraCatalog({objects}),[objects]);
  const {popup,open,browse,toggle,id,typing,caret,key,close,clear,setFocus}=useCommandCompletion({
    input,catalog,value:current.value,
    insert(item,replace){
      const field=input.current;
      if(!field)return;
      if(field.getDraft().format==='latex'&&item.parameters)field.insert(worksheetLatex(item),replace,'latex');
      else field.insert(item.template,replace);
    }
  });
  const {anchor,panel}=usePopupPosition(!!popup);
  const {edit,rows}=sheet.snapshot();
  useLayoutEffect(()=>{clear();},[sheet,edit?.id,rows.length]);
  const events={
    onKeyDownCapture(e:KeyboardEvent){
      if(e.target===anchor.current||(e.target as HTMLElement).matches(editor)&&e.currentTarget.contains(e.target as Node))key(e);
    },
    onKeyUp(e:KeyboardEvent){
      if(e.key!=='Escape'&&(e.target as HTMLElement).matches('math-field,textarea')&&e.currentTarget.contains(e.target as Node))caret();
    },
    onPointerDown(e:PointerEvent){
      if(e.currentTarget.contains(e.target as Node)&&!anchor.current?.contains(e.target as Node))close();
    },
    onPointerUp(e:PointerEvent){
      if((e.target as HTMLElement).matches('math-field'))caret();
    },
    onFocus(e:FocusEvent){
      if(e.currentTarget.contains(e.target)&&e.target.matches(editor)){setFocus(true);caret();}
    },
    onBlur(e:FocusEvent){
      setFocus(false);
      if(e.relatedTarget!==anchor.current)clear();
    }
  };
  const menu=<>
    <button ref={anchor} type="button" title="工作表命令导航" aria-label="工作表命令导航"
      aria-expanded={browse} aria-controls={open?id:undefined} onClick={toggle}><Icon name="library" size={16}/></button>
    {popup&&createPortal(<div ref={panel} className="algebra-completion">{popup}</div>,document.body)}
  </>;
  return {events,typing,caret,menu,close:clear};
}
