import type {IdealSolution} from '@projective3d/contracts';
import {checkGenerators} from './ag-basis.ts';
import {standardBoxes} from './ag-invariants.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {squareFree} from './research-interval.ts';
import {common,decompose,divRem,extensionProduct,negate,one,quotient,zero,type Poly} from './roots.ts';

export function sourceLength(r:Ring,system:P[],degree:number){
  checkGenerators(r,system);
  const q=r.fork(r.names,'grevlex').eliminationRing();
  const boxes=standardBoxes(q,q.basis(system));
  return boxes.rank===0&&boxes.degree===BigInt(degree);
}

// Order variables lexicographically with the separating parameter T
// last. For each standard prefix U, the standard monomials are exactly
// U,...,U*T^(k-1). A leading term V*T^k with V | U ends the block.
// Its relation, multiplied by U/V, has only smaller prefixes outside
// this block. Hence multiplication by T is block triangular with these
// companion polynomials on the diagonal, even on a nonreduced scheme.
function companions(r:Ring,basis:P[],n:number,degree:number){
  const rows=basis.map(p=>{
    const h=r.leading(p).powers,block=Array<Poly[number]>(h[n]+1).fill(zero);
    for(const {powers,value} of p.values())
      if(powers.every((k,i)=>i===n||k===h[i]))block[powers[n]]=value;
    return {h,block};
  });
  const prefixes=[Array<number>(n).fill(0)],seen=new Set([prefixes[0].join()]);
  const blocks=new Map<Poly,number>();
  let count=0;
  for(const u of prefixes){
    r.spend(1+rows.length*n);
    let f:Poly|undefined;
    for(const {h,block} of rows)
      if((!f||block.length<f.length)&&u.every((k,i)=>k>=h[i]))f=block;
    if(!f)return;
    if(f.length===1)continue;
    count+=f.length-1;
    if(count>degree)return;
    blocks.set(f,(blocks.get(f)??0)+1);
    for(let i=0;i<n;i++){
      const v=u.slice();v[i]++;
      if(!seen.has(v.join())){seen.add(v.join());prefixes.push(v);}
    }
  }
  if(count===degree)return blocks;
}

// Accumulate multiplicity by disjoint square-free factors. Avoid ever
// expanding the potentially very large characteristic polynomial.
function spectrum(r:Ring,blocks:Map<Poly,number>,support:number){
  const first=blocks.keys().next().value;
  if(!first)return;
  let parts=new Map([[0,squareFree(first)]]);
  if(parts.get(0)!.length!==support+1)return;
  for(const [block,hits] of blocks){
    const next=new Map<number,Poly>();
    let p=block;
    for(const [weight,f] of parts){
      let b=f,w=weight;
      while(b.length>1){
        r.spend(p.length*b.length);
        const g=common(p,b);
        if(g.length<b.length){
          const value=extensionProduct(next.get(w)??[one],quotient(b,g));
          if(value.some(oversizedCoefficient))return;
          next.set(w,value);
        }
        p=quotient(p,g);
        b=g;
        w+=hits;
      }
    }
    if(p.length>1)return;
    parts=next;
  }
  if(!parts.has(0))return parts;
}

export function sourceLayers(r:Ring,system:P[],v:IdealSolution,map:Poly[],line:Poly,layers:Poly[]){
  const degree=v.degree!,support=v.supportDegree!,claims=v.nonRealIsolation!;
  // Distinct disks and the linear inverse already exhibit this many
  // simple points. Equality with the source length proves completeness.
  if(degree===support&&layers.reduce((s,f)=>s+f.length-1,0)===degree)
    return sourceLength(r,system,degree);
  checkGenerators(r,system);
  const n=r.names.length;
  let name='_T';
  while(r.names.includes(name))name+='_';
  const q=r.fork([...r.names,name],'lex').eliminationRing();
  const prefix=Array<number>(n).fill(0),axis=q.variable(n);
  for(const [i,x] of line.entries())if(x[0])
    q.append(axis,q.names.map((_,j)=>Number(i===j+1)),negate(x));
  const basis=q.basis([axis,...system.map(p=>{
    const row:P=new Map();
    for(const {powers,value} of p.values())q.append(row,[...powers,0],value);
    return row;
  })]);
  const boxes=standardBoxes(q,basis);
  if(boxes.rank!==0||boxes.degree!==BigInt(degree))return false;
  // Every reduced coordinate must be determined by T. This excludes
  // additional points that collapse to the same value of the separator.
  for(const [i,f] of map.entries()){
    let p=q.variable(i);
    for(const [k,x] of f.entries())if(x[0])q.append(p,[...prefix,k],negate(x));
    p=q.divide(p,basis).r;
    for(let k=1;p.size&&k<degree;k*=2)p=q.divide(q.mul(p,p),basis).r;
    if(p.size)return false;
  }
  const blocks=companions(q,basis,n,degree);
  const lengths=blocks&&spectrum(q,blocks,support);
  if(!lengths)return false;
  const counts=new Map<number,number>();
  for(const [i,f] of layers.entries()){
    const p=lengths.get(claims[i].multiplicity);
    if(!p||divRem(p,f).r.length)return false;
  }
  for(const [m,f] of lengths){
    q.spend(f.length*f.length);
    counts.set(m,decompose(f).roots.length);
  }
  for(const {multiplicity:m} of v.roots)counts.set(m,(counts.get(m)??0)-1);
  return [...counts.values()].every(k=>!k);
}
