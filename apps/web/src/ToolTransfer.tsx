import {useEffect,useRef,useState} from 'react';
import type {LibraryImport} from '@projective3d/contracts';
import {drawingDependencies,encodeToolBundle,maxBundleBytes,type SessionState} from '@projective3d/document';
import {previewInstallation,type Catalog,type InstallPlan} from './personalTools';
import {Icon} from './Icon';

export type Transfer={mode:'share'}|{mode:'install';wanted?:LibraryImport};
type Props={
  request:Transfer;
  state:SessionState;
  catalog:Catalog;
  close:()=>void;
  save:(source:string)=>void;
  install:(plan:InstallPlan)=>void;
};

function PackageRow({library,detail,status,missing=false}:{library:LibraryImport;detail?:string;status:string;missing?:boolean}){
  return <li>
    <div><strong>{library.alias}</strong> <span>{library.version}</span>
      <div><code title={library.package}>{library.package.slice(-10)}</code>{detail&&' | '+detail}</div>
    </div>
    <b className={missing?'missing':''}>{status}</b>
  </li>;
}

function DrawingTools({state,catalog,save}:Pick<Props,'catalog'|'state'|'save'>){
  const entries=drawingDependencies([...catalog.tools,...catalog.waiting],state.imports??[],state.definitions);
  const waiting=new Set(catalog.waiting);
  const incomplete=entries.some(e=>!e.tool||waiting.has(e.tool));
  const [error,setError]=useState('');
  if(!entries.length)return <p>当前绘图没有个人工具依赖</p>;
  return <>
    <ul className="transfer-list">
      {entries.map(({library,tool,alias,objects,parents,direct})=>{
        const uses=objects.length>0?objects.slice(0,5).join(', ')+(objects.length>5?'…':''):'';
        const source=alias&&alias!==library.alias?'调用名 '+alias:'';
        const owners=parents.length?'由 '+parents.map(p=>p.alias+' '+p.version).join(', ')+' 引用':'';
        const status=!tool?'缺少':waiting.has(tool)?'等待依赖':direct?'直接依赖':'间接依赖';
        return <PackageRow key={library.package+'@'+library.version} library={library} status={status}
          detail={[source,uses,owners].filter(Boolean).join(' | ')} missing={!tool||waiting.has(tool)}/>;
      })}
    </ul>
    {incomplete?<p role="alert">请先补齐所需工具库再导出工具包</p>:
      <p>工具包只含个人工具. 请另存绘图文件一起分享.</p>}
    {error&&<p role="alert">{error}</p>}
    <footer><button className="accent" disabled={incomplete} onClick={()=>{
      try{save(encodeToolBundle(entries));}catch(e){setError(e instanceof Error?e.message:'无法导出工具包');}
    }}><Icon name="export" size={16}/>导出工具包</button></footer>
  </>;
}

function InstallTools({catalog,wanted,install}:Pick<Props,'catalog'|'install'>&{wanted?:LibraryImport}){
  const input=useRef<HTMLInputElement>(null);
  const text=useRef<HTMLTextAreaElement>(null);
  const [plan,setPlan]=useState<InstallPlan>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function preview(read:()=>Promise<string[]>){
    setBusy(true);setPlan(undefined);setError('');
    try{
      setPlan(await previewInstallation(catalog,await read(),wanted));
    }catch(e){setError(e instanceof SyntaxError?'请使用有效的 JSON 工具文件':e instanceof Error?e.message:'工具文件无效');}
    finally{setBusy(false);}
  }
  const stale=plan&&plan.catalog!==catalog;
  return <>
    {wanted&&<p>补装 {wanted.alias} | {wanted.version} | {wanted.package.slice(-10)}</p>}
    <input type="file" ref={input} multiple accept=".rgltool,.rgltools,.json" hidden aria-label="安装个人工具文件" onChange={e=>{
      const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';
      if(!files.length)return;
      if(text.current)text.current.value='';
      void preview(async()=>{
        if(files.length>128||files.reduce((total,f)=>total+f.size,0)>maxBundleBytes)throw new Error('一次最多 128 个文件, 合计 8 MB');
        return Promise.all(files.map(f=>f.text()));
      });
    }}/>
    <button className="transfer-open" disabled={busy} onClick={()=>input.current?.click()}>
      <Icon name="import" size={19}/>选择工具包或多个工具文件
    </button>
    <details className="transfer-text">
      <summary>粘贴工具 JSON</summary>
      <textarea ref={text} aria-label="工具 JSON" spellCheck={false} disabled={busy}
        onChange={()=>{setPlan(undefined);setError('');}}/>
      <button className="subtle" disabled={busy} onClick={()=>void preview(async()=>[text.current!.value])}>检查内容</button>
    </details>
    {busy&&<p role="status">正在检查工具与依赖</p>}
    {plan&&<ul className="transfer-list">
      {plan.added.map(t=><PackageRow key={t.library.package} library={t.library}
        status={plan.restored.includes(t)?'将恢复':catalog.damaged.includes(t.library.package)?'将修复':'待安装'}/>)}
      {plan.skipped.map(t=><PackageRow key={t.library.package} library={t.library} status="已安装"/>)}
    </ul>}
    {(error||stale)&&<p role="alert">{stale?'工具库已变化, 请重新检查文件':error}</p>}
    {plan&&plan.added.length>0&&<footer>
      <button className="accent" disabled={busy||stale} onClick={()=>{
        try{install(plan);}catch(e){setError(e instanceof Error?e.message:'无法安装工具');}
      }}>确认安装</button>
    </footer>}
  </>;
}

export function ToolTransfer({request,state,catalog,close,save,install}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  const title=request.mode==='share'?'绘图所需工具库':'安装工具文件';
  return <dialog ref={dialog} className="options-dialog transfer-dialog" aria-label={title} onCancel={close}
    onKeyDown={e=>e.stopPropagation()}>
    <div className="options-heading">
      <strong><Icon name="library" size={18}/>{title}</strong>
      <button className="icon-button" aria-label={'关闭'+title} onClick={close}><Icon name="close"/></button>
    </div>
    {request.mode==='share'?<DrawingTools state={state} catalog={catalog} save={save}/>:
      <InstallTools catalog={catalog} install={install} wanted={request.wanted}/>}
  </dialog>;
}
