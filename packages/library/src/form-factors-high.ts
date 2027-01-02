import type {Equation} from '@projective3d/contracts';
import {formEquation,formPolynomial,formQuotient} from './common-surface.ts';
import {primes,residueField} from './form-factors-residue.ts';
import type {ReductionProof} from './form-factors-proof.ts';
import {rationalOrbits} from './selected-factor.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,gcd,plus,times,type Rational as Q} from './polynomial.ts';
import {unitOrbits} from './cyclotomic.ts';
import {compare,encode,one,zero,type Poly} from './roots.ts';

type Factor={equation:Equation;multiplicity:number;proof?:ReductionProof};
type Meter={left:number};
const spend=(work:Meter,n:number)=>{
  if((work.left-=n)<0)throw new Error('高次齐次式分解超出预算');
};
const single=(equation:Equation,multiplicity=1)=>({equation,multiplicity});
const active=(e:Equation)=>[0,1,2,3].filter(i=>e.terms.some(t=>t.powers[i]));

// A*x_i^d + H is Eisenstein at any simple prime factor of H. A full-degree
// square-free specialization in one other variable certifies the existence
// of such a factor over the algebraic closure. A failed probe proves nothing.
export function separatedIrreducible(e:Equation,work:Meter){
  const axes=active(e);
  if(axes.length<3)return false;
  if(e.terms.length===axes.length&&e.terms.every(t=>t.powers.includes(e.degree)))return true;
  const field=residueField(primes[0],work);
  for(const i of axes){
    const top=e.terms.filter(t=>t.powers[i]);
    if(!top.some(t=>t.powers[i]===e.degree))continue;
    // Eisenstein in C[other variables][X_i], at a coordinate prime.
    // Its valuation must be exactly one in the whole constant layer.
    if(top.length>1){
      const lower=e.terms.filter(t=>t.powers[i]!==e.degree);
      if(axes.some(j=>j!==i&&lower.every(t=>t.powers[j])&&
        lower.some(t=>!t.powers[i]&&t.powers[j]===1)))return true;
      continue;
    }
    const rest=e.terms.filter(t=>!t.powers[i]);
    for(const j of axes){
      if(j===i)continue;
      const d=rest.reduce((m,t)=>Math.max(m,t.powers[j]),0);
      for(const base of [[1,1,1,1],[1,2,3,5]]){
        spend(work,rest.length*5+4*e.degree);
        const powers=base.map(x=>{
          const a=[1];
          for(let k=1;k<=e.degree;k++)a.push(a[k-1]*x%field.p);
          return a;
        });
        const p=Array<number>(d+1).fill(0);
        for(const t of rest){
          let c=field.residue(coefficient(t.coefficient));
          if(c===undefined)return false;
          for(const h of axes)if(h!==j)c=c*powers[h][t.powers[h]]%field.p;
          const k=t.powers[j];p[k]=(p[k]+c)%field.p;
        }
        if(p[d]&&field.squareFree(p))return true;
      }
    }
  }
  return false;
}

// Eisenstein over the rationals localized at p. The input is monic in the
// leading axis. This does NOT certify irreducibility over an extension.
function rationalPrime(e:Equation,work:Meter){
  const i=e.terms[0].powers.indexOf(e.degree);
  if(i===-1)return false;
  const rest=e.terms.slice(1).map(t=>({powers:t.powers,value:coefficient(t.coefficient)}));
  return monicEisenstein(rest,i,n=>spend(work,n));
}

// The caller has removed the unique pure monic leading power of X_i.
// Gauss's lemma works over the other variables as well. Neither the
// degree nor the number of variables requires a dense coefficient table.
export function monicEisenstein(rest:{powers:readonly number[];value:Q}[],i:number,charge:(n:number)=>void){
  let content=0n,constant=0n;
  charge(rest.length);
  for(const {powers,value:[a]} of rest){
    content=gcd(content,a);
    if(content===1n)return false;
    if(!powers[i])constant=gcd(constant,a);
  }
  if(!constant)return false;
  // Strip divisors in increasing order. Once p^2 exceeds the remainder
  // the latter is itself prime, even when much larger than any trial.
  // An unfinished search is never evidence of irreducibility.
  let trials=2048;
  for(let d=2n;content>1n&&trials-->0;d=d===2n?3n:d+2n){
    charge(1);
    const p=d*d>content?content:d;
    if(content%p)continue;
    if(constant%(p*p)){
      charge(rest.length);
      if(rest.every(t=>t.value[1]%p!==0n))return true;
    }
    do{
      if(--trials<0)return false;
      charge(1);
      content/=p;
    }while(content%p===0n);
  }
  return false;
}

