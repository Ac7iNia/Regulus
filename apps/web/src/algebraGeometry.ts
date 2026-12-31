import {sliderFormula} from './algebraSlider.ts';
import {pullFormula,pullOperation} from './algebraPull.ts';
import {intrinsicSource} from './algebraIntrinsic.ts';
import type {ConstructionResult,GeometryValue} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {barycentricColumn,normalizeExpression,type AlgebraValue} from '@projective3d/basic/algebra';
import type {FormulaRow} from './algebraDocument.ts';
export {pullCommand} from './algebraPull.ts';

export type Drawing=Pick<SessionState,'definitions'|'results'|'pending'|'contentRevision'|'error'>;

// Compare only the immutable inputs read by this statement. Intrinsic sources
// have additional metric dependencies and their own cache predicate.
export function sameDrawingSource(row:FormulaRow,before?:Drawing,after?:Drawing){
  if(row.fixed||!row.bindings||!before||!after||before.error||after.error||before.pending||after.pending)return false;
  const ids=Object.entries(row.bindings);
  return ids.length>0&&ids.every(([key,id])=>{
    if(!['__point','__frame','__slider','__coordinates','__matrix','__equation','__equations','__agframe'].includes(key))return false;
    const prior=before.results.get(id),next=after.results.get(id);
    if(prior?.status!=='valid'||next?.status!=='valid'||prior.value!==next.value)return false;
    const source=before.definitions.find(d=>d.id===id);
    if(!source||source!==after.definitions.find(d=>d.id===id))return false;
    if(key==='__equations'||key==='__equation'&&(prior.value.equations?.[0]?.frame||prior.value.quartic||prior.value.isogonalSurface)){
      for(const input of source.inputs){
        const a=before.results.get(input),b=after.results.get(input);
        if(a!==b&&!(a?.status==='valid'&&b?.status==='valid'&&a.value===b.value))return false;
      }
    }
    return true;
  });
}

// A pointwise worksheet calculation uses the evaluated tensor, never the
// carrier's surface data. Preserve identity across camera-only resampling.
const compactValues=new WeakMap<GeometryValue,GeometryValue>();
function worksheetValue(value:GeometryValue){
  const known=compactValues.get(value);
  if(known)return known;
  let compact:GeometryValue;
  if(value.metric?.carrier){
    const {carrier,...metric}=value.metric;
    compact={...value,metric};
  }else if(['surface','plane','sphere','quadric','matrix','curve','circle','line'].includes(value.kind)){
    const {kind,equations,coordinates,coefficients,matrix,precision,approximate,symbolic,symbolicComplex,symbolicMatrix,
      quartic,isogonalSurface,plane,cubic,extent}=value;
    compact={kind,points:kind==='line'?value.points:[],equations,coordinates,coefficients,matrix,precision,approximate,
      symbolic,symbolicComplex,symbolicMatrix,quartic,isogonalSurface,plane,cubic,extent};
  }else return value;
  compactValues.set(value,compact);
  return compact;
}

// Only these inputs are consumed by worksheet formulas. Keep meshes
// and render caches out of inactive workbooks and manual calculation jobs.
export function worksheetDrawing({definitions,results,pending,error,contentRevision}:Drawing):Drawing{
  const inputs=new Map<string,ConstructionResult>();
  if(!error&&!pending)for(const d of definitions){
    if(d.internal||d.kind!=='tetrahedron'&&!pullOperation(d))continue;
    const result=results.get(d.id);
    if(result?.status!=='valid'||!result.value)continue;
    const v=result.value;
    if(v.regionDomain||v.regionEmpty||v.kind==='surface'&&(v.parameterMap||!v.equations&&!v.quartic&&!v.isogonalSurface))continue;
    if(v.kind==='curve'&&v.parameterMap&&!(v.cubic&&/^(?:Bary)?ImplicitTwistedCubic$/.test(d.tool.name)))continue;
    inputs.set(d.id,{status:'valid',value:worksheetValue(v),display:null});
  }
  return {definitions,results:inputs,pending,error,contentRevision};
}

// Drawing names are resolved only on explicit entry. The reserved keys
// cannot be ordinary worksheet identifiers. Reloaded foreign IDs stay broken
// until the author edits the row, even if another drawing uses the same names.
export function geometryFormula(input:string,drawing?:Drawing,saved?:FormulaRow){
  const link=sliderFormula(input,drawing,saved)??intrinsicSource(input,drawing,saved)??pullFormula(input,drawing,saved);
  if(link)return link;
  if(input.length>16384||!input.includes('Barycentric'))return;
  const match=/^(?:([\p{L}][\p{L}\d]*(?:_\d+)*)\s*:=\s*)?Barycentric\s*\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*\)\s*=?$/u.exec(normalizeExpression(input));
  if(!match)return;
  const [,name,p,t]=match;
  function source(kind:'point'|'tetrahedron',label:string,key:string){
    const def=drawing?.definitions.find(d=>!d.internal&&d.kind===kind&&(saved?d.id===saved.bindings?.[key]:d.name===label));
    if(!def)throw new Error('请重新选择'+(kind==='point'?'几何点':'四面体'));
    const result=drawing?.results.get(def.id);
    if(result?.status!=='valid')throw new Error(def.name+' 暂不可用');
    const v=result.value;
    if(v.approximate||v.precision&&v.precision.tier!=='exact'||v.symbolic||v.symbolicComplex)
      throw new Error('需要精确的几何坐标');
    return {def,v};
  }
  try{
    if(drawing?.pending)throw new Error('等待几何更新');
    const point=source('point',p,'__point'),frame=source('tetrahedron',t,'__frame');
    if(!point.v.coordinates)throw new Error('几何点缺少精确坐标');
    const column=barycentricColumn(point.v.coordinates,frame.v.points);
    const bindings={__point:point.def.id,__frame:frame.def.id};
    const value:AlgebraValue={...column,pointId:point.def.id,vertices:frame.v.points,pointName:point.def.name,frameName:frame.def.name,frameId:frame.def.id};
    return {name,value,bindings,operation:'Barycentric'};
  }catch(error){
    return {name,error:error instanceof Error?error.message:'重心坐标不可用'};
  }
}

export function pointCommand(frame:string,point:AlgebraValue){
  if(!/^[\p{L}][\p{L}\d_']*$/u.test(frame)||point.kind!=='matrix'||!Array.isArray(point.entries)||point.entries.length!==4)return;
  const args:string[]=[];
  for(const row of point.entries){
    const value=row[0];
    if(row.length!==1||value?.kind!=='scalar'||![value.real,value.imaginary].every(x=>typeof x==='string'&&/^-?\d+(?:\/\d+)?$/.test(x)))return;
    args.push(value.imaginary==='0'?value.real:'Complex('+value.real+','+value.imaginary+')');
  }
  return 'BaryPoint('+frame+','+args.join(',')+')';
}
