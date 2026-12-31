import {useEffectEvent,useId,useLayoutEffect,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import {Formula,MathText} from './Formula';
import {Icon} from './Icon';
import {placeToolPopup} from './toolPopup';
import {useToolPick} from './ToolWindow';
import {wheelSteps} from './wheelSelect';
import './toolSelect.css';

export type ToolOption={
  value:string;label:string;content?:ReactNode;formula?:boolean;disabled?:boolean;group?:string;keywords?:string;
};
type Props={
  label:string;value:string;options:readonly ToolOption[];change(value:string):void;
  placeholder?:string;disabled?:boolean;className?:string;wheel?:boolean;
  pick?:(id:string)=>(()=>void)|undefined;pickFilled?:boolean;targetOnly?:boolean;
};

// Keep object names intact (including primes). Mixed descriptions can contain
// inline math. Only the current item is typeset while the picker is closed.
function content(item:ToolOption){
  return item.content??(item.formula?<Formula>{item.label}</Formula>:<MathText>{item.label}</MathText>);
}

export function ToolSelect({label,value,options,change,placeholder,disabled,className,wheel,pick,pickFilled=!!value,targetOnly}:Props){
  const id=useId(),button=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false);
  const [query,filter]=useState('');
  const searchable=options.length>8;
  const needle=searchable&&open?query.trim().toLowerCase():'';
  const visible=needle?options.filter(o=>[o.label,o.group,o.keywords].some(s=>s?.toLowerCase().includes(needle))):options;
  const search=useRef({text:'',time:0});
  const current=options.find(o=>o.value===value);
  const inactive=!!disabled||!options.some(o=>!o.disabled);
  const text=current?.label??placeholder??(inactive?'暂无可选项':'请选择');
  const prefer=useToolPick(pick&&((id:string)=>inactive?undefined:pick(id)),pickFilled,button,targetOnly);
  function close(){
    prefer(false);
    menu.current?.hidePopover();
    setOpen(false);
    button.current?.focus({preventScroll:true});
  }
  function choose(next:string){
    close();
    change(next);
  }
  const stepValue=useEffectEvent((step:number)=>{
    for(let i=options.findIndex(o=>o.value===value)+step;i>=0&&i<options.length;i+=step){
      if(!options[i].disabled){change(options[i].value);return;}
    }
  });
  useLayoutEffect(()=>{
    if(!wheel||inactive||options.length<2)return;
    const anchor=button.current!;
    return wheelSteps(anchor,()=>document.activeElement===anchor,stepValue);
  },[wheel,inactive,options.length]);
  useLayoutEffect(()=>{
    if(!open){filter('');return;}
    if(inactive){setOpen(false);return;}
    const anchor=button.current!,list=menu.current!;
    function position(){
      list.style.minWidth=Math.min(anchor.getBoundingClientRect().width,innerWidth-12)+'px';
      placeToolPopup(anchor,list,'header');
    }
    function scroll(e:Event){
      if(e.target instanceof Node&&e.target.contains(anchor))position();
    }
    list.showPopover();
    position();
    search.current={text:'',time:0};
    const selected=list.querySelector<HTMLButtonElement>('[aria-selected=true]:enabled')??list.querySelector<HTMLButtonElement>('button:enabled');
    selected?.focus({preventScroll:true});
    selected?.scrollIntoView({block:'nearest'});
    window.addEventListener('resize',position);
    window.addEventListener('scroll',scroll,true);
    return ()=>{
      window.removeEventListener('resize',position);
      window.removeEventListener('scroll',scroll,true);
      if(list.matches(':popover-open'))list.hidePopover();
    };
  },[open,inactive]);
  function navigate(e:KeyboardEvent<HTMLDivElement>){
    e.stopPropagation();
    if(e.nativeEvent.isComposing)return;
    if(e.key==='Escape'||e.key==='Tab'){
      if(e.key==='Escape')e.preventDefault();
      close();return;
    }
    const items=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=option]:enabled'));
    const i=items.findIndex(item=>item===document.activeElement);
    if(e.target instanceof HTMLInputElement){
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();items.at(e.key==='ArrowUp'?-1:0)?.focus();
      }else if(e.key==='Enter'){
        e.preventDefault();if(!e.repeat&&items.length)choose(items[0].value);
      }
      return;
    }
    if(searchable&&((e.key==='ArrowUp'&&i===0)||e.key==='/'||e.key==='f'&&(e.ctrlKey||e.metaKey))){
      e.preventDefault();e.currentTarget.querySelector('input')?.focus();return;
    }
    if(e.key==='Enter'||e.key===' '){
      e.preventDefault();
      if(!e.repeat&&i>=0)choose(items[i].value);
      return;
    }
    let next:HTMLButtonElement|undefined;
    if(e.key==='ArrowDown')next=items[i+1];
    else if(e.key==='ArrowUp')next=items[i-1];
    else if(e.key==='Home')next=items[0];
    else if(e.key==='End')next=items.at(-1);
    else if(e.key.length===1&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
      const typed=search.current;
      typed.text=(e.timeStamp-typed.time<700?typed.text:'')+e.key.toLowerCase();
      typed.time=e.timeStamp;
      next=items.find(item=>item.ariaLabel?.toLowerCase().startsWith(typed.text));
    }else return;
    e.preventDefault();
    next?.focus();
  }
  function row(o:ToolOption){
    return <button type="button" key={o.value} role="option" value={o.value} tabIndex={-1}
      aria-label={o.label} title={o.label} aria-selected={value===o.value} disabled={o.disabled} onClick={()=>choose(o.value)}>
      <span>{content(o)}</span>
    </button>;
  }
  function rows(){
    const result:ReactNode[]=[];
    for(let i=0;i<visible.length;){
      const {group}=visible[i];
      if(!group){result.push(row(visible[i++]));continue;}
      const start=i;
      while(visible[i]?.group===group)i++;
      result.push(<div role="group" aria-label={group} key={'group-'+start}>
        <span aria-hidden="true">{group}</span>{visible.slice(start,i).map(row)}
      </div>);
    }
    return result;
  }
  return <>
    <button type="button" className={className?'map-object '+className:'map-object'} ref={button} aria-label={label}
      data-value={value} value={value} aria-description={text} title={text} aria-haspopup="listbox" aria-controls={id}
      aria-expanded={open} popoverTarget={id} disabled={inactive}
      onClick={e=>{e.preventDefault();prefer(!open);setOpen(!open);}}
      onKeyDown={e=>{
        if(e.key!=='Escape')e.stopPropagation();
        if(e.nativeEvent.isComposing)return;
        if(e.repeat&&(e.key==='Enter'||e.key===' '))e.preventDefault();
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();prefer(true);setOpen(true);}
      }}>
      <span>{current?content(current):text}</span><Icon name="down" size={14}/>
    </button>
    <div id={id} className="map-object-options" ref={menu} popover="auto" role="listbox" aria-label={label}
      onClick={e=>e.preventDefault()} onToggle={e=>{if(!e.currentTarget.matches(':popover-open'))setOpen(false);}}
      onKeyDown={navigate}>
      {open&&searchable&&<input className="tool-option-search" type="search" aria-label={'搜索'+label}
        placeholder="搜索" value={query} onChange={e=>filter(e.target.value)}/>}
      {open&&rows()}
      {open&&!visible.length&&<div role="status">没有匹配项</div>}
    </div>
  </>;
}
