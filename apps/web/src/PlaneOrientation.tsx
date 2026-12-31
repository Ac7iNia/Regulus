import {useEffect,useEffectEvent,useId,useLayoutEffect,useRef,useState,type PointerEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Icon} from './Icon';
import {placeToolPopup} from './toolPopup';
import type {PlaneTypography} from '@projective3d/contracts';
import {selectedTypography,setSheetTypography} from './sheetTypography';
import './planeOrientation.css';

export type PlaneOrientationAction={type:'angle';angle:number}|{
  type:'flip'|'fit'|'standard'|'align3d'|'horizontal'|'vertical'|'center'|'pivot'|'clearPivot'
};
export type PlaneLabelAction={scope:'selected'|'all';type:'independent'|'reset'|'share'};
type Props={
  angle:number;flipped:boolean;onAction(action:PlaneOrientationAction):void;
  rotating:boolean;snap:number;setSnap(step:number):void;toggleRotation():void;
  canAlign?:boolean;canCenter?:boolean;hasPivot?:boolean;
};
const degree=Math.PI/180;
const degrees=(a:number)=>Number((Math.atan2(Math.sin(a),Math.cos(a))/degree).toFixed(10));

// The two menus must remain usable even in a short, split pane. Position
// them in the same viewport layer as the other workspace tool popups.
function PlaneMenu({label,icon,children}:{label:string;icon?:ReactNode;children(close:()=>void):ReactNode}){
  const [open,setOpen]=useState(false),id=useId();
  const trigger=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null);
  function close(){
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  }
  useLayoutEffect(()=>{
    if(!open)return;
    const box=popup.current!,button=trigger.current!;
    placeToolPopup(button,box,'header');
    const right=button.getBoundingClientRect().right;
    box.style.left=Math.max(6,Math.min(innerWidth-6,right)-box.offsetWidth)+'px';
    box.querySelector<HTMLElement>('input,button:enabled')?.focus({preventScroll:true});
    function outside(e:Event){
      if(!button.contains(e.target as Node)&&!box.contains(e.target as Node))setOpen(false);
    }
    function keys(e:KeyboardEvent){
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
    }
    window.addEventListener('keydown',keys,true);
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside);
    window.addEventListener('resize',close);
    return()=>{
      window.removeEventListener('keydown',keys,true);
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('focusin',outside);
      window.removeEventListener('resize',close);
    };
  },[open]);
  return <>
    <button type="button" className={icon?'plane-degrees':'icon-button plane-label-menu'} aria-label={label}
      title={label} ref={trigger} aria-expanded={open} aria-controls={open?id:undefined} onClick={()=>setOpen(!open)}>
      {icon}<Icon name="down" size={13}/>
    </button>
    {open&&createPortal(<div className="popup plane-actions" ref={popup} id={id} role="group" aria-label={label+'选项'}
      onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>
      {children(close)}
    </div>,document.body)}
  </>;
}

type Drag={id:number;x:number;y:number;start:number;last:number;angle:number};

