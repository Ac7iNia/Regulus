import type {DocumentSession,SessionState} from '@projective3d/document';
import {sameLibrary} from '@projective3d/library';
import {BASIC_IMPORT} from '@projective3d/basic';

export type Track={id:string;name:string;tick:number;ticks:number};
export type TrackRange={id:string;from:number;to:number;ticks:number};
export type TrackInputs={id:string;from:string;to:string;ticks:number};
export type PlaybackMode='once'|'loop'|'bounce';
export type TrackChange=(updates:readonly {id:string;tick:number}[],key:symbol,playing:boolean)=>boolean;
export type TrackWriter=(...args:Parameters<TrackChange>)=>'applied'|'busy'|'stale';

// Keep the integer grid fixed for the entire gesture. In particular the
// current values of a dependent slider cannot predict its future bounds.
export function selectedTracks(ids:readonly string[],state:Pick<SessionState,'definitions'|'results'>){
  if(ids.length<2||new Set(ids).size!==ids.length)return;
  const byId=new Map(state.definitions.map(d=>[d.id,d]));
  const tracks:Track[]=[];
  for(const id of ids){
    const d=byId.get(id),result=state.results.get(id);
    if(!d||d.kind!=='scalar'||d.inputs.length||d.tool.name!=='Slider'||!sameLibrary(d.tool,BASIC_IMPORT)||result?.status!=='valid')return;
    const ticks=result.value.slider?.ticks,tick=d.parameters.tick??0;
    if(!ticks||!Number.isSafeInteger(ticks)||ticks<1||ticks>100000||!Number.isSafeInteger(tick)||tick<0||tick>ticks)return;
    tracks.push({id,name:d.name,tick,ticks});
  }
  return tracks;
}

// A queued animation callback must never write to a replacement document,
// including one with identical IDs. Display-only revisions remain harmless.
export function bindTracks(current:()=>DocumentSession|null,tracks:readonly Track[],change:TrackChange):TrackWriter{
  const model=current(),doc=model?.document;
  const workspace=doc?.workspace,imports=doc?.imports,frameId=doc?.frameId,styles=doc?.defaultStyles;
  let definitions=doc?.definitions;
  return (updates,key,playing)=>{
    if(!model||!doc||current()!==model||doc.editing||doc.workspace!==workspace||doc.definitions!==definitions||
      doc.imports!==imports||doc.frameId!==frameId||doc.defaultStyles!==styles||model.state.error)return 'stale';
    if(updates.length!==tracks.length||updates.some(({id,tick},i)=>
      id!==tracks[i].id||!Number.isSafeInteger(tick)||tick<0||tick>tracks[i].ticks))return 'stale';
    if(playing&&model.state.pending)return 'busy';
    if(!change(updates,key,playing))return 'stale';
    definitions=doc.definitions;
    return 'applied';
  };
}

export function initialRanges(tracks:readonly Track[]):TrackRange[]{
  return tracks.map(({id,tick,ticks})=>({id,ticks,from:tick,to:tick===ticks?0:ticks}));
}
export function rangeInputs(tracks:readonly Track[]):TrackInputs[]{
  return rangeFields(initialRanges(tracks));
}
export function rangeFields(ranges:readonly TrackRange[]):TrackInputs[]{
  return ranges.map(({id,ticks,from,to})=>({id,ticks,from:String(from),to:String(to)}));
}
export function readRanges(input:readonly TrackInputs[]):TrackRange[]|undefined{
  if(!input.every(r=>[r.from,r.to].every(s=>/^\d+$/.test(s)&&Number(s)<=r.ticks)))return;
  return input.map(r=>({...r,from:Number(r.from),to:Number(r.to)}));
}
export function trackLength(ranges:readonly TrackRange[]){
  return ranges.reduce((n,{from,to})=>Math.max(n,Math.abs(to-from)),0);
}
export function trackFrame(ranges:readonly TrackRange[],index:number){
  const length=trackLength(ranges);
  if(!Number.isSafeInteger(index)||index<0||index>length)throw new Error('播放位置无效');
  return ranges.map(({id,ticks,from,to})=>{
    if(!Number.isSafeInteger(ticks)||ticks<1||ticks>100000||
      ![from,to].every(t=>Number.isSafeInteger(t)&&t>=0&&t<=ticks))throw new Error('起止格超出滑动条范围');
    // Interpolate endpoints symmetrically before rounding to an integer tick.
    const tick=length?Math.round((from*(length-index)+to*index)/length):from;
    return {id,tick};
  });
}
export function playbackPosition(length:number,initial:number,elapsedMs:number,durationMs:number,mode:PlaybackMode,reverse=false){
  if(!Number.isSafeInteger(length)||length<=0||length>100000||!Number.isSafeInteger(initial)||initial<0||initial>length||
    !Number.isFinite(elapsedMs)||elapsedMs<0||!Number.isFinite(durationMs)||durationMs<=0)throw new Error('播放范围无效');
  const first=mode==='bounce'&&reverse?2*length-initial:initial;
  const step=first+Math.floor(elapsedMs*length/durationMs);
  if(!Number.isSafeInteger(step))throw new Error('播放范围无效');
  if(mode==='once')return {index:Math.min(length,step),done:step>=length};
  if(mode==='loop')return {index:step%(length+1),done:false};
  const phase=step%(2*length);
  return {index:Math.min(phase,2*length-phase),done:false,reverse:phase>=length};
}

export type Playback={initial:number;reverse:boolean;key:symbol;write:TrackWriter};
type AnimationClock=Pick<Window,'requestAnimationFrame'|'cancelAnimationFrame'>&{performance:Pick<Performance,'now'>};

export function runPlayback({initial,reverse,key,write}:Playback,ranges:readonly TrackRange[],mode:PlaybackMode,
  durationMs:number,move:(index:number,reverse:boolean)=>void,finish:()=>void,clock:AnimationClock=window){
  const length=trackLength(ranges),start=clock.performance.now();
  let frame=0,previous=start,last=initial,stopped=false;
  function stop(){
    stopped=true;
    clock.cancelAnimationFrame(frame);
  }
  function step(now:number){
    if(stopped)return;
    if(now-previous>=1000/30){
      previous=now;
      const next=playbackPosition(length,initial,now-start,durationMs,mode,reverse);
      if(next.index!==last){
        // Skip work while a previous frame is in flight. The final position
        // always supersedes pending work so a slow worker cannot truncate it.
        const result=write(trackFrame(ranges,next.index),key,!next.done);
        if(result==='stale'){stop();finish();return;}
        if(result==='applied'){last=next.index;move(last,!!next.reverse);}
      }
      if(next.done){stop();finish();return;}
    }
    if(!stopped)frame=clock.requestAnimationFrame(step);
  }
  frame=clock.requestAnimationFrame(step);
  return stop;
}
