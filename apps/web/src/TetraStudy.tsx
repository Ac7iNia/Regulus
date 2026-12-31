import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {runStudyTask,type StudyTask} from './studyTask';
import type {StudyRequest} from '@projective3d/library';
import type {SessionState} from '@projective3d/document';
import {TetraMetricReader} from './TetraMetricReader';
import {TetraPencil} from './TetraPencil';
import type {studyMetric} from '@projective3d/basic/tetrahedron';
import {familyRelations,randomMetric,centerCatalog,families,tetraMetric,metricCenters,type Family,type MetricInput} from '@projective3d/basic/tetrahedron';
import {Formula} from './Formula';
import {StudyEntries} from './StudyEntryMenu';
import type {MetricRequest,ResearchInput} from './studyEntries';

export type Instantiate=(metric:{family:Family;rows:string[][]})=>void;
export function GramTable({rows}:{rows:string[][]}){
  return <div className="matrix-result"><table className="gram-table" aria-label="度量矩阵"><tbody>{rows.map((row,i)=>
    <tr key={i}>{row.map((c,j)=><td key={j}><Formula>{c}</Formula></td>)}</tr>)}</tbody></table></div>;
}
export function TetraStudy({create,frame,execute,disabled,open,initial,state}:{
  open:(request:ResearchInput)=>void;create:Instantiate;frame?:string;execute:(s:string)=>boolean;disabled:boolean;initial?:MetricRequest;state?:SessionState
}){
  const [family,setFamily]=useState<Family>('regular'),[mode,setMode]=useState<MetricInput>('square');
  const [values,edit]=useState<string[]>(families.regular[1].split(' '));
  const [preset,setPreset]=useState(true);
  const [source,setSource]=useState('CD'),[revision,reopen]=useState(0);
  const [previous,remember]=useState<MetricRequest>(),[editor,reset]=useState(0);
  const [origin,setOrigin]=useState<string>();
  const [pencil,setPencil]=useState<MetricRequest['pencil']>();
  const input={family,mode,values,source,origin,pencil};
  function restore(next:MetricRequest){
    setPreset(false);
    setFamily(next.family);setMode(next.mode);edit(next.values);setSource(next.source);setOrigin(next.origin);
    setPencil(next.pencil);reopen(n=>n+1);
  }
  function example(key:Family,random=false){
    if(!preset||random)remember(input);
    setOrigin(undefined);setPreset(!random);
    setMode('square');edit(random?randomMetric(key):families[key][1].split(' '));
  }
  useLayoutEffect(()=>{
    if(initial){remember(input);reset(n=>n+1);restore(initial);}
  },[initial]);
  function transfer(query:ResearchInput){open({...query,metric:input});}
  const labels=mode==='gram'?['g11','g22','g33','g12','g13','g23']:['AB','AC','AD','BC','BD','CD'].map(x=>x+(mode==='square'?'²':''));
  const {error,model}=useMemo(()=>{
    try{return {model:tetraMetric(values,mode,family)};}
    catch(e){return {error:(e as Error).message};}
  },[values,mode,family]);
  const centers=useMemo(()=>model&&metricCenters(model),[model]);
  return <div className="study">
    <StudyEntries key={'entries-'+editor} data={{kind:'metric',input}} restore={entry=>{
      if(entry.kind!=='metric')return;
      remember(input);restore(entry.input);
    }}/>
    {previous&&<button onClick={()=>{restore(previous);remember(undefined);reset(n=>n+1);}}>恢复上次输入</button>}
    {state&&<TetraMetricReader state={state} input={input} disabled={disabled} accept={next=>{
      remember(input);reset(n=>n+1);restore(next);
    }}/>}
    {origin&&<div className="study-line">度量数据来自 {origin}</div>}
    <div className="study-row">
      <select aria-label="四面体类型" value={family} onChange={e=>{
        const key=e.target.value as Family;setFamily(key);
        if(preset&&!pencil)example(key);
        else setPreset(false);
      }}>{Object.entries(families).map(([k,[v]])=><option key={k} value={k}>{v}</option>)}</select>
      <select aria-label="度量输入" value={mode} onChange={e=>{
        const next=e.target.value as MetricInput;
        if(model&&next!=='length')edit(next==='gram'?model.gram:model.edges);
        else if(model)edit(model.edges.map(x=>'sqrt('+x+')'));
        setPreset(false);setMode(next);
      }}><option value="square">棱长平方</option><option value="length">棱长</option><option value="gram">度量矩阵</option></select>
    </div>
    <Formula>{families[family][2]}</Formula>
    <div className="study-row">
      <button onClick={()=>example(family,true)}>随机实例</button>
      {!model&&<button onClick={()=>example(family)}>采用类型示例</button>}
      <button onClick={()=>transfer(familyRelations(family))}>验证符号关系</button>
    </div>
    <MetricReduction key={'reduction-'+revision} restore={revision>0} family={family} source={source} edit={setSource}
      values={values} mode={mode} valid={!!model} open={transfer}/>
    <div className="metric-inputs">{values.map((v,i)=><label key={i}>{labels[i]}<input value={v}
      onChange={e=>{setPreset(false);setOrigin(undefined);edit(values.map((x,j)=>i===j?e.target.value:x));}}/></label>)}</div>
    {error&&<div role="alert">{error}</div>}
    <TetraPencil family={family} edges={model?.edges} pencil={pencil} edit={setPencil} open={transfer}
      apply={edges=>{remember(input);setPreset(false);setOrigin(undefined);setMode('square');edit(edges);}}/>
    {model&&<>
      <strong>G (AB, AC, AD)</strong>
      <GramTable rows={model.matrix}/>
      <details><summary>正定性与类型</summary>
        <div className="study-line">顺序主子式 <Formula>{'('+model.leadingMinors.join(', ')+')'}</Formula></div>
        <div>{(Object.keys(families) as Family[]).filter(k=>model.matches[k]).map(k=>families[k][0]).join(', ')}</div>
      </details>
      <Formula>{'V² = '+model.volumeSquare+(model.kSquare?' , k² = '+model.kSquare:'')}</Formula>
      <details><summary>棱长平方与面积平方</summary>
        <Formula>{'('+model.edges.join(', ')+')'}</Formula>
        <Formula>{'(S_A², S_B², S_C², S_D²) = ('+model.areaSquares.join(', ')+')'}</Formula>
      </details>
      {centers&&<details><summary>外心与 Monge 点的重心坐标</summary>
        <div className="study-line">外心位于{centers.O.position}, 重心坐标为 <Formula>{'('+centers.O.weights.join(', ')+')'}</Formula>.</div>
        <div className="study-line">Monge 点位于{centers.M.position}, 重心坐标为 <Formula>{'('+centers.M.weights.join(', ')+')'}</Formula>.</div>
        <div className="study-line">外接半径平方 <Formula>{'R² = '+centers.radiusSquared}</Formula></div>
      </details>}
      <button className="study-primary" disabled={disabled} onClick={()=>create({family,rows:model.matrix})}>创建四面体并设为标架</button>
    </>}
    <strong>特征点{frame&&' | '+frame}</strong>
    {centerCatalog.map(([name,cmd,formula])=><div key={cmd} className="center-row">
      <button disabled={disabled||!frame} onClick={()=>execute(cmd+'('+frame+')')}>{name}</button><Formula>{formula}</Formula></div>)}
  </div>;
}

