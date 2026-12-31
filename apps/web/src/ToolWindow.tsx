import {createContext,useContext,useLayoutEffect,useRef,type ComponentProps,type HTMLAttributes,type ReactNode,type RefObject} from 'react';
import {ToolIcon} from './ToolIcon';
import {Icon} from './Icon';
import './projectiveDialog.css';
import './toolInputAudit.css';

// A hover only probes eligibility. Use the same callback as the menu on
// click, so carrier checks, overloads and the order of pairs stay in sync.
type ToolPick=(id:string)=>(()=>void)|undefined;
type Slot={accept:ToolPick;filled:boolean;button?:HTMLButtonElement|null};
export function createToolPicks(){
  const slots=new Set<Slot>();
  let preferred:Slot|undefined;
  function prefer(slot?:Slot){
    preferred?.button?.removeAttribute('data-target');
    preferred=slot;
    preferred?.button?.setAttribute('data-target','true');
  }
  function resolve(id:string){
    if(preferred&&!preferred.button?.closest('[hidden],[inert]')){
      const apply=preferred.accept(id);
      return apply&&{slot:preferred,apply};
    }
    for(const slot of slots){
      if(slot.filled||slot.button?.closest('[hidden],[inert]'))continue;
      const apply=slot.accept(id);
      if(apply)return {slot,apply};
    }
  }
  return {
    slots,
    collection:undefined as ((id:string)=>void)|undefined,
    prefer,
    cancelTarget(){if(!preferred)return false;prefer();return true;},
    remove(slot:Slot){slots.delete(slot);if(slot===preferred)prefer();},
    get active(){return !!preferred||slots.size>0;},
    accepts:(id:string)=>!!resolve(id),
    pick(id:string){
      const target=resolve(id);
      if(!target)return false;
      prefer();
      const button=target.slot.button;
      if(button&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
        button.animate([{boxShadow:'inset 0 0 0 2px var(--accent)'},{boxShadow:'none'}],600);
      target.apply();
      return true;
    }
  };
}
export const ToolPickContext=createContext<ReturnType<typeof createToolPicks>|null>(null);
export function useToolPick(accept?:ToolPick,filled=false,trigger?:RefObject<HTMLButtonElement|null>,targetOnly=false){
  const picks=useContext(ToolPickContext);
  const current=useRef<Slot>(undefined);
  const enabled=!!accept;
  useLayoutEffect(()=>{
    if(!picks||!accept)return;
    const slot={accept,filled,button:trigger?.current};
    current.current=slot;
    // Draft-driven tools own ordinary picks (including provisional points).
    // Only an explicit edit of a row should redirect the next pick.
    if(!targetOnly)picks.slots.add(slot);
    return ()=>{picks.remove(slot);current.current=undefined;};
  },[picks,enabled,trigger,targetOnly]);
  // A parent render between pointerdown and click must retain both the
  // requested slot and the original row order, using fresh callbacks.
  useLayoutEffect(()=>{
    if(current.current&&accept)Object.assign(current.current,{accept,filled,button:trigger?.current});
  });
  return (open:boolean)=>picks?.prefer(open?current.current:undefined);
}

// Collection IDs have their own namespace. They are never object slots.
export function useCollectionPick(pick?: (id:string)=>void){
  const picks=useContext(ToolPickContext);
  useLayoutEffect(()=>{
    if(!picks||!pick)return;
    picks.collection=pick;
    return ()=>{if(picks.collection===pick)picks.collection=undefined;};
  },[picks,pick]);
}

type HeaderProps=Pick<ComponentProps<typeof ToolIcon>,'strokes'|'strokeStyles'>&{kind:string;tool:string;title:string;close:()=>void;closeLabel?:string;children?:ReactNode};
export function ToolHeader({kind,tool,strokes,strokeStyles,title,close,closeLabel='关闭',children,...events}:HeaderProps&HTMLAttributes<HTMLElement>){
  return <header className="tool-window-header parameter-header" {...events}>
    {tool==='SpherePoint'?<Icon name="globe" size={20}/>:
      tool==='PageText'?<Icon name="text" size={24}/>:<ToolIcon kind={kind} variant={tool} strokes={strokes} strokeStyles={strokeStyles}/>}
    <strong>{title}</strong>{children}
    <button type="button" className="icon-button" aria-label={closeLabel} onClick={close}><Icon name="close"/></button>
  </header>;
}

export function ToolWindow({mode,className='',children,...header}:HeaderProps&{mode?:string;className?:string}){
  const dialog=useRef<HTMLDialogElement>(null);
  const picks=useContext(ToolPickContext);
  useLayoutEffect(()=>{
    function escape(e:KeyboardEvent){
      if(e.key!=='Escape'||e.isComposing||e.defaultPrevented||dialog.current?.closest('[hidden]')||
        document.querySelector('dialog:modal,[aria-modal="true"],:popover-open,[role="menu"]:not([hidden])'))return;
      e.preventDefault();e.stopPropagation();
      if(!picks?.cancelTarget())header.close();
    }
    window.addEventListener('keydown',escape,true);
    return ()=>window.removeEventListener('keydown',escape,true);
  },[header.close,picks]);
  return <dialog open ref={dialog} className={'tool-window tool-parameters projective-dialog '+className}
    data-mode={mode} aria-label={header.title}>
    <ToolHeader {...header}/>
    {children}
  </dialog>;
}
