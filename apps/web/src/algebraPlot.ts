import {BASIC_IMPORT,buildDefinition} from '@projective3d/basic';
import type {AlgebraValue} from '@projective3d/basic/algebra';
import {mathLimits,type ConstructionDefinition,type Equation,type LibraryImport} from '@projective3d/contracts';
import {coefficient,difference,encode,parseEquation,plus,Ring,sameLibrary,times,withRingBudget,worldEquation,type Rational} from '@projective3d/library';
import type {AlgebraSheet} from './algebraSheets.ts';
import {varietyEquations} from './algebraVariety.ts';

type Definitions=readonly ConstructionDefinition[];
type Plan={tool:string;inputs:Definitions;scalars:string[];label:string};
const unsupported='此结果无法精确投射到 3D';
function rational(value:unknown){
  if(typeof value!=='string'||value.length>mathLimits.scalar||!/^-?\d+(?:\/[1-9]\d*)?$/.test(value))
    throw new Error(unsupported);
  return coefficient(value);
}

// Worksheet equations are immutable. Render and subsequent projection can
// share a verified literal, never the formatted (possibly shortened) label.
const literals=new WeakMap<Equation,string>();
function equationLiteral(e:Equation){
  const cached=literals.get(e);
  if(cached)return cached;
  if(!e.terms.length||!Number.isInteger(e.degree)||e.degree<1||e.degree>12)throw new Error(unsupported);
  const ring=new Ring([...'xyzw']),p:ReturnType<Ring['scalar']>=new Map();
  for(const {powers,coefficient:c} of e.terms){
    if(powers.length!==4||powers.some(n=>!Number.isInteger(n)||n<0)||powers.reduce((a,b)=>a+b,0)!==e.degree)
      throw new Error(unsupported);
    ring.append(p,[...powers],rational(c));
  }
  const text=ring.print(p);
  if(text.length>mathLimits.scalar)throw new Error('方程超过作图长度上限');
  const restored=parseEquation(text,e.frame);
  if(restored.degree!==e.degree||restored.terms.length!==e.terms.length||restored.terms.some(t=>{
    const term=p.get(t.powers.join());
    return !term||encode(term.value)!==t.coefficient;
  }))throw new Error(unsupported);
  literals.set(e,text);
  return text;
}

type Complex=readonly [Rational,Rational];
function entry(z:AlgebraValue):Complex{
  if(z?.kind!=='scalar'||z.approximate||z.dimension!==undefined&&z.dimension!==0)throw new Error(unsupported);
  return [rational(z.real),rational(z.imaginary)];
}
function product([a,b]:Complex,[c,d]:Complex){
  return [difference(times(a,c),times(b,d)),plus(times(a,d),times(b,c))];
}
function column(v:AlgebraValue,bary:boolean){
  const rows=v.entries;
  if(!Array.isArray(rows)||![1,4,6].includes(rows.length)||
    rows.some(row=>!Array.isArray(row)||row.length!==(rows.length===1?4:1)))throw new Error(unsupported);
  const values=rows.flat().map(entry);
  if(!values.some(([a,b])=>a[0]||b[0]))throw new Error('齐次坐标不能全零');
  const scalars=values.map(([a,b])=>b[0]?'Complex('+encode(a)+','+encode(b)+')':encode(a));
  if(rows.length===6){
    // 12,13,14,23,24,34. The Klein relation is bilinear over Q(i).
    const [a,b,c,d,e,f]=values,x=product(a,f),y=product(b,e),z=product(c,d);
    if(x.some((q,i)=>plus(difference(q,y[i]),z[i])[0]))throw new Error('不满足 Plücker 关系');
    return {tool:bary?'BaryLine':'PluckerLine',label:'直线',scalars};
  }
  return rows.length===1?{tool:bary?'BaryPlane':'HomogeneousPlane',label:'平面',scalars}:
    {tool:bary?'BaryPoint':'HomogeneousPoint',label:'点',scalars};
}

