import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {BASIC_IMPORT} from '@projective3d/basic';
import type {SessionState} from '@projective3d/document';
import {loadGlobalDefaultStyles} from './defaultStyleStorage';
import {selectGgb} from './ggbSelection';
import type {CommandLine,Diagnostic} from './commandEditing';
import {ConstructionTimeout,requestConstruction} from './commandProgramClient';
import type {ExchangePreview} from './exchangePreview.worker';
import {Formula} from './Formula';
import {Icon} from './Icon';
import './exchange.css';

export type ExchangeSource={kind:'ggb';file:File}|{kind:'latex'};
export interface StagedGeogebra {
  base:Pick<SessionState,'definitions'|'imports'|'defaultStyles'|'frameId'>;
  reply:NonNullable<ExchangePreview['reply']>;
}
interface Props {
  input:ExchangeSource;
  state:SessionState;
  options:import('@projective3d/contracts').ViewOptions;
  execute(lines:readonly CommandLine[],signal:AbortSignal,mode:'latex'|StagedGeogebra):Promise<Diagnostic|undefined>;
  openGgb(reply:NonNullable<ExchangePreview['reply']>,name:string):void;
  download(name:string,source:string):void;
  close():void;
}

type GgbMode='merge'|'open'|'extract';
const modes=[['merge','并入当前绘图'],['open','作为新工程打开'],['extract','提取个人工具']] as const;

// Only these fixed categories and totals leave the dialog. Source names,
// expressions, file paths and the original diagnostic strings stay local.
function issueSummary(issues:ExchangePreview['issues']){
  const totals=new Map<string,number>();
  for(const {reason} of issues){
    const key=reason==='已忽略, 未执行'?'脚本未运行':
      /超时/.test(reason)?'处理超时':/上限|过多|超出|过长/.test(reason)?'超出限制':
      /损坏|无法读取|压缩/.test(reason)?'文件异常':/工具|宏/.test(reason)?'自定义工具':
      /循环/.test(reason)?'循环引用':/依赖|输入缺失|未找到/.test(reason)?'依赖缺失':
      /类型/.test(reason)?'类型不符':/不支持/.test(reason)?'暂不支持的构造':'其他转换问题';
    totals.set(key,(totals.get(key)??0)+1);
  }
  return ['GeoGebra 导入诊断',...Array.from(totals,([name,n])=>name+' '+n)].join('\n');
}

function GeogebraIssues({issues}:Pick<ExchangePreview,'issues'>){
  const [message,setMessage]=useState('');
  async function copy(){
    try{await navigator.clipboard.writeText(issueSummary(issues));setMessage('已复制');}
    catch{setMessage('复制失败');}
  }
  const groups=new Map<string,string[]>();
  let script=false;
  for(const {label,reason} of issues){
    if(label==='脚本或宏'&&reason==='已忽略, 未执行'){script=true;continue;}
    const labels=groups.get(reason);
    if(labels)labels.push(label);
    else groups.set(reason,[label]);
  }
  return <section className="exchange-issues ggb-issues" aria-label="未导入项">
    <button className="ggb-copy" aria-label="复制匿名诊断" onClick={copy}>
      <Icon name="copy" size={14}/><span role="status">{message||'复制匿名诊断'}</span>
    </button>
    {script&&<div>脚本未运行</div>}
    {groups.size>0&&<>
      <strong>将跳过以下内容</strong>
      <ul>{Array.from(groups,([reason,labels])=><li key={reason}>{reason} - {labels.join(', ')}</li>)}</ul>
    </>}
  </section>;
}

