import type {LinearRanks,MultiRankProfile} from '@projective3d/contracts';
import {constant,leading,Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {feasibility,integerWitness} from './rank-witness.ts';
import {rankDecision} from './rank-decision.ts';
import type {PolynomialMatrix} from './polynomial-matrix.ts';
import {rankMinors} from './rank-minors.ts';
import {normalForm} from './research-quadratic.ts';

type Region=MultiRankProfile['strata'][number];

// A multivariate gcd does not describe the common zeros of all minors.
// Keep each ideal and use rank = k iff all (k+1)-minors vanish and at
// least one k-minor survives. All variables are real, including for complex
// matrices. No claim about connected components or branch continuity.
export function multiRankProfile(matrix:PolynomialMatrix):MultiRankProfile{
  const {ids,n,rhs,poles}=matrix,{coeff,aug,cyclicRegions}=rankMinors(matrix);
  const ring=new Ring(matrix.ring.names,matrix.large?'matrix':undefined);
  const decide=matrix.large?rankDecision(ids.length,matrix.rows):undefined;
  const print=(p:P)=>ring.print(p).replace(/s(\d+)/g,'@$1');
  function distinct(polys:P[]){
    const byText=new Map<string,P>();
    for(const p of polys)if(p.size){
      const q=ring.monic(p);
      byText.set(print(q),q);
    }
    return [...byText.values()];
  }
  const domain=distinct(poles.flatMap(p=>p.size===1?
    leading(p).powers.flatMap((e,i)=>e?[ring.variable(i)]:[]):[p]));
  let quadraticBudget=64;
  // On the input domain, removing a factor known to be nonzero preserves
  // each zero test. Do not remove generic pivots or unproved factors.
  function clean(p:P,units:P[]):P[]{
    if(!p.size)return [];
    for(const h of units){
      while(!constant(p)&&!constant(h)){
        const {q,r}=ring.divide(p,[h]);if(r.size)break;
        p=q[0];
      }
    }
    const terms=[...p.values()];
    // A single monomial or a same-sign sum of even monomials vanishes
    // exactly when every square-free monomial support vanishes.
    if(p.size===1||terms.every(t=>t.powers.every(k=>k%2===0)&&
      (t.value[0]>0n)===(terms[0].value[0]>0n)))
      return terms.map(t=>ring.term(t.powers.map(e=>Number(e>0))));
    // A real semidefinite quadratic with extremum zero vanishes exactly
    // on its affine critical space. Reuse the research module's rational
    // congruence so translated or tilted squares get the same treatment.
    if(quadraticBudget>0&&Math.max(...terms.map(t=>t.powers.reduce((a,b)=>a+b,0)))===2){
      quadraticBudget--;
      let form;
      try{form=normalForm(ids.length,p);}catch{return [p];}
      if(!form.signs.includes(0n))return [ring.scalar()];
      if(form.signs.length===2&&!form.c[0])
        return ids.map((_,i)=>ring.derivative(p,i)).filter(d=>d.size);
    }
    return [p];
  }
  function region(ranks:LinearRanks):Region|undefined{
    const {rank:k,augmented:l}=ranks;
    const proof=cyclicRegions?.find(r=>r.rank===k);
    if(proof&&!domain.length&&l===undefined){
      const {zero,nonzero}=proof;
      const witness=integerWitness(zero,nonzero,ids.length,true);
      return {ranks,zero:zero.map(print),nonzero:nonzero.map(g=>g.map(print)),
        feasibility:'nonempty',...witness};
    }
    // If the two ranks coincide, the augmented upper bound and the
    // coefficient lower bound alone imply both remaining inequalities.
    const upper=[...(l===k?[]:coeff[k]??[]),...(l===undefined?[]:aug![l]??[])];
    if(upper.some(constant))return;
    const lower:P[][]=[];
    if(k)lower.push(coeff[k-1]);
    if(l!==undefined&&l>k)lower.push(aug![l-1]);
    // A full rank condition is already exact before computing a basis.
    // On large coupled systems a verified real point can avoid replacing
    // a short list of minors by a much larger elimination ideal.
    if(matrix.large&&upper.length>1&&ids.length<=8){
      const cost=[...upper,...lower.flat(),...domain].reduce((s,p)=>s+p.size,0);
      if(cost>=48&&cost<=1600){
        const witness=integerWitness(upper,[...lower,...domain.map(p=>[p])],ids.length,true);
        if(witness){
          const zero=upper.map(print),nonzero=lower.filter(g=>!g.some(constant)).map(g=>g.map(print));
          if(zero.concat(nonzero.flat()).join().length<8000)return {ranks,zero,nonzero,...witness};
        }
      }
    }
    // A one-element lower bound is itself a required nonzero factor.
    // For example ab=0 and b!=0 simplifies to a=0 and b!=0.
    const fixed=lower.flatMap(g=>g.length===1&&!constant(g[0])?[g[0]]:[]);
    const closed=distinct(upper.flatMap(p=>clean(p,[...domain,...fixed])));
    if(closed.some(constant))return;
    const basis=ring.basis(closed);
    if(basis.some(constant))return;
    const reduce=(p:P)=>basis.length?ring.divide(p,basis).r:p;
    const units=domain.map(reduce);
    if(units.some(p=>!p.size))return;
    const open:P[][]=[];
    for(const group of lower){
      const options=distinct(group.flatMap(p=>clean(reduce(p),units)));
      if(!options.length)return;
      if(options.some(constant))continue;
      // In (ab,b) != (0,0), the option ab adds nothing to b != 0.
      const monomials=options.filter(p=>p.size===1).map(p=>leading(p));
      open.push(options.filter(p=>!monomials.some(t=>!p.has(t.powers.join())&&
        [...p.values()].every(s=>t.powers.every((k,i)=>k<=s.powers[i])))));
    }
    const nonzero=open.map(g=>g.map(print));
    if(nonzero.length===2){
      const [a,b]=nonzero;
      if(a.every(p=>b.includes(p)))nonzero.pop();
      else if(b.every(p=>a.includes(p)))nonzero.shift();
    }
    const status=feasibility(basis,[...open,...units.map(p=>[p])],ids.length,matrix.large,decide);
    if(status)return {ranks,zero:basis.map(print),nonzero,...status};
  }
  const strata:Region[]=[];
  let length=0;
  function emit(ranks:LinearRanks){
    const row=region(ranks);
    if(!row)return;
    length+=row.zero.concat(row.nonzero.flat()).reduce((n,s)=>n+s.length,0);
    if(length>24000)throw new Error('多参数秩条件过长, 请先代入部分参数');
    strata.push(row);
  }
  for(let rank=coeff.length;rank>=0;rank--){
    if(rank&&coeff[rank-1]===coeff[rank])continue;
    if(aug){
      for(let augmented=Math.min(aug.length,rank+rhs);augmented>=rank;augmented--){
        if(augmented&&aug[augmented-1]===aug[augmented])continue;
        emit({rank,augmented});
      }
    }else emit({rank});
  }
  const generic={rank:coeff.length,...(aug?{augmented:aug.length}:{})};
  return {ids,columns:n,rightSides:rhs,complex:matrix.paired,domain:domain.map(print),generic,strata};
}
