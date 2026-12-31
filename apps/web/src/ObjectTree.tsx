import {createContext,Fragment,memo,useContext,useLayoutEffect,useMemo,useRef,useState,type ReactNode,type RefObject} from 'react';
import {objectColors} from '@projective3d/basic';
import {supportsSphereSpace,type ConstructionDefinition,type ConstructionResult} from '@projective3d/contracts';
import {doubleSixInks,inheritedStyleFor,compositeRole,type SessionState} from '@projective3d/document';
import {compatibleKind} from '@projective3d/library';
import {Formula} from './Formula';
import {tetraBadge} from './specialTetrahedra';
import {Icon,type IconName} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {objectGlyphType as objectType,objectTypeLabel} from './objectTypes';
import {RenameObject} from './ObjectFields';
import {ObjectNotePopover} from './ObjectNotePopover';
import {branchSeries,carrier,familyReferences,filterTree,isSlider,resultIndicators,treeBranches,type TreeEntry,type TreeMode} from './objectBranches';
import {hasWorldDrawing,lineSpaceLayer} from './selectionIds';
import {localStatus} from './workspaceVisibility';
import {CardSelection} from './WorkspaceSelection';

const branchIcons:Readonly<Record<string,IconName>>={
  inputs:'inputs',outputs:'outputs',selection:'focus',free:'freeObject',derived:'inputs',remaining:'more',unattached:'detach'
};

type Actions={
  onAxis?(familyId:string,axisId?:string):void;
  onPin(id:string):void;
  onNote?(id:string,text:string):void;
  onLineSpace?(id:string):void;
  onSphereSpace?(id:string):void;
  onSelect(id:string|null):void;onRedefine(d:ConstructionDefinition):void;
  onRename(id:string,name:string):void;
};
type Props=Actions&{
  pinnedObjects?:readonly string[];
  shortLabels?:ReadonlyMap<string,string>;
  localHidden?:ReadonlySet<string>;
  lineHidden?:readonly string[];
  sphereHidden?:readonly string[];
  state:SessionState;names:ReadonlyMap<string,string>;mode:TreeMode;query?:string;
  selectedId:string|null;dragging:boolean;locks:ReadonlySet<string>;children:ReactNode;
  picking?:{ids:string[];kinds:ConstructionDefinition['kind'][]};
};

export function revealTreeObject(root:HTMLElement|null,id:string){
  const row=root?.querySelector<HTMLElement>('.object-row[data-card-id="'+CSS.escape(id)+'"]');
  const folder=row?.closest('details');
  if(folder&&!folder.open)folder.open=true;
  row?.scrollIntoView({block:'nearest',inline:'nearest'});
  return row;
}

const selectable='.card-toggle:enabled,.collection-row>button:first-child:enabled';
// Only the active editor needs the entire name table. Keep the other rows
// memoized when a definition changes during a drag.
const RenameScope=createContext<{definitions:readonly ConstructionDefinition[];names:ReadonlyMap<string,string>}|undefined>(undefined);
export function focusTreeMatch(root:HTMLElement|null,key:string){
  const rows=Array.from(root?.querySelectorAll<HTMLButtonElement>('.object-scroll :is('+selectable+')')??[])
    .filter(item=>item.getClientRects().length);
  const row=key==='ArrowUp'?rows.at(-1):rows[0];
  row?.focus();
  if(key==='Enter'&&row?.getAttribute('aria-pressed')==='false')row.click();
}

