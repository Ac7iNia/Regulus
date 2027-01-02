import type {ConstructionDefinition as Definition,ConstructionResult as Result,DefaultStyles,LineFamilyData,ObjectKind,SphereFamilyData} from '@projective3d/contracts';
import {kindNames,relationKind} from '@projective3d/basic';
import {conicEquationLabel} from '@projective3d/library';
import {inheritedStyleFor,localRange} from '@projective3d/document';
import {catalogNumber,cubics} from '@projective3d/basic/triangle';
import {numericQuadricType,quadricGlyphType} from './quadricTypes.ts';
import {conicGlyphType,conicNames as conicTypes} from './conicTypes.ts';

// A drawing keeps the original tool and its input/output contract. Subtypes
// describe the geometry of a particular result without changing dispatch.
const surfaceDegrees=[4,5,6,7,8,9,10] as const;
// Input polynomials have degree at most 12. Complete intersections can
// have larger degree, but only products of the two equation degrees.
const inputs=Array.from({length:12},(_,i)=>i+1);
const planeDegrees=inputs.slice(3);
const spaceDegrees=[...new Set(inputs.flatMap(a=>inputs.map(b=>a*b)))].filter(n=>n>=4).sort((a,b)=>a-b);
const degrees={surface:surfaceDegrees,curve:spaceDegrees,planeCurve:planeDegrees};
type Series=keyof typeof degrees;
export type DegreeType=`surface${typeof surfaceDegrees[number]}`|`curve${number}`|`planeCurve${number}`;
const series={surface:'',curve:'空间',planeCurve:'平面'};
const numerals=['四','五','六','七','八','九','十','十一','十二'];
const degreeNames=Object.fromEntries((Object.keys(series) as Series[]).flatMap(kind=>
  degrees[kind].map(n=>[kind+n,series[kind]+(numerals[n-4]??n)+'次'+(kind==='surface'?'曲面':'曲线')]))) as Record<DegreeType,string>;
const byDegree=(kind:Series)=>degrees[kind].map(n=>(kind+n) as DegreeType);
export const objectTypeNames=Object.assign({},kindNames,degreeNames,{
  ...conicTypes,
  liePoint:'点球',liePlane:'定向平面',lieInfinity:'Möbius 无穷远点',dupinCyclide:'Dupin 环面',
  quadricPencil:'二次曲面束',quadricNet:'二次曲面网',quadricWeb:'二次曲面三维系',
  spherePencil:'接触球束',sphereSeries:'线性球列',sphereCongruence:'线性球汇',sphereComplex:'线性球丛',
  specialSphereComplex:'特殊线性球丛',finiteSpheres:'有限球族',emptySpheres:'空球族',allSpheres:'全体定向球',
  generalComplex:'一般线性线丛',specialComplex:'特殊线性线丛',quadraticComplex:'二次线丛',
  lineStar:'点星',lineField:'平面线场',linePencil:'直线束',regulus:'Regulus',emptyLines:'空直线集',
  lineComplex:'线性线丛',lineCongruence:'线性线汇',lineSeries:'退化 Regulus',lineSolutions:'有限直线族',ray:'射线',conic:'圆锥曲线',twistedCubic:'扭三次曲线',planeCubic:'平面三次曲线',ellipticQuartic:'椭圆四次曲线',cubicSurface:'三次曲面',
  ellipsoid:'椭球面',twoSheetHyperboloid:'双叶双曲面',ellipticParaboloid:'椭圆抛物面',hyperbolicParaboloid:'双曲抛物面',
  quadricCone:'二次锥面',ellipticCylinder:'椭圆柱面',parabolicCylinder:'抛物柱面',hyperbolicCylinder:'双曲柱面',
  planePair:'平面偶',doublePlane:'二重平面',realLineQuadric:'退化直线二次曲面',isolatedPointQuadric:'孤立点二次曲面',imaginaryQuadric:'复二次曲面',imaginarySphere:'虚球'
});
export type ObjectType=keyof typeof objectTypeNames;
export type ObjectResults=ReadonlyMap<string,Result>;
const before:Partial<Record<ObjectKind,ObjectType[]>>={
  lineFamily:['generalComplex','specialComplex','quadraticComplex','lineComplex','lineCongruence',
    'lineStar','lineField','linePencil','regulus','lineSeries','lineSolutions','emptyLines'],plane:['ray'],
  curve:['conic',...Object.keys(conicTypes) as (keyof typeof conicTypes)[],'twistedCubic','planeCubic','ellipticQuartic',...byDegree('curve'),...byDegree('planeCurve')],
  lieSphere:['liePoint','liePlane','lieInfinity'],
  quadricSystem:['quadricPencil','quadricNet','quadricWeb'],
  sphereFamily:['spherePencil','sphereSeries','sphereCongruence','sphereComplex','specialSphereComplex','finiteSpheres','emptySpheres','allSpheres'],
  surface:['dupinCyclide','cubicSurface',...byDegree('surface')],
  sphere:['imaginarySphere'],
  quadric:['ellipsoid','twoSheetHyperboloid','ellipticParaboloid','hyperbolicParaboloid','quadricCone','ellipticCylinder','parabolicCylinder','hyperbolicCylinder','planePair','doublePlane','realLineQuadric','isolatedPointQuadric','imaginaryQuadric']
};
export const objectTypeOrder=(Object.keys(kindNames) as ObjectKind[]).flatMap(k=>[...(before[k]??[]),k]);
const cubicNames=new Map(cubics.map(e=>[e.index,e.name.replace(/ 三次曲线$/,'')]));
const conicNames=new Map([
  ['ConicPoints','五点'],['ConicLines','五线包络'],['Ellipse','椭圆'],['Hyperbola','双曲线'],
  ['Parabola','抛物线'],['FixedConic','']
]);

