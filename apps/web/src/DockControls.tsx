import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react';
import {Icon} from './Icon';
import {dockIntent,type DockIntent,type DockPlan,type DockTarget} from './dockIntent';
import type {DockNode,DockSide} from './workspaceDock';
import type {WindowRect} from './workspaceLayout';
import './dockControls.css';

const actions={left:'左侧',right:'右侧',top:'上方',bottom:'下方',center:'并入标签页'};
type Editor={id:string;title:string};
type Request={source:string;anchor:HTMLElement};
type Grab={pointerId:number;startX:number;startY:number;source:string;cancelMove?:()=>void;moved:boolean;handle:HTMLElement;
  area:WindowRect;targets:DockTarget[];vacant?:WindowRect;left:number;top:number;x:number;y:number};
type DragEvent=PointerEvent<HTMLElement>;

function locate(d:Grab,e:DragEvent|KeyboardEvent){
  return d.moved?dockIntent(d.source,d.area,d.targets,d.vacant,d.x-d.left,d.y-d.top,e):undefined;
}

export function useDockControls(editors:Editor[],vacancies:ReadonlyMap<string,WindowRect>|undefined,
  plan:(move:DockIntent)=>DockPlan|undefined,commit:(tree:DockNode,id:string)=>void){
  const [menu,open]=useState<Request>();
  const [hover,show]=useState<DockIntent>();
  const grab=useRef<Grab>(null);
  const ignored=useRef<HTMLElement>(null);
  function cancel(){
    if(!grab.current)return;
    ignored.current=grab.current.handle;
    grab.current.cancelMove?.();
    grab.current=null;
    show(undefined);
  }
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(!grab.current)return;
      if(['Control','Alt','Shift'].includes(e.key)){
        if(!e.repeat)show(locate(grab.current,e));
        return;
      }
      if(e.key!=='Escape')return;
      e.stopPropagation();e.preventDefault();
      cancel();
    }
    window.addEventListener('blur',cancel);
    window.addEventListener('resize',cancel);
    window.addEventListener('keydown',key,true);
    window.addEventListener('keyup',key,true);
    return()=>{
      window.removeEventListener('blur',cancel);
      window.removeEventListener('resize',cancel);
      window.removeEventListener('keydown',key,true);
      window.removeEventListener('keyup',key,true);
    };
  },[]);
  function start(e:DragEvent,source:string,cancelMove?:()=>void){
    if(!e.isPrimary||e.button!==0||grab.current)return;
    const host=e.currentTarget.closest<HTMLElement>('.workspace')!;
    const {left,top,width,height}=host.getBoundingClientRect();
    // Snapshot once per gesture. Avoid hit-testing the moving canvas and
    // forcing a layout read for every pointer sample.
    const targets=Array.from(host.querySelectorAll<HTMLElement>('[data-dock-target]')).flatMap(el=>{
      const id=el.dataset.dockTarget!;
      if(el.hidden||el.inert||el.style.visibility==='hidden'||id===source&&cancelMove)return [];
      const rect=el.getBoundingClientRect();
      if(!rect.width||!rect.height)return [];
      return [{id,tabs:el.classList.contains('workspace-tabs'),z:Number(getComputedStyle(el).zIndex)||0,
        rect:{left:rect.left-left,top:rect.top-top,width:rect.width,height:rect.height}}];
    }).reverse().sort((a,b)=>b.z-a.z);
    ignored.current=null;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current={pointerId:e.pointerId,startX:e.clientX,startY:e.clientY,source,moved:false,cancelMove,handle:e.currentTarget,
      x:e.clientX,y:e.clientY,left,top,area:{left:0,top:0,width,height},targets,vacant:vacancies?.get(source)};
  }
  function update(e:DragEvent,finish=false){
    const d=grab.current;
    if(!d||e.pointerId!==d.pointerId)return;
    if(Math.hypot(e.clientX-d.startX,e.clientY-d.startY)>5)d.moved=true;
    d.x=e.clientX;d.y=e.clientY;
    const next=locate(d,e);
    if(!finish){
      show(last=>last?.target===next?.target&&last?.side===next?.side&&last?.scope===next?.scope?last:next);
      return;
    }
    grab.current=null;
    show(undefined);
    if(d.moved)ignored.current=e.currentTarget;
    if(next){
      const placement=plan(next);
      if(placement){
        commit(placement.root,d.source);
        return true;
      }
    }
  }
  function click(element:HTMLElement,detail:number){
    if(detail&&ignored.current===element){ignored.current=null;return false;}
    return true;
  }
  const preview=hover&&plan(hover);
  const source=menu&&editors.find(item=>item.id===menu.source);
  return {
    drag:{start,update,cancel,click,open:(source:string,anchor:HTMLElement)=>open({source,anchor})},
    overlay:<>
      {preview&&hover&&<div className="dock-preview" style={preview.rect} aria-hidden
        key={[hover.target,hover.side,hover.scope].join('/')} data-side={preview.temporary?'center':hover.side}>
        <span><Icon name={preview.temporary||hover.side==='center'?'tabs':'dockLeft'} size={15}/>
          {preview.temporary?'暂时合并为标签页':hover.scope==='return'?'停回原位':
            (hover.scope==='workspace'?'工作区':'')+actions[hover.side]}</span>
      </div>}
      {menu&&source&&editors.length>1&&<DockPopup key={source.id} anchor={menu.anchor} source={source}
        choices={editors.filter(item=>item!==source)} close={()=>{open(undefined);show(undefined);}}
        preview={(target,side)=>show(side?{source:source.id,target,side}:undefined)}
        move={(target,side)=>{
          const result=plan({source:source.id,target,side});
          if(result)commit(result.root,source.id);
        }}/>}
    </>
  };
}
export type DockDrag=ReturnType<typeof useDockControls>['drag'];