// If the top layers in one coordinate are separated from the remaining
// product, stripping their common coordinate power proposes a factor.
// The support pattern is only a hint. Exact division is mandatory.
function sparseStrip(e:Equation,work:Meter){
  if(e.terms.length>256)return;
  const tested=new Set<string>();
  for(const i of active(e)){
    const rows=[...new Set(e.terms.map(t=>t.powers[i]))].sort((a,b)=>b-a);
    for(const n of rows){
      if(!n||n===e.degree)continue;
      const upper=e.terms.filter(t=>t.powers[i]>=n);
      if(upper.length<2||2*upper.length>e.terms.length)continue;
      const terms=upper.map(t=>({...t,powers:t.powers.map((k,j)=>j===i?k-n:k)}));
      const candidate=formEquation(formPolynomial({degree:e.degree-n,terms}),true);
      const key=JSON.stringify(candidate);
      if(tested.has(key))continue;
      if(tested.size>=12)return;
      tested.add(key);
      const trial={left:12000};
      try{
        const q=formQuotient(e,candidate,trial);
        if(q)return [candidate,q];
      }catch{/* Discard only this tentative split. */}
      finally{spend(work,12000-trial.left);}
    }
  }
}

// A degree-preserving dehomogenization is bijective on monic
// divisors of a binary form with both pure powers present. Use the
// same full rational recombination as for conjugate orbit parameters.
// The ordinary and high-degree callers each verify the full product.
export function binaryOrbits(e:Equation,work:Meter):Factor[]|undefined{
  const d=e.degree;
  if(d<8||d>256||e.terms.length>d+1||e.terms[0].coefficient!=='1')return;
  const axes=active(e);
  if(axes.length!==2)return;
  const [x,y]=axes;
  if(e.terms[0].powers[x]!==d||e.terms.at(-1)!.powers[y]!==d)return;
  const p:Poly=Array(d+1).fill(zero);
  for(const t of e.terms)p[t.powers[x]]=coefficient(t.coefficient);
  const fields=rationalOrbits(p,n=>spend(work,n),Math.min(Math.floor(work.left/2),work.left-16000));
  if(!fields||fields.some(f=>f.some(oversizedCoefficient)))return;
  return fields.map(f=>{
    const degree=f.length-1;
    const terms=f.flatMap((q,i)=>{
      const powers=[0,0,0,0];powers[x]=i;powers[y]=degree-i;
      return q[0]?[{powers,coefficient:encode(q)}]:[];
    }).reverse();
    return single({degree,terms});
  });
}

// Homogenized cyclotomic polynomials over Q. All divisors are included,
// including the factor at one. Quotients here are verified in Q[t].
function binary(e:Equation,work:Meter):Factor[]|undefined{
  if(e.terms.length!==2)return;
  const d=e.degree,[x,y]=e.terms;
  const i=x.powers.indexOf(d),j=y.powers.indexOf(d);
  if(i<0||j<0||i===j)return;
  const [n,b]=coefficient(y.coefficient);
  if(n!==b&&n!==-b){
    for(const p of [2n,3n,5n,7n,11n,13n,17n,19n,23n,29n,31n])
      if(n%p===0n&&n%(p*p)!==0n||b%p===0n&&b%(p*p)!==0n)return [single(e)];
    return;
  }
  const out:Factor[]=[];
  for(const p of unitOrbits(d,n<0n,cost=>spend(work,cost))){
    const terms=p.flatMap((v,h)=>{
      const powers=[0,0,0,0];powers[i]=h;powers[j]=p.length-1-h;
      return v[0]?[{powers,coefficient:encode(v)}]:[];
    }).reverse();
    out.push(single({degree:p.length-1,terms}));
  }
  return out;
}

// Four base-257 digits are exact integers in a Number. Components of a
// product of total degree <= 256 cannot carry into an adjacent digit.
const weights=[257**3,257**2,257,1];
const key=(powers:readonly number[])=>powers.reduce((s,x,i)=>s+x*weights[i],0);
type Packed=Map<number,Q>;
const pack=(f:Equation):Packed=>new Map(f.terms.map(t=>[key(t.powers),coefficient(t.coefficient)]));
function put(p:Packed,k:number,c:Q){
  const a=p.get(k),value=a?plus(a,c):c;
  if(oversizedCoefficient(value))throw new Error('齐次式系数过大');
  if(value[0])p.set(k,value);else p.delete(k);
  if(p.size>65536)throw new Error('齐次式乘回超出项数预算');
}
function multiply(a:Packed,b:Packed,work:Meter){
  spend(work,a.size*b.size);
  const out:Packed=new Map();
  for(const [i,x] of a)for(const [j,y] of b)put(out,i+j,times(x,y));
  return out;
}
function verifies(f:Equation,factors:Factor[],work:Meter){
  if(factors.reduce((s,a)=>s+a.equation.degree*a.multiplicity,0)!==f.degree)return false;
  let out:Packed=new Map([[0,one]]);
  for(const {equation,multiplicity} of factors){
    const p=pack(equation);
    for(let i=0;i<multiplicity;i++)out=multiply(out,p,work);
  }
  return f.terms.length===out.size&&f.terms.every(t=>!compare(out.get(key(t.powers))??zero,coefficient(t.coefficient)));
}