const familyTypes={
  klein:'kleinQuadric',complex:'generalComplex',special:'specialComplex',quadratic:'quadraticComplex',
  congruence:'lineCongruence',star:'lineStar',field:'lineField',pencil:'linePencil',regulus:'regulus',
  series:'lineSeries',finite:'lineSolutions',empty:'emptyLines'
} as const satisfies Record<LineFamilyData['type'],ObjectType>;

export function lineFamilyType(family:Pick<LineFamilyData,'type'|'dimension'>|number):ObjectType{
  // Older results may only have the dimension.
  if(typeof family!=='number'&&family.type)return familyTypes[family.type];
  const dim=typeof family==='number'?family:family.dimension;
  return dim===3?'lineComplex':dim===2?'lineCongruence':dim===1?'lineSeries':dim<=0?'lineSolutions':'lineFamily';
}

const sphereTypes={
  pencil:'spherePencil',series:'sphereSeries',congruence:'sphereCongruence',complex:'sphereComplex',
  finite:'finiteSpheres',empty:'emptySpheres',all:'allSpheres'
} as const satisfies Record<SphereFamilyData['type'],ObjectType>;

export function sphereFamilyType(f:SphereFamilyData){
  return f.type==='complex'&&f.signature[2]===1?'specialSphereComplex':sphereTypes[f.type];
}

