import {constant,independent,leading,Ring} from './ideal.ts';
import {intersectIdeals,saturateIdeal} from './ag-closure.ts';
import {checkGenerators} from './ag-basis.ts';
import {needsSparseContraction,stripAxis} from './ideal-relations.ts';
import {separateProduct,supportSplit} from './residual-support.ts';
import {mixedProduct} from './residual-row-product.ts';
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
  if(hs.length+r.names.length>32||needsSparseContraction(system)||needsSparseContraction(hs))
    return saturateIdeal(r,system,hs,undefined,'large');
  const n=hs.length,prefix:string[]=[];
  for(let i=0;prefix.length<n;i++)if(!r.names.includes('_inv'+i))prefix.push('_inv'+i);
  const extended=r.fork([...prefix,...r.names],'lex').sparseBasisRing();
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
  // A sparse nilpotent axis can have an enormous index and a very
  // small certificate. A leading exponent only suggests a power:
  // check that it kills every guard, modulo the original ideal.
  // The certificate need not be minimal since I is retained in C.
  const heads=source.map(p=>r.leading(p).powers);
  if(heads.some(h=>h[axis]>64)){
    let k=0;
    for(const p of v)if(p.size){
      const m=r.leading(p).powers;
      let first=Infinity;
      for(const h of heads)if(h.every((n,i)=>i===axis||n<=m[i]))first=Math.min(first,h[axis]-m[axis]);
      // Until the leading monomial can be reduced, it cannot cancel
      // against any lower power of x times the same vector.
      k=Math.max(k,first);
    }
    if(!Number.isFinite(k))return;
    if(k>64){
      const power=r.term(r.names.map((_,i)=>i===axis?k:0));
      if(v.every(p=>!r.divide(r.mul(power,p),source).r.size))return power;
      return;
    }
  }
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

// I <= C <= I:J. Split C into comaximal pieces R=C+(A) and T=C+(D),
// retaining all primary thickness. R=I:J^infinity. For K=I+D J we
// have R+K=1 and R K <= I, hence I=R intersection K. In particular K
// equals I+J^n at the first n with J^n R <= I. This works for several
// guards too: J is the whole ideal, not a chosen linear combination.
function splitComplement(r:Ring,source:P[],group:P[],candidate:P[],open:P,closed:P){
  const residual=open.size?r.basis([open,...candidate]):candidate;
  if(contained(r,residual,source))return {residual,removed:[r.scalar()],exponent:0};
  const added=closed.size?group.map(h=>r.mul(closed,h)):[];
  const removed=r.basis([...source,...added]);
  if(!open.size)return {residual,removed,exponent:1};
  // R+K=1 and R intersection K=I give J^n R <= I iff J^n <= K.
  // Keep the sparser representative of each nonzero product modulo K.
  // We need every mixed product but no new basis for the intermediate
  // powers, and no large powers on the points that survive exclusion.
  let powers=[r.scalar()];
  for(let exponent=1;;exponent++){
    const next=new Map<string,P>();
    for(const p of powers)for(const h of group){
      const f=r.mul(h,p),rem=r.divide(f,removed).r;
      if(rem.size)next.set(r.print(r.monic(rem)),f.size<rem.size?f:rem);
    }
    if(!next.size)return {residual,removed,exponent};
    powers=[...next.values()];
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
    const split=supportSplit(r,rows,candidate,group,outside);
    if(split){
      const direct=splitComplement(r,source,group,candidate,split.open,split.closed);
      return {residual:direct.residual,direct};
    }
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

// For R=I:h^infinity, multiplication by h is injective modulo R.
// Hence I=R intersection (I+(h^n)) iff h^n R is contained in I:
// if a+h^n b belongs to R and a is in I, then b belongs to R.
// Find the least such n without visiting the intermediate powers.
function axisComplement(r:Ring,source:P[],h:P){
  if(h.size!==1)return;
  const axes=r.leading(h).powers,i=axes.findIndex(Boolean);
  if(i<0||axes.some((k,j)=>k&&i!==j))return;
  const residual=stripAxis(r,source,i);
  if(!residual)return;
  if(residual===source)return {residual,removed:[r.scalar()],exponent:0};
  // After stripping each row's x_i content, multiplying the
  // stripped row of greatest content by any smaller power leaves
  // a head strictly dividing an original minimal basis head.
  const max=Math.max(0,...source.map(p=>r.leading(p).powers[i]));
  const exponent=Number((BigInt(max)+BigInt(axes[i])-1n)/BigInt(axes[i]));
  const power=axes[i]*exponent;
  if(!Number.isSafeInteger(power))throw new Error('排除幂次超过安全整数范围');
  const term=r.term(axes.map((_,j)=>i===j?power:0));
  return {residual,removed:r.basis([...source,term]),exponent};
}

function principalComplement(r:Ring,source:P[],residual:P[],h:P){
  const product=(a:P,b:P)=>r.monic(r.divide(r.mul(a,b),source).r);
  const annihilates=(p:P)=>residual.every(q=>!r.divide(r.mul(p,q),source).r.size);
  const powers:P[]=[];
  for(let p=h;!annihilates(p);p=product(p,p)){
    if(powers.length>=53)throw new Error('排除幂次超过安全整数范围');
    powers.push(p);
  }
  let previous=r.scalar(),exponent=1;
  for(let j=powers.length-1;j>=0;j--){
    const attempt=product(previous,powers[j]);
    if(!annihilates(attempt)){previous=attempt;exponent+=2**j;}
  }
  if(!Number.isSafeInteger(exponent))throw new Error('排除幂次超过安全整数范围');
  const next=product(previous,h);
  if(!annihilates(next))throw new Error('排除理想重构未通过核验');
  return {residual,removed:r.basis([...source,next]),exponent};
}

// For B = product J_i, successive contractions give R = I:B^infinity.
// They also give I:(intersection J_i)^infinity since both guards have
// the same radical. Neither I nor R is radicalised. Return the complementary
// ideal K = I+B^n only after checking I = R intersection K. Such an n
// exists by primary decomposition, even when R still meets the closed set.
// K need not be primary, and its embedded parts must not be discarded.
export function residualIdeal(ring:Ring,forms:P[],exclude:ComponentIdeals){
  const r=ring.fork(ring.names,'grevlex').sparseBasisRing();
  checkGenerators(r,forms);
  if(!Array.isArray(exclude))throw new Error('排除理想生成元列表无效');
  for(const group of exclude)checkGenerators(r,group);
  if(exclude.length===1&&exclude[0].length>1&&forms.length>=exclude[0].length)try{
    const product=r.optional(430000,()=>separateProduct(r,forms,exclude[0])??mixedProduct(r,forms,exclude[0]));
    if(product)return product;
  }catch{ /* A changed generating set can hide the product presentation. */ }
  const source=r.basis(forms),groups=guards(r,source,exclude);
  const principal=groups.length===1&&groups[0].length===1;
  if(principal){
    const simple=axisComplement(r,source,groups[0][0]);
    if(simple)return simple;
  }
  // Only the axis annihilators enter dense arithmetic, never the input
  // rows. A sparse source can still have small finite coordinate spectra.
  const finite=groups.length===1?
    finiteResidual(r,source,groups[0]):undefined;
  if(finite?.direct)return finite.direct;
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
  if(principal&&!finite?.previous)return principalComplement(r,source,residual,groups[0][0]);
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
