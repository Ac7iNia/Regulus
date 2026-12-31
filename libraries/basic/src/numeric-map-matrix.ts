import type {ConstructionResult,ExactComplexInput,GeometryValue,KernelPort} from '@projective3d/contracts';
import {numberOf,quantities} from './quantities.ts';
import {NumericCheck,uncertain} from './numeric-vector.ts';
import {checkedInverse,matrixNorm} from './numeric-polarity.ts';
import {multiply,normalize,pairs,transpose} from './numeric-projective.ts';

export type Row=readonly number[];
export type Matrix=readonly Row[];

// A checked matrix is a numerical carrier. Neither it nor the world action
// of a numerical map can be serialized as an exact matrix literal.
export function numericMatrix(check:NumericCheck,entries:Matrix,kind:'matrix'|'projectiveMap'='matrix'):ConstructionResult{
  const rows=entries.length,columns=entries[0].length;
  if(!columns||entries.some(r=>r.length!==columns||!r.every(Number.isFinite)))return uncertain();
  const previewMatrix={entries,rows,columns,dimension:0};
  return check.finish({status:'valid',display:[],value:{kind,points:[],approximate:true,previewMatrix}});
}

export function realEntries(rows:readonly (readonly ExactComplexInput[])[],kernel:KernelPort){
  const q=quantities(kernel,[]);
  return rows.map(r=>r.map(z=>{
    if(typeof z!=='string'&&z[1]!=='0')return uncertain();
    const source=typeof z==='string'?z:z[0];
    const x=numberOf(q.evalNode({op:'literal',text:source}));
    if(x===0&&source!=='0')return uncertain();
    return x;
  }));
}

export function readMatrix(v:GeometryValue,kernel:KernelPort,unitless=false):Matrix{
  const data=v.kind==='projectiveMap'?v.projectiveMap?.world:v.matrix;
  if(!v.approximate&&data){
    if(unitless&&data.dimension!==0)return uncertain();
    return realEntries(data.entries,kernel);
  }
  const m=v.previewMatrix;
  if(!m||!m.rows||!m.columns||m.rows!==m.entries.length||unitless&&m.dimension!==0||
    m.entries.some(r=>r.length!==m.columns||!r.every(Number.isFinite)))return uncertain();
  return m.entries;
}

export function square(m:Matrix){
  if(m.length!==4||m.some(r=>r.length!==4))return uncertain();
  return m;
}
export function normalizedMatrix(m:Matrix){
  const entries=normalize(square(m).flat());
  return m.map((_,i)=>entries.slice(4*i,4*i+4));
}

// Export only projective representatives by the first nonzero component.
// A poorly resolved leading component is not silently rounded to zero.
export function canonical(a:Row,check:NumericCheck){
  const v=normalize(a),pivot=v.find(x=>x!==0);
  if(!pivot||Math.abs(pivot)<=check.resolution)return uncertain();
  check.amplify(2/Math.abs(pivot));
  return v.map(x=>x===0?0:x/pivot);
}
export function canonicalMatrix(m:Matrix,check:NumericCheck){
  const entries=canonical(square(m).flat(),check);
  return m.map((_,i)=>entries.slice(4*i,4*i+4));
}

export const pullback=(q:Matrix,m:Matrix)=>multiply(transpose(m),multiply(q,m));
export function skew(v:Row){
  const m=Array.from({length:4},()=>Array<number>(4).fill(0));
  pairs.forEach(([i,j],k)=>{m[i][j]=v[k];m[j][i]=-v[k];});
  return m;
}
export function formMatrix(m:Matrix,alternating:boolean,check:NumericCheck){
  const q=normalizedMatrix(m);
  for(const [i,row] of q.entries())for(const [j,x] of row.entries()){
    const defect=x+(alternating?1:-1)*q[j][i];
    if(Math.abs(defect)>check.resolution*2)return uncertain();
    check.measure(defect);
  }
  return q;
}

export function action(m:Matrix,check:NumericCheck){
  const world=normalizedMatrix(m);
  const {inv,condition}=checkedInverse(world,check,false);
  const gain=matrixNorm(world);
  return {world,inv,condition,gain};
}
