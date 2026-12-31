import {useMemo,useState,useSyncExternalStore} from 'react';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {mathName,displayNotation} from './algebraNotation';
import {algebraLabels} from './algebraObjectActions';
import {evaluateRows} from './algebraScope';
import type {AlgebraBook} from './algebraSheets';
import {detachInstance,instantiate,parameters,previewUpdate,publishTemplate,restorePublication,savedInputs,sourceOf,updateInstance} from './algebraTemplates.ts';
import './algebraTemplates.css';

type Props={book:AlgebraBook;close:()=>void};
const examples:Record<string,string>={
  group:'CyclicGroup(7)',ring:'ResidueRing(12)',field:'PrimeField(7)',space:'VectorSpace(F,2)',
  module:'FreeModule(R,2)',algebra:'MatrixAlgebra(F,2)',element:'Element(G,2)'
};

export function AlgebraTemplates({book,close}:Props){
  useSyncExternalStore(book.subscribe,book.snapshot,book.snapshot);
  const sheet=book.active;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const info=sheet.research;
  return <div className="algebra-panel">
    <div className="algebra-heading">研究模板
      <button title="关闭" aria-label="关闭研究模板" onClick={close}><Icon name="close" size={15}/></button>
    </div>
    <ResearchForm key={[sheet.id,info?.kind,info?.version].join(':')} book={book} close={close}/>
  </div>;
}

function ResearchForm({book,close}:Props){
  const sheet=book.active;
  const info=sheet.research;
  const link=info?.kind==='instance'?info:undefined;
  const source=link?sourceOf(book,link):sheet;
  const template=source?.research?.kind==='template'?source.research:undefined;
  const [inputs,setInputs]=useState<Record<string,string>>(()=>link?savedInputs(link):{});
  const [tests,setTests]=useState(template?.tests??[]);
  const [roots,setRoots]=useState<string[]>([]);
  const [keepLocal,setKeepLocal]=useState(false);
  const [geometry,setGeometry]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [error,setError]=useState('');
  const [preview,setPreview]=useState<{changes:ReturnType<typeof previewUpdate>['changes'];snapshot:ReturnType<typeof sheet.snapshot>;template:typeof template}>();
  const reviewed=preview?.snapshot===sheet.snapshot()&&preview.template===template?preview:undefined;
  const published=useMemo(()=>template&&source&&evaluateRows(template.rows,source.domain),[template,source]);
  const conditions=link?[]:sheet.snapshot().rows.filter(row=>sheet.scope.results.get(row.id)?.value?.kind==='boolean');
  function publish(){
    publishTemplate(book,conditions.filter(row=>tests.includes(row.id)).map(row=>row.id),roots.length?roots:undefined,geometry);
  }
  function run(task:()=>void){
    setError('');
    try{task();}catch(reason){setError(reason instanceof Error?reason.message:'操作失败');}
  }
  return <form className="algebra-construction algebra-templates" onKeyDown={event=>{
    event.stopPropagation();
    if(event.key==='Escape'&&!event.nativeEvent.isComposing)close();
  }} onSubmit={event=>{
    event.preventDefault();
    run(()=>{
      if(!template)publish();
      else if(!link){instantiate(book,inputs);close();}
      else if(!reviewed)setPreview({changes:previewUpdate(book,inputs,keepLocal).changes,snapshot:sheet.snapshot(),template});
      else{updateInstance(book,inputs,keepLocal);close();}
    });
  }}>
    {link&&<span>{source?.name??'原模板已移除'} | 实例版本 {link.version}</span>}
    {template&&<span>已发布版本 {template.version}</span>}
    {link?<label><input type="checkbox" checked={keepLocal} onChange={e=>{setKeepLocal(e.target.checked);setPreview(undefined);}}/>保留无冲突的本地修改</label>:
    <details><summary>选取研究片段</summary>
      <fieldset>
        <legend>输出及依赖 (默认全部)</legend>
        {sheet.snapshot().rows.filter(row=>!row.heading).map(row=><label key={row.id}>
          <input type="checkbox" checked={roots.includes(row.id)} onChange={e=>setRoots(e.target.checked?[...roots,row.id]:roots.filter(id=>id!==row.id))}/>
          <Formula>{displayNotation(row,sheet.scope)??row.draft.value}</Formula>
        </label>)}
        {sheet.snapshot().rows.some(row=>row.bindings?.__point)&&<label>
          <input type="checkbox" checked={geometry} onChange={e=>setGeometry(e.target.checked)}/>实例重新绑定几何点
        </label>}
      </fieldset>
    </details>}
    {!link&&!!template?.history?.length&&<details><summary>发布历史</summary>
      {template.history.map(v=><button key={v.version} type="button" onClick={()=>run(()=>restorePublication(book,v.version))}>重新发布版本 {v.version}</button>)}
    </details>}
    {!!conditions.length&&<fieldset>
      <legend>实例前提</legend>
      {conditions.map(row=><label key={row.id}>
        <input type="checkbox" checked={tests.includes(row.id)} onChange={e=>setTests(e.target.checked?[...tests,row.id]:tests.filter(test=>test!==row.id))}/>
        <Formula>{displayNotation(row,sheet.scope)??row.draft.value}</Formula>
      </label>)}
    </fieldset>}
    {!link&&<button type="button" className={template?'subtle':'accent'} onClick={()=>run(()=>{
      publish();
    })}>{template?'发布新版本':'发布模板'}</button>}
    {published&&template?.geometry?.map(id=><label key={id}>
      <span>{published.objects.get(id)?.name} | 几何输入</span>
      <input placeholder="Barycentric(P,T)" value={inputs[id]??''} onChange={e=>{setInputs({...inputs,[id]:e.target.value});setPreview(undefined);}}/>
    </label>)}
    {published&&parameters(published).map(({id,name,type,value})=><label key={id}>
      <span><Formula>{mathName(name)}</Formula> | {algebraLabels[type]}定义</span>
      <input aria-label={name+' 的实际定义'} autoComplete="off" value={inputs[id]??''}
        placeholder={examples[value.kind]} onChange={event=>{
          setInputs({...inputs,[id]:event.target.value});setError('');setPreview(undefined);
        }}/>
    </label>)}
    {reviewed&&<div className="template-changes" aria-label="版本差异">
      {!reviewed.changes.length&&'公式无变化'}
      {reviewed.changes.map(({before,after})=><div key={before?.id??after?.id}>
        {before&&<del><Formula>{before.draft.value}</Formula></del>}
        {after&&<ins><Formula>{after.draft.value}</Formula></ins>}
      </div>)}
    </div>}
    {error&&<span role="alert">{error}</span>}
    {template&&<button type="submit" className="accent">{!link?'创建实例':reviewed?'更新实例':'比较差异'}</button>}
    {link&&(confirm?<div className="template-detach">
      <span>解绑后保留当前内容, 不再接收模板更新.</span>
      <button type="button" className="subtle" onClick={()=>setConfirm(false)}>取消</button>
      <button type="button" className="subtle danger" onClick={()=>{detachInstance(book);close();}}>确认解绑</button>
    </div>:<button type="button" className="subtle" onClick={()=>setConfirm(true)}>解绑实例</button>)}
  </form>;
}