function MetricReduction({family,source,edit,restore,values,mode,valid,open}:{
  family:Family;source:string;edit:(v:string)=>void;restore:boolean;values:string[];mode:MetricInput;valid:boolean;open:(p:StudyRequest)=>void
}){
  const [submitted,submit]=useState<{source:string}|null>(restore&&source.trim()?{source}:null);
  const [report,show]=useState<ReturnType<typeof studyMetric>>(),[error,fail]=useState('');
  const active=useRef<StudyTask|null>(null);
  function clear(){
    active.current?.terminate();active.current=null;fail('');show(undefined);
  }
  useLayoutEffect(()=>{
    clear();
    if(!submitted)return;
    const timer=window.setTimeout(()=>{
      runStudyTask(active,{mode:'metric',family,source:submitted.source,values,metricInput:mode},show,fail);
    },120);
    return ()=>{window.clearTimeout(timer);active.current?.terminate();active.current=null;};
  },[family,submitted,values,mode]);
  const busy=!!submitted&&!error&&!report;
  return <details open={restore||undefined}><summary>按类型化简</summary>
    <form className="study-row" onSubmit={e=>{e.preventDefault();submit(busy?null:{source});}}>
      <input aria-label="四面体度量表达式" value={source} placeholder="AB*CD, S_A^2, V^2"
        onChange={e=>{clear();submit(null);edit(e.target.value);}}/>
      <button disabled={!source.trim()}>{busy?'停止':'化简'}</button>
    </form>
    <div className="study-report" aria-live="polite">
      {error&&<div role="alert">{error}</div>}
      {report&&<>
        <div className="study-line"><Formula>{source+' = '+report.text}</Formula></div>
        {report.conditions.length>0&&<div className="study-line">条件 <Formula>{report.conditions.join(', ')}</Formula></div>}
        <div>量纲 <Formula>{report.dimension===0?'1':report.dimension===1?'L':'L^'+report.dimension}</Formula></div>
        {valid&&report.instance!==undefined&&<div className="study-line">当前实例 <Formula>{report.instance}</Formula></div>}
        {valid&&report.instanceError&&<div role="alert">{report.instanceError}</div>}
        {report.transferError&&<div role="alert">{report.transferError}</div>}
        {report.formal&&<div className="study-row">
          <button onClick={()=>open(report.formal!)}>研究类型恒等式</button>
          {report.example&&<button onClick={()=>open(report.example!)}>研究当前实例</button>}
        </div>}
      </>}
    </div>
  </details>;
}
