import {constant} from './ideal.ts';
import {gcd,type Polynomial as P} from './polynomial.ts';
import type {Pair,PolynomialMatrix} from './polynomial-matrix.ts';

export type CyclicRegion={rank:number;zero:P[];nonzero:P[][]};

// Eliminate only with rational pivots. A pivot in every affine row
// proves surjectivity onto the full real coefficient space.
function independent(forms:P[],ring:PolynomialMatrix['ring']){
  const pivots=new Map<string,P>();
  for(let p of forms){
    if([...p.values()].some(t=>t.powers.reduce((s,k)=>s+k,0)>1))return false;
    for(const [key,h] of pivots){
      const term=p.get(key);
      if(term)p=ring.sub(p,ring.scale(h,term.value));
    }
    if(constant(p))return false;
    pivots.set(ring.leading(p).powers.join(),ring.monic(p));
  }
  return true;
}

// A nonzero Gaussian scalar leaves rank unchanged. Remove the phase of
// one actual coefficient, then check whether the remaining polynomial is
// real in z or i*z. Mixed phases outside these cases need the general path.
function realForm(values:Pair[],ring:PolynomialMatrix['ring']){
  if(values.every(z=>!z[1].size))return {entries:values.map(z=>z[0]),rotated:false};
  const [a,b]=values[0],key=ring.leading(a.size?a:b).powers.join();
  const x=a.get(key)?.value??[0n,1n],y=b.get(key)?.value??[0n,1n];
  const pairs=values.map(([u,v])=>[
    ring.sum(ring.scale(u,x),ring.scale(v,y)),ring.sub(ring.scale(v,x),ring.scale(u,y))
  ]);
  const rotated=!!pairs[1][1].size,entries:P[]=[];
  for(const [j,z] of pairs.entries()){
    const k=rotated?j%2:0;
    if(z[1-k].size)return;
    entries.push(rotated&&j>=2?ring.scale(z[k],[-1n,1n]):z[k]);
  }
  return {entries,rotated};
}

