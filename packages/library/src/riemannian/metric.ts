import type {MetricValue} from '@projective3d/contracts';
import {dd,ddAdd as add,ddDiv as div,ddHypot,ddMul as mul,ddSub as sub,type DD} from '../numeric/dd.ts';
import {symmetricEigen3DD} from '../numeric/linear-dd.ts';
import {matrixInverse} from './atlas.ts';

export interface MetricEvaluation {
  readonly dimension:2|3;
  readonly chartId:string;
  readonly g:readonly DD[];
  readonly inverse:readonly DD[];
  /** Upper index first, followed by both lower indices. */
  readonly christoffel:readonly DD[];
  /** All indices lowered, in Lee order: g(R(i,j)k,l). */
  readonly riemann:readonly DD[];
  readonly ricci:readonly DD[];
  readonly scalar:DD;
  readonly residual:number;
  readonly condition:number;
  readonly position?:readonly number[];
  readonly tangents?:readonly (readonly number[])[];
}

// In both modes reject charts that are nearly singular on the scale of
// their own metric. A constant change of units must not affect the test.
const tolerance=1e-12;
const minor=(a:DD,b:DD,c:DD,d:DD)=>sub(mul(a,d),mul(b,c));
function determinant(a:DD[],n:number){
  if(n===2)return minor(a[0],a[1],a[2],a[3]);
  return add(sub(mul(a[0],minor(a[4],a[5],a[7],a[8])),mul(a[1],minor(a[3],a[5],a[6],a[8]))),
    mul(a[2],minor(a[3],a[4],a[6],a[7])));
}
export function validatedInverse(matrix:readonly DD[],n:2|3,signature:MetricValue['signature']){
  if(matrix.length!==n*n)throw new RangeError('度量维数不匹配');
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
    if(sub(matrix[i*n+j],matrix[j*n+i]).hi)throw new RangeError('度量必须对称');
  }
  const scale=dd(Math.max(...matrix.map(x=>Math.abs(x.hi))));
  if(!scale.hi)throw new RangeError('此处度量退化');
  const a=matrix.map(x=>div(x,scale));
  if(signature==='nondegenerate'){
    const norm=Math.hypot(...a.map(x=>x.hi));
    if(!(Math.abs(determinant(a,n).hi)>tolerance*norm**n))throw new RangeError('此处度量退化或接近退化');
  }else{
    let min:DD,max:DD;
    if(n===2){
      const trace=add(a[0],a[3]),gap=ddHypot(sub(a[0],a[3]),add(a[1],a[1]));
      min=sub(trace,gap);
      max=add(trace,gap);
    }else{
      const {values}=symmetricEigen3DD(a);
      min=values[0];max=values[2];
    }
    if(!(min.hi>tolerance*max.hi))throw new RangeError('此处度量非正定或接近退化');
  }
  return matrixInverse(a,n).map(x=>div(x,scale));
}

export function inverseDiagnostics(g:readonly DD[],inverse:readonly DD[],n:number){
  let residual=0,norm=0,inverseNorm=0;
  for(let i=0;i<n;i++){
    let row=0,inverseRow=0;
    for(let j=0;j<n;j++){
      row+=Math.abs(g[i*n+j].hi);
      inverseRow+=Math.abs(inverse[i*n+j].hi);
      let r=dd(i===j?-1:0);
      for(let k=0;k<n;k++)r=add(r,mul(g[i*n+k],inverse[k*n+j]));
      residual=Math.max(residual,Math.abs(r.hi));
    }
    norm=Math.max(norm,row);
    inverseNorm=Math.max(inverseNorm,inverseRow);
  }
  const condition=norm*inverseNorm;
  if(!Number.isFinite(condition)||residual>1e-16)throw new RangeError('此处逆度量精度不足');
  return {condition,residual};
}

// Packed upper triangle, shared by the component list and each Hessian.
export function symmetricSlot(n:number,i:number,j:number){
  const a=Math.min(i,j),b=Math.max(i,j);
  return a*n-a*(a+1)/2+b;
}
