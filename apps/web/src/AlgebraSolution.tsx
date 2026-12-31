import {useId,useState} from 'react';
import {solutionEntry,type AlgebraValue,type SolutionChart} from '@projective3d/basic/algebra';
import {Icon} from './Icon';
import './algebraSolution.css';

type Branch={condition:string;charts:SolutionChart[]};

function Choice({label,index,count,select}:{label:string;index:number;count:number;select:(i:number)=>void}){
  return <label>{label} <select aria-label={'解向量'+label} value={index} onChange={e=>select(Number(e.target.value))}>
    {Array.from({length:count},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}
  </select></label>;
}

function Coordinate({branches,names,id}:{branches:Branch[];names:string[];id:string}){
  const [branch,setBranch]=useState(1),[chart,setChart]=useState(1);
  const [row,setRow]=useState(1),[column,setColumn]=useState(1);
  // Recalculation can remove branches or change the shape while expanded.
  const k=Math.min(branches.length,branch),{condition,charts}=branches[k-1];
  const l=Math.min(charts.length,chart),c=charts[l-1];
  const i=Math.min(c.rows,row),j=Math.min(c.columns,column);
  return <div className="algebra-solution" role="group" aria-label="解向量" id={id}>
    <div>
      {branches.length>1&&<Choice label="分支" index={k} count={branches.length} select={v=>{setBranch(v);setChart(1);}}/>}
      {charts.length>1&&<Choice label="子式" index={l} count={charts.length} select={setChart}/>}
      <Choice label="行" index={i} count={c.rows} select={setRow}/>
      {c.columns>1&&<Choice label="列" index={j} count={c.columns} select={setColumn}/>}
    </div>
    <div>{[condition,c.condition].filter(Boolean).join(', ')}</div>
    {names[i-1]&&<span>{names[i-1]} = </span>}
    <output>{solutionEntry(c,i,j)}</output>
  </div>;
}

export function AlgebraSolution({value,number}:{value:AlgebraValue;number:number}){
  const [open,setOpen]=useState(false),id=useId();
  if(!Array.isArray(value.cases))return null;
  const branches:Branch[]=value.cases.filter(b=>b.charts?.length);
  if(!branches.length)return null;
  const names=Array.isArray(value.unknowns)?value.unknowns:[];
  const label=open?'收起解向量':'展开解向量';
  return <>
    <button type="button" className="algebra-evidence-toggle" title={label} aria-label={label+' '+number}
      aria-expanded={open} aria-controls={open?id:undefined} onClick={()=>setOpen(!open)}>
      <Icon name={open?'up':'down'} size={16}/>
    </button>
    {open&&<Coordinate id={id} branches={branches} names={names}/>}
  </>;
}
