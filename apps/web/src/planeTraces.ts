import {useMemo,useSyncExternalStore} from 'react';
import type {DisplayPoint} from '@projective3d/contracts';
import {makePlanarObjects,type Frame,type planarObjects} from './planeGeometry.ts';
import type {DrawingTraces} from './drawingTraces.ts';

const empty=()=>0,ignore=()=>()=>{};

// A picture owns immutable records. Reuse completed blocks only when all
// their records still match, including after a visibility or tab change.
export function tracePointBlocks(){
  let previous:DisplayPoint[][]=[];
  return (points:readonly DisplayPoint[])=>{
    const blocks:DisplayPoint[][]=[];
    for(let start=0;start<points.length;start+=128){
      const last=previous[blocks.length],end=Math.min(start+128,points.length);
      blocks.push(last&&last.length===end-start&&last.every((p,i)=>p===points[start+i])
        ?last:points.slice(start,end));
    }
    previous=blocks;
    return blocks;
  };
}

// Use the same immutable world positions as the space cameras. The worker's
// current membership applies to live objects only: even an exact member
// might have left a previous position outside this sheet.
export function usePlaneTraces(traces:DrawingTraces|undefined,frame:Frame,objects:ReturnType<typeof planarObjects>,
  hidden?:ReadonlySet<string>){
  const version=useSyncExternalStore(traces?.watch??ignore,traces?.version??empty,traces?.version??empty);
  const collect=useMemo(makePlanarObjects,[]);
  const split=useMemo(tracePointBlocks,[]);
  // Moving a live object need not change which owners are visible. Keep
  // the same membership key so a preview does not re-filter the history.
  const visibleIds=useMemo(()=>{
    let previous:string[]=[];
    return (visible:typeof objects)=>{
      const ids=[...visible.points.map(p=>p.ownerId??p.id),...visible.segments.map(s=>s.id),
        ...visible.faces.map(f=>f.id),...visible.circles.map(c=>c.id),...visible.maps.map(m=>m.ownerId??m.id)];
      if(ids.length!==previous.length||ids.some((id,i)=>id!==previous[i]))previous=ids;
      return previous;
    };
  },[]);
  const snapshot=useMemo(()=>{
    const frames=traces?.pictures(hidden);
    if(!frames?.length)return;
    return {revision:version,points:frames.flatMap(p=>p.points),segments:frames.flatMap(p=>p.segments),
      faces:frames.flatMap(p=>p.faces),circles:frames.flatMap(p=>p.circles??[]),maps:frames.flatMap(p=>p.maps??[])};
  },[traces,hidden,version]);
  const preview=useMemo(()=>snapshot&&visibleIds(objects),[snapshot,visibleIds,objects]);
  return useMemo(()=>{
    if(!snapshot||!preview){split([]);return;}
    const layer=collect(frame,{id:'trace',members:[],preview},snapshot);
    const blocks=split(layer.points);
    if(blocks.length||layer.segments.length||layer.faces.length||layer.circles.length||layer.maps.length)
      return {...layer,blocks};
  },[snapshot,frame,preview,collect,split]);
}