export function ObjectTree({names,shortLabels=names,mode,query,state,selectedId,dragging,picking,locks,children,localHidden,lineHidden,sphereHidden,pinnedObjects,...actions}:Props){
  const root=useRef<HTMLDivElement>(null);
  const [folded,fold]=useState<Record<string,boolean>>({});
  const [collapsedSeries,setCollapsedSeries]=useState<Record<string,boolean>>({});
  const [noteTarget,setNoteTarget]=useState<{id:string;x:number;y:number}|null>(null);
  const selection=useContext(CardSelection);
  const selectedIds=useMemo(()=>new Set(selection?.ids),[selection?.ids]);
  const hiddenLayers=useMemo(()=>new Set(lineHidden),[lineHidden]);
  const hiddenSpheres=useMemo(()=>new Set(sphereHidden),[sphereHidden]);
  const openNote=(id:string,rect:DOMRect)=>setNoteTarget({id,x:rect.right,y:rect.bottom});
  const events=useRef({selection,...actions,openNote});
  useLayoutEffect(()=>{events.current={selection,...actions,openNote};});
  const anchor=mode==='dependency'?selectedId:null;
  const byId=useMemo(()=>new Map(state.definitions.map(d=>[d.id,d])),[state.definitions]);
  const types=mode==='kind'?state.results:undefined;
  const references=useMemo(()=>familyReferences(state.definitions,state.results),[state.definitions,state.results]);
  const pins=useMemo(()=>new Set(pinnedObjects),[pinnedObjects]);
  const branches=useMemo(()=>treeBranches(state.definitions,mode,anchor,types,pinnedObjects),
    [state.definitions,mode,anchor,types,pinnedObjects]);
  const searchResults=query?state.results:undefined;
  const visible=useMemo(()=>filterTree(branches,shortLabels,query,searchResults,byId),[branches,shortLabels,query,searchResults,byId]);
  const seriesByBranch=useMemo(()=>new Map(visible.map(b=>[b.key,branchSeries(b.key,b.items,byId)])),[visible,byId]);
  const selectedSeriesKey=useMemo(()=>{
    if(!selectedId)return undefined;
    for(const entries of seriesByBranch.values())for(const entry of entries){
      if(entry.type==='series'&&entry.items.some(item=>item.id===selectedId))return entry.key;
    }
  },[seriesByBranch,selectedId]);
  const current=visible.find(b=>b.items.some(item=>item.id===selectedId))?.key;
  useLayoutEffect(()=>{
    if(selectedSeriesKey&&collapsedSeries[selectedSeriesKey])
      setCollapsedSeries(old=>old[selectedSeriesKey]?{...old,[selectedSeriesKey]:false}:old);
  },[selectedSeriesKey,collapsedSeries]);
  useLayoutEffect(()=>{
    if(current&&selectedId)revealTreeObject(root.current,selectedId);
  },[selectedId,current,mode,query,selectedSeriesKey]);
  const rowInks=useMemo(()=>doubleSixInks(state.definitions,state.results),[state.definitions,state.results]);
  const ink=(d:ConstructionDefinition)=>rowInks.get(d.id)??d.appearance?.color??inheritedStyleFor(state.defaultStyles,d,byId)?.color??objectColors[d.kind];
  function row(d:ConstructionDefinition,prefix?:ReactNode,rowClass?:string){
    const parent=compositeRole(d)&&byId.get(d.inputs[0]);
    const hasLayer=actions.onLineSpace&&(lineSpaceLayer(d.kind)||d.kind==='line'||d.kind==='segment');
    const note=state.objectNotes&&Object.hasOwn(state.objectNotes,d.id)?state.objectNotes[d.id]:undefined;
    return <ObjectRow key={d.id} badge={tetraBadge(d,byId)} pinned={pins.has(d.id)} note={note} noteEditable={!!actions.onNote} definition={d} title={names.get(d.id)??d.name}
      local={parent?.appearance?.visible===false?(parent.kind==='triangle'?'随三角形全局隐藏':parent.kind==='polygon'?'随多边形全局隐藏':parent.kind==='pentahedron'?'随完全五面体全局隐藏':'随四面体全局隐藏'):localStatus(d,localHidden)}
      lineVisible={hasLayer?!hiddenLayers.has(d.id):undefined}
      sphereVisible={actions.onSphereSpace&&supportsSphereSpace(d.kind,d.tool.name)?!hiddenSpheres.has(d.id):undefined}
      selected={selectedId===d.id||selectedIds.has(d.id)} disabled={dragging} locked={locks.has(d.id)}
      color={ink(d)} axisEnabled={!!actions.onAxis} relatedId={references.get(d.id)?.[0]}
      related={references.get(d.id)?.map(id=>names.get(id)??byId.get(id)?.name).filter(Boolean).join(', ')}
      result={state.results.get(d.id)} pickable={picking&&(picking.kinds.some(kind=>compatibleKind(d.kind,kind))||!!selection?.references&&d.kind==='point')}
      slots={picking?.ids.flatMap((id,i)=>id===d.id?[i+1]:[]).join(', ')} events={events}
      prefix={prefix} rowClass={rowClass} shortLabel={shortLabels.get(d.id)}/>;
  }
  function renderEntries(entries:readonly TreeEntry[]){
    return entries.map(entry=>{
      if(entry.type==='item')return row(entry.item);
      const open=!!query||!collapsedSeries[entry.key];
      const toggleSeries=()=>setCollapsedSeries(old=>({...old,[entry.key]:open}));
      const button=<button className="series-toggle" type="button" disabled={!!query}
        aria-expanded={open} aria-label={(open?'收起 ':'展开 ')+entry.label}
        title={(open?'收起 ':'展开 ')+entry.label}
        onClick={event=>{event.stopPropagation();toggleSeries();}}>
        <Icon name="right" size={13}/>
      </button>;
      if(!open){
        const lead=entry.items[0];
        const anySelected=entry.items.some(item=>selectedId===item.id||selectedIds.has(item.id));
        return <div key={entry.key} className={'object-row series-collapsed has-series-toggle'+(anySelected?' selected':'')}
          data-series-key={entry.key}>
          {button}
          <button className="card-toggle" type="button" aria-expanded={false}
            aria-label={'展开 '+entry.label} title={'展开 '+entry.label}
            onClick={toggleSeries}>
            <ObjectGlyph kind={objectType(lead,state.results.get(lead.id))} color={ink(lead)}/>
            <span className="object-name"><Formula>{entry.label}</Formula></span>
          </button>
        </div>;
      }
      return <Fragment key={entry.key}>
        {row(entry.items[0],button,'has-series-toggle series-head')}
        {entry.items.slice(1).map(item=>row(item,undefined,'series-member'))}
      </Fragment>;
    });
  }
  return <div className="object-scroll" ref={root} onKeyDown={event=>{
      if(event.nativeEvent.isComposing||!(event.target instanceof HTMLElement))return;
      if((event.key==='ArrowRight'||event.key==='ArrowLeft')&&!event.altKey&&!event.ctrlKey&&!event.metaKey){
        const row=event.target.closest('.object-row');
        if(row&&event.target.matches('button')){
          const buttons=Array.from(row.querySelectorAll<HTMLButtonElement>(':scope>button:enabled'))
            .filter(button=>button.getClientRects().length);
          const from=buttons.indexOf(event.target as HTMLButtonElement);
          const next=buttons[from+(event.key==='ArrowRight'?1:-1)];
          const series=event.target.matches('.card-toggle')&&row.querySelector('.series-toggle:enabled');
          const toggle=series&&((series.getAttribute('aria-expanded')==='true')===(event.key==='ArrowLeft'));
          if(from>=0&&next&&!toggle){
            event.preventDefault();next.focus();return;
          }
        }
      }
      if(!event.target.matches('summary,'+selectable))return;
      if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
        const rowEl=event.target.closest<HTMLElement>('.object-row');
        const seriesBtn=rowEl?.querySelector<HTMLButtonElement>('.series-toggle:enabled');
        if(seriesBtn){
          const expanded=seriesBtn.getAttribute('aria-expanded')==='true';
          if(event.key==='ArrowLeft'&&expanded){event.preventDefault();seriesBtn.click();return;}
          if(event.key==='ArrowRight'&&!expanded){event.preventDefault();seriesBtn.click();return;}
        }
        const folder=event.target.closest('details');
        if(!folder)return;
        event.preventDefault();
        if(event.key==='ArrowLeft'){
          if(event.target.matches('summary'))folder.open=false;
          else folder.querySelector('summary')?.focus();
        }else if(!folder.open)folder.open=true;
        else if(event.target.matches('summary'))folder.querySelector<HTMLElement>(selectable)?.focus();
        return;
      }
      if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
      const items=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('summary,'+selectable))
        .filter(item=>item.getClientRects().length);
      const i=items.indexOf(event.target as HTMLElement);
      if(i<0)return;
      event.preventDefault();
      const index=event.key==='Home'?0:event.key==='End'?items.length-1:i+(event.key==='ArrowUp'?-1:1);
      items[index]?.focus();
    }}>
    {children}
    {(state.definitions.length>0||!!state.pageTexts?.length)&&!visible.length&&<div className="no-match">没有匹配的对象</div>}
    <RenameScope value={{definitions:state.definitions,names}}><div className="object-list" aria-label="对象列表">
      {visible.map(b=>b.label?<details className="tree-folder" key={b.key}
        open={!!query||!(folded[b.key]??b.fold)}
        onToggle={event=>{
          if(query)return;
          const closed=!event.currentTarget.open;
          fold(old=>(old[b.key]??b.fold??false)===closed?old:{...old,[b.key]:closed});
        }}>
        <summary data-carrier-id={b.parent?.id} title={query?undefined:'Shift+单击展开或收起所有分组'} onClick={event=>{
          if(!event.shiftKey||query)return;
          event.preventDefault();
          const close=event.currentTarget.closest('details')!.open;
          fold(old=>({...old,...Object.fromEntries(visible.map(branch=>[branch.key,close]))}));
        }}><Icon name="right" size={13}/>
          {b.parent?<ObjectGlyph kind={objectType(b.parent,state.results.get(b.parent.id))} color={ink(b.parent)}/>:
            <Icon name={b.key==='pinned'?'pin':mode==='kind'?'folder':branchIcons[b.key]??'list'} size={15}/>}
          {b.parent?<Formula>{names.get(b.parent.id)??b.parent.name}</Formula>:b.label}</summary>
        {renderEntries(seriesByBranch.get(b.key)??[])}
      </details>:<Fragment key={b.key}>{renderEntries(seriesByBranch.get(b.key)??[])}</Fragment>)}
    </div></RenameScope>
    {noteTarget&&byId.has(noteTarget.id)&&actions.onNote&&<ObjectNotePopover
      key={noteTarget.id}
      objectId={noteTarget.id}
      title={names.get(noteTarget.id)??byId.get(noteTarget.id)!.name}
      initial={state.objectNotes&&Object.hasOwn(state.objectNotes,noteTarget.id)?state.objectNotes[noteTarget.id]:''}
      x={noteTarget.x} y={noteTarget.y} disabled={dragging}
      onSave={(id,text)=>events.current.onNote?.(id,text)}
      close={()=>setNoteTarget(null)}/>}
  </div>;
}

