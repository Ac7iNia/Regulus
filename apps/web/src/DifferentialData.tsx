import {useState,type ReactNode} from 'react';
import type {GeometryValue,NumericPair,TensorValue} from '@projective3d/contracts';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {PropDrawer,PropRow} from './PropertyPrimitives';
import {odeSolverNames,terminationLabel} from './objectExport';
import {usePrecision} from './Precision';
import './intrinsic-data.css';

type Props={value:GeometryValue;precision:number;chart:boolean};
export function DifferentialData({value,precision,chart}:Props){
  const frame=value.localFrame,scale=value.arcScale;
  const number=(x:number)=>Number(x.toPrecision(precision)).toString().replace(/e\+?(-?\d+)/,'\\times 10^{$1}');
  const row=(label:string,symbol:string,v?:number|readonly number[])=>v===undefined?null:
    <PropRow label={label} math stacked={label.length>4}>
      <div className={typeof v==='number'?undefined:'frame-components'}>
        {typeof v==='number'?<Formula>{symbol+'\\approx '+number(v)}</Formula>:
          v.map((x,i)=><Formula key={i}>{(i===0?symbol+'\\approx (':'\\,')+number(x)+(i===v.length-1?')':',')}</Formula>)}
      </div>
    </PropRow>;
  if(scale)return <>{row('总弧长','s',scale.length)}{row('刻度间隔','\\Delta s',scale.length/scale.divisions)}</>;
  if(value.conjugate){
    const {events,index,width}=value.conjugate;
    return <>
      {property('Morse 指数',<Formula>{String(index)}</Formula>,true)}
      {row('重数分辨限','\\delta',width)}
      {!!events.length&&<PropDrawer name="detail:conjugate-events" title="共轭时刻明细" meta={events.length+' 处'}>
        {events.map(({time,multiplicity,width,endpoint},i)=><div className="metric" key={i}>
          {row(endpoint?'共轭时刻 (与终点不可分辨)':'共轭时刻','t_{'+(i+1)+'}',time.hi)}
          {property('数值重数',<Formula>{String(multiplicity)}</Formula>,true)}
          {row('簇宽','\\Delta t',width)}
        </div>)}
      </PropDrawer>}
    </>;
  }
  if(value.cutLocus){
    const {prototype,radius,truncated,residual}=value.cutLocus;
    if(prototype)return property('解析切割轨迹',{'sphere':'对跖点','cylinder':'对侧母线','flat-torus':'Voronoi 胞腔边界','developed-plane':'全局展平, 切割轨迹为空','hadamard-plane':'完备非正曲率, 切割轨迹为空'}[prototype]);
    return <>{property('切割轨迹','数值切割轨迹候选 (不保证全局完备)')}{row('搜索半径','r',radius)}
      {property('搜索截断',truncated?'是':'否')}{row('汇合残差','d',residual)}</>;
  }
  if(value.conjugateLocus){
    const {radius,truncated}=value.conjugateLocus;
    return <>{row('搜索半径','r',radius)}{property('边界截断',truncated?'是':'否')}</>;
  }
  if(value.geodesic){
    const {method,start,end,steps,switches,termination}=value.geodesic;
    return <>
      {property('积分区间',<Formula>{'['+number(start)+', '+number(end)+']'}</Formula>,true)}
      {property('求解器',odeSolverNames[method])}
      {property('积分步数',<Formula>{String(steps)}</Formula>,true)}
      {property('换图次数',<Formula>{String(switches)}</Formula>,true)}
      {termination&&property('终止原因',terminationLabel(termination))}
    </>;
  }
  if(value.vectorField){
    const {vectors}=value.vectorField;
    if(value.jacobi)return <>{row('初始变分','J(0)',vectors[0])}{row('终点变分','J(t_{max})',vectors.at(-1))}
      {property('求解器',odeSolverNames[value.jacobi.method])}{property('换图次数',<Formula>{String(value.jacobi.switches)}</Formula>,true)}</>;
    return <>{row('初始向量','V_0',vectors[0])}{row('终点向量','V_1',vectors.at(-1))}</>;
  }
  if(value.flowVector)return row('向量分量','V',value.previewVector);
  if(!frame)return row('单位法向','n',value.previewVector);
  return <div className="coordinate-values" aria-label={frame.type==='curve'?'曲线微分量':'曲面微分量'}>
    {frame.type==='curve'?<>
      {row('曲率','\\kappa',frame.curvature)}
      {row('挠率','\\tau',frame.torsion)}
      {row('参数','t',frame.parameter)}
      <PropDrawer name="detail:differential-vectors" title="活动标架向量">
        {row('标架原点','P',frame.point)}
        {row('切向','T',frame.tangent)}
        {row('主法向','N',frame.normal)}
        {row('副法向','B',frame.binormal)}
      </PropDrawer>
    </>:<>
      {row('主曲率','(k_1,k_2)',frame.principal)}
      {row('高斯曲率','K',frame.gaussian)}
      {row('平均曲率','H',frame.mean)}
      {row('参数','(u,v)',frame.parameters)}
      <PropDrawer name="detail:differential-vectors" title="曲面标架向量">
        {chart&&row('参数切向','r_u',frame.du)}
        {chart&&row('参数切向','r_v',frame.dv)}
        {row('标架原点','P',frame.point)}
        {row('单位法向','n',frame.normal)}
        {row('第一主向','e_1',frame.directions?.[0])}
        {row('第二主向','e_2',frame.directions?.[1])}
      </PropDrawer>
    </>}
    {frame.reason&&<p className="object-state">{frame.reason}</p>}
  </div>;
}

