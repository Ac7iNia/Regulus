import type {PlaybackMode,Track,TrackRange} from './workspacePlayback.ts';

export const playbackKey='projective3d.playback.v1';
export const playbackSeconds=[2,4,8,16,32];
type Selected=readonly Pick<Track,'id'|'ticks'>[];
type Plan={mode:PlaybackMode;seconds:number;ranges:readonly TrackRange[]};
type Result=({ok:true}&Plan)|{ok:false;message:string};
const invalid={ok:false,message:'播放方案无效'} as const;
const mismatch={ok:false,message:'滑动条组合或总格数不匹配'} as const;

function validate(tracks:Selected,raw:unknown):Result{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return invalid;
  const {mode,seconds,ranges}=raw as Plan;
  if(!['once','bounce','loop'].includes(mode)||!playbackSeconds.includes(seconds)||
    !Array.isArray(ranges)||ranges.length<2)return invalid;
  if(ranges.length!==tracks.length)return mismatch;
  const saved=new Map<string,TrackRange>();
  for(const range of ranges){
    if(!range||typeof range.id!=='string'||!range.id.trim()||saved.has(range.id))return invalid;
    const {id,from,to,ticks}=range;
    if(!Number.isSafeInteger(ticks)||ticks<1||ticks>100000||
      ![from,to].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=ticks))return invalid;
    // Explicit fields only. Names, current ticks and any extra data from
    // an object card or imported record must not enter this local slot.
    saved.set(id,{id,from,to,ticks});
  }
  const ordered:TrackRange[]=[];
  for(const {id,ticks} of tracks){
    const range=saved.get(id);
    if(!range||range.ticks!==ticks)return mismatch;
    ordered.push(range);
    saved.delete(id);
  }
  return {ok:true,mode,seconds,ranges:ordered};
}

export function playbackPreset(storage:()=>Pick<Storage,'getItem'|'setItem'>=()=>window.localStorage){
  return {
    load(tracks:Selected):Result{
      let source;
      try{source=storage().getItem(playbackKey);}
      catch{return {ok:false,message:'无法读取本机方案'};}
      if(source===null)return {ok:false,message:'本机未保存播放方案'};
      try{return validate(tracks,JSON.parse(source));}
      catch{return invalid;}
    },
    save(tracks:Selected,plan:Plan):Result{
      const checked=validate(tracks,plan);
      if(!checked.ok)return checked;
      const {mode,seconds,ranges}=checked;
      try{storage().setItem(playbackKey,JSON.stringify({mode,seconds,ranges}));}
      catch{return {ok:false,message:'无法保存本机方案'};}
      return checked;
    }
  };
}
