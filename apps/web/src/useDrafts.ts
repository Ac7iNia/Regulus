import {useCallback,useEffect,useRef,useState,type RefObject} from 'react';
import type {ViewOptions} from '@projective3d/contracts';
import type {FileView,SavedViews} from './workspaceViews';
import type {DocumentSession,SessionState} from '@projective3d/document';
import {encodeDrawing} from '@projective3d/document';
import type {Viewport} from '@projective3d/render';
import {listDrafts,writeDraft,type DraftEntry} from './drafts.ts';

export function useDrafts(session:RefObject<DocumentSession|null>,viewport:RefObject<Viewport|null>,
  state:SessionState,dragging:boolean,options:ViewOptions,grouped:boolean,menuOpen:boolean,readViews:()=>SavedViews,hasCameras=false){
  const [entries,setEntries]=useState<DraftEntry[]>([]);
  const [warning,setWarning]=useState('');
  const ids=useRef(new WeakMap<object,string>());
  const current=useRef({options,grouped,readViews,hasCameras});
  current.current={options,grouped,readViews,hasCameras};
  const getView=useCallback(():FileView=>{
    const {options,grouped,readViews}=current.current;
    return {options,grouped,camera:viewport.current?.cameraState(),workspace:readViews()};
  },[viewport]);
  const timers=useRef<{idle?:number;deadline?:number}>({});
  const cancel=useCallback(()=>{
    clearTimeout(timers.current.idle);clearTimeout(timers.current.deadline);timers.current={};
  },[]);
  const flush=useCallback(()=>{
    const doc=session.current?.document;
    if(!doc||doc.editing||!doc.definitions.length&&!doc.pageTexts.length&&!doc.collections.length&&!current.current.hasCameras||timers.current.deadline===undefined)return;
    cancel();
    const id=ids.current.get(doc.workspace)??crypto.randomUUID();
    ids.current.set(doc.workspace,id);
    try{
      writeDraft(window.localStorage,id,encodeDrawing(doc.definitions,doc.imports,doc.defaultStyles,doc.frameId,getView(),doc.pageTexts,doc.collections,doc.objectNotes,doc.canvasWidgets));
      setWarning('');
    }catch{
      setWarning('草稿保存失败, 请使用保存工程');
    }
  },[session,cancel,getView]);
  const schedule=useCallback(()=>{
    const doc=session.current?.document;
    if(!doc||doc.editing||!doc.definitions.length&&!doc.pageTexts.length&&!doc.collections.length&&!current.current.hasCameras)return;
    clearTimeout(timers.current.idle);
    timers.current.idle=window.setTimeout(flush,750);
    timers.current.deadline??=window.setTimeout(flush,4000);
  },[session,flush]);
  useEffect(()=>{
    if(!dragging)schedule();
  },[state.definitions,state.imports,state.defaultStyles,state.pageTexts,state.collections,state.objectNotes,state.canvasWidgets,state.frameId,dragging,options,grouped,readViews,schedule]);
  useEffect(()=>{
    const hidden=()=>{if(document.hidden)flush();};
    document.addEventListener('visibilitychange',hidden);
    window.addEventListener('pagehide',flush);
    return()=>{
      document.removeEventListener('visibilitychange',hidden);
      window.removeEventListener('pagehide',flush);cancel();
    };
  },[flush,cancel]);
  useEffect(()=>{
    if(!menuOpen)return;
    flush();
    try{setEntries(listDrafts(window.localStorage));}
    catch{setWarning('浏览器不允许使用本机草稿');}
  },[menuOpen,flush]);
  return {getView,schedule,flush,entries,warning};
}
