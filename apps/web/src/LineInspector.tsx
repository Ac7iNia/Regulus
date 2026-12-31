import {memo,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {SessionState} from '@projective3d/document';
import {Icon} from './Icon';
import {lineToolIcon} from './LineToolbar';
import {Formula} from './Formula';
import {ObjectGlyph} from './ObjectGlyph';
import {objectGlyphType as objectType,objectTypeLabel} from './objectTypes';
import type {LineVisual} from './lineVisual';
import {linePanelPosition,type PanelPoint} from './linePanelPosition';

export const titles={display:'更改参数视图',style:'预览样式',analysis:'关系探索',trace:'相交轨迹',special:'参数作图',construct:'直线作图'};
export type Panel=keyof typeof titles;

function position(box:HTMLElement,requested?:PanelPoint){
  const stage=box.parentElement;
  if(!stage||!requested){box.style.left='';box.style.top='';return;}
  const point=linePanelPosition(stage,box,requested);
  box.style.left=point.x+'px';box.style.top=point.y+'px';
  return point;
}

export const LineInspector=memo(function LineInspector({panel,show,children,embedded,toolTitle,toolId='Transversals'}:{
  panel?:Panel;show(panel?:Panel):void;children:ReactNode;embedded?:boolean;toolTitle?:string;toolId?:string
}){
  const root=useRef<HTMLDivElement>(null);
  const drag=useRef<(PanelPoint&{pointer:number})|undefined>(undefined);
  const placed=useRef<PanelPoint|undefined>(undefined);
  const [folded,fold]=useState(false);
  const quick=panel==='style'||panel==='display',title=panel==='construct'&&toolTitle?toolTitle:panel&&titles[panel];
  useLayoutEffect(()=>{
    const box=root.current!;
    drag.current=undefined;fold(false);
    if(!panel||quick){position(box);return;}
    // Content can grow while picking more lines or opening a disclosure.
    const fit=()=>position(box,placed.current);
    fit();
    const observer=new ResizeObserver(fit);
    observer.observe(box);observer.observe(box.parentElement!);
    return ()=>observer.disconnect();
  },[panel,quick]);
  useEffect(()=>{
    // Only transient view options dismiss on an outside press. Keep the
    // press available to the canvas, other windows and the header toggles.
    if(!quick)return;
    const closeOutside=(e:PointerEvent)=>{
      const box=root.current,target=e.target;
      if(!box||!(target instanceof Element)||box.contains(target)||target.closest('.special-key'))return;
      if(target.closest('.line-space-header .line-quick button')?.getAttribute('aria-label')===title)return;
      const active=document.activeElement;
      if(active instanceof HTMLInputElement&&box.contains(active))active.blur();
      show();
    };
    window.addEventListener('pointerdown',closeOutside,true);
    return ()=>window.removeEventListener('pointerdown',closeOutside,true);
  },[quick,title,show]);
  function close(){
    root.current?.closest<HTMLElement>('.line-space')?.focus({preventScroll:true});
    show();
  }
  return <div ref={root} className={panel&&!quick?'line-inspector tool-window':'line-inspector'} role="dialog" aria-label={title} hidden={!panel||embedded}
    data-panel={panel} data-quick={quick||undefined} data-folded={folded||undefined}
    onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>{
      if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();e.preventDefault();close();}
    }}>
    {panel&&<header className={quick?'line-panel-head':'line-panel-head tool-window-header'}>
      <div className="line-panel-title" tabIndex={quick?undefined:0} title={quick?undefined:'拖动或按方向键移动, 双击复位'}
        onPointerDown={e=>{
          if(quick||!e.isPrimary||e.button!==0)return;
          const box=root.current!;
          drag.current={pointer:e.pointerId,x:box.offsetLeft-e.clientX,y:box.offsetTop-e.clientY};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{
          const start=drag.current;
          if(start?.pointer===e.pointerId)placed.current=position(root.current!,{x:e.clientX+start.x,y:e.clientY+start.y});
        }}
        onLostPointerCapture={()=>{drag.current=undefined;}}
        onDoubleClick={()=>{if(!quick){placed.current=undefined;position(root.current!);}}}
        onKeyDown={e=>{
          if(quick||!['ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(e.key))return;
          e.preventDefault();e.stopPropagation();
          const box=root.current!,step=e.shiftKey?1:10;
          placed.current=position(box,{x:box.offsetLeft+(e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0),
            y:box.offsetTop+(e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0)});
        }}>
        {quick?<Icon name={panel==='display'?'frame':'palette'} size={16}/>:lineToolIcon({id:panel==='construct'?toolId:panel})}
        <span>{title}</span>
      </div>
      {!quick&&<button className="icon-button" type="button" aria-expanded={!folded}
        title={folded?'展开':'收起'} aria-label={(folded?'展开':'收起')+title} onClick={()=>fold(!folded)}>
        <Icon name={folded?'down':'up'} size={15}/>
      </button>}
      <button className="icon-button" type="button" title="关闭 (Esc)" aria-label={'关闭'+title} onClick={close}>
        <Icon name="close" size={15}/>
      </button>
    </header>}
    {children}
  </div>;
},(a,b)=>!a.panel&&!b.panel);

type LineRef={id:string;name:string;state:SessionState;visual:(id:string)=>LineVisual};
export function LinePickerList({available,selected,name,add,state,visual}:{
  available:string[];selected:string|null;name(id:string):string;add(id:string):void;
  state:SessionState;visual:LineRef['visual']
}){
  const [query,search]=useState('');
  const [limit,setLimit]=useState(60);
  const searchEnabled=available.length>10;
  const items=searchEnabled&&query?available.filter(id=>name(id).toLowerCase().includes(query.toLowerCase())):available;
  if(!available.length)return null;
  return <details className="line-choices" open={available.length<=10}>
    <summary>添加相交条件</summary>
    {searchEnabled&&<input type="text" aria-label="按名称查找直线" placeholder="按名称查找直线" value={query} onChange={e=>{search(e.target.value);setLimit(60);}}/>}
    <div className="line-bar">
      {items.slice(0,limit).map(id=><LineLink key={id} id={id} state={state} name={name(id)} visual={visual}
        choose={()=>{add(id);search('');}} adding current={id===selected}/>)}
      {!items.length&&'没有匹配的直线'}
      {items.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+60)}>显示更多</button>}
    </div>
  </details>;
}

export function LineLink({id,name,state,visual,choose,remove,adding,current}:LineRef&{
  choose():void;remove?():void;adding?:boolean;current?:boolean
}){
  const d=state.definitions.find(item=>item.id===id),result=state.results.get(id);
  if(!d)return null;
  return <span className="line-ref relative-list" data-ref-id={id}>
    <button type="button" title={objectTypeLabel(d,result)+' '+name} aria-label={(adding?'加入相交条件 ':'定位 ')+name} aria-current={current||undefined} onClick={choose}>
      <ObjectGlyph kind={objectType(d,result)} color={visual(id).baseColor}/>
      <Formula>{name}</Formula>
    </button>
    {remove&&<button type="button" className="line-ref-remove" title={'移除 '+name} aria-label={'移除 '+name} onClick={remove}>
      <Icon name="close" size={12}/>
    </button>}
  </span>;
}
