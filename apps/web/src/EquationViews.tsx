import {useContext,useState,type ReactNode} from 'react';
import type {Appearance,ConstructionDefinition,ConstructionResult,Equation,ExactComplexInput,GeometryValue} from '@projective3d/contracts';
import {numericQuadricMatrix,numericQuadricType,quadricType} from './quadricTypes';
import {acceptsValue} from '@projective3d/library';
import {coefficient,divide,encode} from '@projective3d/library';
import {Formula,MathText,RootDefinition} from './Formula';
import {rootScope} from './isolatedRoot';
import {exactNumber} from './MatrixEditor';
import {pluckerLabels} from './lineCoordinates';
import {formula} from './SectionDetails';
import {compactWeightTerms} from './weightTransfer.ts';
import {CoordGrid,MathBlock,ModeSwitch,PropRow} from './PropertyPrimitives';
import {InfinityFocus} from './InfinityFocus';
import {Icon} from './Icon';

type Valid=Extract<ConstructionResult,{status:'valid'}>;
const planeVars=['x','y','z','w'] as const;
const planeKeys=['1000','0100','0010','0001'] as const;
const quadricKeys=['2000','0200','0020','0002','1100','1010','1001','0110','0101','0011'] as const;
const quadricPowers:readonly [number,number,number,number][]=[
  [2,0,0,0],[0,2,0,0],[0,0,2,0],[0,0,0,2],[1,1,0,0],[1,0,1,0],[1,0,0,1],[0,1,1,0],[0,1,0,1],[0,0,1,1]
];
const rationalPattern=/^-?\d+(?:\/\d+)?$/;
function halfString(s:string){
  if(s==='0')return '0';
  if(rationalPattern.test(s))return encode(divide(coefficient(s),[2n,1n]));
  return '('+s+')/2';
}
function halfInput(z:ExactComplexInput):ExactComplexInput{
  return typeof z==='string'?halfString(z):[halfString(z[0]),halfString(z[1])];
}
function QuadricMatrix({coeffs,label,format}:{coeffs:readonly ExactComplexInput[];label:string;format?:(s:string)=>string}){
  const [xx,yy,zz,ww,xy,xz,xw,yz,yw,zw]=coeffs;
  const rows:ExactComplexInput[][]=[
    [xx,halfInput(xy),halfInput(xz),halfInput(xw)],
    [halfInput(xy),yy,halfInput(yz),halfInput(yw)],
    [halfInput(xz),halfInput(yz),zz,halfInput(zw)],
    [halfInput(xw),halfInput(yw),halfInput(zw),ww],
  ];
  const cell=(z:ExactComplexInput)=>format?format(exactNumber(z)):exactNumber(z);
  return <div className="matrix-result"><table aria-label={label}><tbody>
    {rows.map((row,i)=><tr key={i}>{row.map((z,j)=><td key={j}><Formula>{cell(z)}</Formula></td>)}</tr>)}
  </tbody></table></div>;
}
function extractTerms(eq:Equation,keys:readonly string[]){
  const entries=new Map(eq.terms.map(t=>[t.powers.join(''),t.coefficient]));
  return keys.map(k=>entries.get(k)??'0');
}
const vectorLabels=['x','y','z'] as const;
const baryVectorLabels=['λ₁','λ₂','λ₃','λ₄'] as const;

const tuple=(items:readonly ExactComplexInput[])=>'('+items.map(exactNumber).join(', ')+')';
const formatCoeff=(z:ExactComplexInput)=>{
  const c=exactNumber(z);
  return /^-?\d+(?:\/\d+)?$/.test(c)?c:'('+c+')';
};
export function linearEquation(coeffs:readonly ExactComplexInput[],vars='xyzw'){
  return formula(coeffs.flatMap((z,i)=>{
    const c=exactNumber(z);
    if(c==='0')return [];
    const powers:[number,number,number,number]=[0,0,0,0];
    powers[i]=1;
    return [{powers,coefficient:formatCoeff(z)}];
  }),vars)+' = 0';
}
export function quadricEquation(coeffs:readonly ExactComplexInput[],vars='xyzw'){
  return formula(coeffs.flatMap((z,i)=>{
    const c=exactNumber(z);
    if(c==='0'||i>=quadricPowers.length)return [];
    return [{powers:quadricPowers[i],coefficient:formatCoeff(z)}];
  }),vars)+' = 0';
}

