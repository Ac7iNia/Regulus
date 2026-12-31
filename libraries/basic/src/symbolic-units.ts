import type {SymbolicTerm as T} from '@projective3d/contracts';
import {rationalForm,type AlgebraMode} from '@projective3d/library';
import {DomainError} from './quantities.ts';

interface Coefficient {
  // A bare 0 may take the unit of its neighbours. A measured zero may not.
  dimension:number|undefined;
  tree:T;
}
const cache=new WeakMap<T,Coefficient>();

// Factor the common power of length from each homogeneous expression. The
// original, dimensioned DAG is always the one used for future substitutions.
function coefficient(t:T,depth=0):Coefficient{
  if(depth>256)throw new Error('符号表达式过长');
  const hit=cache.get(t);if(hit)return hit;
  const x=read(t,depth);
  if(Math.abs(x.dimension??0)>1024)throw new Error('量纲指数过大');
  cache.set(t,x);
  return x;
}
function read(t:T,depth:number):Coefficient{
  if(t.op==='symbol')return {tree:t,dimension:0};
  if(t.op==='number'){
    const {dimension,exact}=t.value;
    return {dimension:!dimension&&exact==='0'?undefined:dimension,
      tree:dimension?{...t,value:{...t.value,dimension:0}}:t};
  }
  const a=coefficient(t.a,depth+1);
  if(t.op==='power')return {dimension:(a.dimension??0)*t.exponent,tree:{...t,a:a.tree}};
  if(t.op==='unary'){
    if(!['+','-'].includes(t.operator))throw new Error('此操作只支持有理式');
    return {dimension:a.dimension,tree:{...t,a:a.tree}};
  }
  const b=coefficient(t.b,depth+1);
  let dimension:number|undefined;
  if(t.operator==='+'||t.operator==='-'){
    if(a.dimension!==undefined&&b.dimension!==undefined&&a.dimension!==b.dimension)
      throw new DomainError('加减两项的量纲须一致');
    dimension=a.dimension??b.dimension;
  }else dimension=(a.dimension??0)+(t.operator==='*'?1:-1)*(b.dimension??0);
  return {dimension,tree:{...t,a:a.tree,b:b.tree}};
}
export function unitlessCoefficient(t:T){return coefficient(t).tree;}
export function unit(t:T){return coefficient(t).dimension??0;}
export function homogeneousUnit(rows:readonly (readonly T[])[]){
  const units=new Set(rows.flatMap(row=>row.map(t=>coefficient(t).dimension)).filter(d=>d!==undefined));
  if(units.size>1)throw new DomainError('矩阵各元素须同量纲');
  return units.values().next().value??0;
}
export function matrixUnit(rows:readonly (readonly T[])[]){
  const dimension=homogeneousUnit(rows);
  if(Math.abs(dimension)>128)throw new Error('矩阵量纲指数超出支持范围');
  return dimension;
}
export function quantityForm(t:T,ids:readonly string[],mode?:AlgebraMode){
  return rationalForm(coefficient(t).tree,ids,mode);
}
