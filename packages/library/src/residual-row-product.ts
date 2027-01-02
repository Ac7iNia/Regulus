import {constant,type Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {divide,one} from './roots.ts';

// Gaussian elimination on coefficient rows only. Carry an optional
// quotient through exactly the same constant row operations.
type Pivot={row:P;quotient:P};
function space(r:Ring,seed?:ReadonlyMap<string,Pivot>){
  if(seed)r.spend(seed.size);
  const pivots=new Map(seed);
  function insert(row:P,quotient:P=new Map()){
    while(row.size){
      r.spend(row.size+1);
      const head=r.leading(row),key=head.powers.join(),pivot=pivots.get(key);
      if(!pivot){
        const scale=divide(one,head.value);
        pivots.set(key,{row:r.scale(row,scale),quotient:r.scale(quotient,scale)});
        return;
      }
      row=r.sub(row,r.scale(pivot.row,head.value));
      if(pivot.quotient.size)quotient=r.sub(quotient,r.scale(pivot.quotient,head.value));
    }
    return quotient;
  }
  return {insert,pivots};
}

// V is the rational span of the supplied equations. For any h in J,
// division by h gives a linear remainder map on V. Its kernel consists
// of h*f, with f in a space W that can be recovered by carrying quotients.
// W may be too large. Require span(J_i W)=V by inclusion AND dimension,
// and J+(W)=1 before interpreting this product as a disjoint intersection.
export function mixedProduct(r:Ring,forms:P[],generators:readonly P[]){
  if(forms.length>80||forms.length<=generators.length||forms.reduce((n,p)=>n+p.size,0)>1200)return;
  const guards=generators.filter(p=>p.size);
  if(!guards.length||guards.some(constant))return;
  const h=guards.reduce((p,q)=>q.size<p.size?q:p);
  const image=space(r),kernel=space(r);
  for(const p of forms){
    const {r:rem,q:[q]}=r.divide(p,[h]);
    const f=image.insert(rem,q);
    if(f?.size)kernel.insert(f);
  }
  // Multiplication by nonzero h is injective on polynomials, so quotient
  // rows here have exactly the dimension of the remainder map's kernel.
  const rank=image.pivots.size+kernel.pivots.size;
  if(!rank||kernel.pivots.size*guards.length<rank)return;
  let factors=[...kernel.pivots.values()].map(v=>v.row);
  // If h also vanishes at a surviving point, W can include extra rows.
  // Intersect W with the kernels of f -> g*f mod V for the other guards.
  // If dim(W) * #guards already equals rank(V), any shrinkage would
  // preclude equality of the two spans, so the final check suffices.
  if(factors.length*guards.length>rank){
    const source=space(r);
    for(const p of forms)source.insert(p);
    for(const g of guards)if(g!==h){
      const reduction=space(r,source.pivots),next:P[]=[];
      for(const f of factors){
        const q=reduction.insert(r.mul(g,f),f);
        if(q?.size)next.push(q);
      }
      factors=next;
      if(factors.length*guards.length<rank)return;
    }
  }
  const products=space(r);
  for(const g of guards)for(const f of factors){
    products.insert(r.mul(g,f));
    if(products.pivots.size>rank)return;
  }
  // Equal ranks alone do not imply equal spaces. Inserting each original
  // row must reduce it to zero without adding a pivot.
  if(products.pivots.size!==rank||forms.some(p=>products.insert(p)===undefined))return;
  const removed=r.basis(guards);
  if(removed.some(constant))return;
  const residual=r.basis(factors.sort((a,b)=>a.size-b.size));
  // Let the smaller equations constrain the carrier before reducing a
  // thick translated factor. Only the comaximality test uses this sum.
  let sum=removed;
  for(const f of [...residual].sort((a,b)=>a.size-b.size)){
    sum=r.basis([...sum,f]);
    if(sum.some(constant))return {removed,residual,exponent:1};
  }
}
