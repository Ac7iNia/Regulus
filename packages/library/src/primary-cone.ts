import {constant,type Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {zero} from './roots.ts';

const degree=(h:number[])=>h.reduce((a,b)=>a+b,0);

export function graphPriority(r:Ring,source:P[]){
  const variables=new Set<number>();
  let high=false,linear=false;
  for(const p of source)if(p.size){
    const d=degree(r.leading(p).powers);
    if(d===1){linear=true;continue;}
    if(d>64)high=true;
    for(const {powers} of p.values())powers.forEach((k,i)=>{if(k)variables.add(i);});
  }
  if(!high||!linear||variables.size===r.names.length)return;
  return r.names.map((_,i)=>i).sort((a,b)=>Number(variables.has(a))-Number(variables.has(b)));
}

// Caller proves the affine quotient is nonempty and finite. A homogeneous
// system has no solution except the origin, since any other solution
// generates an infinite orbit. The same holds after translating affine
// rows, provided the translation fixes every nonlinear monomial.
export function coneCentre(r:Ring,basis:P[],source?:P[]){
  if(basis.every(p=>{
    const d=degree(r.leading(p).powers);
    return [...p.values()].every(t=>degree(t.powers)===d);
  }))return r.names.map(()=>zero);
  if(!source)return;
  const fixed=new Set<number>(),linear:P[]=[];
  for(const p of source){
    if(!p.size)continue;
    const d=degree(r.leading(p).powers);
    if(d<=1){linear.push(p);continue;}
    r.spend(1+p.size*r.names.length);
    for(const {powers} of p.values()){
      if(degree(powers)!==d)return;
      powers.forEach((k,i)=>{if(k)fixed.add(i);});
    }
  }
  if(!linear.length||!fixed.size)return;
  // Setting the coordinates of nonlinear forms to zero leaves a linear
  // system. It must have a unique solution or no translation is certified.
  const b=r.basis([...linear,...[...fixed].map(i=>r.variable(i))]);
  if(b.length!==r.names.length||b.some(constant))return;
  const key=r.names.map(()=>0).join();
  return r.names.map((_,i)=>r.divide(r.variable(i),b).r.get(key)?.value??zero);
}