function FrameEquation({coords,name='标架'}:{coords:readonly ExactComplexInput[];name?:string}){
  // Individual cells cannot infer which isolated root the whole equation names.
  const source=coords.join(),{format}=rootScope(source),quadric=coords.length===10;
  return <>
    <MathBlock compact>
      <Formula>{format(quadric?quadricEquation(coords):linearEquation(coords))}</Formula>
    </MathBlock>
    {quadric?
      <QuadricMatrix label={name+' 重心二次型矩阵'} coeffs={coords} format={format}/>:
      <CoordGrid label={name+' 重心系数'} labels={planeVars} values={coords.map(c=>format(exactNumber(c)))} columns={2}/>}
    <RootDefinition source={source}/>
  </>;
}

function ExactGrid({coords,label,labels,columns}:{coords:readonly ExactComplexInput[];label:string;labels:readonly string[];columns:3|4}){
  const source=coords.join(),{format}=rootScope(source);
  return <>
    <CoordGrid label={label} labels={labels} values={coords.map(c=>format(exactNumber(c)))} columns={columns}/>
    <RootDefinition source={source}/>
  </>;
}

export function LineRepresentation({tool,plucker,frameCoords,frameName,editor}:{
  tool:string;plucker?:readonly ExactComplexInput[];frameCoords?:readonly ExactComplexInput[];frameName?:string;editor?:ReactNode;
}){
  const hasWorld=tool==='PluckerLine'||!!plucker;
  const hasBary=tool==='BaryLine'||frameCoords?.length===6;
  const [preferred,setPreferred]=useState<'world'|'bary'>();
  if(!hasWorld&&!hasBary)return null;
  const defaultTab:'world'|'bary'=tool==='BaryLine'?'bary':hasWorld?'world':'bary';
  const tab=preferred&&(preferred==='world'?hasWorld:hasBary)?preferred:defaultTab;
  const options=[
    ...(hasWorld?[{id:'world' as const,text:'世界 Plücker',title:'世界 Plücker 坐标'}]:[]),
    ...(hasBary?[{id:'bary' as const,text:(frameName??'标架')+' 重心',title:(frameName??'标架')+' 下的 Plücker 坐标'}]:[]),
  ];
  return <>
    <ModeSwitch label="直线坐标表示" value={tab} options={options} onChange={setPreferred}/>
    {tab==='world'?(tool==='PluckerLine'&&editor?editor:plucker&&
      <ExactGrid label="世界 Plücker 坐标" labels={pluckerLabels} coords={plucker} columns={3}/>):
      (tool==='BaryLine'&&editor?editor:frameCoords?.length===6&&
        <ExactGrid label={(frameName??'标架')+' 下的 Plücker 坐标'} labels={pluckerLabels} coords={frameCoords} columns={3}/>)}
  </>;
}

export function VectorRepresentation({tool,vector,frameCoords,frameName,editor}:{
  tool:string;vector:NonNullable<GeometryValue['vector']>;frameCoords?:readonly ExactComplexInput[];frameName?:string;editor?:ReactNode;
}){
  const hasBary=tool==='BaryVector'||frameCoords?.length===4;
  const [preferred,setPreferred]=useState<'world'|'bary'>();
  const defaultTab:'world'|'bary'=tool==='BaryVector'?'bary':'world';
  const tab=preferred&&(preferred==='world'||hasBary)?preferred:defaultTab;
  const options=[
    {id:'world' as const,text:'世界分量',title:'世界向量分量'},
    ...(hasBary?[{id:'bary' as const,text:(frameName??'标架')+' 重心',title:(frameName??'标架')+' 下的向量重心分量'}]:[]),
  ];
  return <>
    <ModeSwitch label="向量表示" value={tab} options={options} onChange={setPreferred}/>
    {tab==='world'?(tool==='VectorComponents'&&editor?editor:
      <ExactGrid label="世界向量分量" labels={vectorLabels} coords={vector.components} columns={3}/>):
      (tool==='BaryVector'&&editor?editor:frameCoords?.length===4&&
        <ExactGrid label={(frameName??'标架')+' 下的向量重心分量'} labels={baryVectorLabels} coords={frameCoords} columns={4}/>)}
    {vector.dimension!==1&&<PropRow label="量纲" math><Formula>{'L^{'+vector.dimension+'}'}</Formula></PropRow>}
  </>;
}

