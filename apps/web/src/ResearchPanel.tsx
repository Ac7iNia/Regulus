import {useEffect,useMemo,useRef,useState} from 'react';
import type {SessionState} from '@projective3d/document';
import type {StudyMode,StudyReport} from '@projective3d/library';
import {families} from '@projective3d/basic/tetrahedron';
import {applySnapshot,canSnapshot,snapshot,type SnapshotUse} from './studySnapshot';
import {canModel,constructionClaim,constructionLocus,movingConstructions} from './studyConstruction';
import {Formula} from './Formula';
import {StudyEntries} from './StudyEntryMenu';
import {runStudyTask,type StudyTask} from './studyTask';
import {editStudy,examples,relatedStudy,solverInput,metricInstances,pinStudy,type MetricRequest,type ResearchInput} from './studyEntries';
function preset(mode:StudyMode):ResearchInput{
  const [,variables,source,target]=examples[mode];
  return {mode,variables,source,target,count:1};
}
export function ResearchPanel({state,execute,initial,disabled,openMetric}:{
  state:SessionState;execute:(source:string)=>boolean;initial?:ResearchInput;disabled:boolean;openMetric:(input:MetricRequest)=>void;
}){
  const [query,setQuery]=useState<ResearchInput>(initial??preset('solve'));
  const drafts=useRef(new Map<StudyMode,ResearchInput>());
  const [previous,remember]=useState<ResearchInput>(),[editor,resetEditor]=useState(0);
  type Use=SnapshotUse|'claim'|'track';
  const [use,setUse]=useState<Use>('replace'),[ranges,includeRanges]=useState(false);
  const [report,setReport]=useState<StudyReport>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const active=useRef<StudyTask|null>(null);
  const [pinned,setPinned]=useState<ResearchInput>();
  const output=useRef<HTMLDivElement>(null);
  const method=useRef<HTMLSelectElement>(null);
  function cancel(){
    active.current?.terminate();active.current=null;setBusy(false);
  }
  function change(next:ResearchInput){
    cancel();setError('');setReport(undefined);setQuery(next);
  }
  function switchMethod(next:StudyMode){
    drafts.current.set(query.mode,query);
    setUse('replace');resetEditor(n=>n+1);
    change(drafts.current.get(next)??preset(next));
  }
  useEffect(()=>{
    if(!initial||initial===query)return;
    remember(query);setUse('replace');resetEditor(n=>n+1);change(initial);
  },[initial]);
  useEffect(()=>()=>active.current?.terminate(),[]);
  useEffect(()=>{if(report||error)output.current?.scrollIntoView({block:'nearest'});},[report,error]);
  const {mode}=query;
  const proposition=['verify','conditions','search'].includes(mode);
  const projection=mode==='locus'||mode==='envelope';
  const related=report?relatedStudy(query):undefined;
  const replay=report&&pinned!==query&&(mode!=='real'||!report.samples)?pinStudy(query,report):undefined;
  const ordered=/[<>≤≥]/.test(query.source)||/[<>≤≥≠]|!=/.test(query.target??'');
  const real=ordered||query.domain==='real';
  const count=['eliminate','locus','extension'].includes(mode)||mode==='conditions'&&!real;
  function run(request:ResearchInput,lock=false){
    cancel();setError('');setReport(undefined);
    const next={...request,seed:request.seed??1};
    setPinned(lock?next:undefined);
    setQuery(next);
    setBusy(true);
    runStudyTask(active,solverInput(next),result=>{setReport(result);setBusy(false);},message=>{
      setError(message);setBusy(false);
    });
  }
  function load(id:string){
    const result=state.results.get(id);
    if(result?.status!=='valid')return;
    try{
      if(purpose==='claim'||purpose==='track'){
        const index=new Map(state.definitions.map(d=>[d.id,d]));
        const next=purpose==='claim'?constructionClaim(index.get(id)!,index):
          constructionLocus(index.get(id)!,index,key=>{
            const value=state.results.get(key);
            if(value?.status!=='valid')throw new Error('构造输入已失效');
            return value.value;
          });
        remember(query);resetEditor(n=>n+1);setUse('replace');change(next);return;
      }
      const names=new Map(state.definitions.map(d=>[d.id,d.name]));
      change(applySnapshot(query,snapshot(result.value,names,ranges),purpose,names.get(id)));
    }catch(e){cancel();setReport(undefined);setError((e as Error).message);}
  }
  const available=['extension','relations','resultant'].includes(mode)?[]:state.definitions.filter(d=>{
    const result=state.results.get(d.id);
    return result?.status==='valid'&&canSnapshot(result.value);
  });
  const moving=useMemo(()=>new Set(movingConstructions(state.definitions)),[state.definitions]);
  const tracks=[...moving].filter(d=>state.results.get(d.id)?.status==='valid');
  const claims=state.definitions.filter(d=>canModel(d)&&!moving.has(d)&&state.results.get(d.id)?.status==='valid');
  const purpose=use==='target'&&!['verify','conditions'].includes(mode)||use==='probe'&&!projection||
    use==='claim'&&!claims.length||use==='track'&&!tracks.length?'replace':use;
  const objects=purpose==='track'?tracks:purpose==='claim'?claims:purpose==='probe'?available.filter(d=>d.kind==='point'):available;
  const picker=purpose==='track'?'选择动点构造':purpose==='claim'?'选择上游构造':'读取对象快照';
  const hasMaps=objects.some(d=>{
    const result=state.results.get(d.id);
    return result?.status==='valid'&&(result.value.parameterMap||result.value.surfaceSection);
  });
  return <div className="study">
    <StudyEntries key={editor} data={{kind:'research',input:{seed:1,...query}}} restore={entry=>{
      if(entry.kind==='research'){remember(query);setUse('replace');run({seed:1,...entry.input});}
    }}/>
    {previous&&<button onClick={()=>{change(previous);remember(undefined);resetEditor(n=>n+1);}}>恢复上次输入</button>}
    {query.metric&&<button onClick={()=>openMetric(query.metric!)}>查看{families[query.metric.family][0]}的原始输入</button>}
    {query.geometry&&<details className="study-evidence" open>
      <summary>构造说明 | {query.geometry.title}</summary>
      {query.geometry.assumptions.map((s,i)=><div key={i} className="study-line">{s}</div>)}
      <div className="study-steps">{query.geometry.steps.map((s,i)=>
        <div key={i} className="study-line"><Formula>{s}</Formula></div>)}</div>
    </details>}
    {query.origins?.length?<details className="study-evidence">
      <summary>快照来源</summary>
      {query.origins.map((note,i)=><div key={i} className="study-line">
        {note.part==='source'?'条件 '+note.first+(note.last!==note.first?'–'+note.last:''):note.part==='target'?'待证关系':'候选点'}
        {' 来自 '}{note.label}{', 变量为 '}<Formula>{note.variables.join(', ')}</Formula>
      </div>)}
    </details>:null}
    <div className="study-row">
      <select ref={method} value={mode} aria-label="研究方法" onChange={e=>switchMethod(e.target.value as StudyMode)}>
        {Object.entries(examples).map(([key,[name]])=><option key={key} value={key}>{name}</option>)}
      </select>
    </div>
    {(available.length>0||claims.length>0||tracks.length>0)&&<div className="study-row">
      <select aria-label="快照用途" value={purpose} onChange={e=>setUse(e.target.value as Use)}>
        <option value="replace">替换条件</option><option value="append">追加条件</option>
        {claims.length>0&&<option value="claim">构造命题</option>}
        {tracks.length>0&&<option value="track">构造轨迹</option>}
        {['verify','conditions'].includes(mode)&&<option value="target">待证关系</option>}
        {projection&&<option value="probe">候选点</option>}
      </select>
      <select disabled={disabled||state.pending||!objects.length} value="" aria-label={picker} onChange={e=>load(e.target.value)}>
        <option value="" disabled>{picker}</option>
        {objects.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
    </div>}
    {hasMaps&&<label className="study-domain"><input type="checkbox" checked={ranges}
      onChange={e=>includeRanges(e.target.checked)}/>读取参数式时加入显示区间</label>}
    <div className="study-row">
      <label style={{flex:1}}>变量顺序{['resultant','envelope'].includes(mode)?' (首项为参数)':
        mode==='conditions'&&real?' (末项为参数)':''}
        <input aria-label="变量顺序" value={query.variables} onChange={e=>change(editStudy(query,'variables',e.target.value))}/>
      </label>
      {count&&<label style={{width:105}}>{mode==='extension'?'实根序号':'消去前几项'}
        <input type="number" min="1" value={query.count??1} onChange={e=>change({...query,count:Number(e.target.value)})}/>
      </label>}
    </div>
    <label>{mode==='relations'?'有理数样本, 每行一组':mode==='extension'?'逐行输入定义多项式, 分子, 分母':
      mode==='real'||proposition||projection?'有理式条件, 每行一个 (=, !=, <, <=, >, >=)':
        mode==='resultant'?'两个多项式, 每行一个':'多项式条件, 每行一个 (= 或 !=)'}
      <textarea aria-label="研究输入" spellCheck={false} rows={Math.min(7,Math.max(3,query.source.split('\n').length))}
        value={query.source} onChange={e=>change(editStudy(query,'source',e.target.value))}/>
    </label>
    {['verify','conditions'].includes(mode)&&<label>待证关系
      <input aria-label="待证关系" value={query.target??''} onChange={e=>change(editStudy(query,'target',e.target.value))}/></label>}
    {projection&&<label>核验候选点 (可选)
      <input aria-label="核验候选点" placeholder={query.variables.trim().split(/[,\s]+/).slice(mode==='locus'?query.count??1:1).join(', ')}
        value={query.probe??''} onChange={e=>change(editStudy(query,'probe',e.target.value))}/></label>}
    {proposition&&<label className="study-domain">
      <input type="checkbox" checked={real} disabled={ordered}
        onChange={e=>change({...query,domain:e.target.checked?'real':undefined})}/>仅检查实数
    </label>}
    <div className="study-row study-run">
      <button className="study-primary" onClick={busy?cancel:()=>run(query)}>{busy?'停止计算':mode==='search'?'搜索实例':'计算'}</button>
      {mode==='search'&&!real&&!busy&&report&&<button onClick={()=>run({...query,seed:Math.floor(Math.random()*2**32)})}>换一组</button>}
    </div>
    <div ref={output} className="study-report" aria-live="polite">
      {error&&<div role="alert">{error}</div>}
      {report&&<>
        <strong>{report.summary}</strong>
        {report.lines.map((line,i)=><div className="study-line" key={i}><Formula>{line}</Formula></div>)}
        {query.metric?.pencil&&<MetricInstances query={query} report={report} open={openMetric}/>}
        {report.points?.map(({kind,xyz},i)=>{
          const tuple='('+xyz.join(',')+')';
          return <div className="study-row study-point" key={i}>
            <button disabled={disabled||state.pending} onClick={()=>execute(tuple)}>
              {kind==='counter'?'创建反例点':kind==='example'?'创建实例点':'创建解点'}
            </button>
            <div className="study-line">世界 <Formula>{tuple}</Formula></div>
          </div>;
        })}
        {report.evidence?.map((entry,i)=><StudyEvidence key={i} entry={entry}/>)}
        {replay&&<button onClick={()=>{
          remember(query);setUse('replace');resetEditor(n=>n+1);run(replay,true);
        }}>{report.witness?.kind==='counter'?'锁定反例复核':'锁定实例复核'}</button>}
        {report.plot&&<button disabled={disabled} onClick={()=>execute(report.plot!)}>{projection?'绘制消元候选':'绘制结果'}</button>}
        {related&&<button onClick={()=>{
          remember(query);setUse('replace');resetEditor(n=>n+1);change(related.input);
          method.current?.scrollIntoView({block:'nearest'});
        }}>{related.label}</button>}
      </>}
    </div>
  </div>;
}

export function MetricInstances({query,report,open}:{
  query:ResearchInput;report:StudyReport;open:(input:MetricRequest)=>void
}){
  const examples=useMemo(()=>metricInstances(query,report),[query,report]);
  if(!examples.length)return null;
  return <details open className="study-evidence">
    <summary>四面体实例 | {families[query.metric!.family][0]}</summary>
    {examples.map((item,i)=><div key={i} className="study-row study-point">
      {'input' in item&&<button onClick={()=>open(item.input)}>采用 t = {item.input.pencil!.parameter}</button>}
      <div className="study-line">
        {item.side&&(item.side==='left'?'左端点 ':'右端点 ')}
        {item.range&&(!item.side||'reason' in item)&&<Formula>{item.range}</Formula>}
        {'reason' in item?' '+item.reason:<>
          {item.position&&<div>{item.position}</div>}
          <Formula>{' V² = '+item.volumeSquare}</Formula>
        </>}
      </div>
    </div>)}
  </details>;
}

export function StudyEvidence({entry}:{entry:NonNullable<StudyReport['evidence']>[number]}){
  const [expanded,setExpanded]=useState(false);
  const {title,lines,table}=entry;
  return <details className="study-evidence" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{title}</summary>
    {expanded&&<>
      {lines.map((line,j)=><div className="study-line" key={j}><Formula>{line}</Formula></div>)}
      {table&&<div className="study-table"><table aria-label={title}>
        <thead><tr>{table.headers.map((s,i)=><th key={i}><Formula>{s}</Formula></th>)}</tr></thead>
        <tbody>{table.rows.map((row,i)=><tr key={i}>
          {row.map((s,j)=><td key={j}><Formula>{s}</Formula></td>)}
        </tr>)}</tbody>
      </table></div>}
    </>}
  </details>;
}