// A cyclic shift is diagonalizable over C. After a column permutation,
// an arithmetic progression of cyclic diagonals has eigenvalues P(z)
// on all m-th roots of unity, each repeated n/m times.
// We use the real parameter structure only after verifying real entries.
export function cyclicLevels(rows:Map<number,Pair>[],width:number,{large,ring,unit,rhs,poles}:PolynomialMatrix):
  {levels:P[][];regions?:CyclicRegion[]}|undefined{
  const n=rows.length;
  if(!large||n<6||n>width)return;
  const count=rows[0].size;
  if(count!==3&&count!==4||rows.some(row=>row.size!==count))return;
  const offsets=[...rows[0].keys()].sort((a,b)=>a-b);
  // Extra columns are allowed only if absent after exact simplification.
  // The n-column rotation check below exhausts every cell of each row.
  if(offsets[count-1]>=n)return;
  let order:number[]|undefined;
  search:for(const a of offsets)for(const b of offsets)if(a!==b){
    const candidate=offsets.map((_,j)=>(a+j*(b-a+n))%n);
    if(new Set(candidate).size===count&&candidate.every(k=>offsets.includes(k))){
      order=candidate;break search;
    }
  }
  if(!order)return;
  const label=([u,v]:Pair)=>ring.print(u)+'|'+ring.print(v);
  const values=order.map(j=>rows[0].get(j)!),labels=values.map(label);
  for(let i=0;i<n;i++)for(let j=0;j<count;j++){
    const z=rows[i].get((i+order[j])%n);
    if(!z||label(z)!==labels[j])return;
    ring.spend(1+z[0].size+z[1].size);
  }
  const form=realForm(values,ring);
  if(!form)return;
  const {entries,rotated}=form;
  const copies=Number(gcd(BigInt(n),BigInt(order[1]-order[0]))),m=n/copies;
  const [a,b,c,d]=entries;
  const canonical=(values:P[])=>{
    const out=new Map<string,P>();
    for(const p of values)if(p.size){
      if(constant(p))return [unit[0]];
      const h=ring.monic(p);
      out.set(ring.print(h),h);
    }
    return [...out.values()];
  };
  const both=(p:P[],q:P[])=>canonical(p.flatMap(x=>q.map(y=>ring.mul(x,y))));
  // A nonzero quadratic with a nonreal unit root has both conjugate
  // roots, forcing a=c and -b/c=2 cos(2*pi*k/m). The homogeneous
  // recurrence H_j(X,Y)=Y^j U_j(X/(2Y)) avoids dividing by c. At c=0
  // its leading term forces b=0, leaving only the zero polynomial.
  // If i^m=-1, the new roots satisfy z^m=-1 and occur in conjugate
  // pairs. For odd m they satisfy z^m=+/-i, selecting exactly one root
  // of each conjugate pair of z^(2m)=-1. In both cases use 2*T_degree.
  const even=m%2===0,twist=rotated&&m%4!==0;
  const degree=twist?(even?m/2:m):Math.floor((m-1)/2);
  function chebyshev(x:P,y:P){
    const y2=ring.mul(y,y);
    let prev=twist?ring.scalar([2n,1n]):unit[0],cur=x;
    for(let j=2;j<=degree;j++){
      [prev,cur]=[cur,ring.sub(ring.mul(x,cur),ring.mul(y2,prev))];
    }
    return twist||even?cur:ring.sum(cur,ring.mul(y,prev));
  }
  function withoutRealRoots(pair:P[]){
    const loss=copies*(even?2:1),nonzero=canonical(entries);
    const levels=Array<P[]>(n-loss).fill(nonzero);
    if(pair.length)levels.push(...Array<P[]>(loss).fill(pair));
    if(rhs||poles.length||!independent(entries,ring))return {levels};
    // The constant one, one real conjugate factor and zero are attainable.
    return {levels,regions:[
      {rank:n,zero:[],nonzero:[pair]},
      {rank:n-loss,zero:pair,nonzero:[nonzero]},
      {rank:0,zero:nonzero,nonzero:[]}
    ]};
  }
  if(d){
    // A conjugate pair forces P=(a+d*z)(1-w*z+z^2). Cross-check
    // w*a=d-b and w*d=a-c, testing each homogeneous relation so a=0,
    // d=0 and the identically zero polynomial need no division.
    const x=ring.sub(d,b),y=ring.sub(a,c);
    const pair=canonical([ring.sub(ring.mul(x,d),ring.mul(y,a)),chebyshev(x,a),chebyshev(y,d)]);
    if(twist)return withoutRealRoots(pair);
    const s=ring.sum(a,c),t=ring.sum(b,d),plus=ring.sum(s,t);
    const real=canonical([even?ring.mul(plus,ring.sub(s,t)):plus]);
    const nonzero=canonical(entries),levels=Array<P[]>(n-3*copies).fill(nonzero);
    // Three lost roots require both a pair and a real root. Two lost
    // roots can instead be the distinct real roots +1 and -1.
    const realPair=canonical([s,t]),three=canonical([...pair,...real]),two=even?both(pair,realPair):pair;
    for(const tests of [three,two,both(pair,real)])
      if(tests.length)levels.push(...Array<P[]>(copies).fill(tests));
    if(rhs||poles.length||!independent(entries,ring))return {levels};
    // For m >= 4 the polynomials 1, z-1, Q, (z-1)Q and 0 witness
    // every loss below, where Q=(z-w)(z-conj(w)) and w is a primitive
    // m-th root. Q is real, even when its coefficients are irrational.
    // Exactly one root must be real. Keep the two excluded cases as
    // separate open conditions instead of multiplying all their terms.
    return {levels,regions:[
      {rank:n,zero:[],nonzero:[real,pair]},
      {rank:n-copies,zero:real,nonzero:even?[pair,realPair]:[pair]},
      {rank:n-2*copies,zero:two,nonzero:[three]},
      {rank:n-3*copies,zero:three,nonzero:[nonzero]},
      {rank:0,zero:nonzero,nonzero:[]}
    ]};
  }
  const pair=canonical([ring.sub(a,c),chebyshev(ring.scale(b,[-1n,1n]),c)]);
  if(twist)return withoutRealRoots(pair);
  const sum=ring.sum(a,c),plus=ring.sum(sum,b);
  const real=canonical([even?ring.mul(plus,ring.sub(sum,b)):plus]);
  // Two distinct real unit roots require m even and b=a+c=0. Every
  // other two-root loss is the nonreal conjugate pair handled above.
  const oneLoss=even?both(pair,canonical([sum,b])):pair;
  const noLoss=both(pair,real);
  const levels=Array<P[]>(n-2*copies).fill(canonical(entries));
  if(oneLoss.length)levels.push(...Array<P[]>(copies).fill(oneLoss));
  if(noLoss.length)levels.push(...Array<P[]>(copies).fill(noLoss));
  return {levels};
}
