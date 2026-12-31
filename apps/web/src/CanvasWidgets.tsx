import {useLayoutEffect,useMemo,useRef,useState,type PointerEvent,type ReactNode} from 'react';
import {dragMotion} from '@projective3d/interaction';
import {widgetKey,type CanvasWidget,type ConstructionDocument,type SessionState} from '@projective3d/document';
import {sliderPlacement} from './CanvasSliders';
import {piText} from './objectBranches';
import {selectedTracks,type Track,type TrackChange} from './workspacePlayback';
import {padTicks,toggleWidget,widgetTargets,widgetVisibility} from './widgetActions';
import './canvasWidgets.css';

type Change=(action:(doc:ConstructionDocument)=>void)=>void;
type Props={state:SessionState;change:Change};
type Position=NonNullable<CanvasWidget['position']>;
type Drag=Parameters<typeof sliderPlacement>[0]&{motion:ReturnType<typeof dragMotion>};
type Targets=ReturnType<typeof widgetTargets>;
const label=(w:CanvasWidget,{objects,groups}:Targets)=>{
  const name=(id:string)=>objects.get(id)?.name||groups.get(id)?.name||'未命名';
  return w.kind==='toggle'?name(w.target):name(w.x)+' / '+name(w.y);
};
function place(doc:ConstructionDocument,widget:CanvasWidget,position:Position){
  doc.setCanvasWidgets(doc.canvasWidgets.map(w=>widgetKey(w)===widgetKey(widget)?{...w,position}:w));
}

function WidgetCard({widget,name,disabled,change,children}:{
  widget:CanvasWidget;name:string;disabled:boolean;change:Change;children:ReactNode;
}){
  const drag=useRef<Drag|null>(null),[local,show]=useState<Position>();
  function start(e:PointerEvent<HTMLButtonElement>){
    if(!e.isPrimary||e.button!==0||disabled)return;
    const handle=e.currentTarget,card=handle.parentElement!;
    drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,card:card.getBoundingClientRect(),
      view:card.offsetParent!.getBoundingClientRect(),motion:dragMotion(e)};
    handle.setPointerCapture(e.pointerId);
  }
  function cancel(){drag.current=null;show(undefined);}
  function move(e:PointerEvent<HTMLButtonElement>){
    const g=drag.current;
    if(!g||e.pointerId!==g.id||disabled)return;
    const {x,y,distance}=g.motion(e),next=sliderPlacement(g,x,y,distance);
    if(e.type==='pointermove'){show(next);return;}
    cancel();
    if(next)change(doc=>place(doc,widget,next));
  }
  const p=local??widget.position,left=p&&100*p[0]+'%',top=p&&100*p[1]+'%';
  return <div className="canvas-widget-slot" data-kind={widget.kind}>
    <div className="canvas-widget" data-moving={!!local||undefined}
      style={p&&{position:'absolute',left,top,transform:'translate(-'+left+', -'+top+')'}}>
      <button type="button" className="widget-grip" aria-label={'移动控件 '+name} disabled={disabled}
        title="拖动调整位置" onPointerDown={start} onPointerMove={move} onPointerUp={move}
        onPointerCancel={cancel} onLostPointerCapture={cancel}
        onKeyDown={e=>{if(e.key==='Escape'&&drag.current){e.stopPropagation();cancel();}}}><i/></button>
      {children}
    </div>
  </div>;
}

function ParameterPad({tracks,disabled,updateTicks,state}:{
  tracks:Track[];disabled:boolean;updateTicks:TrackChange;state:SessionState;
}){
  const gesture=useRef<{pointer:number;key:symbol;bounds:DOMRect}|null>(null);
  const frame=useRef(0),pending=useRef<ReturnType<typeof padTicks>|null>(null);
  const writer=useRef(updateTicks);writer.current=updateTicks;
  function cancel(){
    cancelAnimationFrame(frame.current);frame.current=0;pending.current=null;gesture.current=null;
  }
  useLayoutEffect(()=>cancel,[disabled]);
  function flush(){
    frame.current=0;
    if(gesture.current&&pending.current)writer.current(pending.current,gesture.current.key,false);
    pending.current=null;
  }
  function move(e:PointerEvent<HTMLButtonElement>){
    const g=gesture.current;
    if(!g||g.pointer!==e.pointerId||disabled)return;
    const {left,top,width,height}=g.bounds;
    if(!width||!height)return;
    pending.current=padTicks(tracks,(e.clientX-left)/width,(e.clientY-top)/height);
    if(e.type==='pointerup'){
      cancelAnimationFrame(frame.current);flush();cancel();
    }else if(!frame.current)frame.current=requestAnimationFrame(flush);
  }
  const [x,y]=tracks;
  const text=tracks.map(t=>{
    const r=state.results.get(t.id),s=r?.status==='valid'?r.value.scalar:undefined;
    return t.name+' = '+(s?.exact??(s?.piFactor?piText(s.piFactor):'…'));
  }).join(', ');
  return <div className="widget-pad">
    <span title={text}>{text}</span>
    <button type="button" disabled={disabled} aria-label={'二维参数板 '+x.name+' / '+y.name}
      title={text+' | 方向键微调'} onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0||disabled)return;
        gesture.current={pointer:e.pointerId,key:Symbol(),bounds:e.currentTarget.getBoundingClientRect()};
        e.currentTarget.setPointerCapture(e.pointerId);move(e);
      }} onPointerMove={move} onPointerUp={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
      onKeyDown={e=>{
        const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft');
        const dy=Number(e.key==='ArrowUp')-Number(e.key==='ArrowDown');
        if(!dx&&!dy)return;
        e.preventDefault();e.stopPropagation();
        if(!gesture.current)updateTicks(padTicks(tracks,(x.tick+dx)/x.ticks,1-(y.tick+dy)/y.ticks),Symbol(),false);
      }}>
      <i style={{left:100*x.tick/x.ticks+'%',top:100*(1-y.tick/y.ticks)+'%'}}/>
    </button>
  </div>;
}

function Cards({state,change,disabled,updateTicks}:Props&{disabled:boolean;updateTicks:TrackChange}){
  const targets=useMemo(()=>widgetTargets(state),[state.definitions,state.collections]);
  return <div className="canvas-widgets" role="group" aria-label="画布控件">
    {state.canvasWidgets!.map(w=>{
      const name=label(w,targets);
      let body:ReactNode;
      if(w.kind==='toggle'){
        const {checked,mixed,ids}=widgetVisibility(state,w.target,targets);
        body=<label title={name}><input type="checkbox" disabled={disabled||!ids.length} checked={checked}
          ref={el=>{if(el)el.indeterminate=mixed;}} onChange={()=>change(doc=>toggleWidget(doc,w.target))}/>
          <span>{name}</span></label>;
      }else{
        const tracks=selectedTracks([w.x,w.y],state);
        body=tracks?<ParameterPad {...{tracks,disabled,state,updateTicks}}/>:<span>{name} 暂不可用</span>;
      }
      return <WidgetCard key={widgetKey(w)} widget={w} {...{name,disabled,change}}>{body}</WidgetCard>;
    })}
  </div>;
}
export function CanvasWidgets(props:Props&{disabled:boolean;updateTicks:TrackChange}){
  return props.state.canvasWidgets?.length?<Cards {...props}/>:null;
}
