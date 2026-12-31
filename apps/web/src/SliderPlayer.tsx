import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {fineDragScale} from '@projective3d/interaction';
import type {ConstructionDefinition} from '@projective3d/contracts';
import {Icon} from './Icon';

export type TickHandler=(id:string,tick:number,gesture:symbol,playing:boolean)=>void;
type TrackProps={
  d:ConstructionDefinition;ticks:number;onTick:TickHandler;disabled:boolean;
  label:string;valueText?:string;pause?():void;
};

// The full player and the compact upstream control commit the same integer ticks.
export function SliderTrack({d,ticks,onTick,disabled,label,valueText,pause}:TrackProps){
  const gesture=useRef<symbol|null>(null);
  const pointer=useRef<{id:number;x:number;tick:number;precise:boolean;scale:number}|undefined>(undefined);
  // Keep native thumb movement independent of the rate of worker replies.
  // The last value is committed synchronously before a gesture ends.
  const [local,setLocal]=useState<number>();
  const frame=useRef(0),queued=useRef<number|undefined>(undefined);
  const handler=useRef(onTick);handler.current=onTick;
  function flush(){
    cancelAnimationFrame(frame.current);frame.current=0;
    const value=queued.current;queued.current=undefined;
    if(value!==undefined&&gesture.current)handler.current(d.id,value,gesture.current,false);
  }
  function queue(next:number){
    if(!gesture.current)return onTick(d.id,next,Symbol(),false);
    setLocal(next);queued.current=next;
    if(!frame.current)frame.current=requestAnimationFrame(flush);
  }
  function start(e:ReactPointerEvent<HTMLInputElement>){
    if(e.button!==0||!e.isPrimary)return;
    const el=e.currentTarget;
    pause?.();gesture.current=Symbol();
    // Use native range behaviour unless Shift requests relative motion.
    // After that, releasing Shift changes speed without jumping to the mouse.
    if(e.shiftKey){e.preventDefault();el.focus({preventScroll:true});}
    pointer.current={id:e.pointerId,x:e.clientX,tick:el.valueAsNumber,precise:e.shiftKey,
      scale:ticks/Math.max(1,el.getBoundingClientRect().width-16)};
    el.setPointerCapture(e.pointerId);
  }
  function track(e:ReactPointerEvent<HTMLInputElement>){
    const p=pointer.current;
    if(!p||p.id!==e.pointerId)return;
    const dx=e.clientX-p.x;
    p.x=e.clientX;
    p.precise||=e.shiftKey;
    if(!p.precise)return;
    const before=Math.round(p.tick);
    p.tick=Math.max(0,Math.min(ticks,p.tick+dx*p.scale*(e.shiftKey?fineDragScale:1)));
    if(Math.round(p.tick)!==before)queue(Math.round(p.tick));
  }
  function finish(){flush();pointer.current=undefined;gesture.current=null;setLocal(undefined);}
  useEffect(()=>()=>{
    cancelAnimationFrame(frame.current);
    frame.current=0;queued.current=undefined;pointer.current=undefined;gesture.current=null;
  },[d.id]);
  return <input type="range" aria-label={label} aria-valuetext={valueText} min={0} max={ticks} step={1}
    value={local??d.parameters.tick??0} disabled={disabled}
    title="按住 Shift 精细拖动" onPointerDown={start} onPointerMove={track}
    onPointerUp={e=>{track(e);finish();}} onPointerCancel={finish} onLostPointerCapture={finish}
    onKeyDown={()=>{if(!pointer.current){pause?.();gesture.current??=Symbol();}}}
    onKeyUp={()=>{if(!pointer.current)finish();}} onBlur={finish}
    onChange={e=>{
      const p=pointer.current;
      if(p?.precise){e.currentTarget.valueAsNumber=Math.round(p.tick);return;}
      const next=e.currentTarget.valueAsNumber;
      if(p)p.tick=next;
      queue(next);
    }}/>;
}

export function SliderPlayer({d,ticks,onTick,disabled}:{d:ConstructionDefinition;ticks:number;onTick:TickHandler;disabled:boolean}){
  const [playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1),[mode,setMode]=useState('loop');
  const tick=d.parameters.tick??0;
  const root=useRef<HTMLDivElement>(null);
  const current=useRef({tick,onTick});current.current={tick,onTick};
  useEffect(()=>{
    if(!playing)return;
    if(disabled){setPlaying(false);return;}
    const key=Symbol(),start=performance.now(),initial=current.current.tick===ticks?0:current.current.tick;
    let frame=0,prev=start-40;
    function advance(now:number){
      if(now-prev>=1000/30){
        prev=now;
        const index=initial+Math.floor((now-start)*speed*ticks/8000);
        const offset=index%(2*ticks);
        const position=mode==='once'?Math.min(ticks,index):mode==='bounce'?Math.min(offset,2*ticks-offset):index%(ticks+1);
        if(mode==='once'&&position===ticks){
          current.current.onTick(d.id,ticks,key,false);
          setPlaying(false);return;
        }
        if(position!==current.current.tick)current.current.onTick(d.id,position,key,true);
      }
      frame=requestAnimationFrame(advance);
    }
    const pause=()=>setPlaying(false);
    const keydown=(e:KeyboardEvent)=>{if(e.key==='Escape'||e.ctrlKey||e.metaKey)pause();};
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))pause();};
    document.addEventListener('visibilitychange',pause);
    window.addEventListener('keydown',keydown,true);
    window.addEventListener('pointerdown',outside,true);
    frame=requestAnimationFrame(advance);
    return()=>{
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange',pause);
      window.removeEventListener('keydown',keydown,true);
      window.removeEventListener('pointerdown',outside,true);
    };
  },[playing,mode,speed,d.id,ticks,disabled]);
  const [lower,upper]=d.parameters.expressions!.map(s=>s.replace(/\*?pi\b/g,'π'));
  return <div className="slider-player" ref={root}>
    <SliderTrack {...{d,ticks,onTick,disabled}} label={'调整 '+d.name} pause={()=>setPlaying(false)}/>
    <div className="slider-stops"><span>{lower}</span><span>{upper}</span></div>
    <div className="slider-actions">
      <button type="button" className="play-toggle" disabled={disabled} title={playing?'暂停':'播放'} aria-label={playing?'暂停':'播放'} onClick={()=>setPlaying(!playing)}><Icon name={playing?'pause':'play'} size={16}/></button>
      <button type="button" disabled={disabled} title="回到起点" aria-label="回到起点" onClick={()=>{setPlaying(false);onTick(d.id,0,Symbol(),false);}}><Icon name="rewind" size={16}/></button>
      <select aria-label="播放方式" value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="loop">循环</option><option value="bounce">往返</option><option value="once">一次</option>
      </select>
      <select aria-label="播放速度" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>
        {[.25,.5,1,2,4].map(rate=><option value={rate} key={rate}>{rate}×</option>)}
      </select>
    </div>
  </div>;
}
