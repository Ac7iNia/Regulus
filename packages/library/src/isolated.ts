import type {Equation,DisplayVector3} from '@projective3d/contracts';
import {coefficient,plus,times,fraction,numeric,type Rational as Q} from './polynomial.ts';
import {zero,divide,negate,encode} from './roots.ts';

// Certify a separated sum of even powers translated to a common zero.
// A nonzero constant, mixed term or an unbounded direction declines the
// certificate. This says nothing about the complex projective dimension.
export function isolatedReal(e:Equation):DisplayVector3|undefined{
  const axes=Array.from({length:3},()=>Array<Q>(e.degree+1).fill(zero));
  let constant=zero;
  for(const term of e.terms){
    const powers=term.powers.slice(0,3),axis=powers.findIndex(Boolean);
    if(axis<0)constant=plus(constant,coefficient(term.coefficient));
    else if(powers.filter(Boolean).length>1)return;
    else axes[axis][powers[axis]]=coefficient(term.coefficient);
  }
  const center:number[]=[];
  let sign:boolean|undefined;
  for(const row of axes){
    const n=row.findLastIndex(q=>q[0]!==0n);
    if(n<2||n%2)return;
    const x=divide(negate(row[n-1]),times(fraction(BigInt(n)),row[n]));
    // Taylor coefficients by shifted Horner evaluation.
    let p:Q[]=[];
    for(let i=n;i>=0;i--){
      const prev=p;
      p=Array.from({length:prev.length+1},(_,j)=>plus(j?prev[j-1]:row[i],times(x,prev[j]??zero)));
    }
    constant=plus(constant,p[0]);
    for(let i=1;i<p.length;i++)if(p[i][0]){
      sign??=p[i][0]>0n;
      if(i%2||(p[i][0]>0n)!==sign)return;
    }
    center.push(numeric(encode(x)));
  }
  if(!constant[0])return center as [number,number,number];
}
