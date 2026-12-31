import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {coefficient,gcd} from './polynomial.ts';

export type LatticeCheck=(values:Float64Array,start:readonly number[],size:readonly number[],step:number,roundoff:number,knots?:readonly number[],rows?:readonly number[])=>void;

// The grid and the edge corrector do not necessarily use identical products.
// At a mathematical grid zero they can disagree on the sign by a rounding
// unit. All incident cells must see the same zero *before* classification,
// so every crossing uses the node's slot instead of separate edge slots.
// This only affects the supplied display field, never the stored equation.
export function surfaceLattice(e:Equation,radius:number,n:number):LatticeCheck|undefined{
  if(e.frame||!Number.isSafeInteger(n)||n<=0||e.degree<3||e.degree>64||e.terms.length>256||
    e.terms.some(t=>t.coefficient.length>256||!/^[-+]?\d+(?:\/[1-9]\d*)?$/.test(t.coefficient)))return;
  let scale:ReturnType<typeof boxRadius>;
  try{scale=boxRadius(radius);}catch{return;}
  const initial=2*radius/n;
  // Share the denominator only within this sampling job. The step may
  // change between adaptive boxes, so retain just the last scaled table.
  type Term={i:number;j:number;k:number;c:bigint};
  let rows:Term[]|null|undefined;
  let cachedRatio=0,terms:Term[]=[];
  function integerCoefficients(){
    let lcm=1n;
    const rational=[];
    for(const {powers:[i,j,k],coefficient:c} of e.terms){
      const [a,b]=coefficient(c);
      lcm=lcm/gcd(lcm,b)*b;
      if(lcm>(1n<<2048n))return null;
      rational.push({i,j,k,a,b});
    }
    return rational.map(({i,j,k,a,b})=>({i,j,k,c:a*(lcm/b)}));
  }
  let budget=65536;
  return (values,start,size,step,roundoff,knots,ys=knots)=>{
    if(!budget||!(roundoff>0&&Number.isFinite(roundoff)))return;
    // The error envelope only shortlists candidates. Never coalesce nearby
    // points or zero a residual on the strength of a floating-point bound.
    const ids:number[]=[];
    for(let j=0;j<values.length;j++){
      if(values[j]!==0&&Math.abs(values[j])<=roundoff){
        ids.push(j);
        if(ids.length*(e.terms.length+3*e.degree)>budget)return;
      }
    }
    if(!ids.length)return;
    // Adaptive sub-boxes halve the step. Doubling the integer grid indices
    // also covers an odd n with a half-integer start. No coordinate is
    // reconstructed by rounding a floating-point position to the lattice.
    const ratio=initial/step;
    if(!Number.isInteger(ratio)||ratio<1||ratio>2**40||2**Math.round(Math.log2(ratio))!==ratio||
      !start.every(x=>Number.isSafeInteger(2*x)))return;
    budget-=ids.length*(e.terms.length+3*e.degree);
    const [num,d]=scale;
    if(ratio!==cachedRatio){
      if(rows===undefined)rows=integerCoefficients();
      if(!rows)return;
      const den=d*BigInt(n)*BigInt(ratio);
      terms=rows.map(({i,j,k,c})=>({i,j,k,c:c*den**BigInt(e.degree-i-j-k)}));
      cachedRatio=ratio;
    }
    const stride=size[0]+1,layer=stride*(size[1]+1);
    const X=[1n],Y=[1n],Z=[1n];
    for(const id of ids){
      const col=id%stride,row=Math.floor(id%layer/stride);
      const x=BigInt(2*(knots?knots[col]:start[0]+col))*num;
      const y=BigInt(2*(ys?ys[row]:start[1]+row))*num;
      const z=BigInt(2*(start[2]+Math.floor(id/layer)))*num;
      for(let k=1;k<=e.degree;k++){
        X[k]=X[k-1]*x;Y[k]=Y[k-1]*y;Z[k]=Z[k-1]*z;
      }
      let f=0n;
      for(const term of terms)f+=term.c*X[term.i]*Y[term.j]*Z[term.k];
      if(f===0n)values[id]=0;
    }
  };
}
