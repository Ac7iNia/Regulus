import {useEffect,useMemo,useState} from 'react';
import type {GeometryValue} from '@projective3d/contracts';
import {usePropertyOpen} from './PropertyBookmarks';
import {MathText} from './Formula';
import {PropDrawer,PropRow} from './PropertyPrimitives';
import type {AlgebraicReport,AlgebraicRequest,AlgebraicReply} from './algebraic.worker';

type Props={objectId:string;value:GeometryValue;revision:number;paused:boolean;extract():void};
type Snapshot={token:object;report:AlgebraicReport};
const deadlines=[4000,16000,64000];
export function AlgebraicDiagnostics({objectId,value,revision,paused,extract}:Props){
  const open=usePropertyOpen('detail:algebraic');
  // A revision alone does not identify a particular selected value.
  // A small token keeps stale replies out without retaining the geometry.
  const token=useMemo(()=>({}),[objectId,value,revision]);
  const [reply,receive]=useState<Snapshot&{partial?:boolean;error?:string;timeout?:boolean}>();
  const [request,resume]=useState<Snapshot&{attempt:number}>();
  const retry=request?.token===token?request:undefined;
  const attempt=retry?.attempt??0;
  const [sliding,setSliding]=useState(false);
  // A stationary pointer can outlast idle mesh refinement. The slider
  // gesture, including a Shift drag, still owns the current revision.
  useEffect(()=>{
    if(!open)return;
    function start(e:PointerEvent){
      if(e.isPrimary&&e.button===0&&e.target instanceof HTMLInputElement&&e.target.type==='range')setSliding(true);
    }
    function finish(){setSliding(false);}
    window.addEventListener('pointerdown',start,true);
    window.addEventListener('pointerup',finish,true);
    window.addEventListener('pointercancel',finish,true);
    window.addEventListener('blur',finish);
    return ()=>{
      window.removeEventListener('pointerdown',start,true);
      window.removeEventListener('pointerup',finish,true);
      window.removeEventListener('pointercancel',finish,true);
      window.removeEventListener('blur',finish);
    };
  },[open]);
  const busy=paused||sliding;
  useEffect(()=>{
    if(!open||busy)return;
    let current=true,worker:Worker|undefined,deadline:number|undefined;
    function stop(){
      if(!current)return;
      current=false;
      window.clearTimeout(deadline);
      worker?.terminate();
    }
    let partial=retry?.report??{rows:[]};
    function fail(error:string,timeout=false){
      if(!current)return;
      stop();
      receive({token,report:partial,error,timeout});
    }
    function finish(data:AlgebraicReply){
      if(!current||data.objectId!==objectId||data.revision!==revision)return;
      if('error' in data)return fail(data.error);
      partial=retry?{...retry.report,...data.report,rows:[...new Map([...retry.report.rows,...data.report.rows])]}:data.report;
      if(!data.partial)stop();
      receive({token,report:partial,partial:data.partial});
    }
    // Coalesce brief changes of selection before loading the exact kernel.
    const start=window.setTimeout(()=>{
      try{
        worker=new Worker(new URL('./algebraic.worker.ts',import.meta.url),{type:'module'});
        worker.onmessage=({data}:MessageEvent<AlgebraicReply>)=>finish(data);
        worker.onerror=()=>fail('无法完成代数诊断');
        deadline=window.setTimeout(()=>fail('超出诊断时间',true),deadlines[attempt]);
        worker.postMessage({inspectAlgebraic:true,revision,objectId,value,completed:retry?.report.completed} satisfies AlgebraicRequest);
      }catch{fail('无法启动代数诊断');}
    },220);
    return ()=>{window.clearTimeout(start);stop();};
  },[objectId,value,revision,open,busy,token,retry,attempt]);
  const active=!busy&&reply?.token===token?reply:undefined;
  return <PropDrawer name="detail:algebraic" title="代数诊断" className="algebraic-diagnostics">
    {open&&(!active?<span className="prop-note">{busy?'等待更新':'计算中'}</span>:<>
      {active.report.rows.map(([label,text])=><PropRow key={label} label={label}><MathText>{text}</MathText></PropRow>)}
      {active.partial&&<span className="prop-note">计算中</span>}
      {active.error&&<span className="prop-note">{active.error}</span>}
      {!!active.report.extract&&<button type="button" className="card-link" onClick={extract}>提取奇点</button>}
      {active.timeout&&attempt+1<deadlines.length&&<button type="button" className="card-link" onClick={()=>{
        receive({token,report:active.report,partial:true});
        resume({token,report:active.report,attempt:attempt+1});
      }}>继续计算</button>}
    </>)}
  </PropDrawer>;
}
