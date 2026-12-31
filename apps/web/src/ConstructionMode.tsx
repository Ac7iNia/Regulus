import {wheelSteps} from './wheelSelect';
import {useEffectEvent,useId,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {Icon} from './Icon';
import type {ToolMode} from './toolRepeat';

export interface ModeControls {
  mode:ToolMode;
  modes:readonly ToolMode[];
  fixedLabel?:string;
  setMode(mode:ToolMode):void;
}

const names={once:'单次',repeat:'连续',chain:'首尾相接',fixed:'固定输入'};
const descriptions={
  once:'完成后回到选择工具',
  repeat:'完成后从第一个输入重新开始',
  chain:'以上一次的终点为下一次的起点',
  fixed:'保留指定的输入, 继续作图',
};

export function ConstructionMode({mode,modes,fixedLabel,setMode}:ModeControls){
  const [open,show]=useState(false);
  const button=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
  const menuId=useId();
  const cycle=useEffectEvent((step:number)=>{
    const next=modes[modes.indexOf(mode)+step];
    if(next)setMode(next);
  });
  useLayoutEffect(()=>{
    const trigger=button.current;
    if(trigger&&!open)return wheelSteps(trigger,()=>!trigger.disabled,cycle);
  },[open]);
  const label=(k:ToolMode)=>k==='fixed'&&fixedLabel?fixedLabel:names[k];
  function close(){
    show(false);
    button.current?.focus({preventScroll:true});
  }
  useLayoutEffect(()=>{
    const box=menu.current,trigger=button.current;
    if(!open||!box||!trigger)return;
    const host=trigger.parentElement!;
    const prompt=host.closest('.tool-prompt')??host;
    const panel=trigger.closest('.plane-sheet,.viewport-panel')??document.documentElement;
    const place=()=>{
      const bounds=panel.getBoundingClientRect(),rect=trigger.getBoundingClientRect();
      const center=rect.left+rect.width/2,bottom=prompt.getBoundingClientRect().bottom;
      const inset=box.offsetWidth/2+6;
      box.style.left=(rect.width/2+Math.max(bounds.left+inset,Math.min(bounds.right-inset,center))-center)+'px';
      box.style.top=(bottom-host.getBoundingClientRect().top+5)+'px';
      box.style.maxHeight=Math.max(44,bounds.bottom-bottom-12)+'px';
    };
    place();
    box.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({preventScroll:true});
    const resize=new ResizeObserver(place);
    resize.observe(panel);
    resize.observe(prompt);
    const outside=(e:Event)=>{
      if(!host.contains(e.target as Node))show(false);
    };
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside,true);
    return ()=>{
      resize.disconnect();
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('focusin',outside,true);
    };
  },[open]);

  function key(e:KeyboardEvent){
    if(e.key==='Escape'&&open){
      e.preventDefault();e.stopPropagation();close();return;
    }
    if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
    e.preventDefault();
    if(!open){show(true);return;}
    const items=Array.from(menu.current!.querySelectorAll('button'));
    const i=items.indexOf(document.activeElement as HTMLButtonElement);
    const next=e.key==='Home'?0:e.key==='End'?items.length-1:
      (i+items.length+(e.key==='ArrowUp'?-1:1))%items.length;
    items[next]?.focus();
  }
  return <div className="construction-mode" onKeyDown={key}>
    <button type="button" ref={button} aria-label="作图模式" aria-description={label(mode)} aria-haspopup="menu"
      aria-expanded={open} aria-controls={open?menuId:undefined}
      title={label(mode)+' | '+descriptions[mode]+' (R)'} onClick={()=>show(!open)}>
      <Icon name={mode==='fixed'?'pin':mode} size={16}/><span>{label(mode)}</span><Icon name="down" size={13}/>
    </button>
    {open&&<div id={menuId} role="menu" aria-label="作图模式" ref={menu}>
      {modes.map(k=><button key={k} type="button" role="menuitemradio" aria-checked={mode===k}
        tabIndex={-1} title={descriptions[k]} onClick={()=>{setMode(k);close();}}>
        <Icon name={k==='fixed'?'pin':k} size={17}/><span>{label(k)}</span>
        {mode===k&&<Icon name="check" size={16}/>}
      </button>)}
    </div>}
  </div>;
}
