import {useState,useSyncExternalStore} from 'react';
import type {AlgebraTool,AlgebraValue} from '@projective3d/basic/algebra';
import type {AlgebraBook} from './algebraSheets';
import {AlgebraObjectPicker} from './AlgebraObjectPicker';
import {AlgebraGlyph} from './AlgebraGlyph';
import {mathName} from './algebraNotation';
import {Formula} from './Formula';
import {Icon} from './Icon';

const categories=['group','ring','field','module','space','algebra'];
export function homInput(tool:string,value:AlgebraValue){
  if(tool==='LinearMap')return value.kind==='space';
  return categories.includes(value.kind)||(tool==='Hom'?value.homomorphism===true||value.rule==='identity':value.kind==='homSpace');
}

export function HomConstruction({book,tool,close}:{book:AlgebraBook;tool:AlgebraTool;close:()=>void}){
  const sheet=book.active;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const scope=sheet.scope,all=[...scope.objects.values()];
  const isSpace=tool.id==='Hom';
  const [name,setName]=useState(()=>sheet.suggest(isSpace?'H':'φ'));
  const [first,setFirst]=useState(sheet.selectedId);
  const [second,setSecond]=useState<string>();
  const [declared,setDeclared]=useState(tool.id!=='LinearMap');
  const [a,setA]=useState<string>();
  const [b,setB]=useState('[1]');
  const [error,fail]=useState('');
  const sources=all.filter(o=>homInput(tool.id,o.value));
  const source=sources.find(o=>o.id===first)??sources[0];
  const single=source&&['map','homSpace'].includes(source.type);
  const targets=all.filter(o=>source&&o.type===source.type);
  const target=targets.find(o=>o.id===second)??targets.find(o=>o.id!==source?.id)??source;
  const from=single?source.value.source as AlgebraValue:source?.value;
  const to=single?source.value.target as AlgebraValue:target?.value;
  const rule=from?.kind,group=rule==='group',unital=rule==='ring'||rule==='field';
  const explicit=!isSpace&&from&&to&&from.family!=='abstract'&&to.family!=='abstract';
  const argumentsList=source&&target?single?[source.name]:[source.name,target.name]:[];
  function matrix(){
    const dim=(v?:AlgebraValue)=>{
      const n=Number(v?.n);
      return v?.kind==='algebra'?n*n:n;
    };
    const m=dim(to),n=dim(from);
    if(!m||!n||m*n>256)return '';
    return JSON.stringify(Array.from({length:m},(_,i)=>Array.from({length:n},(_,j)=>Number(i===j))));
  }
  const input=a??(group?'[1]':unital?'1':matrix());
  if(explicit&&!declared){
    argumentsList.push(input);
    if(group)argumentsList.push(b);
  }
  const label=isSpace?tool.label:'同态';
  return <div className="algebra-panel">
    <div className="algebra-heading"><AlgebraGlyph kind={tool.kind} tool={tool.id} size={16}/>{label}
      <button type="button" aria-label="取消创建" onClick={close}><Icon name="close" size={16}/></button>
    </div>
    <form className="algebra-construction" aria-label={'创建'+label} onKeyDown={e=>{
      e.stopPropagation();
      if(e.key==='Escape'&&!e.nativeEvent.isComposing)close();
    }} onSubmit={e=>{
      e.preventDefault();
      const cmd=(isSpace?'Hom':'Homomorphism')+'('+argumentsList.join(',')+')';
      const message=sheet.record({format:'text',value:name.trim()+':='+cmd},true);
      if(message){fail(message);return;}
      book.browse('algebra',sheet.selectedId);
      close();
      requestAnimationFrame(()=>document.getElementById('formula-'+sheet.selectedId)?.scrollIntoView({block:'nearest'}));
    }}>
      <label>名称<span className="algebra-name-input"><input value={name} autoComplete="off" onChange={e=>{setName(e.target.value);fail('');}}/>
        <Formula>{mathName(name)}</Formula></span></label>
      <AlgebraObjectPicker label={isSpace?'定义域或同态':'定义域或 Hom 空间'} scope={scope} items={sources} selected={source?.name??''}
        change={text=>{setFirst(scope.names.get(text));setSecond(undefined);setA(undefined);setB('[1]');fail('');}}/>
      {!single&&<AlgebraObjectPicker label="陪域" scope={scope} items={targets} selected={target?.name??''}
        change={text=>{setSecond(scope.names.get(text));setA(undefined);fail('');}}/>}
      {explicit&&<label>构造方式<select value={declared?'abstract':'rule'} onChange={e=>{setDeclared(e.target.value==='abstract');fail('');}}>
        <option value="abstract">只声明同态</option>
        <option value="rule">{group?'生成元与像':unital?'单位元的像':'映射矩阵'}</option>
      </select></label>}
      {explicit&&!declared&&<>
        <label>{group?'生成元':unital?'单位元的像':'映射矩阵'}<input value={input} onChange={e=>setA(e.target.value)}/></label>
        {group&&<label>对应的像<input value={b} onChange={e=>setB(e.target.value)}/></label>}
      </>}
      {error&&<span role="alert">{error}</span>}
      <button className="accent" disabled={!source||!target||!name.trim()||argumentsList.some(arg=>!arg.trim())}>创建</button>
    </form>
  </div>;
}
