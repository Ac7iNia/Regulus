import type {Polynomial,Ring} from '@projective3d/library';
import {compressedReduction} from './singular-smooth-grid.ts';

// A good reduction of a ternary form. The prime 1009 is larger than
// all interpolation grids used here. Every intermediate modular sum or
// product is an exact integer of magnitude below 2^31.
const prime=1009;
const mod=(s:number)=>s%prime;
function pow(x:number,k:number){
  let result=1;
  while(k){
    if(k%2)result=mod(result*x);
    x=mod(x*x);
    k=Math.floor(k/2);
  }
  return result;
}
const inverse=(x:number)=>pow(x,prime-2);
const residue=(x:bigint)=>Number(x%BigInt(prime));
function trim(p:number[]){
  while(p.length&&!p.at(-1))p.pop();
  return p;
}
function remainder(r:Ring,a:number[],b:number[]){
  const out=a.slice(),inv=inverse(b.at(-1)!);
  while(out.length>=b.length){
    const shift=out.length-b.length,c=mod(out.at(-1)!*inv);
    r.spend(b.length);
    for(let i=0;i<b.length;i++)out[i+shift]=mod(out[i+shift]-c*b[i]);
    trim(out);
  }
  return out;
}
// The first argument is monic and keeps its degree in every fibre.
// A drop of degree in the second argument is therefore harmless.
function resultant(r:Ring,a:number[],b:number[]){
  let result=1;
  while(b.length>1){
    const rem=remainder(r,a,b);
    if(!rem.length)return 0;
    if(!(a.length%2)&&!(b.length%2))result=-result;
    result=mod(result*pow(b.at(-1)!,a.length-rem.length));
    a=b;b=rem;
  }
  return b.length?mod(result*pow(b[0],a.length-1)):0;
}

// Newton interpolation on 0,...,n-1. The kth basis polynomial is
// t(t-1)...(t-k+1), whose evaluation at k equals the unit k!.
function interpolate(r:Ring,values:number[]){
  const n=values.length,p=Array<number>(n).fill(0),basis=[1];
  let factorial=1;
  for(let k=0;k<n;k++){
    r.spend(3*(k+1));
    let v=0;
    for(let j=k-1;j>=0;j--)v=mod(v*k+p[j]);
    const c=mod((values[k]-v)*inverse(factorial));
    for(let j=0;j<=k;j++)p[j]=mod(p[j]+c*basis[j]);
    basis.push(0);
    for(let j=k+1;j>0;j--)basis[j]=mod(basis[j-1]-basis[j]*k);
    basis[0]=0;
    factorial=mod(factorial*(k+1));
  }
  return trim(p);
}

// For F(X,Y,Z), let A be the monic Z derivative. If all three
// partials vanish, (X:Y) must be a common zero of Res_Z(A,F_X)
// and Res_Z(A,F_Y). These homogeneous resultants have degree
// (d-1)^2. Check Y=0 separately and reconstruct both on Y=1.
// Coprimality is sufficient, never necessary. A smooth reduction
// excludes a projective singularity in characteristic zero, and two
// plane components over the algebraic closure would intersect.
export function smoothReduction(r:Ring,f:Polynomial,d:number){
  if(d>16)return compressedReduction(r,f,d);
  if(r.names.length!==3||d<2)return;
  const m=d-1,n=m*m+1;
  const terms:{powers:number[];c:number}[]=[];
  for(const {powers,value:[a,b]} of f.values()){
    if(powers.length!==3||powers[0]+powers[1]+powers[2]!==d)return;
    if(!residue(b))return;
    const c=mod(residue(a)*inverse(residue(b)));
    if(c)terms.push({powers,c});
  }
  const pivot=terms.find(t=>t.powers.includes(d));
  if(!pivot)return;
  const axis=pivot.powers.indexOf(d),x=(axis+1)%3,y=(axis+2)%3;
  const scale=inverse(mod(d*pivot.c));
  function fibre(t:number,infinity=false){
    const powers=[1],rows=Array.from({length:3},()=>Array<number>(d).fill(0));
    for(let i=1;i<=d;i++)powers.push(mod(powers[i-1]*t));
    r.spend(terms.length*3);
    for(const {powers:p,c} of terms)for(let j=0;j<3;j++)if(p[j]){
      if(infinity&&p[y]!==Number(j===y))continue;
      const k=p[axis]-Number(j===axis);
      rows[j][k]=mod(rows[j][k]+c*p[j]*powers[p[x]-Number(j===x)]);
    }
    const a=rows[axis].map(z=>mod(z*scale));
    return [resultant(r,a,trim(rows[x])),resultant(r,a,trim(rows[y]))];
  }
  if(!fibre(1,true).some(Boolean))return;
  const p:number[]=[],q:number[]=[];
  for(let t=0;t<n;t++){
    const [a,b]=fibre(t);
    if(!a&&!b)return;
    p.push(a);q.push(b);
  }
  let a=interpolate(r,p),b=interpolate(r,q);
  while(b.length)[a,b]=[b,remainder(r,a,b)];
  if(a.length===1)return {prime,axis:r.names[axis],degree:m*m};
}
