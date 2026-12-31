import {evaluateFormula} from '@projective3d/basic/algebra';
import type {AlgebraSheet} from './algebraSheets';

function coordinates(entries:string[][]){
  const vectors=entries[0].map((_,j)=>entries.map(row=>{
    const [n,d=1]=row[j].split('/').map(Number);
    return n/d;
  }));
  const scale=48/Math.max(1,...vectors.flat().map(Math.abs));
  return vectors.map(([x,y=0,z=0])=>[scale*(x-0.48*z),scale*(-y+0.36*z)]);
}

type Props={sheet:AlgebraSheet;target:string;input:string;choose:(text:string)=>void};
export function AlgebraSamplePreview({sheet,target,input,choose}:Props){
  const {objects,names}=sheet.scope;
  const lookup=(name:string)=>objects.get(names.get(name)??'')?.value;
  const value=lookup(target);
  if(!value||!['classification','parameterMatrix','symbol','expression'].includes(value.kind))return null;
  const choices=(value.cases??[]) as {condition:string;witness?:string[]}[];
  const preview=input.trim()&&input.length<=256&&/^[\p{L}\d_.,+*/^()\s[\]-]+$/u.test(input)
    ?evaluateFormula('Sample('+target+','+input+')',sheet.domain,lookup):undefined;
  const sample=preview?.value?.kind==='sample'?preview.value:undefined;
  const entries=sample?.entries as string[][]|undefined;
  const vectors=entries&&entries.length<=3?coordinates(entries):[];
  return <>
    {choices.some(c=>c.witness)&&<label>分类条件<select value={input} onChange={e=>choose(e.target.value)}>
      <option value="">自定样值</option>
      {choices.map(({condition,witness})=>witness&&<option key={condition}
        value={witness.length===1?witness[0]:'['+witness.join(',')+']'}>{condition}</option>)}
    </select></label>}
    {sample&&<output>{sample.display}</output>}
    {vectors.length>0&&vectors.flat().every(Number.isFinite)&&
      <svg role="img" aria-label="矩阵列向量临时预览" viewBox="-88 -75 176 150" width="100%" height="150">
        <path d="M-80 0H80M0 -68V68" stroke="currentColor" opacity=".35"/>
        {entries?.length===3&&<path d="M64 -48L-64 48" stroke="currentColor" opacity=".35"/>}
        {vectors.map(([x,y],i)=><g key={i} stroke={['#2e9af3','#20b486','#e09441','#ad7af3','#d86488'][i]}>
          <line x2={x} y2={y} strokeWidth="2"/><circle cx={x} cy={y} r="2.5" fill="currentColor"/>
          <title>{'第 '+(i+1)+' 列 ('+entries?.map(row=>row[i]).join(', ')+')'}</title>
        </g>)}
      </svg>}
    {preview?.error&&<span role="alert">{preview.error}</span>}
    {input&&<button type="button" onClick={()=>choose('')}>退出预览</button>}
  </>;
}