export function ExchangeDialog({input,state,options,execute,openGgb,download,close}:Props){
  const ref=useRef<HTMLDialogElement>(null);
  const pending=useRef<AbortController|null>(null);
  const [source,setSource]=useState('');
  const [preview,setPreview]=useState<ExchangePreview>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [baseOnly,setBaseOnly]=useState(false);
  const [timedOut,setTimedOut]=useState(false);
  const ggt=input.kind==='ggb'&&/\.ggt$/i.test(input.file.name);
  const [mode,setMode]=useState<GgbMode>(ggt?'extract':'merge');
  const extract=mode==='extract';
  const [selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
  const selection=useMemo(()=>{
    if(!preview?.reply||!selected.size)return;
    try{
      const reply=selectGgb(preview.reply,selected);
      return {reply,kept:new Set(reply.changes.map(d=>d.name))};
    }catch(e){return {error:e instanceof Error?e.message:'请选择要导入的对象'};}
  },[preview,selected]);
  const [base]=useState(()=>({definitions:state.definitions,imports:state.imports,
    defaultStyles:state.defaultStyles,frameId:state.frameId}));
  const [initial]=useState(()=>({names:base.definitions.map(d=>d.name),revision:state.snapshot.revision,
    frameId:base.frameId,...input.kind==='ggb'&&{imports:base.imports??[],defaultStyles:base.defaultStyles,
      precision:{precisionMode:options.precisionMode,allowNumericFallback:options.allowNumericFallback,requireDD:options.requireDD},
      textNames:state.pageTexts?.map(t=>t.name??'')}}));
  const latex=input.kind==='latex';
  const title=latex?'从 LaTeX 建图':ggt?'提取个人工具':'导入 GeoGebra';
  const frame=latex&&initial.frameId?state.definitions.find(d=>d.id===initial.frameId):undefined;
  const stale=state.snapshot.revision!==initial.revision||state.frameId!==initial.frameId||
    !latex&&(state.definitions!==base.definitions||state.imports!==base.imports||state.defaultStyles!==base.defaultStyles||
      mode==='merge'&&(initial.precision?.precisionMode!==options.precisionMode||
        initial.precision?.allowNumericFallback!==options.allowNumericFallback||initial.precision?.requireDD!==options.requireDD));
  const empty=latex&&!source.trim();
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>{pending.current?.abort();dialog.close();};
  },[]);
  useEffect(()=>{
    if(empty||stale)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      let worker:Worker|undefined;
      try{
        worker=new Worker(new URL('./exchangePreview.worker.ts',import.meta.url),{type:'module'});
        const context=mode==='merge'?initial:{names:[],textNames:[],revision:initial.revision,
          imports:[BASIC_IMPORT],defaultStyles:loadGlobalDefaultStyles()};
        const data=await requestConstruction<ExchangePreview>(worker,{...context,...input,source,baseOnly,extract},
          ()=>true,controller.signal);
        if(!controller.signal.aborted){
          setPreview(data);
          if(!latex)setSelected(new Set(data.items.map(item=>item.label)));
        }
      }catch(e){
        if(!controller.signal.aborted){
          setTimedOut(e instanceof ConstructionTimeout);
          setError(e instanceof Error?e.message:'无法预览');
        }
      }finally{worker?.terminate();}
    },latex?180:0);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[source,input,initial,empty,latex,stale,baseOnly,mode,extract]);

  function changeMode(next:GgbMode){
    if(next===mode||busy)return;
    setMode(next);
    setError('');
    setPreview(undefined);
    setTimedOut(false);
    setBaseOnly(false);
  }

  async function apply(){
    if(!preview||stale||state.pending||pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);
    setError('');
    try{
      let failure:Diagnostic|undefined;
      if(input.kind==='ggb'){
        if(extract){
          const bundle=preview.extraction?.bundle;
          if(!bundle)throw new Error('没有可提取的工具');
          download((input.file.name.replace(/\.gg[bt]$/i,'').trim()||'GeoGebra')+'.rgltools',bundle);
        }else{
          if(!selection?.reply)throw new Error('请选择要导入的对象');
          if(mode==='open')openGgb(selection.reply,input.file.name);
          else failure=await execute([],controller.signal,{base,reply:selection.reply});
        }
      }else{
        let offset=0;
        const lines=preview.items.map(({command:text},i)=>{
          const line={text,line:i+1,column:1,offset};
          offset+=text.length+1;
          return line;
        });
        failure=await execute(lines,controller.signal,'latex');
      }
      if(controller.signal.aborted)return;
      if(failure)setError((preview.items[failure.line-1]?.label??'导入')+' - '+failure.message);
      else close();
    }catch(e){
      if(!controller.signal.aborted)setError(e instanceof Error?e.message:'导入失败');
    }finally{
      pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  const skipped=!!preview?.issues.length;
  const blocked=extract?!preview?.extraction?.bundle:latex?!preview?.items.length:!selection?.reply;
  const action=extract?'下载工具包':skipped?'仅导入可用项':'确认导入';
  const failure=error||selection?.error;
  return <dialog ref={ref} className="exchange-dialog" aria-label={title}
    onCancel={e=>{e.preventDefault();close();}}>
    <header>
      <strong>{title}</strong>
      <button className="icon-button" aria-label="关闭" onClick={close}><Icon name="close"/></button>
    </header>
    <div className="exchange-body">
      {input.kind==='ggb'?<div className="exchange-file">{input.file.name}</div>:
        <label>LaTeX 方程
          <textarea autoFocus aria-label="LaTeX 方程" placeholder={'每行一个方程\nx^2+y^2+z^2=1\nx+y=z'}
            value={source} readOnly={busy} spellCheck={false}
            onChange={e=>{setSource(e.target.value);setPreview(undefined);setError('');}}/>
        </label>}
      {!latex&&!ggt&&<div role="group" aria-label="导入方式" className="ggb-mode">
        {modes.map(([id,name])=><button key={id} aria-pressed={mode===id} disabled={busy}
          onClick={()=>changeMode(id)}>{name}</button>)}
      </div>}
      {!extract&&<div className="exchange-frame">
        {frame?<>重心标架 <Formula>{frame.name}</Formula></>:'世界标架'}
        {latex&&<code>{frame?'h = x + y + z + w':'h = w'}</code>}
        {!!preview?.tools?.calls&&<span className="exchange-tools">调用 {preview.tools.used} 个自定义工具, 共 {preview.tools.calls} 次</span>}
      </div>}
      {!empty&&!preview&&!error&&!stale&&<div role="status">正在预览...</div>}
      {!latex&&preview&&(extract?!preview.extraction?.bundle:!preview.items.length)&&
        <div role="status">{extract?'没有可提取的工具':'没有可导入的构造'}</div>}
      {!latex&&skipped&&<GeogebraIssues issues={preview.issues}/>}
      {!!preview?.extraction?.tools.length&&<table className="exchange-items" aria-label="工具预览">
        <thead><tr><th>名称</th><th>输入</th><th>输出</th><th>命令</th></tr></thead>
        <tbody>{preview.extraction.tools.map(tool=><tr key={tool.alias}>
          <td>{tool.name}</td><td>{tool.inputs}</td><td>{tool.outputs}</td><td><code>{tool.alias}</code></td>
        </tr>)}</tbody>
      </table>}
      {!!preview?.items.length&&<table className="exchange-items" aria-label="导入预览">
        <thead><tr>
          {!latex&&<th className="ggb-select"><input type="checkbox" aria-label="全选导入项"
            ref={el=>{if(el)el.indeterminate=selected.size>0&&selected.size<preview.items.length;}}
            checked={selected.size===preview.items.length} disabled={busy}
            onChange={e=>setSelected(new Set(e.target.checked?preview.items.map(item=>item.label):[]))}/></th>}
          <th>名称</th><th>类型</th>{latex&&<th>变量</th>}<th>{latex?'齐次方程':'构造'}</th>
        </tr></thead>
        <tbody>{preview.items.map(item=><tr key={item.label}>
          {!latex&&<td className="ggb-select"><input type="checkbox" aria-label={'导入 '+item.label}
            checked={selected.has(item.label)} disabled={busy} onChange={e=>{
              const next=new Set(selected);
              if(e.target.checked)next.add(item.label);else next.delete(item.label);
              setSelected(next);
            }}/></td>}
          <td>{'originalLabel' in item&&item.originalLabel&&item.originalLabel!==item.label&&
            <span>{item.originalLabel} → </span>}<Formula>{item.label}</Formula>
            {!selected.has(item.label)&&selection?.kept?.has(item.label)&&<span className="ggb-required">随所选项导入</span>}</td>
          <td>{item.kind}</td>
          {'variables' in item&&<td><code>{item.variables.join(', ')}</code></td>}
          <td><code>{'homogeneous' in item?item.homogeneous:item.command}</code></td>
        </tr>)}</tbody>
      </table>}
      {latex&&skipped&&<section className="exchange-issues" aria-label="未导入项">
        <strong>将跳过以下内容</strong>
        <ul>{preview.issues.map(({label,reason},i)=><li key={i}>{label} - {reason}</li>)}</ul>
      </section>}
    </div>
    {(stale||failure)&&<div className="exchange-error" role="alert">{stale?'绘图已更改, 请重新打开导入窗口':failure}</div>}
    <footer>
      {!latex&&!extract&&!baseOnly&&!stale&&(timedOut||preview?.timedOut)&&<button className="exchange-retry" onClick={()=>{
        setError('');
        setPreview(undefined);
        setBaseOnly(true);
      }}>仅预览独立对象, 棱锥与多边形</button>}
      <button onClick={close}>取消</button>
      <button className="apply-button exchange-apply" disabled={busy||stale||state.pending||blocked}
        onClick={apply}>{busy?'正在构造...':action}</button>
    </footer>
  </dialog>;
}
