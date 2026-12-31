import {zero,type M,type Pair,type Z} from './poncelet-field.ts';

// Hankel matrix of sqrt(det(B+tA)/det B). The odd condition starts
// at c2, the even condition at c3. No square-root choice is required.
export function cayley({f,A,B}:Pick<Pair,'f'|'A'|'B'>,n:number,clear=false):M{
  const {add,det,mul,inv,sub}=f;
  const d:Z[]=['0','0','0','0'];
  for(let mask=0;mask<8;mask++){
    let k=0;
    const rows=B.map((b,i)=>{
      if(!(mask&(1<<i)))return b;
      k++;return A[i];
    });
    d[k]=add(d[k],det(rows));
  }
  let lead:Z=clear?'1':inv(d[0]);
  const c:Z[]=['1'];
  for(let k=1;k<n;k++){
    let v=mul(d[k]??'0',lead);
    if(clear&&k<3)lead=mul(lead,d[0]);
    for(let i=1;i<k;i++)v=sub(v,mul(c[i],c[k-i]));
    c.push(mul(v,'1/2'));
  }
  const rows=Array.from({length:Math.floor((n-1)/2)},(_,i)=>i);
  return rows.map(i=>rows.map(j=>c[(n%2?2:3)+i+j]));
}

// Replace c_k by det(B)^k c_k. Its recurrence has no denominator in B,
// even at singular samples, and it has degree 2k in B. Every permutation
// of the m-row determinant has the same weight. Interpolate by forward
// differences retaining the coefficient at u=0 for the pencil uB+vC.
export function cayleyPolynomial({f,A,B}:Pair,C:M,n:number):M{
  const {det,add,mul,sub,unit}=f;
  const m=Math.floor((n-1)/2),degree=2*m*(m+(n%2?1:2));
  let samples=Array.from({length:degree+1},(_,t)=>{
    const member=B.map((r,i)=>r.map((x,j)=>add(x,mul(String(t),C[i][j]))));
    return det(cayley({f,A,B:member},n,true));
  });
  let basis:Z[]=['1'];
  const result:Z[]=samples.map(()=>'0');
  for(let k=0;k<=degree;k++){
    for(let i=0;i<basis.length;i++)result[i]=add(result[i],mul(samples[0],basis[i]));
    if(k===degree)break;
    samples=samples.slice(1).map((x,i)=>sub(x,samples[i]));
    basis=Array.from({length:k+2},(_,i)=>mul('1/'+(k+1),sub(basis[i-1]??'0',mul(String(k),basis[i]??'0'))));
  }
  return [result.every(zero)?result:unit(result)];
}