export function objectType(d:Definition,result?:Result,detail:'basic'|'degree'='basic'):ObjectType{
  const {kind,tool}=d;
  const v=result?.status==='valid'?result.value:undefined;
  if(v?.reducedQuarticLocus)return v.kind;
  if(kind==='surface'&&tool?.package==='projective3d.basic'&&(tool.name==='DupinCyclide'||tool.name==='DupinFamily'))return 'dupinCyclide';
  if(kind==='lieSphere'&&v?.lieSphere){
    const [,,,w,,r]=v.lieSphere;
    return w===0?(r===0?'lieInfinity':'liePlane'):(r===0?'liePoint':'lieSphere');
  }
  if(kind==='quadricSystem'){
    const n=v?.quadricSystem?.projectiveDimension;
    return n===1?'quadricPencil':n===2?'quadricNet':n===3?'quadricWeb':'quadricSystem';
  }
  if(kind==='sphereFamily'&&v?.sphereFamily)return sphereFamilyType(v.sphereFamily);
  const imaginary=(result?.status==='valid'&&result.displayReason==='non-real')||!!(v?.quadratic&&quadricGlyphType(v.quadratic)==='imaginaryQuadric');
  if(detail==='degree'&&kind==='sphere'&&imaginary)return 'imaginarySphere';
  if(detail==='degree'&&v&&(kind==='circle'||kind==='curve')){
    const conic=conicGlyphType(v);
    if(conic)return conic;
  }
  if(v&&!v.approximate&&v.center&&v.radiusSquared!==undefined){
    if(kind==='quadric'||kind==='surface'&&v.equations?.[0]?.degree===2)return detail==='degree'&&imaginary?'imaginarySphere':'sphere';
    if(kind==='curve'&&v.conic)return 'circle';
  }
  if(v?.inversionCarrier)return v.inversionCarrier.kind;
  if(kind==='lineFamily'&&v?.lineFamily)return lineFamilyType(v.lineFamily);
  if(kind==='line'||kind==='segment'){
    return d.parameters?.extent??(tool?.package==='projective3d.basic'&&tool.name==='Ray'?'ray':v?.extent??kind);
  }
  if(kind==='curve'){
    if(v?.ellipticQuartic&&!v.approximate||tool?.package==='projective3d.basic'&&tool.name==='EllipticQuartic')return 'ellipticQuartic';
    if(detail==='degree'&&v?.curveImage&&!v.approximate&&planeDegrees.includes(v.curveImage.degree))
      return ((v.curveImage.planar?'planeCurve':'curve')+v.curveImage.degree) as DegreeType;
    if(detail==='degree'&&v?.septic&&!v.approximate)return 'curve7';
    if(v?.isogonalCurve?.degree===1)return 'line';
    if(v?.cubic||tool?.package==='projective3d.basic'&&
       /^(TwistedCubic|FixedTwistedCubic|ConjugateCubic|OrthogonalCubic|OrthogonalCubicFrame)$/.test(tool.name))return 'twistedCubic';
    if(v?.triangleCubic||tool?.package==='projective3d.basic'&&/^(TriangleCubic(Frame)?|FixedTriangleCubic)$/.test(tool.name))return 'planeCubic';
    if(v?.conic||v?.absolute==='conic'||tool?.package==='projective3d.basic'&&tool.name==='AbsoluteConic'||
      tool?.package==='projective3d.basic'&&conicNames.has(tool.name))return 'conic';
    // A shared factor can leave a plane curve in the residual system only.
    // A double plane in a pencil or a sampled arc isn't a linear equation.
    if(!v?.approximate&&v?.split?.status==='coprime'&&v.equations?.length===2){
      const [a,b]=v.equations;
      if(a.degree===1&&b.degree===1)return 'line';
      const degree=a.degree===1?b.degree:b.degree===1?a.degree:undefined;
      if(degree===2)return 'conic';
      if(degree===3)return 'planeCubic';
      // The degree of a complete intersection counts multiplicity. A
      // double plane in the pencil does not prove a spatial curve type.
      if(detail==='degree'&&a.degree>0&&b.degree>0&&!v.planeSection?.weights){
        const n=degree??a.degree*b.degree;
        if((degree?planeDegrees:spaceDegrees).includes(n))return ((degree?'planeCurve':'curve')+n) as DegreeType;
      }
    }
  }
  if(detail==='degree'&&kind==='quadric'&&v){
    const profile=v.approximate?numericQuadricType(v):v.quadratic;
    if(profile)return quadricGlyphType(profile)??'quadric';
  }
  if(kind==='surface'&&v&&!v.approximate){
    if(v.equations?.length===1&&v.equations[0].degree===1)return 'plane';
    if(tool?.name.includes('ImplicitSurface')&&v.equations?.length===1&&v.equations[0].degree===2){
      return (detail==='degree'&&v.quadratic&&quadricGlyphType(v.quadratic))||'quadric';
    }
    // Clearing only the active coordinates of an isogonal image can give
    // degree 1 or 2. Its exact terms also cover irrational coefficients.
    const degree=v.isogonalSurface?.terms[0]?.powers.reduce((s,n)=>s+n,0)??
      (v.equations?.length===1?v.equations[0].degree:undefined);
    if(degree===3)return 'cubicSurface';
    if(detail==='degree'){
      if(v.quartic||v.interpolatedQuartic||v.symmetricQuartic)return 'surface4';
      if(degree&&surfaceDegrees.includes(degree as typeof surfaceDegrees[number]))return ('surface'+degree) as DegreeType;
    }
  }
  return kind;
}

