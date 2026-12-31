import {Ring} from './ideal.ts';
import type {Polynomial,Rational as Q} from './polynomial.ts';

export function squareRoot(q:Q){
  if(q[0]<=0n||q.some(n=>n.toString(2).length>512))return;
  const [x,y]=q.map(n=>{
    let a=1n<<BigInt(Math.ceil(n.toString(2).length/2));
    while(true){
      const b=(a+n/a)/2n;
      if(b>=a)return a;
      a=b;
    }
  });
  if(x*x===q[0]&&y*y===q[1])return [x,y] as Q;
}

export type Meter=(ops:number,degree:number)=>void;

// Count monomial products including pseudo-remainders and exact divisions.
// Both spatial resultants and critical fibers use the same callback.
export class ProjectionRing extends Ring{
  meter?:Meter;
  constructor(names:string[],meter?:Meter){super(names);this.meter=meter;}
  // Keep the projection's stricter degree limit and its external meter.
  // A plain Ring fork would silently drop cancellation and work checks.
  override eliminationRing(){return this;}
  private measured(q:Polynomial,products:number){
    if(this.meter){
      let degree=0;
      for(const {powers} of q.values())degree=Math.max(degree,powers.reduce((s,x)=>s+x,0));
      this.meter(products,degree);
    }
    return q;
  }
  override mul(a:Polynomial,b:Polynomial){
    return this.measured(super.mul(a,b),a.size*b.size);
  }
  override scale(p:Polynomial,c:Q){
    const result=super.scale(p,c);
    // The zero-scalar and oversized paths already go through mul.
    return c[0]&&p.size<=1200?this.measured(result,p.size):result;
  }
}
