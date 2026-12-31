import {mathLimits,type LinearRanks,type RealRankProfile,type SymbolicTerm} from '@projective3d/contracts';
import {diagonal,squareFree} from './rank-diagonal.ts';
import {type Polynomial} from './polynomial.ts';
import {rationalParts} from './rational-form.ts';
import type {PolynomialMatrix} from './polynomial-matrix.ts';
import {rankMinors} from './rank-minors.ts';
import {common,decompose,encode,one,extensionProduct,product,quotient,rootTest,trim,zero,type Interval,type Poly} from './roots.ts';

type Entries=readonly (readonly SymbolicTerm[])[];
function univariate(p:Polynomial,limit=36):Poly{
  const q:Poly=[];
  for(const {value,powers:[i]} of p.values()){
    if(i>limit)throw new Error('单参数秩分层的次数超过 '+limit);
    while(q.length<=i)q.push(zero);
    q[i]=value;
  }
  return trim(q);
}
// Use the same isolated root as the rank computation. Testing against the
// critical polynomial avoids mistaking a different root in the same box
// for a zero at this specialization. The caller already excluded poles.
export function rankRootZero(symbol:string,critical:Poly,interval:Interval,large=false){
  return (t:SymbolicTerm)=>{
    if(t.op==='number')return t.value.exact==='0';
    const p=univariate(rationalParts(t,[symbol]).n,large?256:36);
    return !p.length||rootTest(common(p,critical))(interval);
  };
}
function leastMultiple(large:boolean){
  return (a:Poly,b:Poly)=>{
    const value=(large?extensionProduct:product)(quotient(a,common(a,b)),b);
    if(value.length>257)throw new Error('临界多项式超过 256 次');
    return value;
  };
}
export function rankStrata(symbol:string,a:Entries,b?:Entries,large=false):RealRankProfile{
  const degree=large?mathLimits.extendedIsolatedDegreeLimit:36,lcm=leastMultiple(large);
  const m=a.length,n=a[0]?.length,rhs=b?.[0]?.length??0,total=n+rhs;
  if(!m||!n||Math.max(m,n,rhs)>(large?mathLimits.matrixDenseAxisLimit:mathLimits.matrixAxis)||a.some(row=>row.length!==n)||
    b&&(!rhs||b.length!==m||b.some(row=>row.length!==rhs)))throw new Error('单参数秩分层矩阵形状无效或超限');
  let poles:Poly=[one];
  const rows=a.map((row,i)=>{
    const parts=[...row,...(b?.[i]??[])].map(t=>{
      const f=rationalParts(t,[symbol]);
      for(const p of f.poles)poles=lcm(poles,squareFree(univariate(p,degree)));
      return {n:univariate(f.n,degree),d:univariate(f.d,degree)};
    });
    const d=parts.reduce((d,p)=>lcm(d,p.d),[one]);
    return parts.map(p=>(large?extensionProduct:product)(quotient(d,p.d),p.n));
  });
  const coeff=diagonal(rows,n,large),aug=b?diagonal(rows,total,large):undefined;
  return assemble(symbol,n,poles,coeff,aug,large);
}

// Single real parameter with complex entries. A complex minor vanishes at
// a real parameter iff its two real component polynomials vanish there.
export function sparseRankStrata(matrix:PolynomialMatrix):RealRankProfile{
  const {coeff,aug}=rankMinors(matrix);
  const degree=matrix.large?mathLimits.extendedIsolatedDegreeLimit:36,lcm=leastMultiple(matrix.large);
  const poles=matrix.poles.reduce((d,p)=>lcm(d,squareFree(univariate(p,degree))),[one]);
  const divisor=(level:Polynomial[])=>squareFree(level.reduce<Poly>((g,p)=>
    g.length===1?g:common(g,univariate(p,degree)),[]));
  return assemble(matrix.ids[0],matrix.n,poles,coeff.map(divisor),aug?.map(divisor),matrix.large);
}

function assemble(symbol:string,n:number,poles:Poly,coeff:Poly[],aug?:Poly[],large=false):RealRankProfile{
  const critical=coeff.concat(aug??[]).reduce(leastMultiple(large),poles);
  const test=(p:Poly)=>rootTest(common(p,critical));
  function rank(ds:Poly[]){
    const drops=ds.map(test);
    return (interval?:Interval)=>interval?drops.reduce((k,drop)=>k+Number(!drop(interval)),0):drops.length;
  }
  const rankA=rank(coeff),rankB=aug&&rank(aug),excluded=test(poles);
  function ranks(interval?:Interval):LinearRanks{
    return {rank:rankA(interval),...(rankB?{augmented:rankB(interval)}:{})};
  }
  const roots=decompose(critical).roots.map(({interval})=>({
    interval:[encode(interval[0]),encode(interval[1])] as const,...(excluded(interval)?{}:{ranks:ranks(interval)})
  }));
  return {symbol,columns:n,generic:ranks(),polynomial:critical.map(encode),roots};
}
