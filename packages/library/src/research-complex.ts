import {Ring,univariate} from './ideal.ts';
import {times,type Polynomial as P} from './polynomial.ts';
import {common,decompose,difference,divide,divRem,encode,negate,one,quotient,zero,type Poly} from './roots.ts';
import {squareFree} from './research-interval.ts';
import {lineSection,pullback} from './research-section.ts';
import type {Evidence} from './research-proof.ts';

// One non-real root of a common factor on a rational line suffices.
// Only display a certificate when *all* its roots pass every guard.
// Failure to find such a line is silent, never an exclusion test.
export function complexEvidence(r:Ring,eqs:P[],guards:P[],title:string):Evidence[]|undefined{
  const rows=[...eqs.map(p=>({p,op:'=' as const})),...guards.map(p=>({p,op:'!=' as const}))];
  if(!eqs.length||rows.length>32||rows.reduce((n,c)=>n+c.p.size,0)>160)return;
  if(rows.some(c=>[...c.p.values()].some(t=>t.powers.reduce((a,b)=>a+b,0)>18)))return;
  const axes=r.names.map((_,i)=>r.names.map((_,j)=>i===j?one:zero));
  if(axes.length>1)axes.push(r.names.map(()=>one),r.names.map((_,i)=>i%2?negate(one):one));
  for(const shift of r.names.length===1?[zero]:[zero,one,negate(one)])for(const direction of axes){
    try{
      const line=lineSection(r,r.names.map(()=>shift),direction),{ring}=line;
      const projected=pullback(line,rows),polys=projected.map(c=>univariate(c.p,0));
      const equations=polys.slice(0,eqs.length),tests=polys.slice(eqs.length);
      if(tests.some(p=>!p.length))continue;
      const gcd=equations.reduce((p,q)=>common(p,q),[] as Poly);
      let f=gcd.length?squareFree(gcd):[one,zero,one];
      for(const g of tests)f=quotient(f,common(f,g));
      if(f.length<3||equations.some(p=>divRem(p,f).r.length)||tests.some(p=>common(p,f).length!==1))continue;
      const count=f.length-1-decompose(f).roots.length;
      if(!count)continue;
      const print=(p:P)=>ring.print(p).replaceAll(ring.names[0],'α');
      const polynomial=print(f.reduce((p,c,i)=>ring.sum(p,ring.term([i],c)),new Map() as P));
      let choice='α 取任一非实根, 共 '+count+' 个';
      if(f.length===3){
        const [c,b,a]=f;
        const re=divide(negate(b),times([2n,1n],a)),sq=difference(divide(c,a),times(re,re));
        if(sq[0]<=0n)continue;
        choice='α = '+(re[0]?encode(re)+' + ':'')+(sq[0]===sq[1]?'i':'i*sqrt('+encode(sq)+')');
      }
      return [{title,lines:[polynomial+' = 0',choice,...line.map.map((p,i)=>r.names[i]+' = '+print(p))],
        table:{headers:['清分母后','代入','与根多项式核对'],rows:rows.map(({p},i)=>[
          r.print(p)+(i<eqs.length?' = 0':' ≠ 0'),print(projected[i].p),i<eqs.length?'余式 = 0':'最大公因式 = 1'])}}];
    }catch{/* A simpler slice may still fit the arithmetic budget. */}
  }
}
