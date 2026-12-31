import {lazy,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {objectColors} from '@projective3d/basic';
import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import {frameCenter,inheritedStyleFor,readCollections,type ObjectCollection,type SessionState} from '@projective3d/document';
import {addMembers,collectionTitle,groupKey,importableGroups,readGroups} from './objectGroups';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {objectGlyphType as objectType,objectTypeName} from './objectTypes';
import {EditorHeader} from './ViewHeader';
import {Formula} from './Formula';
import {commonMaterial,findMembers,type ApplySelectionStyle} from './memberStyles';
import {SelectionStyles} from './PartStyles';
import {PropertyDetails,PropertyBookmarks,basicTab,styleTab,materialTab} from './PropertyBookmarks';
import {MaterialProperties} from './MaterialProperties';
import {hasDrawing,lineSpaceLayer} from './selectionIds';
import './workspaceGroups.css';

export const CollectionEditor=lazy(()=>import('./CollectionEditor').then(m=>({default:m.CollectionEditor})));

type Collections=readonly ObjectCollection[];
export type Edit={draft:ObjectCollection;create:boolean};
type Apply=ApplySelectionStyle;
export type Model=ReturnType<typeof useWorkspaceGroups>;
const empty:Collections=[];
export function useWorkspaceGroups(state:SessionState,drawingKey:number,commit:(next:Collections)=>void){
  const {definitions,collections=empty}=state;
  const [selected,choose]=useState<string>();
  const [editing,edit]=useState<Edit>();
  const current=collections.find(g=>g.id===selected);
  const byId=useMemo(()=>new Map(definitions.map(d=>[d.id,d])),[definitions]);
  const local=useMemo(()=>{
    try{return readGroups(window.localStorage.getItem(groupKey));}
    catch{return [];}
  },[drawingKey]);
  const legacy=useMemo(()=>local.length?importableGroups(local,collections,definitions):[],[local,collections,definitions]);
  useEffect(()=>{edit(undefined);choose(undefined);},[drawingKey]);
  useEffect(()=>{if(selected&&!current)choose(undefined);},[current,selected]);
  function create(ids:readonly string[],name?:string,source?:string){
    const id=source?.trim()&&source.length<=128&&!byId.has(source)&&!/[\u0000-\u001f\u007f]/.test(source)?source:crypto.randomUUID();
    edit({create:true,draft:{id,name:collectionTitle(collections,name),ids}});
  }
  function update(group:ObjectCollection){
    commit(collections.map(g=>g.id===group.id?group:g));
  }
  function save(value:ObjectCollection){
    if(!editing)return;
    const next=editing.create?[...collections,value]:collections.map(g=>g.id===value.id?value:g);
    commit(readCollections(next,definitions));
    edit(undefined);
  }
  return {collections,current,choose,editing,edit,legacy,byId,create,update,save,
    dissolve:(id:string)=>commit(collections.filter(g=>g.id!==id))};
}

type Base={model:Model;selection:readonly string[];disabled:boolean;apply:Apply};
export function WorkspaceGroups({model,selection,disabled,query,apply,open}:Base&{query?:string;open:(id:string)=>void}){
  const root=useRef<HTMLDetailsElement>(null);
  useLayoutEffect(()=>{
    if(root.current&&(model.current||query)){
      root.current.open=true;
      root.current.querySelector('.collection-row.selected')?.scrollIntoView({block:'nearest'});
    }
  },[model.current?.id,query]);
  const matches=(g:ObjectCollection)=>!query||g.name.toLowerCase().includes(query.toLowerCase());
  const groups=model.collections.filter(matches),legacy=model.legacy.filter(matches);
  const selected=new Set(selection);
  return <>
    {!!groups.length&&<details open className="tree-folder collection-folder" ref={root}>
      <summary><Icon name="right" size={14}/><Icon name="layers" size={15}/>对象集合</summary>
      {groups.map(g=>{
        const drawable=findMembers(g.ids,model.byId).filter(d=>hasDrawing(d.kind));
        const shown=drawable.every(d=>d.appearance?.visible!==false);
        const partial=!shown&&drawable.some(d=>d.appearance?.visible!==false);
        const visibleTitle=(shown?'隐藏':'显示')+'集合 '+g.name;
        return <div key={g.id} className={'collection-row'+(model.current===g?' selected':'')}>
          <button aria-label={'选择集合 '+g.name} title={g.name} disabled={disabled}
            aria-pressed={model.current===g} onClick={()=>open(g.id)}
            onDoubleClick={()=>model.edit({create:false,draft:g})}><Icon name="layers" size={14}/><span>{g.name}</span></button>
          {selected.size>0&&model.current!==g&&g.ids.filter(id=>selected.has(id)).length<selected.size&&
            <button type="button" title="将所选对象加入集合" aria-label={'加入集合 '+g.name} disabled={disabled}
              onClick={()=>model.update({...g,ids:addMembers(g.ids,selection)})}><Icon name="plus" size={14}/></button>}
          <button aria-label={'编辑集合 '+g.name} title="编辑名称和成员" disabled={disabled}
            onClick={()=>model.edit({create:false,draft:g})}><Icon name="edit" size={14}/></button>
          <button aria-label={'解散集合 '+g.name} title="解散集合, 保留成员" disabled={disabled}
            onClick={()=>model.dissolve(g.id)}><Icon name="detach" size={14}/></button>
          {drawable.length>0&&<button className="visibility-button" aria-label={visibleTitle} title={visibleTitle} disabled={disabled}
            aria-pressed={partial?'mixed':shown} onClick={()=>apply(g.ids,{visible:!shown})}>
            <Icon name={shown||partial?'view':'hidden'} size={15}/></button>}
        </div>;
      })}
    </details>}
    {!!legacy.length&&<details open={!!query} className="tree-folder collection-folder">
      <summary><Icon name="right" size={14}/><Icon name="layers" size={15}/>本机编组</summary>
      {legacy.map(g=><div className="collection-row" key={g.id}>
        <button title="另存为工程集合" disabled={disabled} aria-label={'导入本机编组 '+g.name}
          onClick={()=>model.create(g.ids,g.name,g.id)}><Icon name="plus" size={14}/><span>{g.name}</span></button>
      </div>)}
    </details>}
  </>;
}

export type Content={state:SessionState;names:ReadonlyMap<string,string>};
export function MemberName({d,names,state,model}:Content&{d:Definition;model:Model}){
  const result=state.results.get(d.id);
  const color=d.appearance?.color??inheritedStyleFor(state.defaultStyles,d,model.byId)?.color??objectColors[d.kind];
  return <><ObjectGlyph kind={objectType(d,result)} color={color}/>
    <span className="object-name"><Formula>{names.get(d.id)??d.name}</Formula></span>
    <span className="member-kind">{objectTypeName(d,result)}</span>
  </>;
}

export function CollectionProperties({model,selection,state,names,disabled,locate,apply,onBatchRename}:Base&Content&{locate:(id:string)=>void;onBatchRename?:(ids:readonly string[])=>void}){
  const group=model.current;
  const members=useMemo(()=>findMembers(selection,model.byId),[model.byId,selection]);
  const drawable=members.some(d=>hasDrawing(d.kind)||lineSpaceLayer(d.kind));
  const material=useMemo(()=>commonMaterial(members,state.defaultStyles,model.byId),[members,state.defaultStyles,model.byId]);
  const tabs=material?[basicTab,styleTab,materialTab]:drawable?[basicTab,styleTab]:[basicTab];
  const edit=()=>group&&model.edit({draft:group,create:false});
  return <>
    <EditorHeader className="property-heading" fallback="属性">
      <Icon name="right" size={13}/><Icon name={group?'layers':'multiple'} size={15}/>
      <span className="collection-heading" title={group?.name}>{group?.name??'多选'}</span>
      <div className="card-actions">
        {members.length>1&&onBatchRename&&<button type="button" title="批量重命名 (F2)" aria-label="批量重命名" disabled={disabled}
          onClick={()=>onBatchRename(members.map(d=>d.id))}><Icon name="edit" size={15}/></button>}
        {group?<button type="button" title="编辑名称和成员" aria-label="编辑当前集合" disabled={disabled}
          onClick={edit}><Icon name="edit" size={15}/></button>:
          <button type="button" title="存为集合" aria-label="存为集合" disabled={disabled}
            onClick={()=>model.create(selection)}><Icon name="layers" size={15}/></button>}
      </div>
    </EditorHeader>
    <PropertyBookmarks identity={group?'collection-'+group.id:'selection'} tabs={tabs} className="collection-properties">
      <section className="card-properties" id="properties-basic" aria-labelledby="tab-basic">
        <PropertyDetails name="section:basic" open className="property-group">
          <summary>基础信息</summary>
          {group&&<div className="property-row"><span>名称</span>
            <button type="button" className="name-field" disabled={disabled} aria-label="编辑集合名称和成员"
              onClick={edit}><span>{group.name}</span><Icon name="edit" size={13}/></button>
          </div>}
          <div className="property-row"><span>类型</span><div>{group?'对象集合':'多选'}</div></div>
          {!members.length&&<button className="apply-button" disabled={disabled||!group}
            onClick={edit}><Icon name="plus" size={15}/>添加成员</button>}
          {!!members.length&&<div role="group" aria-label={group?'集合成员':'所选对象'}>
          {members.map(d=><div key={d.id} className="collection-member">
            <button type="button" aria-label={'定位成员 '+(names.get(d.id)??d.name)} title={'定位 '+(names.get(d.id)??d.name)} disabled={disabled}
              onClick={()=>locate(d.id)}><MemberName d={d} names={names} state={state} model={model}/></button>
            {group&&<button type="button" className="icon-button" disabled={disabled}
              aria-label={'从集合移除 '+(names.get(d.id)??d.name)} title="从集合移除, 保留对象"
              onClick={()=>model.update({...group,ids:group.ids.filter(id=>id!==d.id)})}><Icon name="close" size={14}/></button>}
          </div>)}
          </div>}
        </PropertyDetails>
      </section>
      {drawable&&<SelectionStyles frameCenter={frameCenter(state.results,state.frameId)} members={members} defaults={state.defaultStyles} byId={model.byId} disabled={disabled} apply={apply}/>}
      {material&&<MaterialProperties value={material.value} disabled={disabled} mixed={material.mixed} mixedVisibility={material.mixedVisibility}
        color={material.color}
        overridden={material.overridden} scope={material.surfaces.length===members.length?'all':'surfaces'}
        onChange={(next,key)=>apply(material.surfaces.map(d=>d.id),{material:next},key)}/>}
    </PropertyBookmarks>
  </>;
}
