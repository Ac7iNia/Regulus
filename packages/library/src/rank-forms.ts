import type {SymbolicTerm} from '@projective3d/contracts';
import {constant,leading,type Ring} from './ideal.ts';
import {coefficient,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {divide,one} from './roots.ts';
import {polynomialSquareRoot} from './rational-form.ts';

type Source={op:'number';q:Q}|{op:'symbol';i:number}|{op:'power';a:Source;k:number}|
  {op:'binary';a:Source;b:Source;operator:string};
const originals=new WeakMap<object,Source[]>();

// Keep small independent copies of the arithmetic trees, never references
// to mutable symbol names, scalar values or caller-owned expressions.
// The row array is only a lookup hint: even replacing a row or editing its
// coefficients cannot make a certificate apply to a different polynomial.
export function captureRankForms(rows:object,ids:readonly string[],inputs:readonly (readonly SymbolicTerm[])[],stride:number){
  const collected:Source[]=[];
  let budget=2048,interesting=false;
  function copy(t:SymbolicTerm,depth=0):Source|undefined{
    if(--budget<0||depth>48)return;
    if(t.op==='symbol'){
      const i=ids.indexOf(t.id);
      if(i>=0)return {op:'symbol',i};
      return;
    }
    if(t.op==='number'){
      if(t.value.exact&&t.value.exact.length<=96&&/^[-+]?\d+(?:\/\d+)?$/.test(t.value.exact))
        return {op:'number',q:coefficient(t.value.exact)};
      return;
    }
    const a=copy(t.a,depth+1);
    if(!a)return;
    if(t.op==='unary'){
      if(t.operator==='+')return a;
      if(t.operator==='-')return {op:'binary',operator:'*',a:{op:'number',q:[-1n,1n]},b:a};
      return;
    }
    if(t.op==='power'){
      if(!Number.isSafeInteger(t.exponent)||t.exponent<1||t.exponent>32)return;
      interesting=true;
      return {op:'power',a,k:t.exponent};
    }
    if(t.operator==='*')interesting=true;
    const b=copy(t.b,depth+1);
    if(b)return {op:'binary',operator:t.operator,a,b};
  }
  outer:for(const row of inputs)for(let j=0;j<row.length;j+=stride){
    if(budget<=0)break outer;
    interesting=false;
    const source=copy(row[j]);
    if(source&&interesting)collected.push(source);
  }
  if(collected.length)originals.set(rows,collected);
}

// A union of closed loci. [] is empty and [[]] is the entire space.
type Loci=P[][];
function intersection(a:Loci,b:Loci){
  if(a.length*b.length>32)throw new Error('实分支的因子组合过多');
  return a.flatMap(x=>b.map(y=>x.concat(y)));
}
type Form={p:P;sign:number;loci:Loci};

// Compute the full product alongside each zero-set identity. A nonzero
// sign is a proof of a WEAK sign (nonnegative or nonpositive). Only
// sums of terms with the same proven sign become simultaneous zeros.
function expand(r:Ring,node:Source):Form|undefined{
  function simple(p:P,sign=0,loci?:Loci):Form{
    if(!p.size)return {p,sign:1,loci:[[]]};
    if(constant(p))return {p,sign:leading(p).value[0]>0n?1:-1,loci:[]};
    if(p.size>256||loci&&loci.length>32)throw new Error('实分支的形式过大');
    return {p,sign,loci:loci??[[p]]};
  }
  if(node.op==='number')return simple(r.scalar(node.q));
  if(node.op==='symbol')return simple(r.variable(node.i));
  const a=expand(r,node.a);
  if(!a)return;
  if(node.op==='power'){
    let x=a.p,p=r.scalar();
    for(let k=node.k;k;k>>=1){
      if(k&1)p=r.mul(p,x);
      if(k>1)x=r.mul(x,x);
    }
    return simple(p,node.k%2?a.sign:1,a.loci);
  }
  const b=expand(r,node.b);
  if(!b)return;
  switch(node.operator){
    case '*':return simple(r.mul(a.p,b.p),a.sign*b.sign,a.loci.concat(b.loci));
    case '/':if(b.p.size&&constant(b.p))return simple(r.scale(a.p,divide(one,leading(b.p).value)),a.sign*b.sign,a.loci);
      return;
    case '+':case '-':{
      const plus=node.operator==='+',p=plus?r.sum(a.p,b.p):r.sub(a.p,b.p);
      if(a.sign&&a.sign===(plus?b.sign:-b.sign))return simple(p,a.sign,intersection(a.loci,b.loci));
      return simple(p);
    }
  }
}

const degree=(powers:number[])=>powers.reduce((s,k)=>s+k,0);
function layer(p:P,d:number):P{
  return new Map([...p].filter(([,term])=>degree(term.powers)===d));
}
function order(p:P){return Math.max(...[...p.values()].map(t=>degree(t.powers)));}

// Recover positive rational multiples of squares from the expanded form.
// A highest homogeneous square c H_m^2 determines the lower layers of H
// by exact division by 2 c H_m. Other squares may interfere, so this is
// a candidate generator only. Verify the complete identity at the end.
function recovered(r:Ring,p:P):Loci|undefined{
  if(p.size>96||order(p)<4||order(p)>24)return;
  const bases:P[]=[];
  let rem=p,rebuilt=r.scalar([0n,1n]);
  while(rem.size){
    const d=order(rem);
    if(d%2)return;
    const top=layer(rem,d),c=leading(top).value;
    if(c[0]<=0n)return;
    const head=polynomialSquareRoot(r.scale(top,divide(one,c)),r);
    if(!head)return;
    let base=head;
    const square=()=>r.scale(r.mul(base,base),c);
    for(let k=d-1;k>=d/2;k--){
      const terms=layer(r.sub(rem,square()),k);
      if(!terms.size)continue;
      const {q,r:rest}=r.divide(terms,[head]);
      if(rest.size)break;
      base=r.sum(base,r.scale(q[0],divide(one,times(c,[2n,1n]))));
    }
    const contribution=square();
    rebuilt=r.sum(rebuilt,contribution);
    rem=r.sub(rem,contribution);
    if(rem.size&&order(rem)>=d)return;
    bases.push(base);
  }
  if(r.sub(p,rebuilt).size)return;
  return bases.some(constant)?[]:[bases];
}

export function rankForms(r:Ring,rows?:object){
  const sources=rows?originals.get(rows):undefined;
  let expanded:Form[]|undefined;
  function proof(p:P):Loci|undefined{
    if(constant(p))return;
    const q=r.monic(p);
    if(sources){
      expanded??=sources.map(t=>expand(r,t)).filter((v):v is Form=>!!v);
      for(const form of expanded){
        if(form.p.size!==q.size||form.loci.length===1&&form.loci[0].length===1&&form.loci[0][0]===form.p)continue;
        if(!r.sub(r.monic(form.p),q).size)return form.loci;
      }
    }
    return recovered(r,q);
  }
  return (closed:P[])=>{
    if(closed.length>8)return;
    let changed=false,loci:Loci=[[]];
    for(const p of closed){
      const pieces=proof(p);
      if(pieces)changed=true;
      loci=intersection(loci,pieces??[[p]]);
      if(!loci.length)break;
    }
    if(changed)return loci;
  };
}
