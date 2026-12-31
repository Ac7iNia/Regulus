import {useEffect,useRef,useState} from 'react';
import {kindNames} from '@projective3d/basic';
import {outputNodes,previewMigration,type DocumentSession,type MigrationPreview,type PersonalTool} from '@projective3d/document';
import type {ConstructionDefinition} from '@projective3d/contracts';
import {personalDependencies} from './personalTools';
import {sameLibrary} from '@projective3d/library';
import {suggestedAlias} from './toolkit';
import {Icon} from './Icon';
import {Formula} from './Formula';

type Props={source:PersonalTool;tools:PersonalTool[];model:DocumentSession;close():void};
const version=(tool:PersonalTool)=>tool.library.version+' | '+tool.library.package.slice(-10);

function Signature({tool}:{tool:PersonalTool}){
  return <div className="migration-signature">
    {[tool.args,outputNodes(tool)].map((items,i)=><div key={i}>
      <span>{i?'输出':'输入'}</span>
      {items.map(item=><b key={item.name}><Formula>{item.name}</Formula> | {kindNames[item.kind]}</b>)}
    </div>)}
  </div>;
}
function Steps({tool,steps}:{tool:PersonalTool;steps:MigrationPreview['before']}){
  const slots=[...tool.args,...tool.nodes];
  return <section>
    <strong>{tool.library.version}</strong>
    {steps.map(({node,changed})=>{
      const args=node.inputs.map(id=>slots[Number(id)].name);
      const params=Object.entries(node.parameters).filter(([,v])=>v!==undefined).map(([key,v])=>
        key+' = '+JSON.stringify(v).replace(/@(\d+)/g,(_,n)=>args[Number(n)]??'@'+n));
      return <div className={changed?'step-changed':''} key={node.id}>
        <code>{node.name} = {node.tool.name}({args.join(', ')})</code>
        {params.map(p=><code key={p}>{p}</code>)}
        <small>{node.tool.package} | {node.tool.version}</small>
      </div>;
    })}
  </section>;
}
function Impact({label,items}:{label:string;items:ConstructionDefinition[]}){
  return <div className="migration-impact"><strong>{label}</strong>
    <span>{items.map(d=>d.name).join(', ')||'无'}</span>
  </div>;
}

export function MigrationDialog({source,tools,model,close}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const candidates=tools.filter(t=>t.library.alias===source.library.alias&&t.library.package!==source.library.package);
  const preview=(target:PersonalTool)=>previewMigration(model.document,source,target,suggestedAlias(target,model.document.imports));
  const [plan,setPlan]=useState(()=>preview(candidates[0]));
  const pinned=tools.filter(t=>personalDependencies(t).some(ref=>sameLibrary(ref,source.library)));
  const [error,setError]=useState('');
  const stale=plan.revision!==model.document.revision;
  const blocked=plan.errors.length>0||stale;
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  function compare(target:PersonalTool){setPlan(preview(target));setError('');}
  function commit(){
    try{model.change(plan.commit);close();}
    catch(e){setError(e instanceof Error?e.message:'迁移失败');}
  }
  return <dialog ref={dialog} className="options-dialog migration-dialog" aria-label="迁移预览" onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <div className="options-heading">
      <strong><Icon name="migrate" size={19}/>迁移预览 | {source.library.alias}</strong>
      <button className="icon-button" onClick={close} aria-label="关闭迁移预览"><Icon name="close"/></button>
    </div>
    <div className="migration-versions">
      <section><label>当前版本</label><div title={source.library.package}>{version(source)}</div><Signature tool={source}/></section>
      <section><label htmlFor="target-version">目标版本</label>
        <select id="target-version" title={plan.target.library.package} value={plan.target.library.package}
          onChange={e=>compare(candidates.find(t=>t.library.package===e.currentTarget.value)!)}>
          {candidates.map(t=><option key={t.library.package} value={t.library.package}>{version(t)}</option>)}
        </select>
        <Signature tool={plan.target}/>
      </section>
    </div>
    <Impact label="直接调用" items={plan.direct}/>
    <Impact label="下游对象" items={plan.downstream}/>
    {pinned.length>0&&<div className="migration-note">仍引用原版的工具包 {pinned.map(t=>t.library.alias+' '+t.library.version).join(', ')}</div>}
    <details className="migration-steps" key={plan.target.library.package}>
      <summary>比较构造步骤与参数</summary>
      <div>
        <Steps tool={source} steps={plan.before}/>
        <Steps tool={plan.target} steps={plan.after}/>
      </div>
    </details>
    {plan.notes.map(n=><div className="migration-note" key={n}>{n}</div>)}
    {plan.errors.map(e=><div className="migration-error" key={e} role="alert">{e}</div>)}
    {stale?<div className="migration-error" role="alert">绘图已变化, 请重新预览</div>:
      !blocked&&<div className="migration-ok"><Icon name="check" size={16}/>在用输出的构造一致. {plan.needsImport?'将导入 ':'目标调用名 '}{plan.targetImport.alias}</div>}
    {error&&<div role="alert" className="migration-error">{error}</div>}
    <footer>
      <button className="subtle" onClick={close}>取消</button>
      {stale?<button className="accent" onClick={()=>compare(plan.target)}>重新预览</button>:
        <button className="accent" disabled={blocked||model.state.pending||model.document.editing} onClick={commit}>迁移当前绘图</button>}
    </footer>
  </dialog>;
}
