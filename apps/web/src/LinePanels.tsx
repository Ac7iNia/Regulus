import {useRef,useState,type ReactNode} from 'react';
import {exactNumber as exact} from './MatrixEditor';
import {LineRelations} from './LineRelations';
import {Formula} from './Formula';
import {ToolSelect} from './ToolSelect';
import {minors} from './lineSpaceMath';
import type {Study} from './lineStudy';
type Create=(op:string,inputs:string[],args?:string[],pin?:boolean)=>void;
type Option={id:string;name:string};
type SearchProps={
  link(id:string,remove?:()=>void):ReactNode;
  selected:string|null;createLine:boolean;
  study:Study;options:Option[];lineIds:string[];
  name(id:string):string;selection:string[];setSelection(ids:string[]):void;
  create:Create;enabled:boolean;test(values:string[]):void;pending:boolean;
};
export function LineAnalysis({link,study,selected,createLine,options,lineIds,name,selection,setSelection,create,enabled,test,pending}:SearchProps){
  const [values,edit]=useState(['1','0','0','0','0','0']);
  const {span,pair,groups}=study,n=selection.length,lines=selection.filter(id=>lineIds.includes(id));
  const independent=!pending&&enabled;
  const currentTest=study.test?.values.every((v,i)=>v===values[i])?study.test:undefined;
  const allLines=n===lines.length;
  const [checked,setChecked]=useState(false);
  const search=groups?.filter(g=>g.length>=2);
  return <div className="line-analysis">
    <div className="line-bar">
    <ToolSelect label="加入分析" value="" disabled={n>=5} placeholder="加入直线或直线族"
      options={options.filter(o=>!selection.includes(o.id)).map(o=>({value:o.id,label:o.name,formula:true}))}
      change={id=>setSelection([...selection,id])}/>
    {n<5&&selected&&!selection.includes(selected)&&options.some(o=>o.id===selected)&&
      <button onClick={()=>setSelection([...selection,selected])}>加入 <Formula>{name(selected)}</Formula></button>}
    <button disabled={!n} onClick={()=>setSelection([])}>清空</button></div>
    <div className="line-bar">{selection.map(id=>link(id,()=>setSelection(selection.filter(i=>i!==id))))}</div>
    {pending&&n>0?<span>计算中</span>:<>
      {n>=2&&<LineRelations study={study} selection={selection} lines={lines} name={name} link={link}/>}
      {search?.map((ids,i)=><div key={i} className="line-bar">
        <span>{[...selection.slice(0,2),...ids].map((id,j)=><span key={id}>{j>0?', ':''}<Formula>{name(id)}</Formula></span>)} 同属一个 Regulus.</span>
        <button disabled={!independent} onClick={()=>create('LineSpan',[...selection.slice(0,2),ids[0]])}>提取 Regulus</button></div>)}
      {n===2&&pair&&!pair.meet&&!search?.length&&<p>{groups?'未找到同属一个 Regulus 的四条直线':'暂时无法判断是否同属一个 Regulus'}</p>}
      <div className="line-bar">
        {n>=2&&<button disabled={!independent||!span} onClick={()=>create('@span',selection)}>创建张成直线族</button>}
        {n>=2&&span&&span.constraints.length>0&&<button disabled={!independent}
          onClick={()=>create('@basis',selection,[],true)}>{span.constraints.length===1?'设为基准线丛':'选取包含它们的线丛'}</button>}
        {allLines&&n>0&&<button disabled={!independent} onClick={()=>create(n===4?'Transversals':'Transversals'+n,lines)}>公共截线</button>}
        {n===2&&!lines.length&&<button disabled={!independent} onClick={()=>create('IntersectFamilies',selection)}>创建交集</button>}
      </div>
    </>}
    <details><summary>Klein 二次关系</summary>
      <div className="line-math"><Formula>Q=p_12 p_34-p_13 p_24+p_14 p_23</Formula></div>
      <div className="line-bar line-fields">{minors.map((k,i)=><label key={k}><Formula>{'p_'+k}</Formula>
        <input aria-label={'Klein p'+k} type="text" value={values[i]} onChange={e=>{setChecked(false);edit(values.map((v,j)=>i===j?e.target.value:v));}}/></label>)}</div>
      {!pending&&currentTest&&<p className="line-conclusion"><Formula>{'Q='+exact(currentTest.q)}</Formula>. {currentTest.line?
        '这组坐标表示一条直线. 它的极超平面对应以该直线为轴的特殊线丛.':'这组坐标不表示直线. 它的极超平面对应一般线丛.'}</p>}
      {!pending&&study.testError&&checked&&<p>请检查六个分量是否都能求值, 并确保它们不全为零.</p>}
      <div className="line-bar">
        <button onClick={()=>{setChecked(true);test([...values]);}}>检验</button>
        <button disabled={!enabled||!currentTest||pending} onClick={()=>currentTest&&create('LineComplex',[],currentTest.polar.map(v=>typeof v==='string'?v:v[1]==='0'?v[0]:'Complex('+v.join(',')+')'))}>创建极超平面线丛</button>
        {currentTest?.line&&<button disabled={!createLine||!enabled||pending}
          title={!createLine?'请先导入 basic':'按世界 Plücker 坐标创建'} onClick={()=>create('PluckerLine',[],values)}>创建直线</button>}
      </div>
    </details>
  </div>;
}

function parameter(angle:number){
  const a=angle*Math.PI/180;
  return [Math.round(4096*Math.cos(a)),Math.round(4096*Math.sin(a))];
}

export function ComplexPencil({args,name,commit}:{args:readonly string[];name:string;commit(args:string[],key:symbol):void}){
  const key=useRef<symbol|undefined>(undefined);
  const [i,j,s,t]=args;
  const angle=Math.round(Math.atan2(Number(t),Number(s))*180/Math.PI);
  if(i===j||!Number.isFinite(angle))return null;
  return <div className="line-bar">
    <Formula>{name+': ('+i+','+j+')'}</Formula>
    <input aria-label="调整基准线丛" type="range" min={0} max={180} step={1} value={angle<0?angle+180:angle}
      onPointerDown={()=>key.current=Symbol()} onPointerUp={e=>{key.current=undefined;e.currentTarget.blur();}} onPointerCancel={()=>key.current=undefined}
      onChange={e=>commit([i,j,...parameter(+e.target.value).map(String)],key.current??Symbol())}/>
    <output><Formula>{s+' : '+t}</Formula></output>
  </div>;
}