// Recover the first layers of a monic m-th root G at x_i=1. Group by
// degree in all remaining variables. F' G = m G' F determines each
// layer from the previous ones, without constructing powers of partial G.
function power(f:Equation,work:Meter):Factor|undefined{
  const axis=f.terms[0].powers.indexOf(f.degree);
  if(axis<0)return;
  const max=Math.min(f.terms.length<=256?128:16,Math.floor(f.degree/2));
  const layers=Array.from({length:max+2},()=>new Map<number,Q>());
  for(const t of f.terms){
    const k=f.degree-t.powers[axis];
    if(k<=max+1)layers[k].set(key(t.powers)-t.powers[axis]*weights[axis],coefficient(t.coefficient));
  }
  attempts:for(let d=1;d<=max;d++){
    if(f.degree%d)continue;
    const m=f.degree/d;
    // After a separating monomial substitution an m-th power with at
    // least two terms has a nonzero root of order >= m. The Vandermonde
    // matrix of its exponents requires at least m+1 distinct terms.
    if(m>=f.terms.length)continue;
    const root:Packed[]=[new Map([[0,one]])];
    let count=1;
    for(let k=1;k<=d+1;k++){
      const row:Packed=new Map();
      for(const [h,v] of layers[k]??[])put(row,h,times(v,[1n,BigInt(m)]));
      for(let i=1;i<k;i++){
        const q:Q=[BigInt(k-i-m*i),BigInt(m*k)];
        spend(work,root[i].size*layers[k-i].size);
        for(const [s,v] of root[i])for(const [t,u] of layers[k-i])put(row,s+t,times(q,times(v,u)));
      }
      count+=row.size;
      if(count>128||k>d&&row.size)continue attempts;
      root.push(row);
    }
    const terms=root.flatMap((row,k)=>[...row].map(([p,q])=>{
      const powers=weights.map(w=>Math.floor(p/w)%257);
      powers[axis]=d-k;
      return {powers,coefficient:encode(q)};
    }));
    if(terms.length<2||terms.length>128)continue;
    const candidate=single({degree:d,terms},m);
    if(verifies(f,[candidate],work))return candidate;
  }
}

// The caller supplies its existing low-degree solver. A substitution by
// powers need not preserve irreducibility, so a lifted factor is split again.
export function highFactors(f:Equation,small:(e:Equation)=>{factors:Factor[];warning?:string},
  layers:(e:Equation,work:Meter)=>Factor[],prove:(e:Equation)=>ReductionProof|undefined){
  const work={left:2_000_000},factors:Factor[]=[];
  let warning:string|undefined;
  function split(e:Equation,m:number){
    spend(work,e.terms.length);
    if(e.degree<=36&&e.terms.length<=1200){
      const result=small(e);
      warning??=result.warning;
      for(const t of result.factors)factors.push({...t,multiplicity:m*t.multiplicity});
      return;
    }
    const min=[0,1,2,3].map(i=>e.terms.reduce((s,t)=>Math.min(s,t.powers[i]),e.degree));
    const degree=e.degree-min.reduce((s,n)=>s+n,0);
    if(degree<e.degree){
      min.forEach((n,i)=>{
        if(n)factors.push(single({degree:1,terms:[{powers:min.map((_,j)=>Number(i===j)),coefficient:'1'}]},n*m));
      });
      if(degree)split({degree,terms:e.terms.map(t=>({...t,powers:t.powers.map((x,i)=>x-min[i])}))},m);
      return;
    }
    if(separatedIrreducible(e,work)){factors.push(single(e,m));return;}
    const proof=prove(e);
    if(proof){factors.push({equation:e,multiplicity:m,proof});return;}
    if(rationalPrime(e,work)){factors.push(single(e,m));return;}
    const pieces=binary(e,work)??binaryOrbits(e,work);
    if(pieces){
      for(const piece of pieces)factors.push(single(piece.equation,m*piece.multiplicity));
      return;
    }
    let g=BigInt(e.degree);
    for(const t of e.terms)for(const k of t.powers)g=gcd(g,BigInt(k));
    const scale=Number(g);
    if(scale>1&&scale<e.degree){
      const stretch=(p:Equation,n:number):Equation=>({degree:p.degree*n,
        terms:p.terms.map(t=>({...t,powers:t.powers.map(x=>x*n)}))});
      const base={degree:e.degree/scale,terms:e.terms.map(t=>({...t,powers:t.powers.map(x=>x/scale)}))};
      const previous=factors.length,priorWarning=warning;
      split(base,1);
      const parts=factors.splice(previous);
      warning=priorWarning;
      if(parts.length>1||parts[0]?.multiplicity>1){
        for(const h of parts)split(stretch(h.equation,scale),h.multiplicity*m);
        return;
      }
    }
    const root=power(e,work);
    if(root){split(formEquation(formPolynomial(root.equation),true),root.multiplicity*m);return;}
    const strip=sparseStrip(e,work);
    if(strip){for(const h of strip)split(h,m);return;}
    if(e.terms.length>=32){
      const parts=layers(e,work);
      if(parts.length>1||parts[0]?.multiplicity>1){
        for(const h of parts)split(h.equation,h.multiplicity*m);
        return;
      }
    }
    warning??='高次余式尚未完成有理分解';
    factors.push(single(e,m));
  }
  split(f,1);
  if(!verifies(f,factors,work))throw new Error('高次齐次式乘回校验失败');
  return {factors,complete:!warning,warning};
}