function DockPopup({anchor,source,choices,move,close,preview}:{
  anchor:HTMLElement;source:Editor;choices:Editor[];move(target:string,side:DockSide):void;close():void;
  preview(target:string,side?:DockSide):void;
}){
  const popup=useRef<HTMLDivElement>(null);
  const [target,choose]=useState(choices[0].id);
  const current=choices.some(item=>item.id===target)?target:choices[0].id;
  useLayoutEffect(()=>{
    const el=popup.current!,host=el.parentElement!;
    const box=anchor.getBoundingClientRect(),origin=host.getBoundingClientRect();
    el.style.left=Math.max(0,Math.min(box.right-origin.left-el.offsetWidth,host.clientWidth-el.offsetWidth))+'px';
    el.style.top=Math.max(0,Math.min(box.bottom-origin.top+3,host.clientHeight-el.offsetHeight))+'px';
    el.querySelector('select')?.focus();
  },[anchor]);
  useEffect(()=>{
    const outside=(e:EventTarget|null)=>{
      if(e instanceof Node&&!popup.current?.contains(e)&&!anchor.contains(e))close();
    };
    const check=(e:Event)=>outside(e.target);
    window.addEventListener('pointerdown',check,true);
    window.addEventListener('focusin',check,true);
    window.addEventListener('resize',close);
    return()=>{
      window.removeEventListener('pointerdown',check,true);
      window.removeEventListener('focusin',check,true);
      window.removeEventListener('resize',close);
    };
  },[anchor,close]);
  return <div className="popup dock-popup" ref={popup} role="dialog" aria-label={'停靠'+source.title}
    onKeyDown={e=>{
      e.stopPropagation();
      if(e.key==='Escape'){e.preventDefault();close();anchor.focus({preventScroll:true});}
    }}>
    <label>目标窗口<select value={current} onChange={e=>choose(e.target.value)}>
      {choices.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
    </select></label>
    {(Object.keys(actions) as DockSide[]).map(side=><button type="button" key={side} className="menu-item" data-side={side}
      onPointerEnter={()=>preview(current,side)} onPointerLeave={()=>preview(current)}
      onFocus={()=>preview(current,side)} onBlur={()=>preview(current)}
      onClick={()=>{
        close();move(current,side);
        requestAnimationFrame(()=>document.getElementById(['view','objects','properties'].includes(source.id)?source.id+'-pane':source.id)?.focus({preventScroll:true}));
      }}>
      <Icon name={side==='center'?'tabs':'dockLeft'} size={16}/>{actions[side]}
    </button>)}
  </div>;
}
