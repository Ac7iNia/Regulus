import type {ConstructionResult,GeometryValue} from '@projective3d/contracts';
import {checkedValue,dd,ddAdd,ddDiv,ddMul,ddSqrt,ddSub,numericCertificate,propagateCertificate,solveDD,type DD} from '@projective3d/library';
import {certified,high,mul,add,origin,one,zero,pair,unitRound,type Triple} from './numeric-dd-basic-source.ts';
import {svdSmall} from './numeric-fit.ts';
import {bounded} from './numeric-vector.ts';

export const half=dd(.5),two=dd(2);
export const abs=(x:DD)=>Math.abs(x.hi);
export const sq=(x:DD)=>ddMul(x,x);
export const neg=(x:DD)=>ddSub(zero,x);
export const offset=(p:Triple,u:Triple,s:DD)=>add(p,mul(u,s));
export const mean=(p:readonly Triple[])=>mul(p.reduce(add,origin),ddDiv(one,dd(p.length)));
export const inner=(a:readonly DD[],b:readonly DD[])=>a.reduce((s,x,i)=>ddAdd(s,ddMul(x,b[i])),zero);
export const sourceError=(v:GeometryValue)=>v.precision?.errorBound||8*unitRound;

export function readWords(v:GeometryValue,display:readonly number[]){
  const h=v.numericComponents;
  if(!v.approximate||!certified(v.precision)||h?.length!==display.length)
    throw new RangeError('缺少双倍精度系数');
  return display.map((x,i)=>pair(h[i],x));
}

// Only range and conditioning failures can return control to the ordinary
// path. Missing low words are never reconstructed from a displayed number.
export function attempt(f:()=>ConstructionResult|undefined){
  try{return f();}
  catch(e){if(!(e instanceof RangeError))throw e;}
}

export function finish(inputs:readonly GeometryValue[],result:ConstructionResult,components:readonly DD[],
  residual:number,estimate:number){
  if(result.status!=='valid'||result.display?.some(p=>!bounded(p))||!result.value.approximate)return;
  // The evaluator adds the input bounds once, even when the independent
  // sensitivity estimate below is smaller (e.g. normalization).
  const inherited=inputs.reduce((s,v)=>s+(v.precision?.errorBound??0),0);
  const local=numericCertificate('dd',residual,16*unitRound+residual+Math.max(0,estimate-inherited));
  if(!propagateCertificate(inputs.map(v=>v.precision),local).certified)return;
  const value=checkedValue(result.value,local);
  // Preserve the identity of the analytic path copied by checkedValue.
  Object.assign(value,{numericComponents:components});
  return {...result,value};
}
export function point(inputs:readonly GeometryValue[],p:Triple,residual:number,estimate:number){
  const previewPoint=high(p);
  return finish(inputs,{status:'valid',value:{kind:'point',points:[],approximate:true,previewPoint},
    display:[previewPoint]},p,residual,estimate);
}

// Stable affine +/- slots, retaining the orientation of the original
// quadratic. A projected near-tangent never establishes a double root.
export function simpleRoot(a:DD,b:DD,c:DD,branch:string,noise:number){
  if(branch!=='1'&&branch!=='2')return;
  const disc=ddSub(sq(b),ddMul(dd(4),ddMul(a,c)));
  if(!(abs(a)>noise&&disc.hi>noise*(abs(b)**2+4*abs(a)*abs(c))))return;
  const root=ddSqrt(disc),stable=ddMul(neg(half),ddAdd(b,b.hi<0?neg(root):root));
  const t=(branch==='1')===(b.hi<0)?ddDiv(stable,a):ddDiv(c,stable);
  const slope=ddAdd(ddMul(two,ddMul(a,t)),b);
  const residual=abs(ddSub(slope,branch==='1'?root:neg(root)))/Math.max(1,abs(b),root.hi);
  return {t,residual};
}

// Use the balanced Jacobi spectrum solely for a gap estimate and a
// well-conditioned choice of gauge. Compute the fit afresh from the DD
// rows. The binary64 singular vector is never used as a fitted coefficient.
export function fitDirection(rows:readonly DD[][]){
  const n=rows.length,spectrum=svdSmall(rows.map(row=>row.map(x=>x.hi)));
  if(!spectrum?.converged||spectrum.right.length!==n+1)throw new RangeError('拟合矩阵未收敛');
  const {singularValues:s,rowScales,right}=spectrum;
  const gap=s[n-1]-s[n];
  if(!(gap>64*Number.EPSILON*s[0]))throw new RangeError('无法分辨唯一的拟合方向');
  const index=right[n].reduce((k,x,i)=>Math.abs(x)>Math.abs(right[n][k])?i:k,0);
  const balanced=rows.map((row,i)=>row.map(x=>ddDiv(x,dd(rowScales[i]))));
  const q=solveDD(balanced.flatMap(row=>row.filter((_,j)=>j!==index)),balanced.map(row=>neg(row[index])));
  q.splice(index,0,one);
  const defects=rows.map((row,i)=>Math.max(abs(inner(row,q))/rowScales[i],abs(inner(balanced[i],q))));
  const residual=Math.max(...defects);
  // Perturbations of normalized constraints combine in the Euclidean
  // norm. The inverse gap controls the resulting projective direction.
  function estimate(rowErrors:readonly number[]){
    return Math.hypot(...defects.map((e,i)=>e+rowErrors[i]/rowScales[i]+8*unitRound))/gap;
  }
  return {q,residual,estimate};
}