function notePreview(note?:string){
  if(!note)return '添加笔记';
  const line=note.split('\n').find(s=>s.trim())?.trim()??'';
  return line.length>72?line.slice(0,72)+'...':line;
}

type RowProps={
  axisEnabled:boolean;relatedId?:string;
  related?:string;
  badge?:ReturnType<typeof tetraBadge>;
  events:RefObject<Actions&{selection:React.ContextType<typeof CardSelection>;openNote(id:string,rect:DOMRect):void}>;
  definition:ConstructionDefinition;title:string;color:string;result?:ConstructionResult;
  pinned:boolean;note?:string;noteEditable:boolean;selected:boolean;disabled:boolean;locked:boolean;pickable?:boolean;slots?:string;local?:string;lineVisible?:boolean;
  prefix?:ReactNode;rowClass?:string;shortLabel?:string;sphereVisible?:boolean;
};
const ObjectRow=memo(function ObjectRow({definition:d,badge,related,relatedId,axisEnabled,pinned,note,noteEditable,title,color,result,selected,disabled,locked,pickable,slots,events,local:localVisibility,lineVisible,sphereVisible,prefix,rowClass,shortLabel}:RowProps){
  const [editing,edit]=useState(false);
  const slider=isSlider(d);
  const visible=slider?!!d.appearance?.visible:d.appearance?.visible!==false;
  const drawable=slider||hasWorldDrawing(d.kind,result);
  const local=drawable?localVisibility:undefined;
  const attached=!!carrier(d);
  const statuses=resultIndicators(result);
  const fallback=result?.status==='valid'&&result.value.numericFallbackId===d.id;
  const relation=attached?'几何附着':d.inputs.length?'构造依赖':undefined;
  const type=objectTypeLabel(d,result);
  const lineAction=lineVisible?'在直线空间中隐藏':'在直线空间中显示';
  const sphereAction=sphereVisible?'在球空间中隐藏':'在球空间中显示';
  const special=result?.status==='valid'&&result.value.lineFamily?.type==='special';
  const axisAction=relatedId?'选择轴线 '+related:'创建轴线 '+title;
  const reference=related?(special?'轴线 ':'另一 Regulus ')+related:undefined;
  const hasNote=!!note;
  const description=[type,badge?.name,relation,reference,hasNote&&'有笔记',locked&&'已锁定拖动',drawable&&!visible&&'全局隐藏',local,
    lineVisible===false&&'直线空间隐藏',sphereVisible===false&&'球空间隐藏',...statuses.map(s=>s.title)].filter(Boolean).join(', ');
  const flags=<>
    {fallback&&<span className="tree-flag" title="数域超限, 数值作图" aria-label="数域超限, 数值作图" role="img">≈</span>}
    {badge&&<span className="tree-flag" title={badge.name} aria-label={badge.name} role="img">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d={badge.path}/></svg>
    </span>}
    {relation&&<span className="tree-flag" title={relation} aria-label={relation} role="img"><Icon name={attached?'link':'dependencies'} size={13}/></span>}
    {locked&&<span className="tree-flag" title="已锁定拖动" aria-label="已锁定拖动" role="img"><Icon name="lock" size={13}/></span>}
    {local&&<span className="tree-flag" title={local} role="img" aria-label={local}><Icon name="hidden" size={14}/></span>}
    {!special&&reference&&related&&<span className="tree-flag family-reference" title={reference} aria-label={reference} role="img"><Formula>{related}</Formula></span>}
    {statuses.map(status=><span key={status.icon} className={'tree-flag '+status.icon} title={status.title} aria-label={status.title} role="img">
      {status.icon==='nonReal'?<Formula>i</Formula>:<Icon name={status.icon} size={14}/>}
    </span>)}
    {slots&&<span className="pick-slots">{slots}</span>}
  </>;
  return <div className={'object-row'+(rowClass?' '+rowClass:'')+(selected?' selected':'')+(slots?' in-use':'')}
    data-card-id={d.id} data-muted={(drawable?!visible||!!local:lineVisible===false||sphereVisible===false)||undefined}>
    {prefix}
    {editing?<RenameScope.Consumer>{scope=><RenameObject definition={d} {...scope} disabled={disabled}
      onRename={(id,name)=>events.current.onRename(id,name)} close={()=>edit(false)}/>}</RenameScope.Consumer>:<>
      <button className="card-toggle" title={type+' '+d.name+' (双击改名, Ctrl+单击多选)'}
        aria-label={'选择 '+(title||'未命名'+type)} aria-description={description} aria-pressed={!!selected} disabled={disabled||pickable===false}
        onClick={e=>{
          const {selection,onSelect}=events.current;
          if(selection&&(selection.multiple||e.ctrlKey||e.metaKey))selection.extend(d.id);
          else if(e.detail===2&&!selection?.references){
            if(!selected)onSelect(d.id);
            edit(true);
          }else onSelect(selected&&!selection?.references&&selection?.ids.length===1?null:d.id);
        }}>
        <ObjectGlyph kind={objectType(d,result)} color={color}/>
        <span className="object-name" data-rename={selected?'':undefined} onClick={e=>{
          // F2 calls .click() on the selected name. Pointer clicks belong to the row.
          if(selected&&!disabled&&e.detail===0){e.stopPropagation();edit(true);}
        }}><Formula>{shortLabel??title}</Formula></span>
        {!special&&flags}
      </button>
      {special&&<button className="row-axis tree-flag family-reference" type="button" title={axisAction} aria-label={axisAction}
        disabled={disabled||!axisEnabled} onClick={()=>events.current.onAxis?.(d.id,relatedId)}>
        <Icon name="complexAxis" size={15}/>{related&&<Formula>{related}</Formula>}
      </button>}
      {special&&flags}
      <button className="row-pin" type="button" aria-label={pinned?'取消置顶':'置顶对象'}
        title={pinned?'取消置顶':'置顶对象'} aria-pressed={pinned} disabled={disabled} onClick={()=>events.current.onPin(d.id)}>
        <Icon name="pin" size={14}/>
      </button>
      <button className="row-note" type="button" aria-label={(hasNote?'编辑笔记 ':'添加笔记 ')+title}
        title={notePreview(note)} aria-pressed={hasNote} aria-haspopup="dialog"
        disabled={disabled||!noteEditable}
        onClick={e=>events.current.openNote(d.id,e.currentTarget.getBoundingClientRect())}>
        <Icon name="note" size={14}/>
      </button>
      {lineVisible!==undefined&&
        <button className="visibility-button line-visibility" title={lineAction} aria-label={lineAction+' '+title}
          aria-pressed={lineVisible} disabled={disabled} onClick={()=>events.current.onLineSpace?.(d.id)}>
          <Icon name={lineVisible?'projective':'projectiveHidden'} size={16}/>
        </button>}
      {sphereVisible!==undefined&&
        <button className="visibility-button sphere-visibility" title={sphereAction} aria-label={sphereAction+' '+title}
          aria-pressed={sphereVisible} disabled={disabled} onClick={()=>events.current.onSphereSpace?.(d.id)}>
          <Icon name={sphereVisible?'sphereSpace':'sphereSpaceHidden'} size={16}/>
        </button>}
      {drawable&&<button className="visibility-button" title={lineVisible!==undefined||sphereVisible!==undefined?
        (visible?'在几何视图中隐藏':'在几何视图中显示'):(visible?'全局隐藏对象':'取消全局隐藏')}
        aria-label={(visible?'隐藏 ':'显示 ')+title} aria-pressed={visible} disabled={disabled}
        onClick={()=>events.current.onRedefine({...d,appearance:{...d.appearance,visible:!visible}})}>
        <Icon name={visible?'view':'hidden'} size={15}/>
      </button>}
    </>}
  </div>;
});
