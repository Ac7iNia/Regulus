import {useState} from 'react';
import {algebraRegistry} from '@projective3d/basic/algebra';
import {StandardConstruction} from './AlgebraConstruction';
import type {AlgebraBook} from './algebraSheets';

const generators=[
  ['PermutationGroup','置换'],
  ['MatrixGroup','矩阵'],
  ['Subgroup','已有群中的元素']
] as const;

export function GeneratedGroupConstruction({book,close,initial}:{book:AlgebraBook;close:()=>void;initial?:string}){
  const [mode,setMode]=useState(()=>{
    if(initial==='Subgroup'||initial==='GeneratedSubgroup')return 'Subgroup';
    if(initial==='MatrixGroup')return 'MatrixGroup';
    return 'PermutationGroup';
  });
  const tool=algebraRegistry.get(mode)!;
  const selector=<label>生成元类型<select aria-label="生成元类型" value={mode} onChange={e=>setMode(e.target.value)}>
    {generators.map(([id,label])=><option key={id} value={id}>{label}</option>)}
  </select></label>;

  // The first argument can be a literal, a field or a parent group. Do not
  // carry a previous picker selection into a different command signature.
  return <StandardConstruction key={mode} book={book} close={close} before={selector}
    initialMode={mode==='Subgroup'&&initial==='GeneratedSubgroup'?'生成元列表':undefined}
    tool={{...tool,label:algebraRegistry.get('PermutationGroup')!.label}}/>;
}
