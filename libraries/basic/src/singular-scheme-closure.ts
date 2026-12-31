import {certifiedBasis,intersectIdeals,saturateIdeal,type Ring,type Polynomial as P} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';

type Info={dimension:number;degree:number;constant:bigint};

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
