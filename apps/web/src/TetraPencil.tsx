import {mathLimits} from '@projective3d/contracts';
import {useMemo} from 'react';
import {centerRegions,metricPencil,pencilConditions,pencilMetric,type Family,type MetricPencil} from '@projective3d/basic/tetrahedron';
import type {ResearchInput} from './studyEntries';
import {Formula} from './Formula';

const labels=['AB','AC','AD','BC','BD','CD'];
export function TetraPencil({family,edges,pencil,edit,apply,open}:{
  family:Family;edges?:string[];pencil?:MetricPencil;edit:(p?:MetricPencil)=>void;apply:(q:string[])=>void;open:(p:ResearchInput)=>void
}){
  const {conditions,error}=useMemo(()=>{
    if(!pencil)return {};
    try{return {conditions:pencilConditions(family,pencil)};}
    catch(e){return {error:(e as Error).message};}
  },[family,pencil?.base,pencil?.slopes,pencil?.region]);
  const {model,reason}=useMemo(()=>{
    if(!pencil||!conditions)return {};
    try{return {model:pencilMetric(family,pencil)};}
    catch(e){return {reason:(e as Error).message};}
  },[conditions,family,pencil]);
  if(!pencil)return edges?<button onClick={()=>edit(metricPencil(family,edges))}>建立单参数族</button>:null;
  function investigate(){
    if(!conditions)return;
    const {center,query}=conditions;
    if(!center){open(query);return;}
    const formulas=['2G u = diag(G)', 'λ(O) = (1-u_1-u_2-u_3, u_1, u_2, u_3)'];
    if(center.key==='M')formulas.push('λ_i(M) = 1/2-λ_i(O)');
    formulas.push('q = 2 det(G) = '+center.denominator,
      ...center.numerators.map((v,i)=>'q λ_'+'ABCD'[i]+'('+center.key+') = '+v));
    open({...query,geometry:{title:center.label,assumptions:[
      'G 为 AB, AC, AD 的度量矩阵. 前三式保证正定, 最后四式依次检查 A, B, C, D 的重心坐标.'
    ],steps:formulas.filter(s=>s.length<=mathLimits.researchTarget)}});
  }
  return <details open className="study-reader">
    <summary>棱长平方的单参数族</summary>
    <div className="metric-pencil">
      <span>棱</span><span>初值</span><span>变化率</span><span>棱长平方</span>
      {labels.map((name,i)=><div key={name}>
        <Formula>{name}</Formula>
        {(['base','slopes'] as const).map(key=><input key={key} aria-label={name+(key==='base'?' 平方初值':' 平方变化率')}
          maxLength={80} value={pencil[key][i]} onChange={e=>edit({...pencil,[key]:pencil[key].map((v,j)=>i===j?e.target.value:v)})}/>)}
        <span><Formula>{conditions?.edges[i]??''}</Formula></span>
      </div>)}
    </div>
    {conditions&&<div className="study-line"><Formula>{'V^2 = '+conditions.volumeSquare}</Formula></div>}
    {error&&<div role="alert">{error}</div>}
    <select aria-label="参数研究条件" value={pencil.region??''}
      onChange={e=>edit({...pencil,region:(e.target.value||undefined) as MetricPencil['region']})}>
      <option value="">仅检查四面体可实现性</option>
      {Object.entries(centerRegions).map(([key,{label}])=><option key={key} value={key}>{label}</option>)}
    </select>
    <div className="study-row">
      <label style={{flex:1}}>参数 <Formula>t</Formula>
        <input aria-label="参数族的 t" maxLength={80} value={pencil.parameter}
          onChange={e=>edit({...pencil,parameter:e.target.value})}/>
      </label>
      <button disabled={!conditions} onClick={investigate}>研究可实现范围</button>
    </div>
    {reason&&<div role="alert">{reason}</div>}
    {model&&<div className="study-line"><Formula>{'V^2('+pencil.parameter+') = '+model.volumeSquare}</Formula></div>}
    <div className="study-row">
      <button disabled={!model} onClick={()=>model&&apply(model.edges)}>采用参数实例</button>
      <button onClick={()=>edit(undefined)}>移除参数族</button>
    </div>
  </details>;
}
