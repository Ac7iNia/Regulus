import {fraction,gcd,type Rational as Q} from './polynomial.ts';
import type {Pair,PolynomialMatrix} from './polynomial-matrix.ts';
import {eliminateGaussian} from './rank-reduction.ts';

type Row=Map<number,Pair>;
type Plane={powers:number[];values:bigint[][];pivot?:[number,number]};
const bound=1n<<2048n;
const large=(v:bigint)=>v>=bound||v<=-bound;

// 256^2=-1 mod 65537. A nonzero minor of the image proves the same
// lower bound over Q(i). A zero image is inconclusive, including for
// nonzero scalars such as 256-i. Products stay below 2^33 in magnitude.
function lowerBound(a:bigint[][]){
  const n=a[0].length/2;
  const rows=a.map(row=>Float64Array.from({length:n},(_,j)=>
    (Number(row[2*j]%65537n)+256*Number(row[2*j+1]%65537n))%65537));
  let rank=0;
  for(let j=0;j<n&&rank<rows.length;j++){
    const r=rows.findIndex((row,i)=>i>=rank&&row[j]!==0);
    if(r<0)continue;
    [rows[rank],rows[r]]=[rows[r],rows[rank]];
    const pivot=rows[rank++],h=pivot[j];
    for(let i=rank;i<rows.length;i++){
      const row=rows[i],f=row[j];
      if(f)for(let k=j+1;k<n;k++)row[k]=(row[k]*h-f*pivot[k])%65537;
    }
  }
  return rank;
}

// Compute the Gaussian scalar relating two coefficient planes, if any.
// The pivot proposes a ratio. Every other cell, including implicit zeros,
// has to satisfy the same cross-product identity.
function ratio(a:Plane,b:Plane):[Q,Q]|undefined{
  if(!a.pivot||!b.pivot)return;
  const [i,j]=a.pivot;
  const u=a.values[i][j],v=a.values[i][j+1],x=b.values[i][j],y=b.values[i][j+1];
  if(!x&&!y)return;
  for(let r=0;r<a.values.length;r++){
    const s=a.values[r],t=b.values[r];
    for(let k=0;k<s.length;k+=2){
      if(s[k]*x-s[k+1]*y!==t[k]*u-t[k+1]*v||
        s[k]*y+s[k+1]*x!==t[k]*v+t[k+1]*u)return;
    }
  }
  const norm=u*u+v*v;
  return [fraction(x*u+y*v,norm),fraction(y*u-x*v,norm)];
}

// For A=sum f_j C_j write rank factorizations C_j=L_j R_j. If
// rank(sum C_j)=sum rank(C_j), then the concatenated L is injective
// and the stacked R is surjective. Consequently A=L diag(f_j I) R
// has the rank of its middle factor at EVERY parameter value. The
// constant sum is only a test of the two constant factor spaces; it
// need not be obtainable by specializing the original parameters.
export function directSum(rows:Row[],{large:extended}:PolynomialMatrix){
  if(!extended||rows.length<6)return;
  const index=new Map<number,number>();
  let cells=0,terms=0;
  for(const row of rows)for(const [j,[x,y]] of row){
    if(!index.has(j))index.set(j,index.size);
    cells++;terms+=x.size+y.size;
  }
  const m=rows.length,n=index.size,size=m*n;
  if(n<6||cells<4*Math.min(m,n)||terms>132000)return;
  const planes=new Map<string,Plane>();
  const empty=()=>Array.from({length:m},()=>Array<bigint>(2*n).fill(0n));
  for(const [i,row] of rows.entries()){
    let d=1n;
    for(const z of row.values())for(const p of z)for(const {value:[,q]} of p.values()){
      if(q!==1n)d=d/gcd(d,q)*q;
      if(large(d))return;
    }
    for(const [j,z] of row)for(const [part,p] of z.entries())for(const [key,{powers,value:[a,b]}] of p){
      if(!planes.has(key)){
        if(planes.size>=16||(planes.size+1)*size>132000)return;
        planes.set(key,{powers,values:empty()});
      }
      const plane=planes.get(key)!,k=2*index.get(j)!,x=a*(d/b);
      if(large(x))return;
      if(x)plane.pivot??=[i,k];
      plane.values[i][k+part]=x;
    }
  }
  const blocks:{plane:Plane;form:Pair}[]=[];
  next:for(const [key,plane] of planes){
    if(!plane.pivot)continue;
    const {powers}=plane;
    for(const {plane:ref,form} of blocks){
      const q=ratio(ref,plane);
      if(!q)continue;
      q.forEach((value,j)=>{if(value[0])form[j].set(key,{powers,value});});
      continue next;
    }
    const form:Pair=[new Map([[key,{powers,value:[1n,1n]}]]),new Map()];
    blocks.push({plane,form});
  }
  if(!blocks.length||blocks.length>10)return;
  let lower=0;
  for(const {plane:{values}} of blocks){
    lower+=Math.max(1,lowerBound(values));
    if(lower>Math.min(m,n))return;
  }
  const budget={left:8_500_000},sum=empty(),result:Row[]=[];
  for(const [k,{plane:{values},form}] of blocks.entries()){
    for(let i=0;i<m;i++)for(let j=0;j<2*n;j++)sum[i][j]+=values[i][j];
    const r=eliminateGaussian(values,budget,true);
    if(!r||result.length+r.rank+blocks.length-k-1>Math.min(m,n))return;
    for(let i=0;i<r.rank;i++)result.push(new Map([[result.length,form]]));
  }
  if(sum.some(row=>row.some(large)))return;
  if(lowerBound(sum)===result.length||eliminateGaussian(sum,budget,true)?.rank===result.length)return result;
}
