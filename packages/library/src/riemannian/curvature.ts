import type {MetricValue} from '@projective3d/contracts';
import {dd,ddAdd as add,ddDiv as div,ddMul as mul,ddSub as sub,type DD} from '../numeric/dd.ts';
import {leviCivita} from './connection.ts';
import {inverseDiagnostics,symmetricSlot,validatedInverse,type MetricEvaluation} from './metric.ts';

const zero=dd(0),half=dd(0.5);

/** Each row holds the 2-jet of one upper-triangular metric component. */
export function curvatureFromMetric(metric:Pick<MetricValue,'dimension'|'signature'|'chartId'>,
  jets:readonly (readonly DD[])[]):MetricEvaluation{
  const {dimension:n,signature,chartId}=metric,n2=n*n,width=n*(n+1)/2;
  if(jets.length!==width||jets.some(x=>x.length!==1+n+width))throw new RangeError('度量偏导维数不匹配');
  const g=Array.from({length:n2},(_,k)=>jets[symmetricSlot(n,Math.floor(k/n),k%n)][0]);
  const inverse=validatedInverse(g,n,signature);
  const {lowered,christoffel}=leviCivita(n,jets,inverse);
  const second=(i:number,j:number,k:number,l:number)=>jets[symmetricSlot(n,i,j)][1+n+symmetricSlot(n,k,l)];

  // Lower the output index of R(i,j)k last. Metric compatibility combines
  // derivatives of the inverse metric with the two connection products.
  const riemann:DD[]=[],ricci=Array<DD>(n2).fill(zero);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)for(let k=0;k<n;k++)for(let l=0;l<n;l++){
    let r=mul(half,sub(add(second(j,l,i,k),second(i,k,j,l)),add(second(j,k,i,l),second(i,l,j,k))));
    for(let m=0;m<n;m++){
      const a=m*n2;
      r=add(r,sub(mul(lowered[a+j*n+l],christoffel[a+i*n+k]),mul(lowered[a+i*n+l],christoffel[a+j*n+k])));
    }
    riemann.push(r);
    ricci[j*n+k]=add(ricci[j*n+k],mul(inverse[i*n+l],r));
  }
  const scalar=ricci.reduce((s,x,i)=>add(s,mul(x,inverse[i])),zero);
  return {dimension:n,chartId,g,inverse,christoffel,riemann,ricci,scalar,...inverseDiagnostics(g,inverse,n)};
}

export function sectionalCurvature(e:MetricEvaluation,u:readonly DD[],v:readonly DD[]):DD{
  const {dimension:n,riemann}=e;
  function scaled(x:readonly DD[]){
    if(x.length!==n)throw new RangeError('切向量维数与度量不一致');
    const scale=dd(Math.max(...x.map(y=>Math.abs(y.hi))));
    if(!scale.hi)throw new RangeError('截面需要两个线性无关的切向量');
    return x.map(t=>div(t,scale));
  }
  // Contract on bivectors. Computing the Gram determinant from minors
  // avoids subtracting two large, nearly equal squared inner products.
  const a=scaled(u),b=scaled(v),plane=[];
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)
    plane.push({i,j,x:sub(mul(a[i],b[j]),mul(a[j],b[i]))});
  if(Math.max(...plane.map(p=>Math.abs(p.x.hi)))<=1e-12)throw new RangeError('截面需要两个线性无关的切向量');
  // Divide out the unit of g before squaring. A flat plane remains usable
  // even if ||g||^2 would overflow or underflow the scalar range.
  const unit=dd(Math.max(...e.g.map(x=>Math.abs(x.hi)))),g=e.g.map(x=>div(x,unit));
  let numerator=zero,denominator=zero,scale=0;
  for(const {i,j,x} of plane)for(const {i:k,j:l,x:y} of plane){
    const factor=mul(x,y);
    numerator=add(numerator,mul(factor,div(riemann[((i*n+j)*n+l)*n+k],unit)));
    const term=mul(factor,sub(mul(g[i*n+k],g[j*n+l]),mul(g[i*n+l],g[j*n+k])));
    denominator=add(denominator,term);
    scale+=Math.abs(term.hi);
  }
  if(!(Math.abs(denominator.hi)>1e-12*scale))throw new RangeError('截面度量退化');
  return div(div(numerator,denominator),unit);
}
