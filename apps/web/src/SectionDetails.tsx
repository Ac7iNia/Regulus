import {usePropertyOpen} from './PropertyBookmarks';
import {usePrecision} from './Precision';
import {Formula,RootInterval} from './Formula';
import {MathBlock,PropDrawer} from './PropertyPrimitives';
import type {Appearance,ConstructionResult,DisplayVector3,Equation,Section,SurfaceSection} from '@projective3d/contracts';

export function NonrealLayers({layers,offset=0,mode='indexed',slice=false}:{
  layers:Section['factors'];offset?:number;mode?:'indexed'|'count'|'restricted';slice?:boolean;
}){
  let last=offset;
  const nonreal=layers.filter(f=>f.nonReal);
  if(!nonreal.length)return null;
  return <>{nonreal.map(f=>{
    const first=last+1;
    last+=f.nonReal;
    return <div className="metric" key={f.multiplicity}>
      <div>
        <span>{mode==='indexed'?'非实根序号 '+first+'–'+last:(mode==='restricted'?'载线':'')+'非实根 '+f.nonReal+' 个'}</span>
        <span>{slice?'截面重数':'重数'} <Formula>{String(f.multiplicity)}</Formula></span>
      </div>
    </div>;
  })}
    {mode==='restricted'&&<div className="prop-note">这些根均在所选路径范围外.</div>}
    {mode==='count'&&<div className="prop-note">非实根尚不能精确提取.</div>}
  </>;
}

export function SectionDetails({section:s,positions}:{section:Section;positions?:readonly (DisplayVector3|null)[]}){
  const precision=usePrecision();
  if(s.contained)return <div className="object-state">整条路径满足方程</div>;
  return <div className="frame-data">
    {s.roots.map((root,i)=>{
      const position=positions?.[i];
      return <div className="metric" key={i}>
        <div><span>序号 <Formula>{String(i+1)}</Formula></span><span>重数 <Formula>{String(root.multiplicity)}</Formula></span></div>
        <RootInterval interval={root.interval} variable="t"/>
        <div className="prop-note">
          {root.ideal?'无穷远点':position?<Formula>{'\\approx ('+position.map(x=>Number(x.toPrecision(precision))).join(', ')+')'}</Formula>:'超出显示范围'}
          {!root.admissible&&' (不在所选路径上)'}
        </div>
      </div>;
    })}
    {!s.roots.length&&<div className="prop-note">没有实参数根</div>}
    <NonrealLayers layers={s.factors} mode={s.realPathOnly?'restricted':s.complexMap?'indexed':'count'}/>
    <PropDrawer name="detail:restriction" title="限制多项式 (升幂系数)">
      <MathBlock compact label="系数">
        <Formula>{s.coefficients.join(', ')}</Formula>
      </MathBlock>
      {s.factors.map(f=><MathBlock key={f.multiplicity} compact label={<><Formula>{String(f.multiplicity)}</Formula> 重因子</>}>
        <Formula>{'['+f.coefficients.join(', ')+']'}</Formula>
      </MathBlock>)}
      {(s.excludedBaseDegree>0||s.infinityMultiplicity>0)&&<div className="prop-note">
        {s.excludedBaseDegree>0&&'已剔除基点因子'}{s.excludedBaseDegree>0&&s.infinityMultiplicity>0?' · ':''}{s.infinityMultiplicity>0&&'含无穷远参数根'}
      </div>}
    </PropDrawer>
  </div>;
}

