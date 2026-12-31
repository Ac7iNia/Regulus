import {useId,useRef} from 'react';
import type {AlgebraObject,Scope} from './algebraScope';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {ValueLabel} from './AlgebraGlyph';
import {mathName} from './algebraNotation';
import {placeToolPopup} from './toolPopup';

type Choice=Pick<AlgebraObject,'name'|'value'|'id'>;
function Option({object,scope}:{object:Choice;scope:Scope}){
  const {name,value}=object;
  return <span className="algebra-choice">
    <Formula>{mathName(name)}</Formula>
    {value.family!=='abstract'&&!value.formal&&value.display!==name&&<>
      <span className="choice-divider">|</span>
      <ValueLabel value={value} scope={scope}/>
    </>}
  </span>;
}

export function AlgebraObjectPicker({label,items,selected,change,scope}:{
  label:string;items:Choice[];selected:string;change:(name:string)=>void;scope:Scope;
}){
  const id=useId(),trigger=useRef<HTMLButtonElement>(null);
  function open(toggle=false){
    const list=document.getElementById(id),anchor=trigger.current;
    if(!anchor||!list)return;
    if(list.matches(':popover-open')){
      if(toggle)list.hidePopover();
      return;
    }
    // Position the options before the first paint or pointer hit. The native
    // toggle event is queued and can arrive after the first click.
    list.style.width=anchor.getBoundingClientRect().width+'px';
    list.showPopover();
    placeToolPopup(anchor,list,'header');
    const option=list.querySelector<HTMLElement>('[aria-selected=true]');
    option?.focus({preventScroll:true});
    option?.scrollIntoView({block:'nearest'});
  }
  const current=items.find(o=>o.name===selected);
  return <div className="algebra-picker">
    <span>{label}</span>
    <button type="button" className="algebra-pick" aria-label={label} aria-haspopup="listbox"
      data-value={selected} aria-controls={id} popoverTarget={id} ref={trigger} disabled={!items.length}
      onClick={e=>{e.preventDefault();open(true);}}
      onKeyDown={e=>{
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){
          e.preventDefault();open();
        }
      }}>
      {current?<Option object={current} scope={scope}/>:<span>请先创建{label}</span>}
      <Icon name="down" size={14}/>
    </button>
    <div id={id} popover="auto" role="listbox" aria-label={label} className="algebra-options"
      onKeyDown={e=>{
        e.stopPropagation();
        const list=e.currentTarget;
        if(e.key==='Escape'||e.key==='Tab'){
          list.hidePopover();trigger.current?.focus();return;
        }
        const options=Array.from(list.querySelectorAll<HTMLButtonElement>('[role=option]'));
        const index=options.indexOf(document.activeElement as HTMLButtonElement);
        if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
        e.preventDefault();
        const i=e.key==='Home'?0:e.key==='End'?options.length-1:index+(e.key==='ArrowDown'?1:-1);
        options[i]?.focus();
      }}>
      {items.map(o=><button type="button" role="option" key={o.id} tabIndex={-1} aria-label={o.name}
        aria-selected={selected===o.name} onClick={e=>{
          e.currentTarget.parentElement?.hidePopover();
          change(o.name);trigger.current?.focus();
        }}><Option object={o} scope={scope}/></button>)}
    </div>
  </div>;
}