type EqTab='world'|'bary'|'section'|'coeffs';
function NumericEquation({value:v,precision}:{value:GeometryValue;precision:number}){
  const matrix=numericQuadricMatrix(v),profile=numericQuadricType(v);
  const fmt=(x:number)=>String(Number(x.toPrecision(precision))).replace(/e\+?(-?\d+)$/,'\\times 10^{$1}');
  const tuple=(a:readonly number[])=>'('+a.map(fmt).join(', ')+')';
  const ball=v.previewBall;
  if(ball)return <MathBlock label="世界坐标">
    <Formula>{'\\|X-'+tuple(ball.center)+'\\|\\approx '+fmt(ball.radius)}</Formula>
    {ball.normal&&<Formula>{tuple(ball.normal)+'\\cdot(X-'+tuple(ball.center)+')\\approx 0'}</Formula>}
  </MathBlock>;
  if(v.kind==='plane'&&v.previewBasis?.length===3){
    const [p,a,b]=v.previewBasis,u=a.map((x,i)=>x-p[i]),w=b.map((x,i)=>x-p[i]);
    const n=u.map((_,i)=>u[(i+1)%3]*w[(i+2)%3]-u[(i+2)%3]*w[(i+1)%3]),s=Math.hypot(...n);
    if(s>0)return <MathBlock label="世界坐标"><Formula>{tuple(n.map(x=>x/s))+'\\cdot(X-'+tuple(p)+')\\approx 0'}</Formula></MathBlock>;
  }
  if(!matrix)return null;
  const symbols=['x^2','y^2','z^2','w^2','xy','xz','xw','yz','yw','zw'];
  const eq=v.previewQuadric!.map((c,i)=>c?(c<0?'-':'+')+(Math.abs(c)===1?'':fmt(Math.abs(c)))+symbols[i]:'').join('').replace(/^\+/,'');
  return <>
    <MathBlock label="世界齐次方程"><Formula>{eq+'\\approx 0'}</Formula></MathBlock>
    <MathBlock label="近似矩阵"><div className="matrix-result"><table aria-label="近似二次型矩阵"><tbody>
      {matrix.map((row,i)=><tr key={i}>{row.map((x,j)=><td key={j}><Formula>{fmt(x)}</Formula></td>)}</tr>)}
    </tbody></table></div></MathBlock>
    {profile&&<><PropRow label="数值类型">{quadricType(profile)}</PropRow>
      <PropRow label="惯性指数" math><Formula>{tuple(profile.inertia)}</Formula></PropRow>
      <PropRow label="无穷远截面" math><Formula>{tuple(profile.infinity)}</Formula></PropRow></>}
  </>;
}
export function EquationRepresentation({d,result,view,disabled,onChange,frameCoords,frameName,worldParameters,rootLabel,rootSource,precision}:{
  precision:number;
  d:ConstructionDefinition;result:Valid;view:Appearance;disabled:boolean;onChange:(patch:Partial<Appearance>)=>void;
  frameCoords?:readonly ExactComplexInput[];frameName?:string;worldParameters:boolean;rootLabel:(s:string)=>string;rootSource:string;
}){
  const value=result.value;
  const equations=value.equations,split=value.split,section=value.planeSection;
  const shared=split?.status==='shared'?split:undefined;
  const residual=shared?.quotients.every(q=>q.degree>0);
  const opacity=view.opacity??.28;
  const show=(eq:Equation)=>{
    const terms=compactWeightTerms(eq);
    return terms?formula(terms,'xyzwh')+' = 0, h = x+y+z+w':formula(eq.terms,'xyzw')+' = 0';
  };
  const weighted=value.isogonalSurface??value.quartic??value.interpolatedQuartic??value.symmetricQuartic;
  const worldEqs=equations?.filter(e=>!e.frame);
  const baryEqs=equations?.filter(e=>e.frame);
  const implicitPlane=d.kind==='surface'&&!value.approximate&&worldEqs?.length===1&&worldEqs[0].degree===1;
  const implicitQuadric=d.kind==='surface'&&!value.approximate&&!value.conic&&worldEqs?.length===1&&worldEqs[0].degree===2&&!!value.quadratic;
  const planeCoeffs=value.approximate?undefined:
    d.kind==='plane'?(value.plane??value.coordinates):
    implicitPlane?extractTerms(worldEqs![0],planeKeys):undefined;
  const quadricCoeffs=value.approximate?undefined:
    ['sphere','quadric','circle'].includes(d.kind)&&value.coefficients?.length===10?value.coefficients:
    implicitQuadric?(value.coefficients?.length===10?value.coefficients:extractTerms(worldEqs![0],quadricKeys)):undefined;
  const isConicOrCircle=!!value.conic||d.kind==='circle';
  const hasWorld=!!(worldEqs?.length||planeCoeffs||quadricCoeffs);
  const hasBary=!!(baryEqs?.length||weighted||frameCoords&&(frameCoords.length===4||frameCoords.length===10));
  const hasSection=!!section;
  const hasCoeffs=!value.approximate&&isConicOrCircle&&!!(value.conic?.dual||value.plane||value.center||value.radiusSquared!==undefined||quadricCoeffs);
  const [preferred,setPreferred]=useState<EqTab>();
  if(value.complexSection){
    const {plane,real,imaginary}=value.complexSection;
    const part=(e:Equation)=>e.terms.length?formula(e.terms,'xyzw'):'0';
    return <><MathBlock label="载平面"><Formula>{show(plane)}</Formula></MathBlock>
      <MathBlock label="复截线"><Formula>{'('+part(real)+') + i('+part(imaginary)+') = 0'}</Formula></MathBlock></>;
  }

  if(value.approximate&&acceptsValue({acceptsNumeric:true},value)&&(value.previewQuadric||value.previewBall||d.kind==='plane'))
    return <NumericEquation value={value} precision={precision}/>;

  if(value.absolute==='conic'&&equations)return <MathBlock label="世界齐次方程">
    {equations.map((equation,i)=><Formula key={i}>{show(equation)}</Formula>)}
  </MathBlock>;

  const options:{id:EqTab;text:string;title:string}[]=[
    ...(hasWorld?[{id:'world' as const,text:'世界齐次',title:'世界齐次方程'}]:[]),
    ...(hasBary?[{id:'bary' as const,text:frameName&&!baryEqs?.length&&!weighted?frameName+' 重心':'重心齐次',title:(frameName?frameName+' ':'')+'重心齐次方程'}]:[]),
    ...(hasSection?[{id:'section' as const,text:'平面截式',title:'平面截式'}]:[]),
    ...(hasCoeffs?[{id:'coeffs' as const,text:'精确参数',title:'精确参数'}]:[]),
  ];
  const defaultTab:EqTab=baryEqs?.length||weighted&&!hasWorld?'bary':hasWorld?'world':hasBary?'bary':hasSection?'section':'coeffs';
  const tab=preferred&&options.some(o=>o.id===preferred)?preferred:defaultTab;

  const pencil=section?.weights&&formula(section.weights.flatMap((coefficient,i)=>coefficient==='0'?[]:
    [{coefficient,powers:[1-i,i]}]),shared?'UV':'FG');

  if(!shared&&split?.status!=='coprime'&&!options.length)return null;
  return <>
    {shared?<section className="equation-split" aria-label="交集分解">
      <MathBlock compact label={shared.common.degree===1?'公共平面':'公共曲面'} meta={result.commonReason}>
        <Formula>{show(shared.common)}</Formula>
      </MathBlock>
      {residual?<MathBlock compact label={shared.line?'余式直线':'余式交线'} meta={result.residualReason}>
        {shared.quotients.map((eq,i)=><Formula key={i}>{(pencil?(i?'V = ':'U = '):'')+show(eq)}</Formula>)}
        {shared.line?.contained&&<span className="prop-note">直线已包含在公共曲面中</span>}
      </MathBlock>:<div className="prop-note">交集为整个公共曲面</div>}
      {equations?.some(e=>e.frame)&&<div className="prop-note">分解使用世界齐次坐标</div>}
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

    {!!options.length&&<>
      <ModeSwitch label="方程表示" value={tab} options={options} onChange={setPreferred}/>
      {tab==='world'&&<>
        {worldEqs?.length?worldEqs.map((eq,i)=><MathBlock key={i} compact
          label={worldEqs.length===2?(i?'方程 G':'方程 F'):options.length===1?'世界齐次方程':undefined}
          meta={worldEqs.length===1&&eq.degree>=3?eq.degree+' 次':undefined}>
          <Formula>{show(eq)}</Formula>
        </MathBlock>):planeCoeffs?<MathBlock compact label={options.length===1?'世界齐次方程':undefined}>
          <Formula>{rootLabel(linearEquation(planeCoeffs))}</Formula>
        </MathBlock>:quadricCoeffs&&<MathBlock compact label={options.length===1?'世界齐次方程':undefined}>
          {d.kind==='circle'&&value.plane&&<Formula>{rootLabel(linearEquation(value.plane))}</Formula>}
          <Formula>{rootLabel(quadricEquation(quadricCoeffs))}</Formula>
        </MathBlock>}
        {!isConicOrCircle&&!worldParameters&&planeCoeffs&&
          <CoordGrid label="世界平面系数" labels={planeVars} values={planeCoeffs.map(c=>rootLabel(exactNumber(c)))} columns={2}/>}
        {!isConicOrCircle&&!worldParameters&&quadricCoeffs&&
          <QuadricMatrix label="世界二次型矩阵" coeffs={quadricCoeffs} format={rootLabel}/>}
        {!isConicOrCircle&&!value.approximate&&value.center&&
          <MathBlock compact label="球心"><Formula>{rootLabel(tuple(value.center))}</Formula></MathBlock>}
        {!isConicOrCircle&&!value.approximate&&value.radiusSquared!==undefined&&
          <MathBlock compact label="半径平方"><Formula>{rootLabel('r^2 = '+exactNumber(value.radiusSquared))}</Formula></MathBlock>}
        {rootSource&&<RootDefinition source={rootSource}/>}
      </>}
      {tab==='bary'&&<>
        {baryEqs?.length?<>
          {baryEqs.map((eq,i)=><MathBlock key={i} compact
            label={baryEqs.length===2?(i?'方程 G':'方程 F'):options.length===1?'重心齐次方程':undefined}
            meta={baryEqs.length===1&&eq.degree>=3?eq.degree+' 次':undefined}>
            <Formula>{show(eq)}</Formula>
          </MathBlock>)}
          {!value.approximate&&baryEqs.length===1&&baryEqs[0].degree===1&&
            <CoordGrid label={(frameName??'标架')+' 重心系数'} labels={planeVars}
              values={extractTerms(baryEqs[0],planeKeys).map(c=>rootLabel(exactNumber(c)))} columns={2}/>}
          {!value.approximate&&!value.conic&&baryEqs.length===1&&baryEqs[0].degree===2&&value.quadratic&&
            <QuadricMatrix label={(frameName??'标架')+' 重心二次型矩阵'}
              coeffs={extractTerms(baryEqs[0],quadricKeys)} format={rootLabel}/>}
        </>:weighted?<>
          <MathBlock compact label={options.length===1?'重心齐次方程':undefined}
            meta={weighted.terms[0].powers.reduce((a,b)=>a+b,0)+' 次'}>
            <Formula>{formula(weighted.terms.map(({powers,coefficient})=>({powers,coefficient:formatCoeff(coefficient)})),'xyzw')+' = 0'}</Formula>
          </MathBlock>
          <RootDefinition source={weighted.terms.map(t=>t.coefficient).join()}/>
        </>:frameCoords&&<FrameEquation coords={frameCoords} name={frameName}/>}
      </>}
      {tab==='section'&&section&&<>
        {equations?.some(e=>e.frame)&&<div className="prop-note">世界齐次坐标</div>}
        {pencil&&<MathBlock compact label="束组合"><Formula>{pencil+' = ('+formula(section.plane.terms,'xyzw')+')²'}</Formula></MathBlock>}
        <MathBlock compact label="平面方程"><Formula>{show(section.plane)}</Formula></MathBlock>
        <MathBlock compact label="截面方程"><Formula>{show(section.restriction)}</Formula></MathBlock>
        {section.support.degree<section.restriction.degree&&<MathBlock compact label="去掉重因子后"><Formula>{show(section.support)}</Formula></MathBlock>}
      </>}
      {tab==='coeffs'&&<>
        {!worldParameters&&quadricCoeffs&&<QuadricMatrix label="世界二次型矩阵" coeffs={quadricCoeffs} format={rootLabel}/>}
        {value.conic?.dual&&<>
          <MathBlock compact label="局部齐次坐标"><Formula>{'('+value.conic.axes.map(i=>'xyzw'[i]).join(', ')+')'}</Formula></MathBlock>
          <div className="math-block compact">
            <div className="math-block-head"><span className="math-block-label">对偶矩阵</span></div>
            <div className="matrix-result"><table aria-label="对偶矩阵"><tbody>
              {[0,3,6].map(row=><tr key={row}>
                {value.conic!.dual!.slice(row,row+3).map((z,col)=><td key={col}><Formula>{rootLabel(exactNumber(z))}</Formula></td>)}
              </tr>)}
            </tbody></table></div>
          </div>
        </>}
        {value.plane&&<MathBlock compact label="载体平面"><Formula>{rootLabel(linearEquation(value.plane))}</Formula></MathBlock>}
        {value.center&&<MathBlock compact label={d.kind==='circle'?'圆心':'球心'}><Formula>{rootLabel(tuple(value.center))}</Formula></MathBlock>}
        {value.radiusSquared!==undefined&&<MathBlock compact label="半径平方"><Formula>{rootLabel('r^2 = '+exactNumber(value.radiusSquared))}</Formula></MathBlock>}
        {rootSource&&<RootDefinition source={rootSource}/>}
      </>}
    </>}
  </>;
}

export function LinearDirectionFocus({objectId,result}:{objectId:string;result:Valid}){
  const focus=useContext(InfinityFocus);
  const v=result.value;
  if(!focus||!result.display||v.approximate||v.precision&&v.precision.tier!=='exact')return null;
  const title=v.kind==='plane'?'定位平面的无穷远线':v.kind==='line'?'定位直线的无穷远点':undefined;
  return title?<button type="button" className="inline-extract" style={{marginLeft:6,verticalAlign:'middle'}}
    title={title} aria-label={title} onClick={()=>focus(objectId)}><Icon name="focus" size={14}/></button>:null;
}

export function InfinityDirections({objectId,directions,status,label='无穷远方向'}:{
  objectId?:string;
  directions?:readonly {real:boolean;multiplicity:number;index?:number}[];
  status?:string;
  label?:string;
}){
  const focus=useContext(InfinityFocus);
  if(!directions?.length&&!status)return null;
  return <div className="cubic-directions" role="group" aria-label={label}>
    <span className="cubic-directions-label">{label}</span>
    {directions?.length?<div className="direction-pills">
      {directions.map((branch,i)=>{
        const kind=branch.real?'实':'虚';
        const ord=branch.index??i+1;
        const title='方向 '+ord+': '+(branch.real?'实无穷远点':'非实无穷远点')+(branch.multiplicity>1?', '+branch.multiplicity+' 重':'');
        const className='direction-pill '+(branch.real?'real':'nonreal')+(branch.multiplicity>1?' multiple':'');
        const content=<>
          <span>{kind}</span>
          {branch.multiplicity>1&&<span className="direction-mult">{'×'+branch.multiplicity}</span>}
        </>;
        // A display ordinal alone is not a certified InfinityPoint slot.
        const index=branch.index;
        if(focus&&objectId&&branch.real&&index!==undefined&&Number.isSafeInteger(index)&&index>0){
          const action='在无穷远平面定位'+title;
          return <button type="button" key={i} className={className} title={action} aria-label={action}
            onClick={()=>focus(objectId,index)}>{content}</button>;
        }
        return <span key={i} className={className} title={title} aria-label={title}>{content}</span>;
      })}
    </div>:<span className="direction-status"><MathText>{status!}</MathText></span>}
  </div>;
}

export function ParametricRepresentation({value,rows}:{
  value:GeometryValue;rows?:readonly {name:string;coefficients:readonly ExactComplexInput[];terms:readonly string[]}[];
}){
  if(!rows?.length)return null;
  return <>
    {value.isogonalCurve&&<MathBlock compact label="原像重心坐标">
      <Formula>{'(s : t) = ('+value.isogonalCurve.chart.map(i=>'\\lambda_'+i).join(' : ')+')'}</Formula>
    </MathBlock>}
    <MathBlock compact label="世界齐次参数式">
      {rows.map(({name,coefficients,terms})=><Formula key={name}>{name+' = '+(coefficients.flatMap((z,k)=>{
        const c=exactNumber(z);
        if(c==='0')return [];
        const factor=c==='1'?'':c==='-1'?'-':!/^-?\d+$/.test(c)?'('+c+')':c;
        return [factor+terms[k].replaceAll('*',' ')];
      }).join('+').replaceAll('+-','-')||'0')}</Formula>)}
    </MathBlock>
    {value.isogonalCurve?.excluded.map(({parameter,multiplicity},i)=><div className="prop-note" key={i}>
      原像基点 <Formula>{'(s : t) = ('+parameter.map(exactNumber).join(' : ')+')'}</Formula>, 约去 <Formula>{String(multiplicity)}</Formula> 次因子
    </div>)}
  </>;
}
