import type {Equation,GeometryValue,IdealSolution} from '@projective3d/contracts';
import {Formula,RootDefinition} from './Formula';
import {exactNumber} from './MatrixEditor';
import {MathBlock,PropDrawer} from './PropertyPrimitives';
import {formula,NonrealLayers} from './SectionDetails';

const fields={rational:'有理数','real-algebraic':'实代数数',complex:'复数'};
function polynomialText(e:Equation){
  const terms=e.terms.map(t=>/^-?\d+(?:\/\d+)?$/.test(t.coefficient)?t:
    {...t,coefficient:'('+t.coefficient+')'});
  return formula(terms,'xyzw');
}
const equationText=(e:Equation)=>polynomialText(e)+' = 0';

export function PlaneComponentDetails({data}:{data:NonNullable<GeometryValue['planeComponents']>}){
  const plane=equationText(data.plane);
  return <PropDrawer name="detail:list" title="截线分量" meta="世界齐次坐标" open>
    {!data.complete&&<div className="object-state">{data.warning??'部分余式尚未分解'}</div>}
    <MathBlock compact label="截平面"><Formula>{plane}</Formula><RootDefinition source={plane}/></MathBlock>
    {data.items.map((item,i)=>{
      const {field,degree,multiplicity,conjugate,equation,line,unresolved}=item;
      const label=(unresolved?'余式 ':'分量 ')+(i+1)+' · '+degree+' 次';
      const meta=[fields[field],conjugate&&'共轭分量 '+conjugate,
        unresolved?(multiplicity>1&&'指数 '+multiplicity):'重数 '+multiplicity].filter(Boolean).join(' · ');
      const pair=item.complexEquation;
      const source=pair?'('+polynomialText(pair.real)+') + i ('+polynomialText(pair.imaginary)+') = 0':
        equation?equationText(equation):line?.plucker&&'('+line.plucker.map(exactNumber).join(' : ')+')';
      return <MathBlock key={i} compact label={label} meta={meta}>
        {!equation&&line?.plucker&&<span className="prop-note">非实直线的 Plücker 坐标</span>}
        {source&&<><Formula>{source}</Formula><RootDefinition source={source}/></>}
      </MathBlock>;
    })}
  </PropDrawer>;
}

export function SpaceComponentDetails({data}:{data:NonNullable<GeometryValue['spaceComponents']>}){
  return <PropDrawer name="detail:list" title="交线分量" meta="世界齐次坐标" open>
    {data.items.map(({degree,multiplicity,real,line,complexSection:c,equations},i)=>{
      const sources=line?.plucker?['('+line.plucker.map(exactNumber).join(' : ')+')']:
        c?[equationText(c.plane),'('+polynomialText(c.real)+') + i ('+polynomialText(c.imaginary)+') = 0']:
        equations?.map(equationText);
      return <MathBlock key={i} compact label={'分量 '+(i+1)+' · '+degree+' 次'}
        meta={(real?'实分量':'非实分量')+' · 重数 '+multiplicity}>
        {line?.plucker&&<span className="prop-note">Plücker 坐标</span>}
        {sources?.map((s,j)=><div key={j}><Formula>{s}</Formula><RootDefinition source={s}/></div>)}
      </MathBlock>;
    })}
  </PropDrawer>;
}

const singularTypes={crossing:'普通结点','isolated-real':'孤立实点',cusp:'尖点',tacnode:'相切双点',
  'tangent-branches':'相切分支',multiple:'多重奇点',space:'空间曲线奇点',
  node:'普通二重点',degenerate:'退化奇点',higher:'高重奇点'};
export function SingularityDetails({value}:{value:GeometryValue}){
  const s=value.singularity;
  if(!s)return null;
  const details=[['重数',value.multiplicity],['分支',s.branches===s.realBranches?undefined:s.branches],['实分支',s.realBranches],
    ['切触阶',s.contactOrder],['Milnor 数',s.milnor],['Tjurina 数',s.tjurina],
    ['Jacobian 秩',s.jacobianRank],['Hessian 秩',s.jacobianRank===0?undefined:s.rank]] as const;
  return <div className="prop-summary-bar">
    <strong>{singularTypes[s.subtype??s.kind]}</strong>
    {s.localReason&&<span>{s.localReason}</span>}
    {details.map(([label,n])=>n!==undefined&&<span key={label}>{label} <Formula>{String(n)}</Formula></span>)}
  </div>;
}

// Match ComplexSectionPoint. Slots are distinct points, including a known
// but unavailable chart, and never the length counted with multiplicity.
function slots(c:IdealSolution){
  if(c.nonRealReason&&c.supportDegree!==undefined)return c.supportDegree-c.roots.length;
  return c.complexRoots?.length??c.complex?.factors.reduce((n,f)=>n+f.nonReal,0)??0;
}
export function ChartNonreal({charts,index}:{charts:IdealSolution[];index:number}){
  const c=charts[index];
  if(c.nonRealReason&&c.supportDegree!==undefined){
    // A layer is a set of roots of one separator, not an ordered
    // list of coordinates. Never attach extraction indices to it.
    if(!index||!c.nonRealLengthLayers?.length)return null;
    return <>{c.nonRealLengthLayers.map(({count,multiplicity,localMultiplicity},i)=><div key={i}>
      <span>非实根 {count} 个</span>
      <span>截面重数 <Formula>{String(multiplicity)}</Formula> · 局部长度 <Formula>{String(localMultiplicity)}</Formula></span>
    </div>)}</>;
  }
  const offset=charts.slice(0,index).reduce((n,chart)=>n+slots(chart),0);
  if(!c.complexRoots)return c.complex?<NonrealLayers layers={c.complex.factors} slice={index>0} offset={offset}/>:null;
  // Preserve the solver's order even when equal multiplicities occur in
  // several nonconsecutive runs. Avoid rendering hundreds of coordinates.
  const groups:{start:number;end:number;multiplicity:number;localMultiplicity?:number}[]=[];
  c.complexRoots.forEach(({multiplicity,localMultiplicity},i)=>{
    const last=groups.at(-1),end=offset+i+1;
    if(last&&last.multiplicity===multiplicity&&last.localMultiplicity===localMultiplicity)last.end=end;
    else groups.push({start:end,end,multiplicity,localMultiplicity});
  });
  return <>{groups.map(({start,end,multiplicity,localMultiplicity})=><div key={start}>
    <span>非实根 {end-start+1} 个 · 序号 {start}{end!==start&&'–'+end}</span>
    <span>{index?'截面重数':'重数'} <Formula>{String(multiplicity)}</Formula>
      {index>0&&localMultiplicity!==undefined&&<> · 局部长度 <Formula>{String(localMultiplicity)}</Formula></>}</span>
  </div>)}</>;
}