const pairText=(x:NumericPair,precision:number)=>String(Number((x.hi+x.lo).toPrecision(precision)));
function property(label:ReactNode,content:ReactNode,math=false){
  const stacked=typeof label==='string'&&label.length>4;
  return <PropRow label={label} math={math} stacked={stacked}>{content}</PropRow>;
}

function TensorSlice({tensor,precision}:{tensor:TensorValue;precision:number}){
  const [page,setPage]=useState(0);
  const {rank:[up,down],dimension:n,components,tensorKind}=tensor;
  const rank=up+down,rows=rank?n:1,cols=rank>1?n:1;
  const pages=components.length/(rows*cols),index=Math.min(page,pages-1);
  const prefix=Array.from({length:Math.max(0,rank-2)},(_,k)=>String(1+Math.floor(index/n**(rank-k-3))%n));
  const symbol=tensorKind==='connection'?'Γ':'T';
  const axes=rank>1?['i','j']:rank?['i']:[];
  const slots=[...prefix,...axes];
  const slice=(symbol==='Γ'?'\\Gamma':'T')+(up?'^{'+slots.slice(0,up).join(',')+'}':'')+
    (down?'_{'+slots.slice(up).join(',')+'}':'');
  return <div className="intrinsic-components">
    <div className="intrinsic-header">
      <span aria-live="polite"><Formula>{slice+'\\approx'}</Formula></span>
      {pages>1&&<div className="intrinsic-pager">
        <button type="button" title="上一切片" aria-label="上一切片" disabled={!index}
          onClick={()=>setPage(index-1)}><Icon name="left" size={15}/></button>
        <output aria-label="当前切片">{index+1} / {pages}</output>
        <button type="button" title="下一切片" aria-label="下一切片" disabled={index+1>=pages}
          onClick={()=>setPage(index+1)}><Icon name="right" size={15}/></button>
      </div>}
    </div>
    <div className="matrix-result">
      <table aria-label={tensorKind==='connection'?'联络系数':'张量分量'}><tbody>
        {Array.from({length:rows},(_,i)=><tr key={i}>
          {Array.from({length:cols},(_,j)=>{
            const x=components[(index*rows+i)*cols+j];
            const indices=[...prefix,...[String(i+1),String(j+1)].slice(0,axes.length)];
            const text=symbol+(rank?'['+indices.join(', ')+']':'')+' ≈ '+(x.hi+x.lo);
            return <td key={j} title={text} aria-label={text}><Formula>{pairText(x,precision)}</Formula></td>;
          })}
        </tr>)}
      </tbody></table>
    </div>
  </div>;
}

export function IntrinsicData({value}:{value:GeometryValue}){
  const precision=usePrecision(),{metric:m,tensor:t}=value;
  const data=m??t;
  if(!data)return null;
  const tuple=(x:readonly NumericPair[])=>'('+x.map(y=>pairText(y,precision)).join(', ')+')';
  const connection=t?.tensorKind==='connection';
  const metricRows=m?.expressions?(data.dimension===2&&m.expressions.length===3?
    [[m.expressions[0],m.expressions[1]],[m.expressions[1],m.expressions[2]]]:
    data.dimension===3&&m.expressions.length===6?
    [[m.expressions[0],m.expressions[1],m.expressions[2]],[m.expressions[1],m.expressions[3],m.expressions[4]],[m.expressions[2],m.expressions[4],m.expressions[5]]]:
    undefined):undefined;
  return <div className="intrinsic-data" role="group" aria-label={m?'度量属性':connection?'联络属性':'张量属性'}>
    {property('坐标图',data.chartId)}
    {m&&<>
      {property('度量',m.dimension+'D '+(m.lattice?'平坦环面':m.source==='induced'?'诱导度量':'自定义度量'))}
      {property('符号差',m.signature==='riemannian'?'黎曼 (逐点正定)':'非退化')}
      {m.bounds&&property('定义域',Array.from({length:m.dimension},(_,i)=>
        <div key={i}><Formula>{'uvw'[i]+' \\in ['+m.bounds![2*i]+', '+m.bounds![2*i+1]+']'}</Formula></div>),true)}
      {m.lattice&&property('周期基',<><div><Formula>{tuple(m.lattice.slice(0,2))}</Formula></div><div><Formula>{tuple(m.lattice.slice(2))}</Formula></div></>,true)}
      {m.transitions?.map((tr,i)=><div key={i}>{property('换图',tr.from+' → '+tr.to)}</div>)}
    </>}
    {t&&<>
      {property('类型',connection?'Levi-Civita 联络':<><Formula>{'('+t.rank.join(', ')+')'}</Formula> 型张量</>)}
      {property(t.dimension<t.point.length?'世界点':'坐标',<Formula>{tuple(t.point)}</Formula>,true)}
    </>}
    {property('精度',<><Formula>\approx</Formula> {value.precision?.mode??data.mode}</>)}
    {metricRows&&<div className="math-block compact">
      <div className="math-block-head"><span className="math-block-label">度量矩阵</span></div>
      <div className="matrix-result"><table aria-label="度量矩阵"><tbody>
        {metricRows.map((row,i)=><tr key={i}>{row.map((expr,j)=><td key={j}><Formula>{expr}</Formula></td>)}</tr>)}
      </tbody></table></div>
    </div>}
    {t&&<TensorSlice key={t.rank.join('/')+'/'+t.dimension} tensor={t} precision={precision}/>}
  </div>;
}
