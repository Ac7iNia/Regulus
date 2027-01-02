import {useEffect,useMemo,useState} from 'react';
import type {ConstructionDefinition,GeometryValue} from '@projective3d/contracts';
import {usePropertyOpen} from './PropertyBookmarks';
import {MathText} from './Formula';
import {Icon} from './Icon';
import {PropDrawer,PropRow} from './PropertyPrimitives';
import type {AlgebraicReport,AlgebraicRequest,AlgebraicReply} from './algebraic.worker';

export type AlgebraicAction=NonNullable<AlgebraicReport['actions']>[number];
export type AlgebraicExtract=(action:AlgebraicAction,chosen?:readonly number[])=>void;

type Snapshot={token:object;report:AlgebraicReport};
type Reply=Snapshot&{partial?:boolean;error?:string;timeout?:boolean};
const deadlines=[4000,16000,64000];

export function supportsAlgebraicDiagnostics(kind:ConstructionDefinition['kind'],value:GeometryValue):boolean{
  if(value.approximate||value.precision&&value.precision.tier!=='exact')return false;
  if(kind==='tetrahedron'||kind==='quadric'||kind==='sphere'||kind==='circle')return true;
  if(kind==='surface')return !value.parameterMap&&
    (value.equations?.length===1&&value.equations[0].degree>1||!!value.isogonalSurface||!!value.quartic);
  if(kind==='curve')return !!(value.cubic||value.ellipticQuartic||value.conic||value.triangleCubic?.polynomial||
    value.equations?.length===2||value.isogonalCurve||value.septic||value.curveImage||
    value.parameterMap?.variables.length===1);
  return false;
}

export function mergeAlgebraicReport(previous:AlgebraicReport|undefined,next:AlgebraicReport):AlgebraicReport{
  if(!previous)return next;
  const actions=[...new Map([...(previous.actions??[]),...(next.actions??[])].map(a=>[a.row+':'+a.tool,a])).values()];
  return {
    ...previous,
    ...next,
    title:next.affine?.label??previous.affine?.label??next.title??previous.title,
    directions:next.directions??previous.directions,
    affine:next.affine??previous.affine,
    topology:next.topology??previous.topology,
    extract:next.extract??previous.extract,
    ...(actions.length?{actions}:{}),
    rows:[...new Map([...previous.rows,...next.rows])]
  };
}

export function resolveRowActions(report:AlgebraicReport,kind:GeometryValue['kind']):Map<string,AlgebraicAction>{
  const map=new Map<string,AlgebraicAction>();
  for(const action of report.actions??[])map.set(action.row,action);
  if(report.extract&&!map.has('孤立奇点')){
    const tag=kind==='sphere'?'Sphere':kind==='quadric'?'Quadric':'';
    map.set('孤立奇点',{row:'孤立奇点',tool:'SingularPoints'+tag});
  }
  return map;
}

export function useAlgebraicDiagnostics({objectId,value,revision,paused,enabled,eager}:{
  objectId?:string;value?:GeometryValue;revision:number;paused:boolean;enabled:boolean;eager:boolean;
}){
  const open=usePropertyOpen('detail:algebraic');
  // A revision alone does not identify a particular selected value.
  // A small token keeps stale replies out without retaining the geometry.
  const token=useMemo(()=>({}),[objectId,value,revision]);
  const [reply,receive]=useState<Reply>();
  const [request,resume]=useState<Snapshot&{attempt:number}>();
  const retry=request?.token===token?request:undefined;
  const attempt=retry?.attempt??0;
  const [sliding,setSliding]=useState(false);
  const needed=enabled&&(open||eager);
  // A stationary pointer can outlast idle mesh refinement. The slider
  // gesture, including a Shift drag, still owns the current revision.
  useEffect(()=>{
    if(!needed)return;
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
  },[needed]);
  const busy=paused||sliding;
  useEffect(()=>{
    if(!needed||busy||!objectId||!value)return;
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
      partial=mergeAlgebraicReport(retry?.report,data.report);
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
  },[objectId,value,revision,needed,busy,token,retry,attempt]);
  const active=!busy&&reply?.token===token?reply:undefined;
  const canContinue=!!(active?.timeout&&attempt+1<deadlines.length);
  function continueCalculation(){
    if(!active||!canContinue)return;
    receive({token,report:active.report,partial:true});
    resume({token,report:active.report,attempt:attempt+1});
  }
  return {open,busy,active,canContinue,continueCalculation};
}

export function AlgebraicDiagnosticsView({valueKind,open,busy,active,canContinue,onContinue,onExtract,hiddenRows}:{
  valueKind:GeometryValue['kind'];
  open:boolean;
  busy:boolean;
  active?:Reply;
  canContinue:boolean;
  onContinue():void;
  onExtract:AlgebraicExtract;
  hiddenRows?:readonly string[];
}){
  const actions=active?resolveRowActions(active.report,valueKind):undefined;
  const rows=active?active.report.rows.filter(([label])=>!hiddenRows?.includes(label)):[];
  return <PropDrawer name="detail:algebraic" title="代数诊断" className="algebraic-diagnostics">
    {open&&(!active?<span className="prop-note">{busy?'等待更新':'计算中'}</span>:<>
      {rows.map(([label,text])=>{
        const action=actions?.get(label);
        return <PropRow key={label} label={label} title={label} className={action?'has-action':undefined}>
          <span className="algebraic-value-text"><MathText>{text}</MathText></span>
          {action&&<button type="button" className="inline-extract" disabled={busy}
            aria-label={'提取'+label} title={'提取'+label}
            onClick={()=>onExtract(action)}>
            <Icon name="outputs" size={14}/>
          </button>}
        </PropRow>;
      })}
      {active.partial&&<span className="prop-note">计算中</span>}
      {active.error&&<span className="prop-note">{active.error}</span>}
      {canContinue&&<button type="button" className="card-link" onClick={onContinue}>继续计算</button>}
    </>)}
  </PropDrawer>;
}

type Props={objectId:string;value:GeometryValue;revision:number;paused:boolean;extract:AlgebraicExtract};
export function AlgebraicDiagnostics({objectId,value,revision,paused,extract}:Props){
  const state=useAlgebraicDiagnostics({objectId,value,revision,paused,enabled:true,eager:false});
  return <AlgebraicDiagnosticsView valueKind={value.kind} open={state.open} busy={state.busy}
    active={state.active} canContinue={state.canContinue} onContinue={state.continueCalculation} onExtract={extract}/>;
}
