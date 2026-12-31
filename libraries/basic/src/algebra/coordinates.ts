import type {ExactComplexInput,HomogeneousInput} from '@projective3d/contracts';
import {matrixOperation} from './matrices.ts';
import {binary,isZero,parseReal,scalar,scalarValue,zero,type Scalar} from './scalar.ts';
import type {AlgebraValue} from './types.ts';

function vector(p:HomogeneousInput){
  const row=p.map((c:ExactComplexInput):Scalar=>typeof c==='string'?[parseReal(c),zero[1]]:[parseReal(c[0]),parseReal(c[1])]);
  if(row.every(isZero))throw new Error('齐次坐标不能全零');
  return row;
}

// The scene stores world homogeneous tuples even for BaryPoint. Each vertex
// must first be given weight 1. Never divide the query by its affine weight.
export function barycentricColumn(point:HomogeneousInput,vertices:readonly HomogeneousInput[]):AlgebraValue{
  if(vertices.length!==4)throw new Error('需要四面体的四个顶点');
  const columns=vertices.map(p=>{
    const row=vector(p);
    if(isZero(row[3]))throw new Error('四面体的顶点必须为有限点 (不能是无穷远点)');
    const normalized=row.map(x=>binary('/',x,row[3]));
    if(normalized.some(x=>x[1][0]))throw new Error('需要实四面体');
    return normalized;
  });
  const x=vector(point);
  const basis=x.map((_,i)=>columns.map(c=>scalarValue(c[i])));
  const inverse=matrixOperation('Inverse',{kind:'matrix',display:'',entries:basis}).entries as AlgebraValue[][];
  const weights=inverse.map(row=>row.reduce((sum,t,i)=>binary('+',sum,binary('*',scalar(t),x[i])),zero));
  const first=weights.find(t=>!isZero(t))!;
  const entries=weights.map(t=>[scalarValue(binary('/',t,first))]);
  return {kind:'matrix',entries,display:'['+entries.map(([t])=>'['+t.display+']').join(',')+']'};
}
