import {useLayoutEffect,useRef,useState} from 'react';
import type {SessionState} from '@projective3d/document';
import type {GeometryValue} from '@projective3d/contracts';
import {readMetricMatrix,tetraMetric} from '@projective3d/basic/tetrahedron';
import type {MetricRequest} from './studyEntries';
import {runStudyTask,type StudyTask} from './studyTask';

export function TetraMetricReader({state,input,accept,disabled}:{
  state:SessionState;input:MetricRequest;accept:(value:MetricRequest)=>void;disabled:boolean
}){
  const [ids,setIds]=useState(['','','','']),[whole,setWhole]=useState(''),[error,fail]=useState('');
  const [busy,setBusy]=useState(false),active=useRef<StudyTask|null>(null);
  const pointChoices=state.definitions.filter(d=>d.kind==='point');
  const choices=state.definitions.filter(d=>d.kind==='tetrahedron'||d.kind==='matrix');
  const [byPoints,setByPoints]=useState(pointChoices.length>=4);
  const points=byPoints&&pointChoices.length>=4||!choices.length;
  const chosen=choices.find(c=>c.id===whole)?.id??choices.find(c=>c.id===state.frameId)?.id??choices[0]?.id;
  const selected=ids.map(id=>pointChoices.some(d=>d.id===id)?id:'');
  function cancel(){
    active.current?.terminate();active.current=null;setBusy(false);
  }
  // Changing the drawing or editing the research input invalidates a
  // pending measurement, even if the names stay unchanged.
  useLayoutEffect(()=>{
    cancel();fail('');
    return ()=>{active.current?.terminate();active.current=null;};
  },[state.snapshot.revision,state.pending,input.values,input.family,input.mode,input.source,input.pencil,ids,chosen,points]);
  if(pointChoices.length<4&&!choices.length)return null;
  function exact(id:string):GeometryValue{
    const result=state.results.get(id);
    if(result?.status!=='valid'||result.value.approximate)throw new Error('选择的对象没有可用精确值');
    return result.value;
  }
  function read(){
    fail('');
    try{
      const keys=points?selected:[chosen];
      if(!keys.every(Boolean)||new Set(keys).size!==keys.length)throw new Error('请依次选择四个不同的顶点');
      const origin=keys.map(k=>state.definitions.find(d=>d.id===k)?.name).join(', ');
      function finish(values:string[]){
        const metric=tetraMetric(values,'gram');
        accept({...input,origin,mode:'gram',values,pencil:undefined,family:metric.matches[input.family]?input.family:'general'});
      }
      const value=exact(keys[0]);
      if(!points&&value.matrix){finish(readMetricMatrix(value.matrix));return;}
      if(!points&&value.kind!=='tetrahedron')throw new Error('需要精确的实对称矩阵');
      const vertices=points?keys.map(k=>exact(k).coordinates).filter(v=>v!==undefined):value.points;
      if(vertices.length!==4)throw new Error('顶点数据不完整');
      setBusy(true);
      runStudyTask(active,{mode:'measure',points:vertices},values=>{setBusy(false);finish(values);},message=>{
        setBusy(false);fail(message);
      });
    }catch(e){cancel();fail((e as Error).message);}
  }
  return <details className="study-reader">
    <summary>读取绘图度量</summary>
    {choices.length>0&&pointChoices.length>=4&&<select aria-label="度量来源" value={points?'points':'whole'}
      onChange={e=>setByPoints(e.target.value==='points')}>
      <option value="points">有序四点</option><option value="whole">四面体或矩阵</option>
    </select>}
    {points?<div className="metric-pickers">{selected.map((id,i)=><label key={i}>{'ABCD'[i]}
      <select value={id} onChange={e=>setIds(ids.map((v,j)=>i===j?e.target.value:v))}>
        <option value="">选点</option>
        {pointChoices.map(p=><option key={p.id} value={p.id} disabled={ids.includes(p.id)&&p.id!==id}>{p.name}</option>)}
      </select>
    </label>)}</div>:<select value={chosen} aria-label="四面体或矩阵" onChange={e=>setWhole(e.target.value)}>
      {choices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
    </select>}
    <button disabled={disabled||state.pending} onClick={busy?cancel:read}>{busy?'停止读取':'读入度量快照'}</button>
    {error&&<div role="alert">{error}</div>}
  </details>;
}
