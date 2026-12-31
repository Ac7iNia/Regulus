import {useLayoutEffect,useRef,useState} from 'react';
import type {PageText} from '@projective3d/document';
import {EditorHeader} from './ViewHeader';
import {PropertyDetails,PropertyBookmarks,basicTab,styleTab} from './PropertyBookmarks';
import {Icon} from './Icon';
import {PageTextStyle,TextImage,renameText,type PageTextControls} from './PageText';
import {textTitle} from './textReferences';

type Props={page:PageTextControls;disabled:boolean;edit(id:string):void};
type TreeProps=Props&{allSelected?:boolean;selected?:string;select(id?:string):void;query?:string};
export function PageTextTree({allSelected,page,disabled,selected,select,query,edit}:TreeProps){
  const root=useRef<HTMLDetailsElement>(null);
  const {texts,views,context}=page;
  useLayoutEffect(()=>{
    if(!root.current||!selected&&!query)return;
    root.current.open=true;
    root.current.querySelector('.object-row.selected')?.scrollIntoView({block:'nearest'});
  },[selected,query]);
  const visible=texts.filter(t=>!query||['文本',textTitle(t,texts),t.markdown,
    ...t.references?.map(r=>context.names.get(r.id)??context.byId.get(r.id)?.name??r.key)??[]]
    .some(label=>label.toLocaleLowerCase().includes(query)));
  if(!visible.length)return null;
  return <details ref={root} open className="tree-folder text-folder">
    <summary><Icon name="right" size={14}/><Icon name="text" size={15}/>文本</summary>
    {visible.map(t=>{
      const name=textTitle(t,texts),shown=t.visible!==false;
      const issues=views.get(t.id)?.issues.join(', ');
      return <div className={'object-row'+(allSelected||selected===t.id?' selected':'')} key={t.id}
        data-text-id={t.id} data-muted={!shown||undefined}>
        <button type="button" className="card-toggle" disabled={disabled} title={name}
          aria-label={'选择文本 '+name} aria-pressed={allSelected||selected===t.id}
          onClick={e=>{if(e.detail!==2)select(allSelected||selected===t.id?undefined:t.id);}}
          onDoubleClick={()=>renameText(edit,t.id)}>
          <Icon name="text" size={15}/><span className="object-name">{name}</span>
          {!!t.references?.length&&<span className="tree-flag" role="img" aria-label="动态引用" title="动态引用"><Icon name="link" size={13}/></span>}
          {issues&&<span className="tree-flag warning" role="img" aria-label={issues} title={issues}><Icon name="warning" size={13}/></span>}
        </button>
        <button type="button" className="row-rename" disabled={disabled} title="编辑文本" aria-label={'编辑页面文本 '+name}
          onClick={()=>edit(t.id)}><Icon name="edit" size={13}/></button>
        <button type="button" className="visibility-button" disabled={disabled} aria-pressed={shown}
          title={shown?'隐藏文本':'显示文本'} aria-label={(shown?'隐藏文本 ':'显示文本 ')+name}
          onClick={()=>page.replace(t.id,{visible:!shown})}><Icon name={shown?'view':'hidden'} size={15}/></button>
      </div>;
    })}
  </details>;
}

function TextName({item,page,disabled}:{item:PageText;page:PageTextControls;disabled:boolean}){
  const name=textTitle(item,page.texts);
  const [draft,setDraft]=useState<string>(),[error,warn]=useState('');
  function save(){
    if(draft===undefined)return;
    const value=draft.trim();
    if(!value){warn('文本名称不能为空');return;}
    if(page.texts.some(t=>t.id!==item.id&&textTitle(t,page.texts)===value)){warn('文本名称已使用');return;}
    if(name!==value)page.replace(item.id,{name:value});
    setDraft(undefined);warn('');
  }
  return <>
    <label className="property-row"><span>名称</span>
      <input aria-label="修改文本名称" value={draft??name} maxLength={128} autoComplete="off" disabled={disabled}
        onChange={e=>{setDraft(e.target.value);warn('');}} onBlur={save} onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(e.key==='Escape'){e.preventDefault();setDraft(undefined);warn('');}
          if(e.key==='Enter'){e.preventDefault();save();}
        }}/>
    </label>
    {error&&<span role="alert">{error}</span>}
  </>;
}

type PanelProps=Props&{item:PageText;locate(id:string):void};
const referenceTab=['construction','动态引用','link'] as const;
export function PageTextProperties({page,item,disabled,edit,locate}:PanelProps){
  const {context,views,texts}=page;
  const view=views.get(item.id)!;
  const name=textTitle(item,texts);
  return <>
    <EditorHeader className="property-heading" fallback="属性">
      <Icon name="right" size={13}/><Icon name="text" size={15}/>
      <span className="collection-heading" title={name}>{name}</span>
      <div className="card-actions">
        <button type="button" disabled={disabled} aria-label="编辑文本内容" title="编辑文本"
          onClick={()=>edit(item.id)}><Icon name="edit" size={15}/></button>
        <button type="button" disabled={disabled} aria-label="删除当前文本" title="删除文本"
          onClick={()=>page.remove(item.id)}><Icon name="trash" size={15}/></button>
      </div>
    </EditorHeader>
    <PropertyBookmarks identity={'text-'+item.id} className="text-properties"
      tabs={item.references?.length?[basicTab,referenceTab,styleTab]:[basicTab,styleTab]}>
      <section className="card-properties" id="properties-basic" aria-labelledby="tab-basic"><PropertyDetails name="section:basic" open className="property-group">
        <summary>基础信息</summary>
        <TextName item={item} page={page} disabled={disabled}/>
        <div className="property-row"><span>类型</span><div>文本</div></div>
        <button type="button" className="page-text-preview" disabled={disabled} onClick={()=>edit(item.id)}
          title="编辑文本" aria-label="编辑文本与公式"><TextImage note={view.note}/></button>
        {!!view.issues.length&&<div role="alert">{view.issues.join(', ')}</div>}
      </PropertyDetails></section>
      {!!item.references?.length&&<section className="card-properties" id="properties-construction" aria-labelledby="tab-construction"><PropertyDetails name="section:construction" open className="property-group">
        <summary>动态引用</summary>
        {item.references.map(r=>{
          const d=context.byId.get(r.id);
          const current=context.names.get(r.id)??d?.name;
          return <button key={r.key} className="page-text-reference" type="button" disabled={disabled||!d}
            data-ref-id={d?r.id:undefined}
            aria-label={'定位引用对象 '+(current??r.key)} title={d?'定位引用对象':'对象已删除'} onClick={()=>locate(r.id)}>
            <Icon name={d?'link':'warning'} size={14}/><span>{r.key}</span>
            {current!==r.key&&<><Icon name="right" size={13}/><span>{current??'已删除'}</span></>}
          </button>;
        })}
      </PropertyDetails></section>}
      <section className="card-properties" id="properties-style" aria-labelledby="tab-style"><PropertyDetails name="section:style" open className="property-group">
        <summary>样式与位置</summary>
        <label className="layer-row">显示文本<input type="checkbox" checked={item.visible!==false} disabled={disabled}
          onChange={e=>page.replace(item.id,{visible:e.target.checked})}/></label>
        <PageTextStyle item={item} disabled={disabled} change={(patch,key)=>page.replace(item.id,patch,key)}/>
      </PropertyDetails></section>
    </PropertyBookmarks>
  </>;
}
