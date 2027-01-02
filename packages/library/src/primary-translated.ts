import type {Ring} from './ideal.ts';
import {PolynomialBudgetError,type Polynomial as P} from './polynomial.ts';
import {monomialParts} from './primary-monomial.ts';

// A translated monomial in X has the form b (X+h)^m over the other
// variables. Its top two coefficients determine h, even when b is a
// nonconstant polynomial. Treat this only as a candidate until the full
// generators, including all their lower terms, have been reconstructed.
function translation(r:Ring,rows:P[],i:number){
  let row:P|undefined,m=0;
  for(const p of rows){
    let max=0,min=Infinity;
    for(const {powers} of p.values()){
      max=Math.max(max,powers[i]);
      min=Math.min(min,powers[i]);
    }
    // In characteristic zero all m+1 layers of a nonzero shift occur.
    if(min||max>=p.size)return;
    if(max&&(!row||p.size<row.size)){row=p;m=max;}
  }
  if(!row)return;
  const top:P=new Map(),next:P=new Map();
  for(const {powers,value} of row.values()){
    const j=powers[i];
    if(j<m-1)continue;
    const h=powers.slice();h[i]=0;
    r.append(j===m?top:next,h,value);
  }
  if(!next.size)return;
  const {q:[p],r:rem}=r.divide(next,[r.scale(top,[BigInt(m),1n])]);
  if(rem.size||!p.size)return;
  const uses=new Set<number>();
  let nonlinear=false;
  for(const {powers} of p.values()){
    if(powers.reduce((s,k)=>s+k,0)>1)nonlinear=true;
    powers.forEach((k,j)=>{if(k)uses.add(j);});
  }
  return {i,p,uses,nonlinear};
}

function recognize(r:Ring,rows:P[]){
  r.spend(r.names.length*rows.reduce((s,p)=>s+p.size,0));
  const candidates=r.names.flatMap((_,i)=>translation(r,rows,i)??[]);
  if(!candidates.some(c=>c.nonlinear))return;
  const fixed=new Set<number>(),shifts=new Map<number,Map<number,P>>();
  for(const {i,p,uses} of candidates.sort((a,b)=>Number(b.nonlinear)-Number(a.nonlinear))){
    if(fixed.has(i)||[...uses].some(j=>shifts.has(j)))continue;
    for(const j of uses)fixed.add(j);
    shifts.set(i,new Map([[1,r.sum(r.variable(i),p)]]));
  }
  // This automorphism fixes every variable used by the shifts. Its
  // inverse subtracts the same polynomials. Lex with outputs first
  // therefore preserves the leading monomial of EVERY polynomial.
  const lex=r.sparseGraphRing(new Set(shifts.keys()));
  function power(cache:Map<number,P>,k:number,reduce?:(p:P)=>P):P{
    const old=cache.get(k);
    if(old)return old;
    const half=power(cache,Math.floor(k/2),reduce);
    const mul=(a:P,b:P)=>reduce?reduce(r.mul(a,b)):r.mul(a,b);
    const square=mul(half,half),result=k%2?mul(square,cache.get(1)!):square;
    cache.set(k,result);
    return result;
  }
  function expand(h:number[],changes=shifts,reduce?:(p:P)=>P){
    let out=r.term(h.map((e,i)=>changes.has(i)?0:e));
    for(const [i,cache] of changes)if(h[i]){
      out=r.mul(out,power(cache,h[i],reduce));
      if(reduce)out=reduce(out);
    }
    return out;
  }
  const heads:P[]=[];
  for(const row of rows){
    const {powers:h,value}=lex.leading(row);
    if(!h.some(Boolean)||r.sub(row,r.scale(expand(h),value)).size)return;
    heads.push(r.term(h));
  }
  const initial=r.basis(heads),parts=monomialParts(r,initial);
  if(!parts?.some(p=>p.dimension>0))return;
  // monomialParts has already reconstructed the intersection. Its
  // minimal basis and each component basis remain Groebner bases under
  // this change of variables. Interreduce only the tails, avoiding
  // potentially unrepresentable intermediate S-polynomial degrees.
  function lift(monomials:P[]){
    const basis=monomials.map(p=>{
      if(p.size!==1)throw new Error('需要单项式理想的基');
      return expand(r.leading(p).powers);
    });
    return basis.map((p,i)=>lex.divide(p,basis.filter((_,j)=>j!==i)).r);
  }
  const lifted=lift(initial);
  // Both saturation by B and the ideal of holes depend only on I+B.
  // Reduce powers modulo I during squaring, before pulling through the
  // inverse translation. Verify the full pullback, including constants.
  function pull(base:P[]){
    const inverse=new Map<number,Map<number,P>>(),variables=new Map<number,Map<number,P>>();
    const normal=(p:P)=>lex.divide(p,lifted).r;
    for(const [i,cache] of shifts){
      inverse.set(i,new Map([[1,r.sub(r.scale(r.variable(i),[2n,1n]),cache.get(1)!)]]));
      variables.set(i,new Map([[1,normal(r.variable(i))]]));
    }
    function apply(p:P,changes:typeof shifts,reduce?:(p:P)=>P){
      let q:P=new Map();
      for(const {powers,value} of p.values())q=r.sum(q,r.scale(expand(powers,changes,reduce),value));
      return q;
    }
    const compact=base.map(p=>apply(p,variables,normal));
    const guards=compact.map(p=>{
      const q=apply(p,inverse);
      if(r.sub(p,apply(q,shifts)).size)throw new Error('基点理想逆换元核验失败');
      return q;
    });
    return {compact,guards};
  }
  return {r:lex,initial:lifted,parts:parts.map(p=>({...p,basis:lift(p.basis),radical:lift(p.radical)})),
    model:{initial,parts,lift,pull}};
}

export function translatedMonomials(r:Ring,source:P[]){
  const rows=source.filter(p=>p.size);
  if(rows.length<2||rows.length>80||!rows.some(p=>p.size>1))return;
  try{return r.optional(400000,()=>recognize(r,rows));}
  catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
    return;
  }
}
