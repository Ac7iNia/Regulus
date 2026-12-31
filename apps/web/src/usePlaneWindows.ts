import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {ConstructionDefinition} from '@projective3d/contracts';
import {PlaneWindows,planeLayoutKey,type PlaneSettings} from './workspacePlanes.ts';
import type {WindowRect} from './workspaceLayout';
import type {SavedViews} from './workspaceViews';

export function usePlaneWindows(definitions:readonly ConstructionDefinition[]){
  const [local]=useState(()=>{
    try{return new PlaneWindows(window.localStorage.getItem(planeLayoutKey));}
    catch{return new PlaneWindows(null);}
  });
  const [windows,setWindows]=useState(local);
  const [focus]=useState(()=>new Map<string,()=>boolean>());
  const [version,refresh]=useState(0);
  const ids=useMemo(()=>windows.active(definitions),[windows,definitions,version]);
  const pending=useRef<number>(undefined);
  const flush=useCallback(()=>{
    if(pending.current===undefined)return;
    clearTimeout(pending.current);pending.current=undefined;
    try{window.localStorage.setItem(planeLayoutKey,local.serialize());}
    catch{/* Storage is optional. Keep using the in-memory layout. */}
  },[local]);
  useEffect(()=>{
    window.addEventListener('pagehide',flush);
    return()=>{window.removeEventListener('pagehide',flush);flush();};
  },[flush]);
  const save=useCallback(()=>{
    if(windows===local)pending.current??=window.setTimeout(flush,250);
  },[flush,windows,local]);
  const remember=useCallback((id:string,settings:PlaneSettings)=>{
    windows.update(id,{settings});save();
  },[windows,save]);
  const snapshot=useCallback((file=false)=>file?windows.forFile(ids,definitions):windows.snapshot(ids),[windows,ids,definitions]);
  return {ids,remember,snapshot,focus,get:(id:string)=>windows.get(id),
    // Local preferences belong to the initial workspace. A legacy project
    // without view records may reuse the very same construction IDs.
    restore(planes?:SavedViews['planes']){setWindows(PlaneWindows.fromDrawing(planes??[]));},
    setOpen(id:string,open:boolean){windows.update(id,{open});refresh(n=>n+1);save();},
    saveRect(id:string,rect?:WindowRect){windows.update(id,{rect});refresh(n=>n+1);save();},
    applyPlacement(planes:readonly {id:string;rect?:WindowRect}[]){
      if(!planes.length)return;
      for(const {id,rect} of planes)windows.update(id,{open:true,rect});
      refresh(n=>n+1);save();
    },
    resetPlacement(){
      for(const id of ids)windows.update(id,{rect:undefined});
      refresh(n=>n+1);save();
    }
  };
}
