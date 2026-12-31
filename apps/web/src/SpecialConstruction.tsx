import {useState,type ReactNode} from 'react';
import {chartBasis,chartShift,displayModels,exactParameters,generalModels,specialModels,type DisplayModel,type SpecialModel} from './specialCharts';
import {Icon} from './Icon';
import {Formula} from './Formula';
import {hoverSelect} from './wheelSelect';
import type {Dot,Row} from './lineSpaceMath';
import {pointAt} from './lineAtlas';

const cuts={
  fiber:[['AxisStar','点星',[0]],['AxialField','平面线场',[1]],['AxialPencil','含轴直线束',[0,1]]],
  section:[['AxisStar','点星',[2]],['SectionPencil','截点直线束',[0,1]]],
  projection:[['ChartCongruence','双准线定线性线汇',[2]],['SumRegulus','等和 Regulus',[0,2]],['DifferenceRegulus','等差 Regulus',[1,2]]]
} as const;

const show=(x:number)=>String(Number(x.toPrecision(5)));
function Determinant({symmetric}:{symmetric:boolean}){
  const [p,r,q]=symmetric?['p','r','q']:['t+x','y','t-x'];
  return <span className="special-determinant">
    <Formula>{symmetric?'[1:p:r:q]':'[1:x:y:t]'}</Formula>
    <span className="special-matrix" role="math" aria-label={'行列式 ('+p+', '+r+'), ('+r+', '+q+')'}>
      <Formula>{p}</Formula><Formula>{r}</Formula><Formula>{r}</Formula><Formula>{q}</Formula>
    </span>
    <Formula>{symmetric?'=pq-r²':'=t²-x²-y²'}</Formula>
  </span>;
}
export function SpecialKey({model,change,point,slot,alternate,axis,switchChart,layers,children,recommend,jump,closeLayers}:{
  model:DisplayModel;change(m:DisplayModel):void;point?:Dot;slot:number;alternate?:number;axis:boolean;switchChart(i:number):void;
  layers:ReactNode;closeLayers():void;children?:ReactNode;recommend?:number;jump(slot:number):void
}){
  const [compact,fold]=useState(false);
  const {axes,labels}=displayModels[model],values=point&&pointAt(point);
  const general=model in generalModels;
  const [A,B,C,D]=chartBasis(slot);
  return <div className="special-key" role="group" aria-label="参数坐标" data-compact={compact||undefined}>
    {!compact&&<>
    <div className="special-picker">
      <select aria-label={general?'一般线丛参数化':'特殊线丛参数化'} ref={hoverSelect} value={model}
        onChange={e=>change(e.target.value as DisplayModel)}>
        {Object.entries(general?generalModels:specialModels).map(([id,info])=><option key={id} value={id}>{info.title}</option>)}
      </select>
      <span>图 <Formula>{String(slot)}</Formula></span>
    </div>
    <div className="special-readout">
      {axes.map((axis,i)=><span key={axis} title={labels[i]+(values?' ≈ '+values[i]:'')}>
        <span className="axis-symbol"><Formula>{axis}</Formula></span>
        {model==='symmetric'?<Formula>{'='+labels[i]}</Formula>:labels[i].split(' ')[0]}
        {values&&<b><Formula>{'≈'+show(values[i])}</Formula></b>}
      </span>)}
    </div>
    {axis?<div>轴线不对应唯一的参数点</div>:alternate!==undefined?
      <button onClick={()=>switchChart(alternate)}>查看所选直线 · 切到图 {alternate}</button>:
    <div className="special-relation">
      {model==='fiber'?<>轴点 <Formula>{A+'+s'+B}</Formula> &nbsp; 过轴平面 <Formula>{'⟨A₀A₁, '+C+'+m'+D+'⟩'}</Formula></>:
        model==='section'?<>截点 <Formula>{C+'+u'+D+'+v'+B}</Formula> &nbsp; 轴点 <Formula>{A+'+s'+B}</Formula></>:
        model==='projection'?<Formula>a=(s+m)/2, b=(s-m)/2</Formula>:
        <Determinant symmetric={model==='symmetric'}/>}
    </div>}
    {recommend!==undefined&&recommend!==slot&&<div className="special-recommend">
      投影中心在族内 <button type="button" onClick={()=>jump(recommend)}>切到保次图 {recommend}</button>
    </div>}
    </>}
    <div className="special-layer-toggle">
      <button type="button" className="icon-button" aria-label={compact?'展开图例':'收起图例'} title={compact?'展开图例':'收起图例'}
        aria-expanded={!compact} onClick={()=>{if(!compact&&children)closeLayers();fold(!compact);}}>
        <Icon name={compact?'down':'up'} size={15}/>
      </button>
      {layers}
    </div>
    {children&&<div className="special-layer-list">{children}</div>}
  </div>;
}

