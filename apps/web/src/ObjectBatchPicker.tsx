import {useMemo,useState} from 'react';
import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {objectColors} from '@projective3d/basic';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {objectGlyphType,objectTypeName} from './objectTypes';
import {matchesObject} from './objectBranches';
import {useCollectionPick,useToolPick} from './ToolWindow';

export function appendBatch(before:readonly string[],added:readonly string[],eligible:ReadonlySet<string>,limit=Infinity){
  const next=new Set(before);
  for(const id of added)if(eligible.has(id))next.add(id);
  if(next.size<=limit)return [...next];
}

type Props={
  state:SessionState;names:ReadonlyMap<string,string>;items:readonly Definition[];ids:readonly string[];
  side:string;limit?:number;disabled?:boolean;change:(ids:string[])=>void;warn:(message:string)=>void;
};
export function ObjectBatchPicker({state,names,items,ids,side,limit,disabled,change,warn}:Props){
  const [search,filter]=useState('');
  const selected=new Set(ids);
  const eligible=useMemo(()=>new Set(items.map(d=>d.id)),[items]);
  const query=search.trim().toLowerCase();
  const choices=items.filter(d=>matchesObject(d,names,query,state.results.get(d.id)));
  const stale=ids.filter(id=>!eligible.has(id));
  function update(next:string[]){
    change(next);warn('');
  }
  function append(batch:readonly string[]){
    const next=appendBatch(ids,batch,eligible,limit);
    if(!next){warn('最多可选 '+limit+' 项, 本次未添加.');return;}
    update(next);
  }
  function toggle(id:string){
    if(selected.has(id))update(ids.filter(key=>key!==id));
    else append([id]);
  }
  function collection(id:string){
    const group=state.collections?.find(c=>c.id===id);
    if(!group?.ids.some(key=>eligible.has(key))){warn('集合中没有适用的'+side+'.');return;}
    append(group.ids);
  }
  useCollectionPick(disabled?undefined:collection);
  useToolPick(disabled?undefined:id=>eligible.has(id)?()=>{
    if(query&&!choices.some(d=>d.id===id))filter('');
    toggle(id);
  }:undefined);
  return <>
    <div className="map-filter">
      <input type="search" aria-label={'搜索'+side} placeholder="按名称或类型搜索" value={search} onChange={e=>filter(e.target.value)}/>
      <button type="button" onClick={()=>append(choices.map(d=>d.id))}>全选匹配</button>
      <button type="button" onClick={()=>update([])}>清空</button>
    </div>
    {!!state.collections?.length&&<div className="map-groups">{state.collections.map(c=><button type="button" key={c.id}
      disabled={!c.ids.some(id=>eligible.has(id))} onClick={()=>collection(c.id)} title={'追加集合 '+c.name}>
      <Icon name="layers" size={14}/>{c.name}</button>)}</div>}
    {limit!==undefined&&<div role="status">已选 {selected.size} 条, 还需 {Math.max(0,limit-selected.size)} 条.</div>}
    {!!stale.length&&<div role="alert">所选对象已失效. <button onClick={()=>update(ids.filter(id=>eligible.has(id)))}>移除失效项</button></div>}
    {query&&ids.some(id=>!choices.some(d=>id===d.id))&&<div role="status">筛选外的选择仍保留. <button onClick={()=>filter('')}>显示全部</button></div>}
    <div className="map-choices" role="group" aria-label={'选择'+side}>{choices.map(d=>{
      const r=state.results.get(d.id),title=names.get(d.id)??d.name;
      return <label key={d.id} data-chosen={selected.has(d.id)||undefined}>
        <input aria-label={side+' '+title} type="checkbox" checked={selected.has(d.id)} onChange={()=>toggle(d.id)}/>
        <ObjectGlyph kind={objectGlyphType(d,r)} color={d.appearance?.color??objectColors[d.kind]}/>
        <Formula>{title}</Formula><span>{objectTypeName(d,r)}</span>
      </label>;
    })}{!choices.length&&<div role="status">没有匹配的{side}</div>}</div>
  </>;
}
