import {createPortal} from 'react-dom';
import {createContext,useContext,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {RecentTools} from './workspaceShortcuts';
import {changeLayout,defaultShelf,readShelf,shelfKey,preferred,separated,toggleFavorite,toggleMember,
  type Layout,type RailGroup,type ToolList} from './toolShelf';
import {constructionEntry,constructionPalette,toolMenus,constructionRail,type Entry} from './toolMenus';
import {mapTools,type MapTool} from './mapTools';
import type {PersonalChoice} from './personalSelection';
import type {LibraryImport} from '@projective3d/contracts';
import type {ObstacleRect} from '@projective3d/render';
import {ToolButton} from './ToolButton';
import {ToolRail,emptyObstacleRect} from './ToolRail';
import {ToolIcon} from './ToolIcon';
import {placeToolCascade,placeToolPopup} from './toolPopup';
import {dragToolRow} from './toolReorder';
import {Icon} from './Icon';

type Menu={source:'header'|'rail';presets?:boolean;group?:RailGroup;focus?:boolean;back?:RailGroup};
export type PlaneProjectionAnchor={anchor:HTMLButtonElement;source:Menu['source']};
export const PlaneProjectionMenu=createContext<((target:PlaneProjectionAnchor)=>void)|undefined>(undefined);

export function useToolShelf(key=shelfKey,prepare?:(state:typeof defaultShelf)=>typeof defaultShelf){
  const [state,update]=useState(()=>{
    try{
      const saved=readShelf(localStorage.getItem(key),key);
      return prepare?prepare(saved):saved;
    }catch{return defaultShelf;}
  });
  useEffect(()=>{
    try{localStorage.setItem(key,JSON.stringify(state));}catch{/* private browsing */}
  },[key,state]);
  return {state,update};
}

type ToolbarProps={
  recallTool?:React.Ref<()=>boolean>;drawingKey?:number;
  catalog?:{
    label:string;move?:boolean;
    menus:(state:ReturnType<typeof useToolShelf>['state'])=>ReturnType<typeof toolMenus>;
    icon:(entry:Entry)=>ReactNode;
  };
  shelf:ReturnType<typeof useToolShelf>;personal:PersonalChoice[];imports?:readonly LibraryImport[];
  active:string|null;disabled:boolean;planar?:boolean;onSelect(id:string|null,repeat?:boolean):void;onText?():void;onLineTool?(id:string):void;onMap?(tool:MapTool):void
  onCamera?():void;cameraDisabled?:boolean;spherical?:boolean;onSphereAngles?():void;onBounds?(rect:ObstacleRect):void;
};

type ArrangeProps={
  update:ToolbarProps['shelf']['update'];list:ToolList;layout:Layout;
  ids:string[];i:number;label:string;
};
function Arrange({update,list,layout,ids,i,label}:ArrangeProps){
  const id=ids[i],next=ids[i+1],divider=separated(layout,id,next);
  const title='在'+label+'下方'+(divider?'移除':'插入')+'分隔线';
  const cancel=useRef<(()=>void)|undefined>(undefined);
  useEffect(()=>()=>cancel.current?.(),[layout]);
  function move(to:number,handle:HTMLButtonElement){
    if(to<0||to>=ids.length||to===i)return;
    update(s=>changeLayout(s,list,layout,id,ids[to],'move',ids));
    requestAnimationFrame(()=>{
      if(!handle.isConnected)return;
      handle.focus({preventScroll:true});
      handle.scrollIntoView({block:'nearest'});
    });
  }
  return <div className="tool-arrange">
    <button type="button" className="icon-button tool-grip" disabled={ids.length<2}
      title="拖动排序, 也可使用上下方向键或 Home / End" aria-label={'拖动排序 '+label+' '+(i+1)+'/'+ids.length}
      aria-keyshortcuts="ArrowUp ArrowDown Home End"
      onPointerDown={e=>{
        const handle=e.currentTarget;
        if(e.isPrimary&&e.button===0)cancel.current=dragToolRow(handle,e.nativeEvent,to=>move(to,handle));
      }}
      onKeyDown={e=>{
        if(e.altKey||e.ctrlKey||e.metaKey||e.nativeEvent.isComposing)return;
        const to=e.key==='ArrowUp'?i-1:e.key==='ArrowDown'?i+1:e.key==='Home'?0:e.key==='End'?ids.length-1:null;
        if(to===null)return;
        e.preventDefault();e.stopPropagation();
        if(!e.currentTarget.closest('[data-reordering]'))move(to,e.currentTarget);
      }}>
      <Icon name="grip" size={16}/>
    </button>
    <button type="button" className="icon-button" disabled={!next} title={title} aria-label={title} aria-pressed={divider}
      onClick={()=>update(s=>changeLayout(s,list,layout,id,next,'divider'))}>
      <Icon name="divider" size={16}/>
    </button>
  </div>;
}

export function Toolbar({catalog,shelf:{state,update},active,disabled,onSelect,imports,personal,planar=false,spherical,onSphereAngles,onText,onMap,onLineTool,onCamera,cameraDisabled,onBounds,recallTool,drawingKey}:ToolbarProps){
  const openProjection=useContext(PlaneProjectionMenu);
  const [open,setOpen]=useState<Menu|null>(null);
  const [editing,setEditing]=useState(false);
  const trigger=useRef<HTMLButtonElement|null>(null);
  const index=useRef<HTMLDivElement>(null),popup=useRef<HTMLDivElement>(null),nav=useRef<HTMLElement>(null);
  const hover=useRef<number|undefined>(undefined);
  const reportBounds=useRef(onBounds);
  reportBounds.current=onBounds;
  useLayoutEffect(()=>{
    if(state.hidden)reportBounds.current?.(emptyObstacleRect());
  },[state.hidden]);
  const maps=!!onMap,text=!!onText,camera=!!onCamera;
  const heading=catalog?.label??'作图';
  const {layout,available:raw}=useMemo(()=>catalog?catalog.menus(state):toolMenus(state,{imports,personal,planar,maps,text,camera,spherical}),
    [state,imports,personal,planar,maps,text,camera,spherical,catalog?.menus]);
  const {rail:available,index:topics}=useMemo(()=>catalog?{rail:raw,index:raw}:
    constructionPalette(raw,state,!planar&&!spherical&&maps),[catalog,raw,state,planar,spherical,maps]);
  const {hasFavorites,only,visible,complete}=useMemo(()=>constructionRail(state,available,topics,active),[state,available,topics,active]);
  const recent=useMemo(()=>new RecentTools(),[drawingKey]);
  // Observe activated tools, excluding instantaneous commands that would
  // create a second object on Space and controls outside the tool palette.
  useLayoutEffect(()=>{
    // Other panes may be mirroring a linked draft. Only its owner records it.
    if(recallTool&&active&&!['KleinQuadric','LineField','InfinityPlane','AbsoluteConic'].includes(active)&&available.some(m=>m.entries.some(t=>t.id===active)))recent.remember(active);
  },[recent,active,available,recallTool]);
  useImperativeHandle(recallTool,()=>()=>{
    if(disabled||open)return false;
    const id=recent.target(active);
    const menu=id&&available.find(m=>m.entries.some(t=>t.id===id));
    if(!menu)return false;
    choose(id,menu.group,undefined,true);
    return true;
  });
  const list=open?.source==='header';
  const shortMenu=(list?topics:visible).find(m=>m.group===open?.group);
  const fullMenu=(list?available:complete).find(m=>m.group===open?.group);
  const canExpand=!!fullMenu&&!!shortMenu&&fullMenu.entries.length>shortMenu.entries.length;
  const currentMenu=(canExpand&&open?.presets?fullMenu:shortMenu);
  function clearHover(){window.clearTimeout(hover.current);}
  useEffect(()=>clearHover,[]);
  function close(focus=false){
    clearHover();setOpen(null);setEditing(false);
    if(focus)trigger.current?.focus({preventScroll:true});
  }
  function toggle(group:ToolList,button:HTMLButtonElement,focus=false){
    clearHover();
    if(group==='all'?list:!list&&open?.group===group){close();return;}
    trigger.current=button;
    setEditing(false);
    setOpen(group==='all'?{source:'header',focus}:{source:'rail',group,focus});
  }
  function submenu(group:RailGroup,focus=false){
    clearHover();
    setOpen({source:'header',group,focus});
  }
  function directGroup(group:RailGroup){
    return group==='text'||group==='camera'||!!catalog&&available.some(m=>m.group===group&&m.entries.length===1);
  }
  function hoverGroup(event:React.PointerEvent,group:RailGroup){
    clearHover();
    if(event.pointerType!=='mouse'||disabled||editing||open?.group===group)return;
    hover.current=window.setTimeout(()=>setOpen({source:'header',group:directGroup(group)?undefined:group}),160);
  }
  function position(scrolled=false){
    const button=trigger.current;
    if(!button||!open)return;
    if(index.current){
      const row=index.current.querySelector<HTMLElement>('[data-group="'+open.group+'"]');
      if(scrolled&&row){
        const box=index.current.getBoundingClientRect(),item=row.getBoundingClientRect();
        if(item.bottom<=box.top||item.top>=box.bottom){setOpen({source:'header'});return;}
      }
      placeToolCascade(button,index.current,popup.current,row);
    }else if(popup.current){
      placeToolPopup(button.closest<HTMLElement>('.tool-group')??button,popup.current,'rail');
    }
  }
  useLayoutEffect(()=>{
    if(open?.group&&(!currentMenu||!trigger.current?.isConnected)){
      if(list)setOpen({source:'header'});else close();
      return;
    }
    position();
  },[open,editing,currentMenu,available]);
  useLayoutEffect(()=>{
    if(!open?.focus)return;
    const box=popup.current??index.current;
    const target=box?.querySelector<HTMLButtonElement>(open.back?'[data-group="'+open.back+'"]':'[data-preferred]')??
      box?.querySelector<HTMLButtonElement>('.menu-item:not(:disabled)');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest'});
  },[open]);
  function back(){
    clearHover();
    if(open?.presets){setOpen({...open,presets:false,focus:true});return;}
    if(list&&open?.group)setOpen({source:'header',focus:true,back:open.group});
    else close(true);
  }
  function expand(e:React.KeyboardEvent<HTMLButtonElement>,group:ToolList){
    if(e.key!=='ArrowRight'&&e.key!=='ArrowDown')return;
    e.preventDefault();
    if(!open)toggle(group,e.currentTarget,true);
  }
  useEffect(()=>{
    if(!open)return;
    const outside=(e:Event)=>{
      const node=e.target as Node;
      if(!nav.current?.contains(node)&&!popup.current?.contains(node)&&!index.current?.contains(node))close();
    };
    const resize=()=>close();
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
      if(index.current?.dataset.reordering||popup.current?.dataset.reordering)return;
      if(e.target instanceof Element&&e.target.closest('.tool-grip')&&['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      if(e.key==='Escape'||e.key==='ArrowLeft'){e.preventDefault();e.stopPropagation();back();return;}
      if(e.key==='ArrowRight'&&list&&e.target instanceof HTMLButtonElement&&e.target.dataset.group){
        e.preventDefault();e.stopPropagation();e.target.click();return;
      }
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      const box=index.current?.contains(e.target as Node)?index.current:popup.current??index.current;
      const items=Array.from(box?.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)')??[]);
      if(!items.length)return;
      e.preventDefault();e.stopPropagation();
      const i=items.indexOf(document.activeElement as HTMLButtonElement);
      const target=e.key==='Home'?0:e.key==='End'||i<0&&e.key==='ArrowUp'?items.length-1:
        (i+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;
      items[target].focus();
      if(box===index.current&&open.group)setOpen({source:'header'});
    };
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside);
    window.addEventListener('resize',resize);
    window.addEventListener('keydown',key,true);
    return()=>{
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('focusin',outside);
      window.removeEventListener('resize',resize);
      window.removeEventListener('keydown',key,true);
    };
  },[open]);
  function choose(id:string|null,group?:RailGroup,event?:React.MouseEvent<HTMLButtonElement>,repeat=false){
    if(group&&id&&!state.members.includes(id))update(s=>({...s,recent:{...s.recent,[group]:id}}));
    // Leave keyboard focus on the button only for keyboard activation.
    const pointer=recallTool!==undefined&&event&&event.detail>0;
    if(pointer)event.currentTarget.blur();
    close(!!open&&!pointer);
    const map=mapTools.find(t=>t.id===id&&t.group===group);
    if(map&&onMap)onMap(map.id);
    else if(constructionEntry(id))onSelect(id);
    else if(group==='lineGeometry'&&onLineTool&&id&&!id.startsWith('projective3d.personal.')){
      // These entries open a separate input panel without an active draft.
      if(id!=='KleinQuadric'&&id!=='LineField')recent.remember(id);
      onLineTool(id);
    }
    else if(group==='camera')onCamera?.();
    else if(group==='text')onText?.();
    else onSelect(id,repeat);
  }
  function favorite(group:RailGroup,label:string,id?:string){
    const marked=id?state.members.includes(id):state.favorites.includes(group);
    const title=(marked?'取消收藏':'收藏')+label+(id?'工具':group==='text'||group==='camera'?'':'工具组');
    return <button className="favorite icon-button" aria-label={title} title={title} aria-pressed={marked}
      onClick={()=>{
        if(!list)close();
        update(s=>id?toggleMember(s,id):toggleFavorite(s,group));
      }}><Icon name="star" size={15}/></button>;
  }
  const groupIds=available.map(m=>m.group),entryIds=currentMenu?.entries.map(e=>e.id)??[];
  const icon=(group:RailGroup,t:Entry)=>catalog?catalog.icon(t):<ToolIcon kind={group} variant={
    t.id==='@SphereConstraints'?'TangentSpheres':t.id==='@SphereFamilies'?'SphereSeries':t.id==='@AbsoluteElements'?'AbsoluteConic':t.id
  } strokes={t.strokes} strokeStyles={t.strokeStyles}/>;
  function railButton(group:RailGroup,label:string,entries:Entry[],divider:boolean,pin?:Entry,preset?:Entry){
    const direct=!!pin||!!catalog&&entries.length===1;
    const primary=pin??preset??preferred(entries,active,state.recent[group]);
    const current=primary.id===active,isOpen=!list&&!pin&&open?.group===group;
    const name=catalog?.move&&direct?primary.label:pin?pin.label+'工具':group==='personal'?'个人工具 '+primary.label:label+'工具';
    return {divider,button:<div key={pin?.id??group} className={'tool-group '+(group.startsWith('personal:')?'personal':group)+(current?' active':'')+(isOpen?' open':'')}
        data-divider={divider||undefined} data-member={pin?.id} data-parent={group}>
      {group==='camera'?<ToolButton type="button" className="tool-main" disabled={cameraDisabled} hideTip={!!open}
          aria-label={label} heading={label} description={primary.description} onClick={()=>choose(primary.id,group)}>
          <ToolIcon kind={group} variant={primary.id}/></ToolButton>:
        group==='text'?<button type="button" className="tool-main" title="页面文本" aria-label="文本工具"
          onClick={()=>choose(primary.id,group)}><Icon name="text" size={24}/></button>:
        <ToolButton heading={primary.label} description={primary.description} signature={primary.signature}
          className="tool-main" disabled={disabled} hideTip={!!open} aria-label={name}
          aria-pressed={current} onKeyDown={direct?undefined:e=>expand(e,group)} onClick={e=>choose(primary.id,group,e,true)}
          onContextMenu={direct?undefined:e=>{e.preventDefault();toggle(group,e.currentTarget,true);}}>
          {icon(group,primary)}
        </ToolButton>}
      {!pin&&(entries.length>1||complete.some(g=>g.group===group&&g.entries.length>1))&&<button disabled={disabled} className="tool-menu-toggle" aria-label={'展开'+label+'工具'}
        title={'更多'+label+'工具'} aria-expanded={isOpen} onKeyDown={e=>expand(e,group)} onClick={e=>toggle(group,e.currentTarget,e.detail===0)}/>}
    </div>};
  }
  return <nav ref={nav} className="tool-bar" aria-label={planar?'平面几何':heading+'工具'}>
    <button className="tools-index" aria-label={heading} title={heading+'工具与收藏'} aria-expanded={list}
      onKeyDown={e=>expand(e,'all')} onClick={e=>toggle('all',e.currentTarget,e.detail===0)}>{heading}<Icon name="down" size={13}/></button>
    {!state.hidden&&<ToolRail active={active} onMove={()=>{if(open&&!list)close();}} onBounds={onBounds}
      move={catalog&&!catalog.move?null:<button className="move-tool" aria-label="选择与移动" title="选择与移动 (Esc)" aria-pressed={!active}
        onClick={e=>choose(null,undefined,e)}><ToolIcon kind="move"/></button>}
      rows={visible.flatMap(({group,label,entries,pinned,primaryEntry},i)=>{
        const divider=separated(layout,visible[i-1]?.group,group);
        return [
          ...entries.length?[railButton(group,label,entries,divider,undefined,primaryEntry)]:[],
          ...pinned.map((entry,j)=>railButton(group,label,entries,divider&&!entries.length&&!j,entry))
        ];
      })}/>}
    {open&&createPortal(<>
      {list&&<div className="tool-menu tool-index popup" ref={index} role="group" aria-label={heading+'工具组'}
          data-editing={editing||undefined} onScroll={()=>position(true)}>
        <button className="menu-item" aria-pressed={!state.hidden}
          onClick={()=>update(s=>({...s,hidden:!s.hidden}))}><Icon name={state.hidden?'hidden':'view'} size={16}/>显示工具栏</button>
        <button disabled={!hasFavorites} className="menu-item" aria-pressed={only}
          onClick={()=>update(s=>({...s,only:!only}))}><Icon name="star" size={16}/>只显示收藏</button>
        <div className="tool-category">
          <button className="menu-item" aria-pressed={editing} onClick={()=>setEditing(!editing)}>
            <Icon name={editing?'check':'tune'} size={16}/><span>{editing?'完成调整':'调整顺序与分隔线'}</span>
          </button>
          {editing&&<button className="icon-button" title="恢复默认顺序和分隔线" aria-label="恢复默认顺序和分隔线"
            onClick={()=>update(s=>({...s,layouts:{}}))}><Icon name="refresh" size={15}/></button>}
        </div>
        <hr/>
        {available.map(({group,label,entries},i)=>{
          const direct=directGroup(group),expanded=open.group===group;
          return <div key={group} className="tool-category" data-order={group} data-divider={separated(layout,groupIds[i-1],group)||undefined}
              onPointerEnter={event=>hoverGroup(event,group)} onPointerLeave={clearHover}>
            <button disabled={(group==='camera'?cameraDisabled:disabled)||direct&&editing} className="menu-item" data-group={group} aria-expanded={direct?undefined:expanded}
                onClick={e=>direct?choose(entries[0].id,group,e):submenu(group,e.detail===0)}>
              {group==='text'?<Icon name="text" size={18}/>:icon(group,preferred(entries,active,state.recent[group]))}
              <span>{label}</span>{!direct&&<Icon name="right" size={14}/>}
            </button>
            {editing?<Arrange update={update} layout={layout} list="all" i={i} ids={groupIds} label={label}/>:favorite(group,label)}
          </div>;
        })}
      </div>}
      {currentMenu&&<div className="tool-menu tool-submenu popup" key={currentMenu.group} ref={popup}
          data-editing={editing||undefined} role="group" aria-label={currentMenu.label+(catalog?'工具':'作法')}>
        {!list&&<><div className="tool-category">
          <span>{currentMenu.label}工具</span>{favorite(currentMenu.group,currentMenu.label)}
        </div><hr/></>}
        {planar&&!catalog&&!editing&&currentMenu.group==='projective'&&<div className="tool-category">
          <button className="menu-item" aria-label="投影与射影对应" aria-haspopup="dialog" disabled={disabled||!openProjection}
            onClick={e=>{
              const anchor=trigger.current;
              close(e.detail===0);
              if(anchor)openProjection?.({anchor,source:list?'header':'rail'});
            }}>
            <Icon name="projective" size={20}/><span>投影与射影对应</span>
          </button>
        </div>}
        {spherical&&!editing&&currentMenu.group==='point'&&<div className="tool-category">
          <button className="menu-item" aria-label="球面经纬度点" disabled={disabled||!onSphereAngles}
            onClick={e=>{close(e.detail===0);onSphereAngles?.();}}>
            <Icon name="globe" size={20}/><span>经纬度点</span>
          </button>
        </div>}
        {currentMenu.entries.map((t,i)=><div key={t.id} className="tool-category" data-order={t.id}
            data-divider={separated(currentMenu.layout,entryIds[i-1],t.id)||undefined}>
          <ToolButton className="menu-item" heading={t.label} data-entry={t.id}
            data-preferred={preferred(currentMenu.entries,active,state.recent[currentMenu.group])===t||undefined}
            signature={t.signature} description={t.description} disabled={disabled} hideTip={editing}
            onClick={e=>{if(!editing)choose(t.id,currentMenu.group,e);}}>
            {icon(currentMenu.group,t)}<span>{t.label}</span>{t.version&&<small>{t.version}</small>}
            {t.id===active&&<Icon name="check" size={15}/>}
          </ToolButton>
          {editing?<Arrange update={update} layout={currentMenu.layout} list={currentMenu.group} i={i} ids={entryIds} label={t.label}/>:
            favorite(currentMenu.group,t.label,t.id)}
        </div>)}
        {canExpand&&<button type="button" className="menu-item" data-presets="" aria-pressed={!!open.presets}
          onClick={e=>setOpen({...open,presets:!open.presets,focus:e.detail===0})}>
          <Icon name={open.presets?'up':'down'} size={16}/>{open.presets?'收起单项作法':'展开单项作法'}
        </button>}
      </div>}
    </>,document.body)}
  </nav>;
}
