import {useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {rangeFields,rangeInputs,readRanges,runPlayback,trackFrame,trackLength,type Playback,type PlaybackMode,type Track,type TrackWriter} from './workspacePlayback';
import {playbackKey,playbackPreset,playbackSeconds} from './workspacePlaybackPreset';
import './workspaceTracks.css';

type Props={tracks:readonly Track[];disabled:boolean;change:TrackWriter;close():void};
export function WorkspaceTracks({tracks,disabled,change,close}:Props){
  const root=useRef<HTMLElement>(null);
  const [inputs,setInputs]=useState(()=>rangeInputs(tracks));
  const ranges=useMemo(()=>readRanges(inputs),[inputs]);
  const length=ranges?trackLength(ranges):0;
  const [mode,setMode]=useState<PlaybackMode>('once'),[seconds,setSeconds]=useState(8);
  const [index,setIndex]=useState(0);
  const [play,setPlay]=useState<Playback>();
  const reverse=useRef(false);
  const gesture=useRef<symbol|undefined>(undefined);
  const [slot]=useState(()=>playbackPreset());
  const [saved,setSaved]=useState(()=>slot.load(tracks));
  const [notice,notify]=useState<{message:string;error?:boolean}>();
  const refresh=useEffectEvent(()=>setSaved(slot.load(tracks)));
  useEffect(()=>{
    const update=(e:StorageEvent)=>{if(e.key===null||e.key===playbackKey)refresh();};
    window.addEventListener('storage',update);
    return()=>window.removeEventListener('storage',update);
  },[]);
  useEffect(()=>{
    if(!notice)return;
    const timer=window.setTimeout(()=>notify(undefined),2600);
    return()=>window.clearTimeout(timer);
  },[notice]);
  function remember(){
    if(disabled||play||!ranges)return;
    const result=slot.save(tracks,{mode,seconds,ranges});
    setSaved(result.ok?result:slot.load(tracks));
    notify(result.ok?{message:'已记住方案'}:{message:result.message,error:true});
  }
  function load(){
    if(disabled||play)return;
    // Recheck on click in case another tab has overwritten the slot. Only
    // edit the panel. Seeking or pressing play remains a separate gesture.
    const result=slot.load(tracks);
    setSaved(result);
    if(!result.ok){notify({message:result.message,error:true});return;}
    gesture.current=undefined;
    setInputs(rangeFields(result.ranges));setMode(result.mode);setSeconds(result.seconds);
    move(0);notify({message:'已载入方案'});
  }
  function move(next:number,back=false){
    reverse.current=back;setIndex(next);
  }
  function apply(next:number,key:symbol,back=false){
    if(disabled||!ranges||change(trackFrame(ranges,next),key,false)!=='applied')return false;
    move(next,back);return true;
  }
  function toggle(){
    if(play){setPlay(undefined);return;}
    const initial=mode!=='bounce'&&index===length?0:index,key=Symbol();
    const back=mode==='bounce'&&(reverse.current||index===length);
    if(apply(initial,key,back))setPlay({initial,key,reverse:back,write:change});
  }
  useLayoutEffect(()=>{
    if(!play)return;
    if(disabled||!length||!ranges){setPlay(undefined);return;}
    const stop=runPlayback(play,ranges,mode,seconds*1000,move,()=>setPlay(undefined));
    const pause=()=>{stop();setPlay(undefined);};
    const outside=(e:Event)=>{if(!root.current?.contains(e.target as Node))pause();};
    const keydown=(e:KeyboardEvent)=>{if(e.ctrlKey||e.metaKey||e.key==='Escape'&&!root.current?.contains(e.target as Node))pause();};
    document.addEventListener('visibilitychange',pause);
    window.addEventListener('blur',pause);
    window.addEventListener('keydown',keydown,true);
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside,true);
    return()=>{
      stop();
      document.removeEventListener('visibilitychange',pause);
      window.removeEventListener('blur',pause);
      window.removeEventListener('keydown',keydown,true);
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('focusin',outside,true);
    };
  },[play,disabled,length,seconds,mode,ranges]);
  const release=()=>{gesture.current=undefined;};
  return <section id="workspace-tracks" className="workspace-tracks floating" ref={root} aria-label="同步滑动条"
    onKeyDown={e=>{
      if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();if(play)setPlay(undefined);else close();}
    }}>
    <header>
      <strong aria-live="polite">{notice&&!notice.error?notice.message:'同步滑动条'}</strong>
      <div className="track-presets">
        <button type="button" title="保留一份本机方案, 替换上次保存的设置" onClick={remember}
          disabled={disabled||!!play||!ranges}>记住方案</button>
        <button type="button" title={saved.ok?'载入上次记住的本机方案':saved.message} onClick={load}
          disabled={disabled||!!play||!saved.ok}>载入方案</button>
      </div>
      <button className="icon-button" aria-label="关闭同步滑动条" onClick={close}><Icon name="close"/></button>
    </header>
    {notice?.error&&<div role="alert">{notice.message}</div>}
    <div className="track-row"><span>当前格 / 上限</span><span>起始格</span><span>终止格</span></div>
    <div className="track-list">
      {tracks.map(({id,name,tick,ticks},i)=><div className="track-row" key={id}>
        <div title={name}><span><Formula>{name}</Formula></span>{tick} / {ticks}</div>
        {(['from','to'] as const).map(field=><input key={field} type="number" required min={0} max={ticks} step={1}
          aria-label={(field==='from'?'起始格 ':'终止格 ')+name} disabled={disabled||!!play} value={inputs[i][field]}
          onFocus={e=>e.target.select()} onChange={e=>{
            const value=e.target.value;
            setInputs(inputs.map(r=>r.id===id?{...r,[field]:value}:r));move(0);
          }}/>)}
      </div>)}
    </div>
    {!ranges&&<div role="alert">请输入范围内的整数格号</div>}
    <input type="range" aria-label="同步进度" min={0} max={length||1} step={1} value={index} disabled={disabled||!length}
      onPointerDown={()=>{setPlay(undefined);gesture.current=Symbol();}} onPointerUp={release} onPointerCancel={release}
      onLostPointerCapture={release} onBlur={release} onKeyUp={release} onKeyDown={e=>{
        if(/^(Arrow|Page|Home|End)/.test(e.key)){setPlay(undefined);gesture.current??=Symbol();}
      }}
      onChange={e=>{setPlay(undefined);apply(e.currentTarget.valueAsNumber,gesture.current??Symbol());}}/>
    <div className="slider-actions">
      <button className="play-toggle" autoFocus aria-label={play?'暂停同步播放':'同步播放'} title={play?'暂停':'播放'}
        disabled={disabled||!length} onClick={toggle}><Icon name={play?'pause':'play'} size={16}/></button>
      <button title="回到起始格" aria-label="回到起始格" disabled={disabled||!ranges}
        onClick={()=>{setPlay(undefined);apply(0,Symbol());}}><Icon name="rewind" size={16}/></button>
      <select aria-label="播放方式" value={mode} onChange={e=>{setPlay(undefined);setMode(e.target.value as PlaybackMode);}}>
        <option value="once">一次</option><option value="bounce">往返</option><option value="loop">循环</option>
      </select>
      <select aria-label="单程时长" value={seconds} onChange={e=>{setPlay(undefined);setSeconds(Number(e.target.value));}}>
        {playbackSeconds.map(s=><option value={s} key={s}>{s} 秒</option>)}
      </select>
    </div>
  </section>;
}
