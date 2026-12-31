import {useState} from 'react';
import type {AlgebraBook} from './algebraSheets';
import {affectedByRemoval,freezeInput,linkObject,promote,published,type Promotion} from './algebraSharing';
import {algebraLabels} from './algebraObjectActions';
import {Formula} from './Formula';
import {mathName} from './algebraNotation';

export function RemovalDetails({book}:{book:AlgebraBook}){
  const changes=affectedByRemoval(book);
  if(!changes.size)return null;
  return <>
    <ul>{[...changes].map(([sheet,ids])=><li key={sheet.id}>{sheet.name} | {[...ids].map(id=>
      sheet.scope.results.get(id)?.name??sheet.snapshot().rows.find(r=>r.id===id)?.draft.value).join(', ')}</li>)}</ul>
    <label>受影响的引用<select name="mode" defaultValue="private">
      <option value="private">自动复制所需依赖</option>
      <option value="dependencies">保留全局依赖</option>
      <option value="fixed">固定引用结果</option>
      <option value="cascade">级联删除</option>
    </select></label>
  </>;
}

export function Sharing({book,close}:{book:AlgebraBook;close:()=>void}){
  const sheet=book.active;
  const local=[...sheet.scope.objects.values()];
  const global=published(book).filter(p=>p.sheet!==sheet);
  const [target,choose]=useState(sheet.selectedId??'');
  const [mode,setMode]=useState<Promotion>('dynamic');
  const [source,setSource]=useState('');
  const [part,setPart]=useState('');
  const [error,fail]=useState('');
  const selected=local.find(o=>o.id===target)??local[0];
  const focus=global.find(p=>p.object.id===source)??global[0];
  const keys=Object.keys(selected?.row.bindings??{}).filter(name=>!name.startsWith('__'));
  function run(action:()=>void){
    try{action();close();}catch(e){fail(e instanceof Error?e.message:'操作失败');}
  }
  return <div className="algebra-sharing">
    {selected&&<>
      <label>本表对象<select value={selected.id} onChange={e=>{choose(e.target.value);setPart('');}}>
        {local.map(o=><option key={o.id} value={o.id}>{o.name} | {algebraLabels[o.type]??o.type}{o.row.shared?' | 全局':''}</option>)}
      </select></label>
      <Formula>{mathName(selected.name)}</Formula>
      {!selected.row.link&&<>
        <select aria-label="提升方式" value={mode} onChange={e=>setMode(e.target.value as Promotion)}>
          <option value="dynamic">保留动态依赖</option><option value="dependencies">连同必要依赖</option>
          <option value="private">合并为独立公式</option><option value="fixed">固定当前结果</option>
        </select>
        <button onClick={()=>run(()=>promote(book,selected.id,mode))}>提升为全局对象</button>
      </>}
      <select aria-label="固定输入" value={part} onChange={e=>setPart(e.target.value)}>
        <option value="">整个结果</option>
        {keys.map(name=><option key={name} value={name}>{name}</option>)}
      </select>
      <button onClick={()=>run(()=>freezeInput(sheet,selected.id,part||undefined))}>固定</button>
      {selected.row.fixed&&<details><summary>原式</summary><code>{selected.row.draft.value}</code></details>}
    </>}
    {focus&&<form onSubmit={e=>{
      e.preventDefault();
      const alias=String(new FormData(e.currentTarget).get('alias'));
      run(()=>linkObject(book,focus.object.id,alias));
    }}>
      <label>全局对象<select value={focus.object.id} onChange={e=>setSource(e.target.value)}>
        {global.map(({object,sheet})=><option key={object.id} value={object.id}>{sheet.name} | {object.name}</option>)}
      </select></label>
      <label>本地名称<input name="alias" key={focus.object.id} defaultValue={sheet.suggest(focus.object.name)}/></label>
      <button className="accent">引用到本表</button>
    </form>}
    {!focus&&!selected&&<p>没有可用对象</p>}
    {error&&<p role="alert">{error}</p>}
    <footer><button onClick={close}>关闭</button></footer>
  </div>;
}
