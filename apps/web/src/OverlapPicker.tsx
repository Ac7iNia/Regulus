import {Fragment,useImperativeHandle,useLayoutEffect,useRef,useState,type Ref} from 'react';
import type {ConstructionDefinition} from '@projective3d/contracts';
import type {PickCandidates} from '@projective3d/render';
import {objectTypeLabel,type ObjectResults} from './objectTypes';
import {Formula,MathText} from './Formula';
import {descriptor} from './toolkit';
import {wheelSteps} from './wheelSelect';
import './overlapPicker.css';

type List={x:number;y:number;ids:string[];confirm(id:string):void;revision:number};
type Props={api:Ref<PickCandidates>;definitions:readonly ConstructionDefinition[];names:ReadonlyMap<string,string>;revision:number;results?:ObjectResults;preselect(id:string|null):void};
function step(el:HTMLDialogElement,dir:number){
  const items=Array.from(el.querySelectorAll('button'));
  const current=items.indexOf(document.activeElement as HTMLButtonElement);
  const next=(Math.max(0,current)+dir+items.length)%items.length;
  items[next]?.focus();
  return next;
}
export function OverlapPicker({api,definitions,names,revision,results,preselect}:Props){
  const [list,set]=useState<List>();
  const ref=useRef<HTMLDialogElement>(null);
  const wheeled=useRef<string>(undefined);
  useImperativeHandle(api,()=>({clientX:x,clientY:y},ids,confirm)=>set({x,y,ids:[...new Set(ids)],confirm,revision}),[revision]);
  useLayoutEffect(()=>{
    const el=ref.current;
    if(!list||!el)return;
    if(revision!==list.revision){set(undefined);return;}
    el.showModal();
    const clamp=(x:number,max:number)=>Math.max(4,Math.min(max-5,x+8))+'px';
    el.style.left=clamp(list.x,innerWidth-el.offsetWidth);
    el.style.top=clamp(list.y,innerHeight-el.offsetHeight);
    el.querySelector('button')?.focus({preventScroll:true});
    const unbind=wheelSteps(el,()=>list.ids.length>1,dir=>{
      wheeled.current=list.ids[step(el,dir)];
    });
    return ()=>{unbind();wheeled.current=undefined;preselect(null);el.close();};
  },[list,revision,preselect]);
  if(!list)return null;
  const title=(id:string)=>names.get(id)??definitions.find(o=>o.id===id)?.name??'临时点';
  return <dialog ref={ref} className="overlap-picker" aria-label="选择重叠对象" onCancel={()=>set(undefined)}
    onPointerDown={e=>{if(e.target===e.currentTarget)set(undefined);}} onKeyDown={e=>{
      e.stopPropagation();
      wheeled.current=undefined;
      if(e.key==='Enter'&&!e.nativeEvent.isComposing&&!e.repeat&&e.target instanceof HTMLButtonElement){
        e.preventDefault();e.target.click();return;
      }
      const dir=e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0;
      if(dir){e.preventDefault();step(e.currentTarget,dir);}
    }}>
    <div>{list.ids.map(id=>{
      const d=definitions.find(o=>o.id===id),label=d?objectTypeLabel(d,results?.get(id),descriptor(d.tool.name)?.label):'临时点';
      const inputs=d?.inputs.map(title)??[];
      const detail=inputs.length?label+' ('+inputs.join(', ')+')':label;
      return <button type="button" key={id} title={title(id)+' | '+detail} onFocus={()=>preselect(id)}
        onPointerMove={e=>{
          if(e.buttons||e.pointerType==='touch'||!e.movementX&&!e.movementY)return;
          wheeled.current=undefined;e.currentTarget.focus({preventScroll:true});
        }} onClick={e=>{
        const choice=e.detail&&wheeled.current||id;
        ref.current?.close();set(undefined);
        if(revision===list.revision)list.confirm(choice);
      }}><Formula>{title(id)}</Formula><span><MathText>{label}</MathText>{inputs.length>0&&<> ({inputs.map((name,i)=>
        <Fragment key={i}>{i>0&&', '}<Formula>{name}</Formula></Fragment>)})</>}</span></button>;
    })}</div>
  </dialog>;
}
