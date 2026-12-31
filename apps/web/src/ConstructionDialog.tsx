import {useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {numberLabel} from '@projective3d/basic/triangle';
import {featureChoice,searchFeatures,searchTriangle,triangleCategories,type TriangleCategory} from './triangleSearch';
import {mapTabs,searchTetra,tetraTabs} from './tetraSearch';
import {MathText} from './Formula';
import './triangle-dialog.css';
import {descriptor} from './toolkit';
import {specialSearch} from './specialTetrahedra';
import {centerPicker,specialPicker,needsLocusInput} from './toolShelf';
import {Icon} from './Icon';
import {ToolHeader} from './ToolWindow';
import {MathInput,type MathInputHandle} from './MathInput';

const triangleTabs=(Object.keys(triangleCategories) as TriangleCategory[]).map(id=>({id,label:triangleCategories[id]}));

type Choice={tool:string;values:string[]};
export function ConstructionDialog({id,fromMap=false,cancel,apply,applyMany,error,headerAction}:{headerAction?:React.ReactNode;id:string;fromMap?:boolean;cancel():void;apply(tool:string,values:string[]):void;applyMany(items:Choice[]):void;error:string}){
  const tetra=id===centerPicker.id,special=id===specialPicker.id;
  const tool=tetra?{...centerPicker,command:id,fields:['名称'],defaults:[]}:descriptor(id)!;
  const [fields,setFields]=useState<string[]>([...tool.defaults??[]]);
  const inputs=useRef<Array<MathInputHandle|null>>([]);
  const drag=useRef<{pointer:number;x:number;y:number}|null>(null);
  const [tab,setTab]=useState(0);
  const faces=id==='TriangleCenterFaces',features=tool.command==='TriangleCenter'&&!faces;
  const tabs=tetra?fromMap?mapTabs:tetraTabs:triangleTabs;
  const active=tabs[tab],tabbed=features||tetra;
  const tetraTab='placeholder' in active?active:undefined;
  const category=features?triangleTabs[tab].id:'point';
  const cubic=tool.command==='TriangleCubic'||features&&category==='cubic';
  const catalog=special||tetra||cubic||features||faces;
  const title=features?'三角形特征对象':tool.label;
  const [query,setQuery]=useState(''),[choice,setChoice]=useState<number>();
  const results=useMemo(()=>special?specialSearch(query):tetraTab?searchTetra(query,tetraTab.id,fromMap):features?searchFeatures(query,category):
    catalog?searchTriangle(query,cubic):undefined,[special,query,cubic,catalog,tetraTab,features,category,fromMap]);
  const rows=results?.rows,current=choice??results?.current??-1,entry=rows?.[current];
  const multi=features||faces||tetraTab?.id==='point';
  const [checked,setChecked]=useState(()=>new Map<string,Choice>());
  const count=multi?checked.size:0;
  const valid=count>0||!catalog||!!entry;
  const listId=useId(),list=useRef<HTMLDivElement>(null),search=useRef<HTMLInputElement>(null);
  function switchCategory(next:number){
    if(next===tab)return;
    setTab(next);setQuery('');setChoice(undefined);
  }
  useLayoutEffect(()=>{
    const el=list.current;
    if(!el)return;
    if(choice===undefined&&current<=0)el.scrollTop=0;
    else el.children[current]?.scrollIntoView({block:'nearest'});
  },[choice,current,query,tab]);
  const label=(index:string|number)=>typeof index==='number'?numberLabel(cubic,index):'';
  function item(index:string|number):Choice{
    if(special)return {tool:id,values:[String(index)]};
    return features?featureChoice(id,category,index):typeof index==='string'?{tool:index,values:[]}:{tool:id,values:[String(index)]};
  }
  function submit(index:string|number){
    const {tool,values}=item(index);
    apply(tool,values);
  }
  const searchLabel=special?'特殊四面体名称':tetra?'四面体'+active.label+'名称':features&&category==='line'?'特征直线名称':
    features&&category==='other'?'圆的名称':cubic?'Gibert 编号或名称':tool.fields?.[0]+'或名称';
  const placeholder=special?'搜索名称或几何性质':tetraTab?tetraTab.placeholder:features&&category==='line'?'搜索名称, 如欧拉线':
    features&&category==='other'?'搜索名称, 如内切圆或九点圆':cubic?'编号或名称, 如 K002 或 Thomson':'编号或名称, 如 X(6) 或共轭重心';
  return <div className="triangle-modal" onKeyDown={e=>{
    if(e.nativeEvent.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();cancel();}
    if(e.key==='Tab'){
      const items=e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), input, a, math-field');
      if(items.length&&e.target===items[e.shiftKey?0:items.length-1]){e.preventDefault();items[e.shiftKey?items.length-1:0].focus();}
    }
  }} onPointerDown={e=>{if(e.target===e.currentTarget)cancel();}}>
    <form role="dialog" aria-modal="true" aria-label={title} className={'tool-window triangle-dialog'+(catalog?' triangle-catalog':'')+(tetra?' tetra-features':'')+(tabbed?' triangle-features':'')} onSubmit={e=>{
      e.preventDefault();
      if(count)applyMany([...checked.values()]);
      else if(entry)submit(entry.index);
      else if(!catalog)apply(id,fields.map((value,i)=>inputs.current[i]?.getValue()??value));
    }}>
      <ToolHeader tool={tetra||special?id:tool.command} kind={tetra||special?'polyhedron':'triangle'}
        title={title} close={cancel} closeLabel="取消作图" onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0||(e.target as Element).closest('button'))return;
        e.preventDefault();
        const box=e.currentTarget.parentElement!.getBoundingClientRect();
        // Start from the displayed offset, including any clamping after a resize.
        drag.current={pointer:e.pointerId,x:box.x+(box.width-window.innerWidth)/2-e.clientX,
          y:box.y+(box.height-window.innerHeight)/2-e.clientY};
        e.currentTarget.setPointerCapture(e.pointerId);
      }} onPointerMove={e=>{
        const start=drag.current;
        if(start?.pointer!==e.pointerId)return;
        const style=e.currentTarget.parentElement!.style;
        style.setProperty('--dialog-x',e.clientX+start.x+'px');
        style.setProperty('--dialog-y',e.clientY+start.y+'px');
      }} onLostPointerCapture={()=>{drag.current=null;}}>
        {headerAction}
      </ToolHeader>
      {rows?<div className="tool-window-body triangle-choices">
        {tabbed&&<nav role="tablist" aria-label="特征对象类型" aria-orientation="vertical">
          {tabs.map(({id,label},i)=><button type="button" role="tab" id={listId+'-tab-'+id} key={id} tabIndex={tab===i?0:-1}
            aria-selected={tab===i} aria-controls={listId+'-panel'}
            onClick={()=>{switchCategory(i);search.current?.focus();}}
            onKeyDown={event=>{
              if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
              event.preventDefault();
              const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:
                (i+tabs.length+(event.key==='ArrowDown'?1:-1))%tabs.length;
              switchCategory(next);
              event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
            }}>{label}</button>)}
        </nav>}
        <div className="triangle-options" id={listId+'-panel'} role={tabbed?'tabpanel':undefined}
          aria-labelledby={tabbed?listId+'-tab-'+active.id:undefined}>
        <label>{tetra||special?'名称':cubic?'Gibert':features&&category!=='point'?'搜索':'ETC'}<input autoFocus ref={search} role="combobox" aria-expanded aria-controls={listId}
        aria-label={searchLabel} aria-activedescendant={entry?listId+'-'+entry.index:undefined}
        value={query} placeholder={placeholder}
        onChange={e=>{setQuery(e.target.value);setChoice(undefined);}} aria-invalid={!valid} autoComplete="off" onKeyDown={e=>{
          if(e.nativeEvent.isComposing||!rows.length)return;
          if(!['ArrowUp','ArrowDown','PageUp','PageDown'].includes(e.key))return;
          e.preventDefault();
          const step=e.key.startsWith('Page')?8:1,delta=e.key.endsWith('Up')?-step:step;
          const next=current<0?(delta<0?rows.length-1:0):current+delta;
          setChoice(step===1?(next+rows.length)%rows.length:Math.min(rows.length-1,Math.max(0,next)));
        }}/></label>
        <div className="triangle-list" role="listbox" aria-label={tabbed?active.label:title} ref={list} id={listId}>
          {rows.map(({index,name},i)=>{
            const key=category+':'+index;
            return <div className="feature-row" key={key}>
              {multi&&<input type="checkbox" aria-label={'勾选 '+label(index)+name} checked={checked.has(key)}
                onChange={()=>setChecked(previous=>{
                  const next=new Map(previous);
                  if(!next.delete(key))next.set(key,item(index));
                  return next;
                })}/>}
              <button type="button" role="option" id={listId+'-'+index}
            className={typeof index==='string'?'named-feature':undefined}
            aria-selected={current===i} tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>setChoice(i)}
            onDoubleClick={()=>submit(index)}>
            {typeof index==='number'&&<span>{label(index)}</span>}<b>{name}</b>{i===current&&<Icon name="check" size={16}/>}
              </button>
            </div>;
          })}
        </div>
        {entry&&<div className="triangle-detail" key={entry.index}>
          <strong>{typeof entry.index==='number'&&label(entry.index)+'  '}{entry.name}</strong>
          <div><MathText>{entry.detail}</MathText></div>
          {entry.source&&<a href={entry.source} rel="noreferrer" target="_blank">{cubic?'Gibert':'ETC'} 原文 ↗</a>}
        </div>}
        </div>
      </div>:
        <div className="tool-window-body">{fields.map((value,i)=><label key={i}>{tool.fields![i]}<MathInput ref={ref=>{inputs.current[i]=ref;}}
          label={tool.fields![i]} value={value} onChange={next=>setFields(old=>old.map((v,j)=>j===i?next:v))}/></label>)}</div>}
      <footer><span role="status">{valid?error:rows?.length?'请选择完整编号':'没有匹配的条目'}</span>
        {count>0&&<button type="button" onClick={()=>setChecked(new Map())}>清空已选</button>}
        <button className="accent" disabled={!valid}><Icon name="check" size={16}/>{count?'创建 ('+count+')':faces?'在四个面上创建':tetra&&needsLocusInput(String(entry?.index))?'下一步':'完成'}</button></footer>
    </form>
  </div>;
}
