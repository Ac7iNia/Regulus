import {constant,univariate,type Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {squareFree} from './research-interval.ts';
import {common,one,quotient,zero,type Poly} from './roots.ts';

function polynomial(r:Ring,i:number,coefficients:Poly){
  const p:P=new Map();
  coefficients.forEach((q,j)=>{
    if(q[0])r.append(p,r.names.map((_,k)=>i===k?j:0),q);
  });
  return p;
}

// A product presentation I=J L is common for a component and a
// transverse section. Recover the factors by exact division and require
// every product in both directions, up to nonzero rational scaling.
// In particular a missing mixed generator must not silently disappear.
export function productQuotients(r:Ring,forms:P[],generators:readonly P[]){
  const guards=generators.filter(h=>h.size).map(h=>r.monic(h));
  if(!guards.length||guards.some(constant)||forms.length<guards.length)return;
  const rows=new Map<string,P>();
  for(const p of forms)if(p.size){
    const q=r.monic(p);
    rows.set(r.print(q),q);
  }
  if(!rows.size)return;
  const covered=new Set<string>(),quotients:P[]=[];
  for(const [key,p] of rows){
    if(covered.has(key))continue;
    const head=r.leading(p).powers;
    let found=false;
    for(const h of guards){
      r.spend(1);
      if(r.leading(h).powers.some((k,j)=>k>head[j]))continue;
      const {q:[f],r:rem}=r.divide(p,[h]);
      if(rem.size)continue;
      const names=guards.map(g=>r.print(r.mul(g,f)));
      if(!names.every(s=>rows.has(s)))continue;
      for(const s of names)covered.add(s);
      quotients.push(f);
      found=true;
      break;
    }
    if(!found)return;
  }
  return {guards,quotients};
}

// Only when J+L=1 is the product also the intersection. A homogeneous
// product certificate on its own does not imply disjointness.
export function separateProduct(r:Ring,forms:P[],generators:readonly P[]){
  const factors=productQuotients(r,forms,generators);
  if(!factors)return;
  const {guards,quotients}=factors;
  const removed=r.basis(guards);
  if(removed.some(constant))return;
  const residual=r.basis(quotients);
  const together=[...removed,...residual].sort((a,b)=>a.size-b.size);
  if(r.basis(together).some(constant))return {removed,residual,exponent:1};
}

// The supplied axis equations lie in C. Only test the OPEN SET on
// their reduced grid. The polynomials A and D returned below separate
// whole primary components of C, not just their supports:
// (A,D)=1, AD in C, A=0 on the desired open and D=0 on its complement.
export function supportSplit(r:Ring,axes:P[],candidate:P[],group:P[],
  outside:(r:Ring,system:P[],...guards:P[])=>P[]){
  if(axes.some(constant))return;
  const rows=axes.map((p,i)=>{
    // A pure power has only one support point, even at a billion
    // layers. Its original nilpotence index is used in the lift below.
    if(p.size===1)return [zero,one];
    if(r.leading(p).powers[i]>64)throw new Error('有限支撑分离超出次数预算');
    return univariate(p,i);
  });
  const grid=rows.map((f,i)=>{
    r.spend(f.length**2);
    return polynomial(r,i,squareFree(f));
  });
  // Reduce coordinates forced to zero first. If a surviving monomial
  // uses only invertible axes, a unit guard is already proved. Avoid
  // expanding a huge power of a nonzero algebraic coordinate.
  const fixed=grid.map((p,i)=>p.size===1?i:-1).filter(i=>i>=0);
  const reduced:P[]=[];
  for(const p of group){
    const q=fixed.length?new Map([...p].filter(([,t])=>!fixed.some(i=>t.powers[i]))):p;
    if(q.size===1&&r.leading(q).powers.every((k,i)=>!k||!!rows[i][0][0]))
      return {open:new Map() as P,closed:r.scalar()};
    if(q.size){
      const rem=r.divide(q,grid).r;
      if(rem.size)reduced.push(rem);
    }
  }
  const all=()=>({open:new Map() as P,closed:r.scalar()});
  const none=()=>({open:r.scalar(),closed:new Map() as P});
  if(!reduced.length)return none();
  if(reduced.some(constant))return all();
  const i=r.leading(reduced[0]).powers.findIndex(Boolean);
  if(!reduced.every(p=>[...p.values()].every(t=>t.powers.every((n,j)=>!n||i===j)))){
    // The finite grid is a product of separable algebras, so every
    // quotient of it is reduced. Do the elimination only on this support.
    const radical=r.basis([...grid,...candidate]);
    const closed=r.basis([...radical,...reduced]);
    if(closed.some(constant))return all();
    const open=r.basis(outside(r,radical,...reduced));
    if(open.some(constant))return none();
    const separator=(a:P[],b:P[])=>a.slice().reverse().find(p=>r.basis([...b,p]).some(constant));
    let a=separator(open,closed),d=separator(closed,open);
    if(!a||!d){
      // No one equation need separate. Split a Bezout identity instead.
      const combinations:P[][]=[];
      if(!r.basis([...open,...closed],combinations).some(constant))return;
      a=new Map();
      for(const [j,p] of open.entries())a=r.sum(a,r.mul(p,combinations[0][j]));
      d=r.sub(r.scalar(),a);
    }
    // a*d is nilpotent modulo C. Raise both to the same power and
    // require exact vanishing. The grid's coordinate nilpotence indices
    // bound the number of steps even for non-complete intersections.
    const limit=1+axes.reduce((n,p,j)=>n+r.leading(p).powers[j]-r.leading(grid[j]).powers[j],0);
    if(!Number.isSafeInteger(limit))return;
    let A=a,D=d;
    for(let k=1;k<=limit;k++){
      if(!r.divide(r.mul(A,D),candidate).r.size)return {open:A,closed:D};
      A=r.mul(A,a);
      D=r.mul(D,d);
    }
    return;
  }
  let support=univariate(grid[i],i);
  for(const p of reduced){
    const g=univariate(p,i);
    r.spend(g.length*support.length);
    support=common(support,g);
    if(support.length===1)return all();
  }
  // Restore the original multiplicities at all roots of the common gcd.
  // Taking only a square-free divisor here would lose embedded nilpotents.
  let open=rows[i];
  for(;;){
    r.spend(open.length*support.length);
    const d=common(open,support);
    if(d.length===1)break;
    open=quotient(open,d);
    if(open.length===1)return none();
  }
  return {open:polynomial(r,i,open),closed:polynomial(r,i,quotient(rows[i],open))};
}