export function objectGlyphType(d:Definition,result?:Result){
  return objectType(d,result,'degree');
}
export function objectTypeName(d:Definition,result?:Result){
  return objectTypeNames[objectGlyphType(d,result)];
}

export function objectStyleDefaults(d:Definition,state:{definitions:readonly Definition[];results:ObjectResults;defaultStyles?:DefaultStyles}){
  const defaults=inheritedStyleFor(state.defaultStyles,d,state.definitions);
  if(d.kind!=='surface'||!d.tool.name.includes('ImplicitSurface'))return defaults;
  const region=localRange(d.kind,d.tool.name,undefined,defaults,state.results.get(d.id));
  return region==='unlimited'?{...defaults,localRange:region}:defaults;
}

/** Keep specific names where available, including a catalog name or a
 * construction label for an ordinary object. */
export function objectTypeLabel(d:Definition,result?:Result,ordinary?:string){
  const relation=relationKind(d);
  if(relation==='range'){
    const entries=result?.status==='valid'?result.value.matrix?.entries:undefined;
    if(!entries)return '一维射影对应';
    const label=(i:number)=>{
      const [type,degree]=entries[i]??[];
      return type==='1'?degree==='3'?'扭三次曲线':degree==='2'?'二次曲线':'点列':
        type==='2'?degree==='2'?'母线族':'直线束':'平面束';
    };
    return label(0)+' → '+label(4);
  }
  if(relation==='correlation')return '射影相关';
  if(relation==='planarPolarity')return result?.status==='valid'&&result.value.targetPlane?'平面对射':'平面配极';
  if(d.kind==='projectiveMap'&&result?.status==='valid'&&result.value.plane)return '平面射影对应';
  if(relation==='klein')return 'Klein 直线变换';
  if(relation==='biform')return '双齐次代数对应';
  const type=objectGlyphType(d,result),name=objectTypeNames[type];
  const v=result?.status==='valid'?result.value:undefined;
  if(d.kind==='curve'&&type in conicTypes)return objectTypeNames.conic+' | '+name;
  if(type==='conic'){
    const detail=v?.absolute==='conic'||d.tool?.package==='projective3d.basic'&&d.tool.name==='AbsoluteConic'
      ?'球圆':d.tool?.package==='projective3d.basic'?conicNames.get(d.tool.name)??(v&&conicEquationLabel(v)):undefined;
    return detail?name+' | '+detail:name;
  }
  if(type==='planeCubic'){
    const index=v?.triangleCubic?.index??(d.tool?.package==='projective3d.basic'?
      catalogNumber(d.parameters?.scalars?.[0]??'',true):undefined);
    const detail=index&&cubicNames.get(index);
    return detail?name+' | '+detail:name;
  }
  if(v?.quartic)return d.tool.name.startsWith('PivotQuartic')?'枢轴四次曲面':'线丛四次曲面';
  if(v?.septic)return '枢点七次曲线';
  if(type==='cubicSurface'&&v?.isogonalSurface?.infinity)return 'Simson-Wallace '+name;
  if(type==='pentahedron'||type==='lieSphere'||type!==d.kind||d.tool?.name==='Ray')return name;
  return ordinary??name;
}
