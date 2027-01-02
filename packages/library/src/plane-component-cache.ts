import type {Equation,GeometryValue,KernelPort} from '@projective3d/contracts';
import {equationRevision,frameRevision,matchesRows} from './equation-revision.ts';
import {liftTerms} from './homogenize.ts';
import {ringBudgetActive} from './ideal.ts';
import {rational} from './selected-field.ts';

type Components=NonNullable<GeometryValue['planeComponents']>;
type Key=ReturnType<typeof equationRevision>;
const revision=(e?:Equation)=>e&&equationRevision(e,liftTerms(e));

// Check the ordered source equations AND what the caller can edit on
// the result. Geometry values crossing a worker boundary are mutable.
// In particular a curve id does not identify a plane or an embedding.
function state(value:GeometryValue,data:Components){
  const {equations,planeSection:p,complexSection:c}=value;
  const keys:unknown[]=[value.kind,value.approximate,value.split?.status,equations?.length,
    revision(equations?.[0]),revision(equations?.[1]),!!p?.weights,revision(p?.plane),
    revision(p?.restriction),revision(c?.plane),revision(c?.real),revision(c?.imaginary),
    data.complete,data.warning,revision(data.plane),revision(data.restriction),
    revision(data.imaginaryRestriction),data.items.length];
  for(const item of data.items){
    const {complexEquation:h,line}=item;
    keys.push(item.degree,item.multiplicity,item.field,item.real,item.conjugate,item.unresolved,
      revision(item.equation),revision(h?.real),revision(h?.imaginary),line);
    if(line)keys.push(line.kind,line.approximate,line.extent,line.multiplicity,
      line.branch?.index,line.branch?.rule,frameRevision(line.points),
      ...line.plucker?.flatMap(v=>typeof v==='string'?[v,undefined]:[v[0],v[1]])??[]);
  }
  return keys;
}

const curves=new WeakMap<GeometryValue,{kernel:KernelPort;data:Components;keys:unknown[]}>();
export function sectionComponents(value:GeometryValue,kernel:KernelPort,split:()=>Components){
  if(ringBudgetActive())return split();
  const hit=curves.get(value);
  if(hit&&hit.kernel===kernel){
    const current=state(value,hit.data);
    if(current.length===hit.keys.length&&current.every((x,i)=>x===hit.keys[i]))return hit.data;
  }
  const data=split();
  curves.set(value,{kernel,data,keys:state(value,data)});
  return data;
}

// Only one small, private copy per live surface revision. Two equal
// world restrictions can share a nonlinear factorization, never the
// carrier, a line basis or the result of a local frame substitution.
const surfaces=new WeakMap<Key,{kernel:KernelPort;key:Key;items:Components['items']}>();
export function parallelComponents(surface:Equation|undefined,kernel:KernelPort,
  {plane,restriction}:Pick<Components,'plane'|'restriction'>,split:()=>Components):Components{
  if(!surface||ringBudgetActive()||restriction.degree<4||restriction.degree>64||restriction.frame||
    restriction.sourceChart||liftTerms(restriction)||restriction.terms.length>1200||plane.frame||plane.degree!==1||
    plane.terms.some(t=>!rational.test(t.coefficient)))return split();
  let size=0;
  for(const t of restriction.terms)if((size+=64+t.coefficient.length)>131072)return split();
  const source=revision(surface)!,hit=surfaces.get(source);
  if(hit&&hit.kernel===kernel&&hit.key.degree===restriction.degree&&matchesRows(restriction.terms,hit.key.rows))
    return {plane,restriction,items:structuredClone(hit.items),complete:true,warning:undefined};
  const data=split();
  if(!data.complete||data.items.some(c=>c.line||c.degree<2||c.unresolved))return data;
  for(const c of data.items)for(const e of [c.equation,c.complexEquation?.real,c.complexEquation?.imaginary]){
    if(!e)continue;
    if(e.frame||e.sourceChart||liftTerms(e))return data;
    for(const t of e.terms)if((size+=64+t.coefficient.length)>131072)return data;
  }
  surfaces.set(source,{kernel,key:revision(restriction)!,items:structuredClone(data.items)});
  return data;
}
