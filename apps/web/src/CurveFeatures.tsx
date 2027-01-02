import {useState,type ReactNode} from 'react';
import {Icon} from './Icon';

export function CurveFeatures({header,count,command,submit}:{
  header:ReactNode;
  count:number;
  command:string;
  submit(indices:number[],cones:boolean,frame:boolean,points:boolean):void;
}){
  const all=Array.from({length:count},(_,i)=>i+1);
  const [indices,setIndices]=useState(all);
  const [cones,setCones]=useState(false),[frame,setFrame]=useState(false),[points,setPoints]=useState(false);
  return <form className="tool-window tool-parameters" onSubmit={e=>{
    e.preventDefault();
    if(indices.length)submit(indices,cones,frame,points);
  }}>
    {header}
    <div className="tool-window-body">
      <label><input type="checkbox" checked={indices.length===count} onChange={e=>setIndices(e.target.checked?all:[])}/> 全选</label>
      <div role="group" aria-label="创建序号" style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:8}}>
        {all.map(i=><label key={i}><input type="checkbox" checked={indices.includes(i)}
          onChange={e=>setIndices(e.target.checked?[...indices,i].sort((a,b)=>a-b):indices.filter(j=>j!==i))}/> {i}</label>)}
      </div>
      {command==='PencilVertex'&&<>
        <div><label><input type="checkbox" checked={cones} onChange={e=>setCones(e.target.checked)}/> 同时创建对应锥面</label></div>
        <div><label><input type="checkbox" checked={frame} onChange={e=>setFrame(e.target.checked)}/> 同时创建公共自极四面体</label></div>
      </>}
      {command==='HyperosculatingPlane'&&<label>
        <input type="checkbox" checked={points} onChange={e=>setPoints(e.target.checked)}/> 同时创建超密切点
      </label>}
    </div>
    <footer><button className="accent" disabled={!indices.length}><Icon name="check" size={16}/>完成</button></footer>
  </form>;
}
