import {useEffect,useRef} from 'react';
import {Icon,windowIcon} from './Icon';
import type {WorkspaceSheet} from './Workspace';
import type {DockDrag} from './DockControls';
import {tabKey,type WindowRect} from './workspaceLayout';
import './workspaceTabs.css';

type Props={sheets:Pick<WorkspaceSheet,'id'|'title'|'camera'|'close'>[];active:string;choose(id:string):void;bar:WindowRect;expand?():void;inert?:boolean;members?:string[];drag?:DockDrag};
export function WorkspaceTabs({sheets,active,choose,bar,expand,inert,members,drag}:Props){
  const list=useRef<HTMLDivElement>(null);
  const all=[{id:'view',title:'3D 视图',camera:true,close:undefined},...sheets];
  const tabs=members?members.map(id=>all.find(item=>item.id===id)!):all;
  const index=Math.max(0,tabs.findIndex(t=>t.id===active));
  const current=tabs[index];
  function focusTab(i:number,closing=false){
    choose(tabs[i].id);
    if(closing&&tabs.length===2){
      const id=tabs[i].id;
      requestAnimationFrame(()=>document.getElementById(['view','objects','properties'].includes(id)?id+'-pane':id)?.focus({preventScroll:true}));
      return;
    }
    (list.current?.children[i] as HTMLElement)?.focus();
  }
  useEffect(()=>{
    list.current?.children[index]?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[index,current.id]);
  return <div className="workspace-tabs" data-dock-target={current.id} style={bar} inert={inert} onKeyDown={e=>{
    // Delete belongs to the tab strip even on the non-closable primary tab.
    if(e.key==='Delete'){e.preventDefault();e.stopPropagation();}
  }}>
    {expand&&<button className="icon-button" aria-label="展开侧栏" title="展开侧栏" onClick={expand}><Icon name="expand" size={16}/></button>}
    <div ref={list} role="tablist" aria-label="绘图视图" aria-keyshortcuts="Alt+PageUp Alt+PageDown"
      onWheel={e=>{if(!e.ctrlKey&&!e.metaKey)e.currentTarget.scrollLeft+=e.deltaY;}}>
      {tabs.map(({id,title,camera,close},i)=>
        <button key={id} role="tab" data-drag={!!drag||undefined} title={drag?title+' | 拖到窗口边缘可分割视图':title}
          aria-selected={index===i} tabIndex={index===i?0:-1} aria-controls={['view','objects','properties'].includes(id)?id+'-pane':id}
          onPointerDown={e=>drag?.start(e,id)} onPointerMove={e=>drag?.update(e)} onPointerUp={e=>drag?.update(e,true)}
          onPointerCancel={drag?.cancel} onLostPointerCapture={drag?.cancel}
          onClick={e=>{if(!drag||drag.click(e.currentTarget,e.detail))choose(id);}} onKeyDown={e=>{
            if(e.metaKey||e.ctrlKey||e.altKey)return;
            // A free group can start with a closable window or put the main
            // view in the middle. Only the main view is protected.
            if(e.key==='Delete'&&close&&!e.repeat){
              e.preventDefault();e.stopPropagation();close();focusTab(i?i-1:1,true);return;
            }
            const next=tabKey(i,tabs.length,e.key,e.repeat);
            if(!next)return;
            e.preventDefault();e.stopPropagation();
            if(next.kind==='focus')focusTab(next.index);
          }}>
          <Icon name={windowIcon(id,camera)} size={15}/><span>{title}</span>
        </button>)}
    </div>
    {!drag&&current.close&&<button className="icon-button" aria-label={'关闭'+current.title} title="关闭当前视图" onClick={()=>{
      current.close?.();focusTab(index?index-1:1,true);
    }}><Icon name="close" size={16}/></button>}
  </div>;
}
