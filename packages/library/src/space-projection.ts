import {projectedAbsoluteFactors} from './form-factors-absolute.ts';
import {sparsePoint} from './form-factors-orbits.ts';
import {constant,oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {divide,negate,one} from './roots.ts';
import {simpleProjection} from './space-projection-image.ts';
import {echelon} from './trace-quotient.ts';

type Factor={p:P;degree:number;multiplicity:number};
type Branch={pair:[P,P];degree:number;multiplicity:number};
type Column=Map<number,Q>;
const degree=(p:P)=>Math.max(...[...p.values()].map(t=>t.powers.reduce((n,k)=>n+k,0)));
const axes=[0,1,2,3];

// Under an invertible homogeneous generator change the full graded
// ideal, including its nilpotents, is unchanged. Use equality of the
// reduced bases, not equality of supports or sampled values. Keep the
// generator-dependent direction in the key as well.
const images=new Map<string,{factors:Factor[];order?:string}>();
function projectionKey(r:Ring,basis:P[],forms:P[],direction:number[]){
  if(basis.reduce((n,p)=>n+p.size,0)>256)return;
  const key=JSON.stringify([r.names,r.monomialOrder,forms.map(degree),direction,basis.map(p=>r.print(p)).sort()]);
  return key.length<=32768?key:undefined;
}
// The same ideal can give a scaled resultant and a different traversal
// of equal-degree members. In that case reuse only the first (w) center
// with identical ordered data after the first elimination step. For F
// of full w-degree and deg_w G > deg_w F, the remaining subresultants
// depend on F, the two degrees and prem_w(G,F). Cancel a whole w-layer
// at once, retaining the insertion order within each row.
function traversal(r:Ring,[f,g]:P[]){
  const d=degree(f),leading=[...f.values()].find(t=>t.powers[3]===d);
  if(!leading||f.size+g.size>64)return;
  const height=(p:P)=>Math.max(...[...p.values()].map(t=>t.powers[3]));
  const m=height(g);
  if(m<=d||m>12)return;
  let rem=g;
  for(let j=m;j>=d;j--){
    const top:P=new Map();
    for(const {powers,value} of rem.values())if(powers[3]===j)
      r.append(top,[powers[0],powers[1],powers[2],j-d],value);
    rem=r.sub(r.scale(rem,leading.value),r.mul(top,f));
  }
  const rows=(p:P)=>[...p.values()].sort((a,b)=>a.powers[3]-b.powers[3])
    .map(({powers,value:[n,q]})=>[...powers,String(n),String(q)]);
  const key=JSON.stringify([m,rows(f),rows(rem)]);
  return key.length<=16384?key:undefined;
}
function memberOrder(r:Ring,forms:P[]){
  try{return r.optional(190000,()=>traversal(r,forms));}
  catch{return;}
}
function saveImage(r:Ring,key:string,factors:Factor[],forms:P[],first:boolean){
  let size=0;
  for(const f of factors){
    if(f.p.size>256)return;
    size+=r.print(f.p).length;
    if(size>32768)return;
  }
  let order:string|undefined;
  if(new Set(factors.map(f=>f.degree)).size!==factors.length){
    if(!first)return;
    order=memberOrder(r,forms);
    if(!order)return;
  }
  images.delete(key);
  if(images.size>=8)images.delete(images.keys().next().value!);
  images.set(key,{factors:structuredClone(factors),order});
}

type PlaneFactor={row:P;multiplicity:number};
type Collision=(quotient:P,factorDegree:number)=>boolean;
const previous=new Map<string,P[]>();

// During a drag some, but not all, projected branches may be fixed.
// A previously proved absolute factor is only a divisor candidate.
// Strip its *current* valuation, and factor the remaining image afresh.
// Never reorder tied members: the original order within a degree comes
// from the full absolute factorization and affects Component(C,i).
function residualFactors(r:Ring,p:P,rows:P[],collision:Collision):PlaneFactor[]|'collision'|undefined{
  for(const row of rows){
    let rest=p,multiplicity=0;
    while(!constant(rest)){
      const {q:[next],r:rem}=r.divide(rest,[row]);
      if(rem.size)break;
      // R/H = 0 in the current quotient already rules out this center.
      // Test the first division only, before factoring the residual.
      if(!multiplicity&&collision(next,degree(row)))return 'collision';
      rest=next;
      multiplicity++;
    }
    if(!multiplicity)continue;
    if(constant(rest))return [{row,multiplicity}];
    const part=projectedAbsoluteFactors(r,rest);
    if(!part.complete||part.factors.some(f=>f.coefficients.length!==1))return;
    const factors=[{row,multiplicity},...part.factors];
    if(new Set(factors.map(f=>degree(f.row))).size!==factors.length)return;
    // Each exact division and the residual factorization certify the
    // product, including its scalar. The homogeneous lift checks it in I.
    return factors;
  }
}

function planeFactors(r:Ring,p:P,key:string,collision:Collision):PlaneFactor[]|false|undefined{
  const rows=previous.get(key);
  if(rows&&p.size<=64){
    try{
      const split=r.optional(270000,()=>residualFactors(r,p,rows,collision));
      if(split==='collision')return;
      if(split)return split;
    }catch{/* Retain the full factorization route under the same meter. */}
  }
  const result=projectedAbsoluteFactors(r,p);
  if(!result.complete)return;
  const {factors}=result;
  if(factors.some(f=>f.coefficients.length!==1))return false;
  if(key&&p.size<=64&&factors.length>1&&factors.length<=4&&
    new Set(factors.map(f=>degree(f.row))).size===factors.length){
    const rows=factors.map(f=>f.row).filter(q=>q.size<=32&&r.print(q).length<=4096);
    previous.delete(key);
    if(previous.size>=8)previous.delete(previous.keys().next().value!);
    previous.set(key,rows);
  }
  return factors;
}

// X_i = U_i + (v_i/v_a) U_a for i != a. The center U=e_a maps to
// [v]. Inverse substitution takes the projected equations back to the
// original homogeneous coordinates, including the world plane at infinity.
function shear(r:Ring,axis:number,v:number[],inverse=false){
  const rows=axes.map(i=>{
    const x=r.variable(i);
    if(i===axis||!v[i])return x;
    const c=divide([BigInt(v[i]),1n],[BigInt(v[axis]),1n]);
    return r.sum(x,r.scale(r.variable(axis),inverse?negate(c):c));
  });
  const powers=rows.map(p=>[r.scalar(),p]);
  return (p:P)=>{
    if(v.every((n,i)=>!n||i===axis))return p;
    let out:P=new Map();
    for(const t of p.values()){
      let term=r.scalar(t.value);
      for(const [i,n] of t.powers.entries())if(n){
        const a=powers[i];
        while(a.length<=n)a.push(r.mul(a.at(-1)!,a[1]));
        term=r.mul(term,a[n]);
      }
      out=r.sum(out,term);
    }
    return out;
  };
}

function project(r:Ring,forms:P[],v:number[],total:number,normal:ReturnType<typeof normalForms>){
  const axis=v.findIndex(Boolean);
  if(axis<0)return;
  const rows=forms.map(shear(r,axis,v));
  if(!rows.some(p=>{
    const d=degree(p);
    return [...p.values()].some(t=>t.powers[axis]===d);
  }))return;
  const image=r.resultant(rows[0],rows[1],axis);
  if(!image.size||[...image.values()].some(t=>t.powers[axis]||t.powers.reduce((a,b)=>a+b,0)!==total))return;
  const active=axes.filter(i=>i!==axis);
  const minimum=(i:number)=>Math.min(...[...image.values()].map(t=>t.powers[i]));
  // Prefer a nonzero affine constant without dropping the top degree.
  // If every coordinate divides the resultant, retain its missing power.
  r.spend(1+6*image.size);
  const charts=active.filter(i=>!minimum(i));
  const h=charts.find(i=>[...image.values()].some(t=>t.powers[i]===total))??charts.at(-1)??active[0];
  const plane=active.filter(i=>i!==h);
  const ring=r.fork(plane.map(i=>r.names[i]),'lex'),affine:P=new Map();
  for(const {powers,value} of image.values())ring.append(affine,plane.map(i=>powers[i]),value);
  const factors:Factor[]=[],back=shear(r,axis,v,true);
  const infinity=minimum(h);
  if(infinity)factors.push({p:back(r.variable(h)),degree:1,multiplicity:infinity});
  if(!constant(affine)){
    const lower=degree(rows[0])<degree(rows[1])?rows[0]:rows[1];
    const key=lower.size<=32&&affine.size<=64?JSON.stringify([v,h,total,r.print(lower)]):'';
    const homogenize=(row:P,d:number)=>{
      const p:P=new Map();
      for(const {powers,value} of row.values()){
        const e=[0,0,0,0];
        plane.forEach((i,j)=>e[i]=powers[j]);
        e[h]=d-powers[0]-powers[1];
        r.append(p,e,value);
      }
      return back(p);
    };
    // A nontrivial Galois orbit cannot be reported as one branch.
    // Leave it to the plane and extension-field paths.
    const result=planeFactors(ring,affine,key.length<=4096?key:'',
      (q,d)=>!normal(homogenize(q,total-d)).size);
    if(!result)return result;
    for(const {row,multiplicity} of result){
      const d=degree(row);
      factors.push({p:homogenize(row,d),degree:d,multiplicity});
    }
  }
  if(factors.length>64||factors.reduce((n,f)=>n+f.degree*f.multiplicity,0)!==total)return;
  if(new Set(factors.map(f=>r.print(r.monic(f.p)))).size!==factors.length)return;
  return factors;
}

// Compute only the graded pieces of the colon needed to recover two
// equations. Different powers hit the same normal monomials many times.
// Cache sparse reductions, checking every intermediate coefficient.
function normalForms(r:Ring,basis:P[]){
  const reducers=basis.map(p=>{
    const head=r.leading(p);
    if(head.value[0]!==head.value[1])throw new Error('交线基不是首一基');
    return {powers:head.powers,tail:[...p.values()].filter(t=>t!==head)};
  });
  const cache=new Map<string,Column>();
  let index=0;
  function accumulate(out:Column,column:Column,value:Q){
    r.spend(1+column.size);
    for(const [i,c] of column){
      const previous=out.get(i),term=times(c,value),q=previous?plus(previous,term):term;
      if(oversizedCoefficient(q))throw new Error('投影约化系数超出预算');
      if(q[0])out.set(i,q);else out.delete(i);
      if(out.size>1200)throw new Error('投影约化项数超出预算');
    }
  }
  function normal(h:number[],depth=0):Column{
    const key=h.join(),known=cache.get(key);
    if(known)return known;
    if(depth>512)throw new Error('投影约化深度超出预算');
    r.spend(1+reducers.length);
    const out:Column=new Map();
    const rule=reducers.find(t=>t.powers.every((n,i)=>n<=h[i]));
    if(!rule)out.set(index++,one);
    else for(const term of rule.tail){
      const next=h.map((n,i)=>n-rule.powers[i]+term.powers[i]);
      accumulate(out,normal(next,depth+1),negate(term.value));
    }
    cache.set(key,out);
    return out;
  }
  return (p:P,shift=[0,0,0,0])=>{
    const out:Column=new Map();
    for(const {powers,value} of p.values())accumulate(out,normal(powers.map((n,i)=>n+shift[i])),value);
    return out;
  };
}

function recover(r:Ring,forms:P[],normal:ReturnType<typeof normalForms>,factor:Factor,guard:P):Branch|undefined{
  const {degree:d,multiplicity}=factor;
  if(!normal(guard).size)return;
  if(constant(guard))return {pair:[forms[0],forms[1]],degree:d,multiplicity};
  let first:P|undefined;
  // Minimal independent generators of a complete intersection of degree
  // d have degrees a<=b and ab=d. Ignore multiples of the first generator.
  for(let n=1;n<=d;n++){
    if(first?n*degree(first)>d:n*n>d)return;
    if(d%n||first&&n*degree(first)!==d)continue;
    const reduce=echelon(r),columns:number[][]=[];
    for(let i=0;i<=n;i++)for(let j=0;j<=n-i;j++)for(let k=0;k<=n-i-j;k++){
      const h=[i,j,k,n-i-j-k],relation=reduce(normal(guard,h),true);
      if(!relation){columns.push(h);continue;}
      const p=r.term(h);
      relation.forEach((q,index)=>{if(q[0])r.append(p,columns[index],negate(q));});
      if(!first){first=p;continue;}
      if(!r.divide(p,[first]).r.size)continue;
      if(degree(first)*n!==d)return;
      const pair:[P,P]=[first,p];
      if(pair.some(q=>normal(r.mul(q,guard)).size))return;
      const check=r.basis(pair);
      if([...forms,factor.p].some(q=>r.divide(q,check).r.size))return;
      return {pair,degree:d,multiplicity};
    }
  }
}

// The center is off the complete intersection, so projection is finite.
// For R = product H_i^e_i, require R in I and every T_i = R/H_i nonzero
// modulo I. As I is unmixed, T_i survives at some generic point. There
// H_i is a nonunit with H_i^(e_i-1) != 0. Hence the generic length is at
// least e_i. The image is all of the irreducible H_i, so its source has
// degree at least deg H_i. These lower bounds exhaust Bezout. No other
// branch, multiple cover, or collision can account for a repeated image.
// Both recovered equations annihilate T_i, so contain the branch. They
// generate a height-two ideal containing I of exactly the branch degree.
export function projectedBranches(r:Ring,forms:P[],basis:P[],total:number){
  if(total>64)return;
  const normal=normalForms(r,basis);
  const direction=sparsePoint(r,forms[0]);
  const key=projectionKey(r,basis,forms,direction),hit=key&&images.get(key);
  // Even for a repeated image, check all annihilators and both current
  // source forms. A one-component result must use the current pair.
  function lift(factors:Factor[]){
    try{
      const simple=r.optional(95000,()=>simpleProjection(r,forms,basis,factors,total));
      if(simple==='collision')return;
      if(simple)return simple;
    }catch{/* A bad prime or a large coefficient leaves the exact colon route available. */}
    let product=r.scalar();
    for(const f of factors)for(let i=0;i<f.multiplicity;i++)product=r.mul(product,f.p);
    if(normal(product).size)return;
    const branches:Branch[]=[];
    for(const f of factors){
      const {q:[guard],r:rem}=r.divide(product,[f.p]);
      if(rem.size)break;
      const part=recover(r,forms,normal,f,guard);
      if(!part)break;
      branches.push(part);
    }
    if(branches.length===factors.length)return branches;
  }
  if(key&&hit&&(!hit.order||hit.order===memberOrder(r,forms))){
    images.delete(key);
    images.set(key,hit);
    return lift(hit.factors);
  }
  const directions=[3,0,1,2].map(i=>axes.map(j=>Number(i===j)));
  directions.push(direction,[1,1,0,0],[0,0,1,1],[1,2,3,1],[1,-1,1,2]);
  const seen=new Set<string>();
  for(const v of directions){
    if(seen.has(v.join()))continue;
    seen.add(v.join());
    const factors=project(r,forms,v,total,normal);
    if(factors===false)return;
    if(!factors)continue;
    const branches=lift(factors);
    if(branches){
      if(key)saveImage(r,key,factors,forms,v===directions[0]);
      return branches;
    }
  }
}