function PlaneDial({angle,flipped,onAction,snap,rotating}:Props){
  const drag=useRef<Drag|null>(null);
  const ring=useRef<HTMLDivElement>(null);
  function finish(cancel:boolean){
    const d=drag.current;
    if(!d)return;
    drag.current=null;
    if(ring.current?.hasPointerCapture(d.id))ring.current.releasePointerCapture(d.id);
    if(cancel)onAction({type:'angle',angle:d.start});
  }
  const cancelDrag=useEffectEvent(()=>finish(true));
  useEffect(()=>{
    function cancel(){cancelDrag();}
    function escape(event:KeyboardEvent){
      if(drag.current&&event.key==='Escape')cancel();
    }
    window.addEventListener('blur',cancel);
    window.addEventListener('keydown',escape,true);
    return()=>{
      window.removeEventListener('blur',cancel);
      window.removeEventListener('keydown',escape,true);
    };
  },[]);
  function down(e:PointerEvent<HTMLDivElement>){
    if(!rotating||e.button!==0||drag.current)return;
    const r=e.currentTarget.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({preventScroll:true});
    drag.current={x,y,id:e.pointerId,start:angle,last:Math.atan2(y-e.clientY,e.clientX-x),angle};
  }
  function move(e:PointerEvent<HTMLDivElement>,end=false){
    const d=drag.current;
    if(!d||d.id!==e.pointerId)return;
    const dx=e.clientX-d.x,dy=d.y-e.clientY;
    if(Math.hypot(dx,dy)>5){
      const next=Math.atan2(dy,dx),delta=next-d.last;
      // Keep the unrounded angle independent of the snapped display.
      if(delta!==0){
        d.angle+=Math.atan2(Math.sin(delta),Math.cos(delta))*(e.shiftKey?.1:1);
        d.last=next;
        const unit=snap*degree;
        onAction({type:'angle',angle:unit&&!e.shiftKey?Math.round(d.angle/unit)*unit:d.angle});
      }
    }
    if(end)finish(false);
  }
  const value=degrees(angle);
  return <div className="plane-dial">
    <div className="plane-ring" role="slider" tabIndex={rotating?0:-1} aria-disabled={!rotating} ref={ring} aria-label="平面旋转环"
      title={rotating?'拖动旋转, Shift 微调':'开启旋转模式后拖动'} aria-valuenow={value} aria-valuetext={value+'°'} aria-valuemin={-180} aria-valuemax={180}
      onPointerDown={down} onPointerMove={move} onPointerUp={e=>move(e,true)}
      onPointerCancel={e=>{if(drag.current?.id===e.pointerId)finish(true);}}
      onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId)finish(true);}}
      onKeyDown={e=>{
        if(!rotating)return;
        const step=e.shiftKey?.1:snap||1;
        const sign=e.key==='ArrowRight'||e.key==='ArrowUp'?1:e.key==='ArrowLeft'||e.key==='ArrowDown'?-1:0;
        if(!sign&&e.key!=='Home')return;
        e.preventDefault();e.stopPropagation();
        onAction({type:'angle',angle:sign?angle+sign*step*degree:0});
      }}>
      <svg viewBox="-36 -36 72 72" fill="none" stroke="currentColor" aria-hidden="true">
        <circle r="33" opacity=".26"/>
        {Array.from({length:24},(_,i)=><path key={i} transform={'rotate('+i*15+')'}
          opacity={i%3?.35:.75} d={i%3?'M0 -33v2':'M0 -33v4'}/>)}
        <g transform={'rotate('+(-value)+') scale('+(flipped?-1:1)+' 1)'}>
          <g className="axis-0"><path d="M0 0H24" strokeWidth="2"/><circle cx="25" r="4" fill="currentColor"/></g>
          <g className="axis-1"><path d="M0 0V-24" strokeWidth="2"/><circle cy="-25" r="4" fill="currentColor"/></g>
        </g>
      </svg>
    </div>
    <button className="plane-north" title="恢复标准朝向" aria-label="恢复标准朝向" onClick={()=>onAction({type:'standard'})}>
      <Icon name="refresh" size={13}/>
    </button>
  </div>;
}