type Props={model:SpecialModel;slot:number;frame?:Row[];ready:boolean;create(tool:string,args:string[]):void;
  preview(args?:{values:string[];fixed:readonly number[]}):void};
export function SpecialConstruction({model,slot,frame,ready,create,preview}:Props){
  const {axes,labels}=specialModels[model];
  const [values,set]=useState(['0','0','0']);
  const basis=chartBasis(slot),[A,B,C,D]=basis,k=chartShift(slot);
  const params=exactParameters(model,values);
  const guides=(fixed:readonly number[])=>{
    const start=()=>preview({values,fixed}),stop=()=>preview();
    return {onPointerEnter:start,onPointerLeave:stop,onFocus:start,onBlur:stop};
  };
  return <>
    <div className="special-equation">
      <div>轴线 <Formula>A₀A₁</Formula> &nbsp; 成员 <Formula>L=PQ</Formula></div>
      {k&&<>
        <div><Formula>{'k='+k}</Formula> &nbsp; <Formula>A′=A₁+kA₀</Formula></div>
        <div><Formula>B′=B₁+k²B₀+k⁴A₀</Formula></div>
      </>}
      <div><Formula>{'P='+A+'+s'+B}</Formula></div>
      <div><Formula>{'Q='+C+(model==='section'?'+u'+D+'+v'+B:'+m'+D+'+t'+B)}</Formula></div>
      {model==='projection'&&<>
        <div>投影中心 <Formula>{B+D}</Formula> &nbsp; 原点 <Formula>{A+C}</Formula></div>
        <div><Formula>s=a+b, m=a-b</Formula></div>
        <div>第二准线 <Formula>{'('+C+'+t'+B+')'+D}</Formula></div>
      </>}
      {model==='section'&&<div>截平面 <Formula>{B+C+D}</Formula> &nbsp; 轴与截平面交于 <Formula>{B}</Formula></div>}
      {model==='fiber'&&<div>相交 <Formula>(s-s_0)(m-m_0)=0</Formula></div>}
    </div>
    {frame&&<details><summary>图 {slot} 的世界齐次基</summary>
      {frame.map((p,i)=><div key={basis[i]}><Formula>{basis[i]+'≈('+p.map(show).join(':')+')'}</Formula></div>)}
    </details>}
    <div className="special-inputs">
      {axes.map((axis,i)=><label key={axis}><span><Formula>{axis}</Formula> {labels[i].split(' ')[0]}</span>
        <input aria-label={'参数 '+axis} maxLength={96} spellCheck={false} value={values[i]}
          onChange={e=>set(values.map((x,j)=>j===i?e.target.value:x))}/>
      </label>)}
    </div>
    {!params&&<div role="alert">请输入整数, 小数或分母非零的分数.</div>}
    <div className="special-cuts">
      <button type="button" className="line-primary" disabled={!ready||!params} {...guides([0,1,2])}
        onClick={()=>params&&create('ComplexMember',[...params.member,String(slot)])}>创建成员直线</button>
      {cuts[model].map(([id,name,indices])=><div key={id}>
        <button disabled={!ready||!params} {...guides(indices)}
          onClick={()=>params&&create(id,[...indices.map(i=>params.display[i]),String(slot)])}>创建{name}</button>
        <span>固定 <Formula>{indices.map(i=>axes[i]).join(', ')}</Formula></span>
      </div>)}
    </div>
  </>;
}