function plan(sheet:AlgebraSheet,rowId:string,definitions:Definitions,refresh=false):Plan{
  if(sheet.running||!refresh&&sheet.stale)throw new Error('请先完成工作表计算');
  const result=refresh?sheet.projectionResult(rowId):sheet.scope.results.get(rowId),v=result?.value;
  if(!v||result.error||v.approximate||v.kind!=='projectiveSet'&&v.dimension!==undefined&&v.dimension!==0)
    throw new Error(result?.error??unsupported);
  function source(id:unknown,kind:ConstructionDefinition['kind']){
    const d=definitions.find(d=>d.id===id&&!d.internal&&d.kind===kind);
    if(!d)throw new Error('投射来源不可用');
    return d;
  }
  if(v.kind==='orbit'&&v.family==='tetrahedral'){
    const p=v.point as AlgebraValue,group=(v.action as AlgebraValue)?.group as AlgebraValue;
    if(!p?.frameId||!p.pointId||!['symmetric','alternating'].includes(String(group?.family)))throw new Error(unsupported);
    // The distinct images can merge. Always keep the same permutation slots.
    return {tool:group.family==='symmetric'?'FullTetraOrbit':'TetraOrbit',label:'四面体轨道',
      inputs:[source(p.frameId,'tetrahedron'),source(p.pointId,'point')],scalars:[]};
  }
  const inputs=v.frameId===undefined?[]:[source(v.frameId,'tetrahedron')];
  const basis=inputs.length?'重心坐标':'世界坐标';
  if(v.kind==='polynomial'||v.kind==='projectiveSet')return withRingBudget(()=>{
    const originals=v.kind==='projectiveSet'?varietyEquations(v):[v.equation as Equation];
    if(originals.some(e=>!e?.terms.length||inputs.length&&!e.frame))throw new Error(unsupported);
    const forms=inputs.length?originals:originals.map(worldEquation);
    const [suffix,label]=forms.length===3?['TwistedCubic','扭三次曲线']:forms.length===2?['Curve','方程交集']:
      forms[0].degree===1?['Plane','平面']:forms[0].degree===2?['Quadric','二次曲面']:['Surface','曲面'];
    return {tool:(inputs.length?'BaryImplicit':'Implicit')+suffix,inputs,scalars:forms.map(equationLiteral),label:basis+label};
  });
  if(v.kind==='matrix'){
    if(v.matrixId){
      // PointMatrix and PlaneMatrix both export a 4x1 column. Preserve the
      // original geometric role and all ordered frame inputs when available.
      const matrix=source(v.matrixId,'matrix');
      const match=/^(Bary)?(Point|Plane|Line|Sphere|Quadric)Matrix(Points)?$/.exec(matrix.tool.name);
      if(match&&sameLibrary(matrix.tool,BASIC_IMPORT)){
        const [,bary,kind,points]=match;
        const anchors=bary?matrix.inputs.slice(0,-1).map(id=>source(id,points?'point':'tetrahedron')):[];
        const role=kind==='Sphere'?'Quadric':kind;
        const label=role==='Point'?'点':role==='Plane'?'平面':role==='Line'?'直线':'二次曲面';
        return {tool:(bary??'')+role+'FromMatrix'+(points??''),inputs:[...anchors,matrix],scalars:[],
          label:(bary?'重心坐标':'世界坐标')+label};
      }
    }
    const shape=column(v,!!inputs.length);
    return {...shape,inputs,label:basis+shape.label};
  }
  throw new Error(unsupported);
}

export function plotLabel(sheet:AlgebraSheet,rowId:string):string{
  try{return '投射为'+plan(sheet,rowId,sheet.drawing?.definitions??[]).label;}
  catch{return '';}
}
export function canPlot(sheet:AlgebraSheet,rowId:string):boolean{
  return !!plotLabel(sheet,rowId);
}
export function plotDiagnostic(sheet:AlgebraSheet,rowId:string):string{
  try{plan(sheet,rowId,sheet.drawing?.definitions??[]);return '';}
  catch(e){return e instanceof Error?e.message:unsupported;}
}
export function plotDefinitions(sheet:AlgebraSheet,rowId:string,definitions:Definitions,imports:readonly LibraryImport[],refresh=false):Definitions{
  if(!imports.some(i=>sameLibrary(i,BASIC_IMPORT)))throw new Error('请先导入 basic');
  const {tool,inputs,scalars}=plan(sheet,rowId,definitions,refresh);
  const frame=inputs[0]?.kind==='tetrahedron'?inputs[0].id:undefined;
  const output=buildDefinition(tool,inputs,scalars,definitions,undefined,undefined,frame);
  if(output.some(d=>d.inputs.length!==inputs.length||d.inputs.some((id,i)=>id!==inputs[i].id)))
    throw new Error('投射中存在未绑定的引用');
  return output;
}
