import type {Equation} from '@projective3d/contracts';
import {coefficient,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,negate,zero} from './roots.ts';

type Row=Map<string,{powers:number[];q:Q}>;
const abs=(q:Q)=>q[0]<0n?negate(q):q;
const limit=1n<<8192n;
function bounded(q:Q){
  if(q[1]>=limit||q[0]>=limit||q[0]<=-limit)throw new Error('交线系数超出预览预算');
  return q;
}
function row(e:Equation){
  const terms:Row=new Map();
  let size=zero,key='';
  for(const term of e.terms){
    const powers=term.powers.slice(0,3),id=powers.join();
    const q=bounded(coefficient(term.coefficient));
    if(terms.has(id))throw new Error('预览单项式重复');
    terms.set(id,{powers,q});
    if(compare(abs(q),size)>0n){size=abs(q);key=id;}
  }
  if(!size[0])throw new Error('预览方程为零');
  return {terms,size,key};
}
function equation(terms:Row,size:Q):Equation{
  const degree=Math.max(...Array.from(terms.values(),({powers:[x,y,z]})=>x+y+z));
  const result=Array.from(terms.values(),({powers:[x,y,z],q})=>({
    powers:[x,y,z,degree-x-y-z],coefficient:encode(bounded(divide(q,size))),
  }));
  return {degree,terms:result};
}
function scaled(e:Equation,{terms,size}:ReturnType<typeof row>){
  const [a,b]=size;
  return a>(b<<64n)||b>(a<<64n)?equation(terms,size):e;
}

// Keep the same affine pair, using an invertible constant row
// operation only if it lowers the number of terms. This can separate
// a thin slab whose normal is hidden in two almost parallel gradients.
export function sparsePair(world:Equation[]){
  if(world.length!==2||world.some(e=>e.frame||e.terms.length>64))return world;
  const [a,b]=world.map(row);
  const ratios=new Map<string,Q>();
  for(const [id,{q}] of a.terms){
    const t=b.terms.get(id);
    if(!t)continue;
    const r=bounded(divide(t.q,q));
    ratios.set(encode(r),r);
  }
  const best=a.terms.size>b.terms.size?1:0;
  let target=world[1-best];
  for(const ratio of ratios.values()){
    const residual=new Map(b.terms);
    for(const [id,{powers,q}] of a.terms){
      const v=bounded(difference(residual.get(id)?.q??zero,times(ratio,q)));
      if(v[0])residual.set(id,{powers,q:v});else residual.delete(id);
    }
    if(!residual.size||residual.size>=target.terms.length)continue;
    const candidate=equation(residual,[1n,1n]);
    // Cancellation of a small pivot can create a large common scalar,
    // even when both input rows have unit size. Remove it exactly so
    // the interval compiler need not reject an otherwise small row.
    if(candidate.degree)target=scaled(candidate,row(candidate));
  }
  return target===world[1-best]?world:[world[best],target];
}

// A nonzero combination comparable to roundoff can disappear at *every*
// lattice point. Cancel the common pivot over Q before converting to f64.
// Only constants are used. The row operation preserves the two equations
// on W=1 even if their projective degrees differ. Never store it on a value.
export function previewPair(world:Equation[]){
  if(world.length!==2||world.some(e=>e.frame||!e.degree||e.terms.length>512))return world;
  try{
    const a=row(world[0]),b=row(world[1]);
    const base=[scaled(world[0],a),scaled(world[1],b)];
    const pivot=b.terms.get(a.key);
    if(!pivot||compare(times(abs(pivot.q),[2n,1n]),b.size)<0n)return base;
    const ratio=bounded(divide(pivot.q,a.terms.get(a.key)!.q));
    const target=times(b.size,[1n,16n]);
    const residual=new Map(b.terms);
    for(const [id,{powers,q}] of a.terms){
      const v=bounded(difference(residual.get(id)?.q??zero,times(ratio,q)));
      if(compare(abs(v),target)>0n)return base;
      if(v[0])residual.set(id,{powers,q:v});else residual.delete(id);
    }
    let size=zero;
    for(const {q} of residual.values())if(compare(abs(q),size)>0n)size=abs(q);
    if(!size[0]||compare(size,target)>0n)return base;
    const reduced=equation(residual,size);
    // A nonzero constant excludes the entire affine chart. Sampling
    // the original rounded pair can instead show two identical fields.
    if(!reduced.degree)return undefined;
    return [base[0],reduced];
  }catch{/* Keep the original fields if coefficient work exceeds the limit. */}
  return world;
}
