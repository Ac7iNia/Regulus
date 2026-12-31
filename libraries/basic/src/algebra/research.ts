import type {AlgebraValue as Value} from './types.ts';
import {constructAction} from './actions.ts';
import {construct} from './structures.ts';
import {isZero,one,scalar,scalarValue,type Scalar} from './scalar.ts';
import {property} from './research-properties.ts';

import {symmetry} from './orbitOperations.ts';
import {symmetric,alternating} from './permutations.ts';
export {orbitCommands,orbitOperation} from './orbitOperations.ts';

function tetrahedralGroup(g:Value){
  if(g?.kind!=='group'||g.n!==4||!['symmetric','alternating'].includes(String(g.family))||g.generator!==undefined){
    throw new Error('四面体作用需要 S_4 或 A_4');
  }
  constructAction('Action',[g]); // Also checks the degree and group order.
  return g;
}
function tetrahedralAction(group:Value):Value{
  const name=group.family==='symmetric'?'S_4':'A_4';
  return {kind:'action',family:'tetrahedral',group,n:4,display:name+' ↷ ℙ³',
    latex:name+'\\curvearrowright \\mathbb{P}^3',detail:'四面体顶点置换, 作用于齐次重心坐标'};
}
function barycentric(p:Value){
  const rows=p?.entries;
  const error='请使用 4 × 1 或 1 × 4 的齐次重心坐标矩阵';
  if(p?.kind!=='matrix'||!Array.isArray(rows)||(rows.length!==1&&rows.length!==4))throw new Error(error);
  const column=Array.from({length:4},(_,i)=>{
    const row=rows[rows.length===1?0:i];
    if(!Array.isArray(row)||row.length!==4/rows.length)throw new Error(error);
    const value=row[rows.length===1?i:0];
    if(!value)throw new Error(error);
    return scalar(value);
  });
  if(column.every(isZero))throw new Error('齐次重心坐标不能全零');
  return column;
}
function matrix(v:Scalar[]):Value{
  const entries=v.map(x=>[scalarValue(x)]);
  return {kind:'matrix',entries,display:'['+entries.map(([x])=>'['+x.display+']').join(',')+']'};
}
function orbit(action:Value,point:Value,points:Value[]):Value{
  const coords=points.map(p=>'('+(p.entries as Value[][]).map(([z])=>z.display).join(':')+')');
  return {kind:'orbit',family:'tetrahedral',action,point,points,size:points.length,
    display:'{'+coords.join(', ')+'}',detail:'轨道长度 '+points.length};
}

// Compare *permutations of the same nonzero column* projectively. If
// P v = t v, t has order dividing 1, 2, 3 or 4. In Q(i) the only such
// values are 1, i, -1 and -i. This avoids dividing by the affine weight,
// which vanishes at infinity, and keeps the original matrix entries intact.
function rotations(column:Scalar[]){
  const keys:string[][]=[];
  let v=column;
  for(let i=0;i<4;i++){
    keys.push(v.map(([[a,b],[c,d]])=>[a,b,c,d].join('/')));
    v=v.map(([x,[n,d]]):Scalar=>[[-n,d],x]);
  }
  return keys;
}
function pointOperation(action:Value,group:Value,p:Value,stabilizer:boolean):Value{
  const v=barycentric(p),keys=rotations(v);
  const permutations=group.family==='symmetric'?symmetric:alternating;
  const seen=new Set<string>(),points:Value[]=[],fixed:number[][]=[];
  const representatives:number[][]=[];
  const original=keys[0].join(',');
  for(const image of permutations){
    // P e_j = e_{g(j)}, so output coordinate i is input g^{-1}(i).
    const inverse:number[]=[];
    image.forEach((i,j)=>inverse[i-1]=j);
    const variants=keys.map(key=>inverse.map(i=>key[i]).join(','));
    if(variants.includes(original))fixed.push([...image]);
    if(seen.has(variants[0]))continue;
    for(const variant of variants)seen.add(variant);
    representatives.push(image);
    points.push(matrix(inverse.map(i=>v[i])));
  }
  if(points.length*fixed.length!==group.size)throw new Error('轨道与稳定子阶不相容');
  if(!stabilizer){
    const result=orbit(action,p,points);
    if(!p.vertices)return result;
    const isometries=symmetry(p,group.family==='alternating');
    return {...result,representatives,regular:isometries.regular,detail:'不同像 '+points.length+' / 置换 '+permutations.length+' / '+isometries.detail};
  }
  return {kind:'stabilizer',family:'tetrahedral',action,point:p,permutations:fixed,
    size:fixed.length,condition:'g(P) = P',display:'Stab(P)',detail:'稳定子阶 '+fixed.length};
}

export function researchOperation(id:string,args:Value[]):Value{
  const arity=['IsNormal','Orbit','Stabilizer','Representation'].includes(id)?2:1;
  if(args.length!==arity||args.some(x=>!x))throw new Error('研究操作参数不符');
  const [a,b]=args;
  if(id.startsWith('Is'))return property(id,a,b);
  if(id==='TetrahedralAction')return tetrahedralAction(tetrahedralGroup(a));
  if(a.kind!=='action'||a.family!=='tetrahedral'||a.n!==4)throw new Error('请选择四面体作用');
  const group=tetrahedralGroup(a.group as Value);
  switch(id){
    case 'Orbit':
    case 'Stabilizer': return pointOperation(a,group,b,id==='Stabilizer');
    case 'Representation': return constructAction(id,[a,b]);
    case 'FixedPoints': {
      // Transitivity forces all four coordinates of a common fixed
      // projective point to be nonzero. Each 3-cycle fixes one coordinate,
      // hence has multiplier 1, so all coordinates agree.
      const center=matrix([one,one,one,one]);
      return {...orbit(a,center,[center]),detail:'全群唯一的不动点'};
    }
    case 'ActionKernel':
      // A permutation fixing the four projective vertices is the identity.
      return construct('Subgroup',[group,'[1,2,3,4]']);
    default: throw new Error('不支持此研究操作');
  }
}
