import {canonicalActions} from './algebraLimits';
import {useMemo,useState} from 'react';
import {evaluateFormula,type AlgebraValue} from '@projective3d/basic/algebra';
import type {AlgebraBook} from './algebraSheets';
import type {AlgebraObject} from './algebraScope';
import {AlgebraGlyph} from './AlgebraGlyph';
import {Formula} from './Formula';
import {mathName} from './algebraNotation';

export function ExtendedActions({book,object}:{book:AlgebraBook;object:AlgebraObject}){
  const {name,value}=object,sheet=book.active,scope=sheet.scope;
  const [error,fail]=useState(''),[position,setPosition]=useState(0);
  const owner=value.owner as AlgebraValue|undefined;
  const source=typeof value.provenanceId==='string'&&scope.objects.get(value.provenanceId);
  const {labels,members}=useMemo(()=>{
    const resolve=(s:string)=>scope.objects.get(scope.names.get(s)??'')?.value;
    const evaluate=(call:string)=>evaluateFormula(call,sheet.domain,resolve).value;
    const items=Number(value.size)>0&&Number(value.size)<=1024&&['group','ring','field','ideal','set'].includes(value.kind)?
      evaluate('Elements('+name+')')?.labels:undefined;
    const members:AlgebraObject[]=[];
    if(owner?.objectId&&!value.formal)for(const candidate of scope.objects.values()){
      if((candidate.value.parent as AlgebraValue|undefined)?.objectId!==owner.objectId)continue;
      const check=evaluate('Contains('+candidate.name+','+name+')');
      if(check?.value===true)members.push(candidate);
    }
    return {labels:Array.isArray(items)?items as string[]:[],members};
  },[name,owner,scope,sheet,value]);
  const actions=canonicalActions(value);
  function record(cmd:string,prefix:string){
    const message=sheet.record({format:'text',value:sheet.suggest(prefix)+':='+cmd},true);
    if(message){fail(message);return;}
    book.browse('algebra',sheet.selectedId);
    requestAnimationFrame(()=>document.getElementById('formula-'+sheet.selectedId)?.scrollIntoView({block:'nearest'}));
  }
  const selected=Math.min(position,labels.length-1);
  return <>
    {source&&<button type="button" onClick={()=>book.browse('algebra',source.id)}>来源 <Formula>{mathName(source.name)}</Formula></button>}
    {members.map(item=><button key={item.id} type="button" onClick={()=>book.browse('algebra',item.id)}>
      <Formula>{mathName(name)+'\\in '+mathName(item.name)}</Formula>
    </button>)}
    {actions.map(([cmd,label,prefix,i])=><button type="button" key={label}
      onClick={()=>record(cmd+'('+name+(i?','+i:'')+')',prefix)}>
      <AlgebraGlyph kind={cmd==='IsIsomorphism'?'boolean':'map'} tool={cmd==='TensorMap'&&i?'TensorFactor':cmd} size={17}/>{label}
    </button>)}
    {labels.length>0&&<>
      <select aria-label="浏览有限元素" value={selected} style={{maxWidth:'100%'}} onChange={e=>setPosition(Number(e.target.value))}>
        {labels.map((label,i)=><option value={i} key={i}>{i+1}. {label}</option>)}
      </select>
      <button type="button" onClick={()=>record('ElementAt('+name+','+(selected+1)+')','a')}>
        <AlgebraGlyph kind="element" tool="ElementAt" size={17}/>提取所选元素
      </button>
    </>}
    {error&&<span role="alert">{error}</span>}
  </>;
}
