import {constant,independent,leading,Ring} from './ideal.ts';
import {intersectIdeals,saturateIdeal} from './ag-closure.ts';
import type {Polynomial as P} from './polynomial.ts';
import {divide,one} from './roots.ts';

// Remove V(h_1,...,h_k) by eliminating the auxiliary variables in
// sum(t_i h_i)=1. Multiplying the h_i instead would remove the union of
// the hypersurfaces, including points only on a curve's carrier plane.
export function outside(r:Ring,system:P[],...generators:P[]){
  let hs=generators.filter(p=>p.size);
  if(!hs.length)return [r.scalar()];
  if(hs.some(constant)||system.some(p=>p.size&&constant(p)))return system;
  // If V(I,h) forces every guard to vanish, D(h) already covers the
  // required open subset of V(I). Test this implication by successive
  // pure-power consequences. Only the guard changes; embedded lengths
  // are computed from the original ideal, never from these zero tests.
  if(hs.length>1)for(const h of hs){
    if(h.size!==1)continue;
    const support=leading(h).powers.flatMap((k,i)=>k?[i]:[]);
    if(support.length!==1)continue;
    const removed=new Set(support);
    const survives=({powers}:{powers:number[]})=>!powers.some((k,i)=>k&&removed.has(i));
    for(let changed=true;changed;){
      changed=false;
      for(const p of system){
        r.spend(p.size+1);
        const rem=[...p.values()].filter(survives);
        if(rem.length!==1)continue;
        const axes=rem[0].powers.flatMap((k,i)=>k?[i]:[]);
        if(axes.length===1){removed.add(axes[0]);changed=true;}
      }
    }
    if(hs.every(p=>![...p.values()].some(survives))){hs=[h];break;}
  }
  // A union of principal opens has the same contraction. In particular
  // a long generating set need not fit in one extended polynomial ring.
  if(hs.length+r.names.length>32)return saturateIdeal(r,system,hs,undefined,'large');
  const n=hs.length,prefix:string[]=[];
  for(let i=0;prefix.length<n;i++)if(!r.names.includes('_inv'+i))prefix.push('_inv'+i);
  const extended=r.fork([...prefix,...r.names],'lex');
  function shift(p:P,up:boolean):P{
    return new Map([...p.values()].map(({value,powers})=>{
      const indices=up?[...Array<number>(n).fill(0),...powers]:powers.slice(n);
      return [indices.join(),{value,powers:indices}];
    }));
  }
  const guard=hs.reduce((q,h,i)=>extended.sub(q,extended.mul(extended.variable(i),shift(h,true))),extended.scalar());
  const basis=extended.basis([...system.map(p=>shift(p,true)),guard]);
  return basis.filter(p=>independent(p,n)).map(p=>shift(p,false));
}

export type ComponentIdeals=readonly (readonly P[])[];

function contained(r:Ring,rows:P[],basis:P[]){
  return rows.every(p=>!r.divide(p,basis).r.size);
}

// Work modulo I throughout. A common equation of the source and a
// component drops out, often leaving one univariate guard. Combine such
// guards on the same axis while reserving one degree for the inverse.
function guards(r:Ring,source:P[],exclude:ComponentIdeals){
  const groups:P[][]=[];
  let previous:{axis:number;degree:number;group:P[]}|undefined;
  for(const generators of exclude){
    r.spend(1+generators.length);
    const group=r.basis(generators.map(p=>r.divide(p,source).r));
    if(!group.length)return [[]];
    if(group.some(constant))continue;
    if(group.length===1){
      const powers=r.leading(group[0]).powers,axis=powers.findIndex(Boolean);
      if([...group[0].values()].every(t=>t.powers.every((k,i)=>!k||i===axis))){
        if(previous?.axis===axis&&previous.degree+powers[axis]<64){
          previous.group[0]=r.mul(previous.group[0],group[0]);
          previous.degree+=powers[axis];
          continue;
        }
        previous={axis,degree:powers[axis],group};
      }
    }
    groups.push(group);
  }
  return groups;
}

// Representatives for the product in Q[X]/I. Reducing after each factor
// avoids forming a Cartesian product of all the lists of generators.
function productMod(r:Ring,left:P[],right:P[],source:P[]){
  const rows=new Map<string,P>();
  for(const p of left)for(const q of right){
    const rem=r.divide(r.mul(p,q),source).r;
    if(!rem.size)continue;
    const g=r.monic(rem);
    if(constant(g))return [r.scalar()];
    rows.set(r.print(g),g);
  }
  const result=[...rows.values()];
  return result.length>1?r.basis(result):result;
}

