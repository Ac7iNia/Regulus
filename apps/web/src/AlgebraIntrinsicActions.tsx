import {useState,useSyncExternalStore} from 'react';
import type {AlgebraBook,AlgebraSheet} from './algebraSheets';
import type {AlgebraObject} from './algebraScope';
import {isIntrinsic} from './algebraIntrinsic';
import {AlgebraObjectPicker} from './AlgebraObjectPicker';
import {Icon} from './Icon';

export function IntrinsicLink({book,selected,close}:{book:AlgebraBook;selected:string|null;close:()=>void}){
  const sheet=book.active;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const items=(sheet.drawing?.definitions??[]).filter(d=>!d.internal&&(d.kind==='metric'||d.kind==='tensor'))
    .map(({name,id,kind})=>({name,id,value:{kind,display:name}}));
  const [id,pick]=useState<string|undefined>(()=>items.find(o=>o.id===selected)?.id??items[0]?.id);
  const source=items.find(o=>o.id===id);
  const metric=source?.value.kind==='metric';
  const [label,rename]=useState<string>();
  const name=label??sheet.suggest(metric?'G':'T');
  const [error,fail]=useState('');
  return <div className="algebra-panel">
    <div className="algebra-heading">关联度量或张量
      <button title="取消" aria-label="取消关联" onClick={close}><Icon name="close" size={16}/></button>
    </div>
    <form className="algebra-construction" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')close();}} onSubmit={e=>{
      e.preventDefault();
      if(!source)return;
      const value=name.trim()+':='+(metric?'MetricValue':'TensorValue')+'('+source.name+')';
      const message=sheet.record({format:'text',value},true);
      if(message){fail(message);return;}
      book.browse('algebra',sheet.selectedId);close();
    }}>
      <AlgebraObjectPicker label="绘图度量或张量" scope={sheet.scope} items={items}
        selected={source?.name??''} change={name=>{pick(items.find(o=>o.name===name)?.id);fail('');}}/>
      <label>名称<input value={name} onChange={e=>rename(e.target.value)}/></label>
      {error&&<span role="alert">{error}</span>}
      <button className="accent" type="submit" disabled={!source||!name.trim()||sheet.drawing?.pending}>关联到工作表</button>
    </form>
  </div>;
}

type ActionProps={object:AlgebraObject;sheet:AlgebraSheet;calculate:(command:string,prefix:string)=>void};
export function IntrinsicActions({object,sheet,calculate}:ActionProps){
  const [operation,setOperation]=useState('Component');
  const {name,value:v}=object;
  if(!isIntrinsic(v))return null;
  if(v.metric){
    const tensors=sheet.drawing?.definitions.filter(d=>{
      const r=sheet.drawing?.results.get(d.id);
      return !d.internal&&d.kind==='tensor'&&r?.status==='valid'&&r.value.tensor?.metricId===v.drawingId;
    });
    return <>
      {v.metric.expressions&&<div>{v.metric.expressions.join(', ')}</div>}
      {tensors?.map(d=><button key={d.id} onClick={()=>calculate('TensorValue('+d.name+')','T')}>
        <Icon name="link" size={16}/>关联 {d.name}
      </button>)}
    </>;
  }
  if(!v.tensor)return null;
  const [p,q]=v.tensor.rank;
  const actions=[['Component','取分量','c']];
  if(v.kind==='geometricTensor'){
    if(p+q===2)actions.push(['TensorMatrix','分量矩阵','M']);
    if(p&&q)actions.push(['Contract','缩并','T']);
    if(p)actions.push(['LowerIndex','降指标','T']);
    if(q)actions.push(['RaiseIndex','升指标','T']);
    actions.push(['TensorProduct','张量积','T']);
    if(v.metricSignature==='riemannian')actions.push(['MetricLength','度量长度','d'],['MetricAngle','度量夹角','a']);
  }
  const [op,label,prefix]=actions.find(([id])=>id===operation)??actions[0];
  const all=[...sheet.scope.objects.values()].filter(o=>o.type==='geometricTensor');
  const metrics=all.filter(o=>o.value.metricSignature);
  const vectors=all.filter(({value})=>isIntrinsic(value)&&value.tensor?.rank[0]===1&&value.tensor.rank[1]===0);
  const upper=Array.from({length:p},(_,i)=>String(i+1)),lower=Array.from({length:q},(_,i)=>String(p+i+1));
  const inputs:[string,string[]][]=[];
  if(op==='RaiseIndex'||op==='LowerIndex')inputs.push(['度量张量',metrics.map(o=>o.name)]);
  if(op==='Contract'||op==='LowerIndex')inputs.push(['上标位置',upper]);
  if(op==='Contract'||op==='RaiseIndex')inputs.push(['下标位置',lower]);
  if(op==='TensorProduct')inputs.push(['右张量',all.map(o=>o.name)]);
  if(op==='MetricLength'||op==='MetricAngle')inputs.push(['切向量',vectors.map(o=>o.name)]);
  if(op==='MetricAngle')inputs.push(['第二切向量',vectors.map(o=>o.name)]);
  return <form key={op} className="algebra-construction" onKeyDown={e=>e.stopPropagation()} onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget),args=[name,...data.getAll('arg')];
    if(data.has('indices')){
      const indices=String(data.get('indices'));
      if(!/^\s*\d+(?:\s*,\s*\d+)*\s*$/.test(indices))return;
      args.push(indices);
    }
    calculate(op+'('+args.join(',')+')',prefix);
  }}>
    {actions.length>1&&<label>张量运算<select value={op} onChange={e=>setOperation(e.target.value)}>
      {actions.map(([id,title])=><option key={id} value={id}>{title}</option>)}
    </select></label>}
    {op==='Component'&&p+q>0&&<label>分量下标<input name="indices" required pattern="\s*\d+(?:\s*,\s*\d+)*\s*"
      defaultValue={Array(p+q).fill(1).join(',')}/></label>}
    {inputs.map(([title,items])=><label key={title}>{title}<select name="arg" required>
      {!items.length&&<option value="">请先关联{title}</option>}
      {items.map(s=><option key={s}>{s}</option>)}
    </select></label>)}
    <button className="accent" type="submit" disabled={inputs.some(([,items])=>!items.length)}>{label}</button>
  </form>;
}