export function formula(poly:Equation['terms'],variables='uv'){
  const power=(x:string,k:number)=>k===0?'':k===1?x:x+String(k).split('').map(d=>'⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)]).join('');
  return poly.map(({powers,coefficient},i)=>{
    const negative=coefficient.startsWith('-'),c=coefficient.replace(/^-/,'');
    const term=powers.map((n,j)=>power(variables[j],n)).join('');
    return (negative?i?' - ':'-':i?' + ':'')+(term&&c==='1'?'':c)+term;
  }).join('')||'0';
}
export function SurfaceDetails({section:s}:{section:SurfaceSection}){
  const w=formula(s.world[3]);
  return <>
    {s.isolated&&<div className="object-state math-block compact">
      <div className="math-block-head"><span className="math-block-label">孤立实参数 ({s.isolated.uv.join(', ')})</span></div>
      <code className="math-slot"><Formula>{'('+s.isolated.coordinates.join(' : ')+')'}</Formula></code>
    </div>}
    <PropDrawer name="detail:parameter-domain" title="参数域方程">
      <MathBlock compact>
        <Formula>{formula(s.polynomial)+' = 0'}</Formula>
      </MathBlock>
      {w!=='1'&&<>
        <MathBlock compact label="齐次分母"><Formula>{'W = '+w}</Formula></MathBlock>
        <div className="prop-note">排除 <Formula>X, Y, Z, W</Formula> 同时为零的基点</div>
      </>}
    </PropDrawer>
  </>;
}

type EquationProps={
  result:Extract<ConstructionResult,{status:'valid'}>;
  view:Appearance;disabled:boolean;onChange:(patch:Partial<Appearance>)=>void;
};
export function SystemComponents({result,view,disabled,onChange}:EquationProps){
  const system=result.value.system!;
  const {common,commonCurve,factorWarning}=system;
  const warning=factorWarning&&<div className="object-state">{factorWarning}</div>;
  if(!common&&!commonCurve)return warning??null;
  const label=commonCurve?(common?'公共面和曲线':'公共曲线'):'公共曲面';
  return <section className="equation-split" aria-label="交集分解">
    {warning}
    {common&&<MathBlock compact label={common.degree===1?'公共平面':'公共曲面'} meta={result.commonReason}>
      <Formula>{formula(common.terms,'xyzw')+' = 0'}</Formula>
    </MathBlock>}
    {system.commonCurves?.map((pair,index)=><MathBlock key={index} compact
      label={'第 '+(index+1)+' 条公共曲线'+(pair.every(e=>e.degree===1)?' (直线)':'')}>
      {pair.map((e,i)=><Formula key={i}>{formula(e.terms,'xyzw')+' = 0'}</Formula>)}
    </MathBlock>)}
    {result.residualReason&&<div className="prop-note">{result.residualReason}</div>}
    {!!system.points.length&&<label className="field-label">显示部分<select aria-label="交集显示部分"
      disabled={disabled} value={view.intersectionView??'all'}
      onChange={e=>onChange({intersectionView:e.target.value==='all'?undefined:e.target.value as Appearance['intersectionView']})}>
      <option value="all">合并显示</option><option value="common">仅{label}</option><option value="residual">仅孤立点</option>
    </select></label>}
    <div className="prop-note">位于{label}之外</div>
  </section>;
}
export function EquationDetails({result,view,disabled,onChange}:EquationProps){
  const showEquations=usePropertyOpen('detail:equations');
  const equations=result.value.equations!,split=result.value.split,section=result.value.planeSection;
  const shared=split?.status==='shared'?split:undefined;
  const residual=shared?.quotients.every(q=>q.degree>0);
  const opacity=view.opacity??.28;
  const show=(eq:Equation)=>formula(eq.terms,'xyzw')+' = 0';
  if(result.value.absolute==='conic')return <MathBlock label="世界齐次方程">
    {equations.map((equation,i)=><Formula key={i}>{show(equation)}</Formula>)}
  </MathBlock>;
  const pencil=section?.weights&&formula(section.weights.flatMap((coefficient,i)=>coefficient==='0'?[]:
    [{coefficient,powers:[1-i,i]}]),shared?'UV':'FG');
  const simplePlane=equations.length===1&&equations[0].degree===1&&!shared&&!section;
  return <>
    {shared?<section className="equation-split" aria-label="交集分解">
      <MathBlock compact label={shared.common.degree===1?'公共平面':'公共曲面'} meta={result.commonReason}>
        <Formula>{show(shared.common)}</Formula>
      </MathBlock>
      {residual?<MathBlock compact label={shared.line?'余式直线':'余式交线'} meta={result.residualReason}>
        {shared.quotients.map((eq,i)=><Formula key={i}>{(pencil?(i?'V = ':'U = '):'')+show(eq)}</Formula>)}
        {shared.line?.contained&&<span className="prop-note">直线已包含在公共曲面中</span>}
      </MathBlock>:<div className="prop-note">交集为整个公共曲面</div>}
      {equations.some(e=>e.frame||e.sourceChart)&&<div className="prop-note">分解使用世界齐次坐标</div>}
      {residual&&<label className="field-label">显示部分<select aria-label="交集显示部分" disabled={disabled}
        value={view.intersectionView??'all'} onChange={e=>onChange({intersectionView:e.target.value==='all'?undefined:e.target.value as Appearance['intersectionView']})}>
        <option value="all">合并显示</option><option value="common">仅公共曲面</option>
        <option value="residual">{shared.line?'仅余式直线':'仅余式交线'}</option>
      </select></label>}
      {result.commonMap&&(!residual||view.intersectionView!=='residual')&&<label className="field-label">面不透明度
        <input aria-label="公共曲面不透明度" type="range" min=".05" max="1" step=".01" value={opacity}
          disabled={disabled} onChange={e=>onChange({opacity:Number(e.target.value)})}/>
        <output>{Math.round(opacity*100)}%</output>
      </label>}
    </section>:split?.status==='coprime'?<div className="object-state">无公共曲面因子</div>:null}
    {section&&<PropDrawer name="detail:plane-section" title={pencil?'二次曲面束中的二重平面':section.support.degree<section.restriction.degree?'平面截式含重因子':'平面截式'}>
      {equations.some(e=>e.frame||e.sourceChart)&&<div className="prop-note">世界齐次坐标</div>}
      {pencil&&<MathBlock compact label="束组合"><Formula>{pencil+' = ('+formula(section.plane.terms,'xyzw')+')²'}</Formula></MathBlock>}
      <MathBlock compact label="平面方程"><Formula>{show(section.plane)}</Formula></MathBlock>
      <MathBlock compact label="截面方程"><Formula>{show(section.restriction)}</Formula></MathBlock>
      {section.support.degree<section.restriction.degree&&<MathBlock compact label="去掉重因子后"><Formula>{show(section.support)}</Formula></MathBlock>}
    </PropDrawer>}
    {simplePlane?<MathBlock label={equations[0].frame?'重心齐次方程':'世界齐次方程'}>
      <Formula>{show(equations[0])}</Formula>
    </MathBlock>:<PropDrawer name="detail:equations"
      title={equations.length===2?'原方程组 ('+equations.map(e=>e.degree+' 次').join(', ')+')':equations[0].degree+' 次齐次方程'}>
      {showEquations&&equations.map((eq,i)=><MathBlock key={i} compact
        label={equations.length===2?(i?'方程 G':'方程 F'):undefined} meta={eq.frame||eq.sourceChart?'重心坐标':'世界坐标'}>
        <Formula>{eq.sourceChart?formula(eq.sourceChart.affine.map(t=>({
          coefficient:t.coefficient,powers:[...t.powers,eq.degree-t.powers.reduce((a,b)=>a+b,0)]
        })),'xyzwh')+' = 0, h = x+y+z+w':show(eq)}</Formula>
      </MathBlock>)}
    </PropDrawer>}
  </>;
}
