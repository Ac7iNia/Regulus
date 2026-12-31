import {useEffect,useMemo,useRef,useState} from 'react';
import type {Study,AtlasRequest} from './lineStudy';

type Job={request:AtlasRequest;revision:number};
type Ready={request:AtlasRequest;study:Study};
const sameList=(a?:string[],b?:string[])=>a===b||!!a&&!!b&&a.length===b.length&&a.every((v,i)=>v===b[i]);
// Unrelated point edits and changes in appearance can also renew the
// document snapshot. Avoid copying the whole input across the worker boundary.
export function sameStudyInput(a:AtlasRequest,b:AtlasRequest){
  return a===b||a.slot===b.slot&&a.base===b.base&&sameList(a.test,b.test)&&
    sameList(a.selection,b.selection)&&sameList(a.probes,b.probes)&&
    a.lines.length===b.lines.length&&a.families.length===b.families.length&&
    (a.lines===b.lines||a.lines.every(({id,points},i)=>{
      const other=b.lines[i];
      return id===other.id&&(points[0]===other.points[0]&&points[1]===other.points[1]||
        JSON.stringify(points)===JSON.stringify(other.points));
    }))&&
    (a.families===b.families||a.families.every(({id,family},i)=>{
      const other=b.families[i];
      return id===other.id&&(family===other.family||JSON.stringify(family)===JSON.stringify(other.family));
    }));
}

// At most one running revision and one replaceable request. Slow exact
// calculations must not build up a queue behind the moving pointer.
export function studyQueue(send:(job:Job)=>void,show:(ready:Ready)=>void,delay=24){
  let revision=0,active:number|undefined,latest:Job|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  let failed=false;
  function start(){
    timer=undefined;
    if(active===undefined&&latest){active=latest.revision;send(latest);}
  }
  function update(request?:AtlasRequest,interactive=false){
    if(request&&latest&&sameStudyInput(request,latest.request))return;
    clearTimeout(timer);timer=undefined;latest=undefined;
    if(!request)return;
    if(failed){
      show({request,study:{cards:[],points:{},warning:'直线分析暂不可用'}});
      return;
    }
    latest={request,revision:++revision};
    if(interactive)start();
    else timer=setTimeout(start,delay);
  }
  function finish({revision,study}:{revision:number;study:Study}){
    if(active!==revision)return;
    active=undefined;
    if(latest?.revision===revision){
      const {request}=latest;latest=undefined;
      show({request,study});
    }else if(!timer)start();
  }
  function unavailable(){
    const request=latest?.request;
    failed=true;active=undefined;latest=undefined;
    update(request);
  }
  return {update,finish,unavailable};
}

export function useLineStudy(request:AtlasRequest,interactive=false){
  const queue=useRef<ReturnType<typeof studyQueue>|null>(null);
  const [ready,show]=useState<Ready>();
  const pending=useMemo(()=>!ready||!sameStudyInput(request,ready.request),[ready,request]);
  useEffect(()=>{
    const w=new Worker(new URL('./lineStudy.worker.ts',import.meta.url),{type:'module'});
    const q=studyQueue(job=>w.postMessage(job),show);
    queue.current=q;
    w.onmessage=({data})=>q.finish(data);
    w.onerror=q.unavailable;
    return ()=>{queue.current=null;q.update();w.onmessage=null;w.onerror=null;w.terminate();};
  },[]);
  useEffect(()=>queue.current?.update(pending?request:undefined,interactive),[pending,request,interactive]);
  return {study:ready?.study,pending};
}