// Work in the image of f -> (f h_1,...,f h_k) modulo I. Even when
// Q[X]/I is infinite, this module can be tiny. Find a univariate
// annihilator for each axis by reducing successive multiplication
// vectors, carrying the SAME row operations on the polynomial f.
function axisAnnihilator(r:Ring,source:P[],group:P[],axis:number){
  const x=r.variable(axis);
  const pivots=new Map<string,{v:P[];f:P}>();
  let f=r.scalar(),v=group.map(p=>r.divide(p,source).r);
  for(let degree=0;degree<=64;degree++){
    while(true){
      r.spend(v.length);
      const i=v.findIndex(p=>p.size);
      if(i<0)return r.monic(f);
      const head=r.leading(v[i]),key=i+':'+head.powers.join(),row=pivots.get(key);
      if(!row){
        const scale=divide(one,head.value);
        pivots.set(key,{v:v.map(p=>r.scale(p,scale)),f:r.scale(f,scale)});
        break;
      }
      f=r.sub(f,r.scale(row.f,head.value));
      v=v.map((p,j)=>row.v[j].size?r.sub(p,r.scale(row.v[j],head.value)):p);
    }
    if(degree===64)return;
    f=r.mul(x,f);
    v=v.map(p=>p.size?r.divide(r.mul(x,p),source).r:p);
  }
}

function finiteResidual(r:Ring,source:P[],group:P[]){
  if(!group.length||group.length>32||r.names.length>4)return;
  // Retain fuel for the ordinary contraction and the independent
  // reconstruction check if this open set is not disjoint and finite.
  try{return r.optional(300000,()=>{
    const rows:P[]=[];
    for(let axis=0;axis<r.names.length;axis++){
      const f=axisAnnihilator(r,source,group,axis);
      if(!f)return;
      rows.push(f);
    }
    const candidate=r.basis([...rows,...source]);
    // I <= candidate <= I:J by the vector identities. All three ideals
    // therefore have the same saturation. A unit guard certifies it
    // immediately. Embedded points can still require contraction, but
    // now only inside the finite quotient, with reduced guards.
    const reduced=group.map(p=>r.divide(p,candidate).r);
    if(r.basis([...candidate,...reduced]).some(constant))return {residual:candidate};
    const residual=outside(r,candidate,...reduced);
    // For a principal guard, test powers in the smaller algebra modulo
    // C=candidate. First verify C*h <= I explicitly. Thus a representative
    // p of h^k modulo C gives p*h = h^(k+1) modulo I, up to the same
    // nonzero rational factor from making p monic. Start the ordinary
    // reconstruction at this power, retaining its final tests.
    if(group.length===1&&candidate.every(q=>!r.divide(r.mul(q,group[0]),source).r.size)){
      let previous=[r.scalar()];
      for(let skipped=0;;skipped++){
        r.spend(1);
        if(previous.every(p=>residual.every(q=>!r.divide(r.mul(p,q),candidate).r.size)))
          return {residual,previous,skipped};
        previous=productMod(r,previous,reduced,candidate);
      }
    }
    return {residual};
  });}catch{return;}
}

// For B = product J_i, successive contractions give R = I:B^infinity.
// They also give I:(intersection J_i)^infinity since both guards have
// the same radical. Neither I nor R is radicalised. Return the complementary
// ideal K = I+B^n only after checking I = R intersection K. Such an n
// exists by primary decomposition, even when R still meets the closed set.
// K need not be primary, and its embedded parts must not be discarded.
export function residualIdeal(ring:Ring,forms:P[],exclude:ComponentIdeals){
  const r=ring.fork(ring.names,'grevlex');
  const source=r.basis(forms),groups=guards(r,source,exclude);
  const finite=groups.length===1?finiteResidual(r,source,groups[0]):undefined;
  let residual=source;
  for(const [i,group] of groups.entries()){
    residual=finite?.residual??outside(r,residual,...group);
    if(residual.some(constant)){
      // If a prefix B' already removes everything, proving (B')^n
      // vanishes modulo I also proves B^n vanishes, since B <= B'.
      // Extra factors can introduce arbitrarily large spurious powers.
      groups.length=i+1;
      break;
    }
  }
  residual=r.basis(residual);
  if(!contained(r,source,residual))throw new Error('剩余理想未包含原理想');
  if(contained(r,residual,source))return {residual,removed:[r.scalar()],exponent:0};
  let rows=finite?.previous??[r.scalar()];
  for(let exponent=(finite?.skipped??0)+1;;exponent++){
    r.spend(1);
    for(const group of groups)rows=productMod(r,rows,group,source);
    if(rows.some(p=>residual.some(q=>r.divide(r.mul(p,q),source).r.size)))continue;
    const removed=r.basis([...source,...rows]);
    // For disjoint supports (in particular a finite residual), the
    // intersection equals the product, already checked modulo I above.
    if(r.basis([...residual,...rows]).some(constant)||
      contained(r,intersectIdeals(r,residual,removed,undefined,'large'),source))
      return {residual,removed,exponent};
  }
}