export function PlaneOrientation({canAlign=true,canCenter=true,hasPivot=true,...props}:Props){
  const {angle,flipped,onAction,snap,setSnap,rotating,toggleRotation}=props;
  const value=degrees(angle);
  return <div className="plane-orientation" role="group" aria-label="平面朝向">
    <PlaneDial {...props} snap={snap}/>
    <button type="button" className="plane-turn" aria-label="平面旋转模式" aria-pressed={rotating}
      title={rotating?'退出旋转模式 (Esc)':'旋转模式'} onClick={toggleRotation}>
      <Icon name="rotate" size={14}/>旋转
    </button>
    <PlaneMenu label="平面方向" icon={Number(value.toFixed(1))+'°'}>{close=>{
      const apply=(action:PlaneOrientationAction)=>{onAction(action);close();};
      return <>
        <form className="plane-angle" onSubmit={e=>{
          e.preventDefault();
          const input=e.currentTarget.elements.namedItem('angle') as HTMLInputElement;
          if(Number.isFinite(input.valueAsNumber))apply({type:'angle',angle:input.valueAsNumber%360*degree});
        }}>
          <label>角度<input type="number" aria-label="平面旋转角度" name="angle" defaultValue={value}
            required step="any" onFocus={e=>e.currentTarget.select()} onKeyDown={e=>{
              if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}
            }}/>°</label>
          <button aria-label="应用角度" title="应用角度"><Icon name="check" size={16}/></button>
        </form>
        <label className="plane-snap">角度吸附<select aria-label="角度吸附" value={snap} onChange={e=>setSnap(Number(e.target.value))}>
          {[0,15,30,45,90].map(n=><option key={n} value={n}>{n?n+'°':'关闭'}</option>)}
        </select></label>
        <hr/>
        <div className="plane-row">
          <button aria-pressed={flipped} onClick={()=>apply({type:'flip'})}>翻面</button>
          {[90,-90,180].map(delta=>{
            const label=delta===180?'旋转180度':(delta>0?'逆时针':'顺时针')+'旋转90度';
            return <button key={delta} aria-label={label} title={label}
              onClick={()=>apply({type:'angle',angle:angle+delta*degree})}>{delta===90?'+':''}{delta}°</button>;
          })}
        </div>
        <div className="plane-row">
          <button onClick={()=>apply({type:'fit'})}>适应画面</button>
          <button onClick={()=>apply({type:'standard'})}>标准朝向</button>
          <button onClick={()=>apply({type:'align3d'})}>与3D对齐</button>
        </div>
        <hr/>
        <div className="plane-row" title="选择一条线或两个点">
          <button disabled={!canAlign} onClick={()=>apply({type:'horizontal'})}>设为水平</button>
          <button disabled={!canAlign} onClick={()=>apply({type:'vertical'})}>设为竖直</button>
          <button disabled={!canCenter} title="选择一个点" onClick={()=>apply({type:'center'})}>点居中</button>
        </div>
        <div className="plane-row">
          <button disabled={!canCenter} title="选择一个点" onClick={()=>apply({type:'pivot'})}>设置旋转中心</button>
          <button disabled={!hasPivot} onClick={()=>apply({type:'clearPivot'})}>清除旋转中心</button>
        </div>
      </>;
    }}</PlaneMenu>
  </div>;
}

export function PlaneLabelMenu({hasSelection,onAction,ids,typography,change}:{
  hasSelection:boolean;onAction(action:PlaneLabelAction):void;ids:readonly string[];
  typography:PlaneTypography;change(next:PlaneTypography):void;
}){
  const selected=selectedTypography(typography,ids);
  const sizes=[8,10,12,14,16,18,20,22,24,28,32,36,42,48,56,64,72,96,128];
  return <PlaneMenu label="平面标签布局">{close=>(['selected','all'] as const).map(scope=>{
    const target=scope==='selected'?'所选标签':'全部标签',disabled=scope==='selected'&&!hasSelection;
    const apply=(type:PlaneLabelAction['type'])=>{onAction({scope,type});close();};
    const all=scope==='all',size=all?typography.size:selected.size;
    return <div key={scope} className="plane-label-actions">
      <label>{all?'本视图字号':'所选字号'}
        <select aria-label={all?'本视图标签字号':'所选标签字号'} disabled={disabled} value={size??''}
          onChange={e=>{
            const value=Number(e.target.value)||undefined;
            change(all?{...typography,size:value}:setSheetTypography(typography,ids,{size:value}));
          }}>
          <option value="">跟随样式</option>
          {sizes.map(n=><option key={n} value={n}>{n} px</option>)}
        </select>
      </label>
      {!all&&<label>所选标签
        <select aria-label="所选标签显隐" disabled={disabled} value={selected.visible===undefined?'':String(selected.visible)}
          onChange={e=>change(setSheetTypography(typography,ids,{visible:e.target.value===''?undefined:e.target.value==='true'}))}>
          <option value="">跟随样式</option><option value="true">显示</option><option value="false">隐藏</option>
        </select>
      </label>}
      {all&&<button className="menu-item" onClick={()=>{change({});close();}}>恢复字号与显隐</button>}
      <button className="menu-item" disabled={disabled} onClick={()=>apply('independent')}><Icon name="detach" size={15}/>{target}独立</button>
      <button className="menu-item" disabled={disabled} onClick={()=>apply('reset')}><Icon name="refresh" size={15}/>重置{target}</button>
      <button className="menu-item" disabled={disabled} onClick={()=>apply('share')}><Icon name="link" size={15}/>{target}恢复共享</button>
    </div>;
  })}</PlaneMenu>;
}
