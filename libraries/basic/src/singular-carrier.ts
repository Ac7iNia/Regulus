import type {GeometryValue} from '@projective3d/contracts';
import type {Polynomial,Ring} from '@projective3d/library';
import {resolveBranches} from './singular-branches.ts';
import {order,restrictGerm} from './singular-expansion.ts';
import {key,power,shifted} from './singular-standard.ts';

type Row<T>=Map<number,T>;
type Arithmetic<T>={
  unit:T;
  mul:(x:T,y:T)=>T;
  neg:(x:T)=>T;
  accumulate:(row:Row<T>,k:number,c:T)=>void;
};

// Treat the smooth transverse coordinate as Z, and work over the
// localization of K[X,Y] at (0,0). Only coefficients nonzero there are
// units. Even a genuine resultant can pick up branches of another
// point over (0,0), so a nonunit leading coefficient stops this path.
export function carrierSection<T>(r:Ring,f:Row<T>,g:Row<T>,axis:number,a:Arithmetic<T>){
  const [x,y]=[0,1,2].filter(i=>i!==axis);
  function layers(row:Row<T>){
    const result:Row<T>[]=[];
    for(const [k,c] of row){
      const n=power(k,axis);
      (result[n]??=new Map()).set(power(k,x)*key(0)+power(k,y)*key(1),c);
    }
    return result;
  }
  const unit=new Map([[0,a.unit]]),empty:Row<T>=new Map();
  function accumulate(row:Row<T>,p:Row<T>,q:Row<T>,negative=false){
    r.spend(1+p.size*q.size);
    for(const [i,c] of p)for(const [j,d] of q){
      const value=a.mul(c,d);
      a.accumulate(row,shifted(i,j),negative?a.neg(value):value);
    }
  }
  function product(p:Row<T>,q:Row<T>){
    if(p===unit)return q;
    if(q===unit)return p;
    const result:Row<T>=new Map();
    accumulate(result,p,q);
    return result;
  }
  function powers(p:Row<T>){
    const cache=new Map([[0,unit],[1,p]]);
    function at(n:number):Row<T>{
      const known=cache.get(n);
      if(known)return known;
      const half=at(Math.floor(n/2)),square=product(half,half),v=n%2?product(square,p):square;
      cache.set(n,v);
      return v;
    }
    return at;
  }
  let h=layers(f),b=layers(g);
  while(h.length&&b.length){
    if(h.length<b.length||h.length===b.length&&!b.at(-1)!.has(0))[h,b]=[b,h];
    // One relation already lies in K[X,Y]. Projection is an analytic
    // chart precisely when the other has nonzero Z derivative.
    if(b.length===1)return h[1]?.has(0)?b[0]:undefined;
    const lead=b.at(-1)!;
    if(!lead.has(0))return;
    if(b.length===2){
      // The plane germ is lead^n h(-b0/lead). Never invert a polynomial
      // or truncate a series. The additional factor is a local unit.
      const denom=powers(lead),numer=powers(b[0]??empty);
      const result:Row<T>=new Map();
      for(const [i,row] of h.entries())if(row?.size)
        accumulate(result,row,product(numer(i),denom(h.length-1-i)),i%2===1);
      return result;
    }
    // Swap and pseudo-divide one leading power at a time. Each update
    // is an invertible row operation in the local ring, preserving all
    // multiplicities and the actual (X,Y) branch coordinates.
    const c=h.at(-1)!,shift=h.length-b.length;
    h.pop();
    r.spend(h.length);
    for(let i=0;i<h.length;i++){
      const row:Row<T>=new Map();
      if(h[i]?.size)accumulate(row,lead,h[i]);
      if(b[i-shift]?.size)accumulate(row,c,b[i-shift],true);
      h[i]=row;
    }
    while(h.length&&!h.at(-1)!.size)h.pop();
  }
}

// When another sheet projects onto the origin the exact polynomial
// projection can have extra factors. Instead solve only on the selected
// smooth sheet and certify the entire resolution of its jet. Each point
// blow-up loses at most m orders (multiplicity never increases). With
// N >= m*(depth+1) even the terminal axis orders through m are exact.
// Larger axis orders can be capped at m+1 throughout the pullback: it
// only adds orders or copies them, and every branch multiplicity is <=m.
// Thus the tangent layers, the real embeddings and every Noether pair
// count of the jet are unchanged by the unknown terms of order >N.
export function carrierJet(r:Ring,f:Polynomial,g:Polynomial,axis:number,m:number){
  for(let n=8;n<=64;n*=2){
    if(n<2*m)continue;
    const {ring,form}=restrictGerm(r,f,g,axis,n);
    if(order(form)!==m)return;
    const trace:NonNullable<GeometryValue['singularity']>={kind:'higher',rank:0};
    try{resolveBranches(ring,form,trace);}
    catch{continue;}
    if(!trace.branchTraces?.length||trace.branchTraces.some(t=>m*(t.steps.length+1)>n))continue;
    const {branches,realBranches,contacts,branchTraces,milnor,contactOrder,subtype}=trace;
    return {ring,form,precision:n,detail:{branches,realBranches,contacts,branchTraces,milnor,subtype,
      ...(contactOrder!==undefined&&{contactOrder})}};
  }
}
