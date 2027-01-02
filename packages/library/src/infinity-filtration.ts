import {standardBoxes} from './ag-invariants.ts';
import type {Ring} from './ideal.ts';
import {smallSupport} from './local-mixed-trace.ts';
import type {Polynomial as P} from './polynomial.ts';
import {echelon} from './trace-quotient.ts';

// If the ideal is graded in the transverse variable W, the W^j block
// is the slice modulo all leading coefficients through degree j. Long
// intervals of unchanged blocks cost the same as a single copy. Charge
// the unmodified first interval directly at the original slice lengths.
export function transverseFiltration(r:Ring,full:P[],sliceLength:number,support:number,length:number){
  if(r.names.length!==3||support>512||sliceLength<=128)return;
  const levels=new Map<number,P[]>();
  let top=Infinity,mixed=false;
  for(const p of full){
    const k=Math.min(...[...p.values()].map(t=>t.powers[2])),row:P=new Map();
    for(const {powers:[a,b,w],value} of p.values()){
      if(w!==k){
        if(!k)return;
        mixed=true;
      }
      r.append(row,[a,b,w-k],value);
    }
    if(p.size===1&&row.has('0,0,0'))top=Math.min(top,k);
    const list=levels.get(k)??[];
    list.push(row);
    levels.set(k,list);
  }
  if(!Number.isFinite(top)||!levels.has(0))return;
  const steps=[...levels.keys()].filter(k=>k<=top).sort((a,b)=>a-b);
  if(steps.length<3)return;
  // All rows of order zero are W-free, and every other head is divisible
  // by W. Dividing a W-free element of I therefore uses only these rows.
  const slice=[r.variable(2),...levels.get(0)!];
  if(standardBoxes(r,slice).degree!==BigInt(sliceLength))return;
  // One square-free consequence can reveal the other coordinate's
  // eliminant. Length equal to the independently known support cardinality
  // then proves that no nilpotents remain in the auxiliary quotient.
  const compact=smallSupport(r,slice,echelon);
  if(!compact||compact.length!==support)return;
  const reduced=compact.basis;
  const rows:{basis:P[];size:number;weight:number}[]=[];
  let basis=slice,total=steps[1]*sliceLength;
  if(mixed){
    // I=J+W^k B with J extended from the two free axes. Consequently
    // I:W^k=J+B, and the quotient by I is an extension of k copies of
    // the slice by the colon quotient. This works even across W orders.
    const k=steps[1],colon=[...levels.get(0)!];
    for(const [j,list] of levels)if(j>0)for(const p of list){
      const q:P=new Map();
      for(const {powers:[a,b,w],value} of p.values())r.append(q,[a,b,w+j-k],value);
      colon.push(q);
    }
    const basis=r.sparseBasisRing().basis(colon.sort((a,b)=>a.size-b.size)),size=length-total;
    if(size<=0||size>2048||standardBoxes(r,basis).degree!==BigInt(size))return;
    return {base:k,reduced,rows:[{basis,size,weight:1}]};
  }
  for(let i=1;i+1<steps.length;i++){
    const weight=steps[i+1]-steps[i];
    basis=r.sparseBasisRing().basis([...levels.get(steps[i])!,...basis]);
    const {degree,rank}=standardBoxes(r,basis);
    if(rank>0||degree>2048n)return;
    const size=Number(degree);
    if(size)rows.push({basis,size,weight});
    total+=size*weight;
  }
  if(total!==length||!rows.length)return;
  return {base:steps[1],reduced,rows};
}
