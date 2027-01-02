import {oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,common,compare,divide,divRem,extensionProduct,negate,one,quotient,scale,trim,valueAt,zero,type Poly} from './roots.ts';
import {interpolationQuotient,residueProduct} from './selected-quotient.ts';

const integer=(n:number):Q=>[BigInt(n),1n];
const sub=(a:Poly,b:Poly)=>add(a,b.map(negate));
function checked(p:Poly){
  if(p.some(oversizedCoefficient))throw new Error('截面因子提升超出系数预算');
  return p;
}

// Write X=v*T+e_j*U. The coefficient of U^0 is the very same
// full-degree line used to separate the logarithmic residues.
function transverse(r:Ring,f:P,v:number[],i:number,j:number,depth:number){
  const rows=Array.from({length:depth+1},():Poly=>[]);
  const a=BigInt(v[i]),b=BigInt(v[j]);
  for(const {powers,value} of f.values()){
    const m=powers[i],n=powers[j],c=a**BigInt(m);
    let choose=1n;
    r.spend(1+m+n);
    for(let k=0;k<=Math.min(n,depth);k++){
      const p=rows[k],d=m+n-k;
      while(p.length<=d)p.push(zero);
      p[d]=plus(p[d],times(value,[c*choose*b**BigInt(n-k),1n]));
      choose=choose*BigInt(n-k)/BigInt(k+1);
    }
  }
  return rows.map(row=>checked(trim(row)));
}

// A rank-one rational projector gives N/L=H'/H on the chosen
// square-free line. Recover H and its complementary cofactor K, then
// lift through deg H by solving K_0 H_k + H_0 K_k = residual_k.
// In particular the choice of H is tied to the current residue, not
// to a factorization of an earlier projected image.
function lift(r:Ring,target:Poly[],line:Poly,numerator:Poly,d:number){
  const n=line.length-1;
  r.spend(4*n*n);
  const raw=quotient(line,common(line,numerator));
  if(raw.length!==d+1||!raw[0][0])return;
  const h=[checked(scale(raw,divide(one,raw[d])))],k=[checked(quotient(line,h[0]))];
  const derivative=h[0].slice(1).map((q,i)=>times(q,integer(i+1)));
  if(sub(extensionProduct(k[0],derivative),numerator).length)return;
  const inverse=interpolationQuotient(h[0],[one],k[0]);
  for(let m=1;m<=d;m++){
    let rest=target[m];
    for(let j=1;j<m;j++)if(h[j].length&&k[m-j].length){
      r.spend(1+rest.length+h[j].length*k[m-j].length);
      rest=checked(sub(rest,extensionProduct(h[j],k[m-j])));
    }
    r.spend(1+4*n*d);
    const row=checked(residueProduct(h[0],divRem(rest,h[0]).r,inverse));
    if(row.length>d-m+1)return;
    const next=divRem(sub(rest,extensionProduct(row,k[0])),h[0]);
    if(next.r.length||next.q.length>Math.max(0,n-d-m+1))return;
    h.push(row);
    k.push(checked(next.q));
  }
  return h;
}

// This path is for rational plane images only. Preserve the exact
// primitive-parameter field order and the constant-one normalization
// used by Euler reconstruction. Check the entire bivariate product,
// including all homogeneous orders omitted during the truncated lift.
export function rationalPlaneLift(r:Ring,f:P,v:number[],line:Poly,numerators:Poly[],
  projectors:Poly[],fields:Poly[],degrees:number[]){
  if(r.names.length!==2||v.length!==2||v.some(k=>!Number.isSafeInteger(k))||
     line.length>33||fields.length<2||fields.length>12||fields.length!==projectors.length||
     numerators.length!==projectors.length||
     fields.some(q=>q.length!==2||compare(q[1],one))||fields.length!==degrees.length||
     degrees.some(d=>!Number.isSafeInteger(d)||d<1||d>12)||degrees.reduce((a,b)=>a+b,0)!==line.length-1)return;
  const i=v.findIndex(Boolean),j=1-i;
  if(i<0||!line[0][0])return;
  const depth=Math.max(...degrees),target=transverse(r,f,v,i,j,depth);
  if(sub(target[0],line).length)return;
  const t=r.scale(r.variable(i),divide(one,integer(v[i])));
  const u=r.sub(r.variable(j),r.scale(t,integer(v[j])));
  const T=[r.scalar()],U=[r.scalar()];
  for(let k=1;k<=depth;k++){
    T.push(r.mul(T[k-1],t));U.push(r.mul(U[k-1],u));
  }
  const factors:P[]=[];
  let product=r.scalar(line[0]);
  for(const [index,q] of fields.entries()){
    const root=negate(q[0]);
    let numerator:Poly=[];
    for(const [j,p] of projectors.entries()){
      r.spend(1+p.length+numerators[j].length);
      numerator=checked(add(numerator,scale(numerators[j],valueAt(p,root))));
    }
    const h=lift(r,target,line,numerator,degrees[index]);
    if(!h)return;
    let row:P=new Map();
    for(const [k,part] of h.entries())for(const [m,c] of part.entries())if(c[0])
      row=r.sum(row,r.scale(r.mul(U[k],T[m]),divide(c,h[0][0])));
    factors.push(row);
    product=r.mul(product,row);
  }
  if(!r.sub(product,f).size)return factors;
}
