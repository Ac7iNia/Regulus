import type {Rational as Q} from './polynomial.ts';
import {negate,one,quotient,zero,type Poly} from './roots.ts';

// Factors of T^d-sign, in order of the exact multiplicative order.
// For sign=-1 the indices are 2h with h|d and d/h odd. Dividing
// T^h+1 by its previously visited factors gives precisely Phi_(2h).
// The final h=d proves that the entire polynomial is accounted for.
export function* unitOrbits(d:number,positive:boolean,charge:(n:number)=>void){
  const known=new Map<number,Poly>();
  for(let h=1;h<=d;h++){
    if(d%h||!positive&&(d/h)%2===0)continue;
    charge(h+1);
    let f=[positive?negate(one):one,...Array<Q>(h-1).fill(zero),one];
    for(const [j,p] of known)if(h%j===0){
      charge((f.length-p.length+1)*p.length);
      f=quotient(f,p);
    }
    known.set(h,f);
    yield f;
  }
}
