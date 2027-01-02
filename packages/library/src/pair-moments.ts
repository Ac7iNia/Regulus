import {gcd,type Rational} from './polynomial.ts';
import type {Poly} from './roots.ts';

// Reduce x/base^m one factor at a time. Each retained denominator is
// coprime to the remaining numerator, including after further division.
function unscale(x:bigint,base:bigint,m:number):Rational{
  let d=1n;
  for(;m>0;m--){
    const g=gcd(x,base);
    if(g===1n)return [x,d*base**BigInt(m)];
    x/=g;
    d*=base/g;
  }
  return [x,d];
}

// The caller bounds the monic f by degree 6 and 256 bits per coefficient.
// A common denominator D makes R_i=D*r_i algebraic integers. Compute
// Newton sums of R_i, then of L_ij=2D*lambda_ij, entirely over Z.
export function pairMoments(f:Poly,k:number){
  const d=f.length-1,n=d*(d-1),c=BigInt(k);
  const D=f.reduce((a,[,b])=>a/gcd(a,b)*b,1n),base=2n*D;
  const scaled=f.map(([a,b],i)=>a*(D**BigInt(d-i)/b));
  const s=[BigInt(d)],real=[1n],imag=[0n];
  for(let m=1;m<=n;m++){
    let v=0n;
    for(let j=1;j<=Math.min(m,d);j++)v-=scaled[d-j]*(j===m?BigInt(j):s[m-j]);
    s.push(v);
    real.push(real[m-1]+c*imag[m-1]);
    imag.push(imag[m-1]-c*real[m-1]);
  }
  // Expand ((1-ik)R_i+(1+ik)R_j)^m and subtract the diagonal.
  // Swapping i,j conjugates the scalar weights, so their real parts
  // also give the sums weighted by (R_i+R_j)/2 when shift=1.
  function trace(m:number,shift:0|1){
    let sum=-(s[m+shift]<<BigInt(m)),choose=1n;
    for(let j=0;j<=m;j++){
      const re=real[j]*real[m-j]+imag[j]*imag[m-j];
      sum+=choose*re*s[j+shift]*s[m-j];
      choose=choose*BigInt(m-j)/BigInt(j+1);
    }
    return sum;
  }
  const sums=Array.from({length:n+1},(_,i)=>trace(i,0)),coeff=[1n];
  for(let m=1;m<=n;m++){
    let v=0n;
    for(let j=1;j<=m;j++)v-=sums[j]*coeff[m-j];
    if(v%BigInt(m))throw new Error('共轭分离多项式的 Newton 恒等式未通过');
    coeff.push(v/BigInt(m));
  }
  const p=coeff.map((x,i)=>unscale(x,base,i)).reverse();
  // At lambda_ij this polynomial equals (r_i+r_j)/2 * p'(lambda_ij).
  // Only compute it after verifying that the projection separates.
  function rhs(){
    const moments=Array.from({length:n},(_,i)=>2n*trace(i,1));
    return moments.map((_,m)=>{
      let v=0n;
      for(let j=0;j<=m;j++)v+=moments[j]*coeff[m-j];
      return unscale(v,base,m+1);
    }).reverse();
  }
  return {p,rhs};
}
