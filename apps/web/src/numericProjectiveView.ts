import type {ConstructionResult,GeometryValue} from '@projective3d/contracts';
import {acceptsValue} from '@projective3d/library';

function checked(r?:ConstructionResult){
  if(r?.status!=='valid')return;
  const v=r.value;
  if(v.approximate&&v.precision?.tier==='certified-numeric'&&acceptsValue({acceptsNumeric:true},v))return v;
}
const rows=(m:readonly (readonly number[])[],n:number)=>m.every(row=>row.length===n&&row.every(Number.isFinite));
export function numericMap(r?:ConstructionResult){
  const v=checked(r),m=v?.previewMatrix;
  if(v?.kind==='projectiveMap'&&m?.dimension===0&&m.rows===4&&m.columns===4&&m.entries.length===4&&rows(m.entries,4))
    return m.entries;
}
type Preview=NonNullable<GeometryValue['previewLineFamily']>;
export function numericFamily(r?:ConstructionResult){
  const v=checked(r),f=v?.previewLineFamily;
  if(v?.kind!=='lineFamily'||!f||!rows(f.constraints,6))return;
  for(const list of [f.basis,f.axes,f.members])
    if(list&&(!rows(list,6)||list.some(row=>row.every(x=>x===0))))return;
  if(f.quadratic&&(f.quadratic.length!==6||!rows(f.quadratic,6)))return;
  return f;
}
// A finite family has only its resolved members. Do not sample its ambient span.
export function numericSection(f?:Preview){
  if(!f||f.members)return;
  if(f.quadratic)return {basis:[],quadratic:f.quadratic};
  if(f.linearSpan&&f.basis&&(f.basis.length===2||f.basis.length===3))
    return {basis:f.basis,linearSpan:f.linearSpan};
  if(f.basis&&f.basis.length>=3)return {basis:f.basis};
}
