import {certifiedBasis,intersectIdeals,saturateIdeal,standardBoxes,type Ring,type Polynomial as P} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';
import type {SingularScheme} from './singular-scheme.ts';
import type {Equation} from '@projective3d/contracts';

type Info={dimension:number;degree:number;constant:bigint};

// I=(C,B,vH), A=(C,v), E=(C,B,H). Check B in A and v^n in
// (C,B), so the two curves have the same support. Each coordinate
// dividing H must cut this support properly. Then C,v,H and C,B,H
// are regular sequences. In particular H is regular modulo A, so
// A intersect E = (C,B)+H*A = I. Only the monomial division ever
// needs the large exponents, even for a nonreduced divisor H.
export function sparseCorrection(r:Ring,source:P[],encode:(f:P)=>Equation,
  inspect:(rows:Equation[])=>SingularScheme|undefined,modulus?:P){
  if(source.length!==3||source.some(p=>!p.size))return;
  const size=(p:P)=>axes.reduce<number>((s,i)=>s+r.leading(p).powers[i],0);
  const j=source.findIndex(p=>size(p)>32);
  if(j<0)return;
  const f=source[j],low=source.filter((_,k)=>k!==j);
  if(low.some(g=>size(g)>32||!size(g)))return;
  const powers=r.names.map((_,i)=>i<4?Math.min(...[...f.values()].map(t=>t.powers[i])):0);
  const indices=axes.filter(i=>powers[i]);
  if(!indices.length)return;
  const work=r.sparseBasisRing(),basis=(forms:P[])=>certifiedBasis(r,modulus?[...forms,modulus]:forms).basis;
  const rows=basis(low);
  for(const h of [powers,...(indices.length>1?indices.map(i=>powers.map((k,j)=>i===j?k:0)):[])]){
    const H=work.term(h),{q:[v],r:rem}=work.divide(f,[H]);
    if(rem.size||!v.size||!size(v)||size(v)>32||work.sub(f,work.mul(v,H)).size)continue;
    let nil=r.divide(v,rows).r;
    if(!nil.size)continue;
    while(nil.size&&r.leading(nil).powers.reduce((s,k)=>s+k,0)<=32){
      const next=r.divide(r.mul(nil,nil),rows).r;
      if(next.size&&size(next)<=size(nil))break;
      nil=next;
    }
    if(nil.size)continue;
    for(const [i,C] of low.entries()){
      const B=low[1-i],a=basis([C,v]);
      if(r.divide(B,a).r.size||indices.some(k=>standardBoxes(r,basis([C,v,r.variable(k)])).rank!==1))continue;
      const part=inspect([encode(C),encode(v)]),curve=part?.layers[0];
      if(!part||part.warning||part.layers.length!==1||!curve?.smoothSupport||
        curve.dimension!==1||curve.degree!==size(C)*size(v)||curve.multiplicity!==1)continue;
      const degree=size(B)*size(C)*size(H),excessLength=degree-curve.degree*size(H);
      if(!Number.isSafeInteger(degree)||!Number.isSafeInteger(excessLength)||excessLength<=0)continue;
      const result:SingularScheme={divisors:[],quotient:source.map(encode),layers:[curve,
        {role:'correction',dimension:0,degree,excessLength,equations:[C,B,H].map(encode)}]};
      if(indices.length>1||curve.degree>1)result.warning='嵌入层已核验, 逐点主分解尚未认证';
      return result;
    }
  }
}

// A high power h=x_i^k in an input can disappear entirely from the
// reduced basis. If h*v is a generator and v^2 belongs to I, adding v
// preserves the support. This only proposes A=(I,v)^sat and E=(I,h)^sat;
// both length and the intersection must still be verified.
export function* powerCandidates(r:Ring,source:P[],ideal:P[]){
  for(const p of source){
    if(!p.size)continue;
    const terms=[...p.values()];
    const degree=axes.reduce<number>((a,j)=>a+terms[0].powers[j],0);
    if(degree<3)continue;
    r.spend(terms.length*axes.length);
    for(const i of axes){
      const k=Math.min(...terms.map(t=>t.powers[i]));
      if(k<2||k===degree)continue;
      const h=r.term(r.names.map((_,j)=>i===j?k:0)),v=r.divide(p,[h]).q[0];
      const d=Math.max(...[...v.values()].map(t=>t.powers.reduce((a,b)=>a+b,0)));
      if(d>32||!r.divide(v,ideal).r.size||r.divide(r.mul(v,v),ideal).r.size)continue;
      yield {h,v,others:source.filter(f=>f!==p)};
    }
  }
}

// All coordinates after the first four are coefficient parameters.
// They must never become projective charts. Contractions give certified
// lex bases; use that same order for membership and intersection tests.
export function chartClosure(r:Ring,inputs:P[],info?:(all:P[])=>Info,
  guards:P[]=axes.map(i=>r.variable(i)),initial?:P[]){
  const lex=r.monomialOrder==='lex'?r:r.fork(r.names,'lex');
  const subset=(a:P[],b:P[])=>a.every(p=>!lex.divide(p,b).r.size);
  let raw:Info|undefined;
  if(info){
    const source=initial??certifiedBasis(r,inputs).basis;
    raw=info(source);
    if(raw.dimension<0)return [r.scalar()];
    // An axis absent from every head acts injectively on normal
    // forms, so the irrelevant saturation already equals this ideal.
    const heads=source.map(p=>r.leading(p).powers);
    const counts=axes.map(i=>heads.filter(h=>h[i]).length);
    if(counts.includes(0))return source;
    guards=axes.slice().sort((i,j)=>counts[i]-counts[j]).map(i=>r.variable(i));
  }
  let saturated=[lex.scalar()],result=saturated;
  for(const guard of guards){
    const chart=saturateIdeal(lex,inputs,[guard]);
    if(subset(saturated,chart))continue;
    saturated=subset(chart,saturated)?chart:intersectIdeals(lex,saturated,chart);
    result=r===lex?saturated:certifiedBasis(r,saturated).basis;
    // I is contained in every chart closure. Equality of the FULL
    // Hilbert polynomials makes the quotient finite-length. Since the
    // running intersection is saturated, it then equals I^sat.
    if(raw&&info&&raw.dimension<=1){
      const test=info(result);
      if(test.dimension===raw.dimension&&test.degree===raw.degree&&test.constant===raw.constant)break;
    }
  }
  return result;
}
