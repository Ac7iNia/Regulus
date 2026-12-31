import {createContext,useContext,useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {ConstructionDefinition,ConstructionResult} from '@projective3d/contracts';
import {objectExports,type CoordinateView,type ObjectExport} from './objectExport';
import {Icon} from './Icon';
import {usePrecision} from './Precision';
import './objectCopy.css';

// The point/inspection panels own the chart selection. Their committed
// coordinates are independent of any unfinished text in the editors.
const Coordinates=createContext<((view?:CoordinateView)=>void)|null>(null);
export function useCopyCoordinates(chart:CoordinateView['chart'],coordinates?:CoordinateView['coordinates'],frameName?:string){
  const register=useContext(Coordinates);
  useLayoutEffect(()=>{
    if(!register||!coordinates)return;
    register({chart,coordinates,frameName});
    return ()=>register();
  },[register,chart,coordinates,frameName]);
}
const Controls=createContext<{button:ReactNode;options:ReactNode}>({button:null,options:null});
export function CopyButton(){return useContext(Controls).button;}
export function CopyOptions(){return useContext(Controls).options;}

export function ObjectCopy({definition,result,definitions,disabled,children}:{
  definition:ConstructionDefinition;result?:ConstructionResult;definitions:readonly ConstructionDefinition[];
  disabled:boolean;children:ReactNode;
}){
  const [view,setView]=useState<CoordinateView>();
  const [open,setOpen]=useState(false);
  const [copied,setCopied]=useState(false);
  const [manual,setManual]=useState('');
  const [error,setError]=useState('');
  const trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
  const id=useId(),precision=usePrecision();
  const items=result?.status==='valid'?objectExports(definition,result,definitions,precision,view):[];
  useEffect(()=>{
    setManual('');setError('');
    if(disabled)setOpen(false);
  },[disabled,result,view,precision,definition]);
  useEffect(()=>{
    if(!copied)return;
    const timer=window.setTimeout(()=>setCopied(false),1500);
    return ()=>window.clearTimeout(timer);
  },[copied]);
  useEffect(()=>{
    if(!open)return;
    function outside(e:PointerEvent){
      if(!trigger.current?.contains(e.target as Node)&&!menu.current?.contains(e.target as Node))setOpen(false);
    }
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[open]);
  function close(){setOpen(false);trigger.current?.focus({preventScroll:true});}
  async function copy(item:ObjectExport,latex:boolean){
    const source=menu.current;
    let content:string;
    try{content=item.render(latex);}
    catch(e){setError(e instanceof Error?e.message:'无法导出此公式');return;}
    setError('');
    try{
      await navigator.clipboard.writeText(content);
      if(source&&menu.current===source){setCopied(true);close();}
    }catch{
      if(source&&menu.current===source)setManual(content);
    }
  }
  const label=copied?'已复制':'复制 '+definition.name;
  const button=items.length>0&&<button ref={trigger} type="button" title={label} aria-label={label} aria-expanded={open}
    aria-controls={open?id:undefined} disabled={disabled} onClick={()=>{setOpen(!open);setCopied(false);setManual('');setError('');}}>
    {copied?<Icon name="check" size={16}/>:<Icon name="copy" size={16}/>}
  </button>;
  const options=open&&!disabled&&items.length>0&&<div className="object-copy" ref={menu} id={id} role="group" aria-label="复制格式"
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close();}}}>
    {items.map((item,i)=><div key={item.label} className="object-copy-row">
      <button type="button" autoFocus={i===0} aria-label={'复制'+item.label} onClick={()=>copy(item,false)}>{item.label}</button>
      <button type="button" aria-label={'复制'+item.label+' LaTeX'} onClick={()=>copy(item,true)}>LaTeX</button>
    </div>)}
    {error&&<div className="object-state invalid" role="alert">{error}</div>}
    {manual&&<label>无法写入剪贴板, 请手动复制
      <textarea key={manual} autoFocus readOnly value={manual} onFocus={e=>e.currentTarget.select()}/>
    </label>}
  </div>;
  return <Coordinates.Provider value={disabled?null:setView}><Controls.Provider value={{button,options}}>{children}</Controls.Provider></Coordinates.Provider>;
}
