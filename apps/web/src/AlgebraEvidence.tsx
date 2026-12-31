import {memo,useId,useState} from 'react';
import type {AlgebraValue} from '@projective3d/basic/algebra';
import {classicalLatex,classicalValue} from './algebraNotation';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {AlgebraSolution} from './AlgebraSolution';
import './algebraEvidence.css';

// Only materialize the proof after explicit expansion. Long certificates
// remain selectable verbatim without creating an unbounded MathLive tree.
function Proof({value,id}:{value:AlgebraValue;id:string}){
  const items=Array.isArray(value.evidence)?value.evidence:[];
  let remaining=4096;
  return <dl className="algebra-evidence" id={id}>
    {value.detail&&<div><dt>说明</dt><dd title={value.detail}>{value.detail}</dd></div>}
    {items.map((entry,index)=>{
      if(typeof entry?.label!=='string'||typeof entry.value!=='string')return null;
      const text=entry.value;
      remaining-=text.length;
      const latex=remaining>=0&&classicalLatex(text);
      return <div key={index}>
        <dt>{entry.label}</dt>
        <dd title={text}>{latex?<Formula>{latex}</Formula>:text}</dd>
      </div>;
    })}
  </dl>;
}

export const AlgebraEvidence=memo(function AlgebraEvidence({value,number}:{value:AlgebraValue;number:number}){
  const [expanded,setExpanded]=useState(false);
  const id=useId();
  if(value.kind==='classification'&&value.rhs)return <AlgebraSolution value={value} number={number}/>;
  if(!classicalValue(value)||!value.detail&&!(Array.isArray(value.evidence)&&value.evidence.length))return null;
  const label=expanded?'收起证据':'展开证据';
  return <>
    <button className="algebra-evidence-toggle" title={label} aria-label={label+' '+number}
      aria-expanded={expanded} aria-controls={expanded?id:undefined} onClick={()=>setExpanded(!expanded)}>
      <Icon name="info" size={16}/>
    </button>
    {expanded&&<Proof value={value} id={id}/>}
  </>;
});
