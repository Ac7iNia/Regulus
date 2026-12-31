import {fraction,times,univariate as q,type Rational as Q} from '@projective3d/library';

// Most mouse sections are square-free. When reduction modulo a prime
// preserves degree, a common factor of f and f' over Q would survive the
// reduction. A failed test only requests the full rational GCD.
function squareFreeModPrime(coefficients:bigint[]){
  const prime=65521n;
  let a=coefficients.map(c=>c%prime);
  if(!a.at(-1))return false;
  let b=a.slice(1).map((c,i)=>c*BigInt(i+1)%prime);
  while(b.length>1){
    while(a.length>=b.length){
      const u=a.at(-1)!,v=b.at(-1)!,shift=a.length-b.length;
      for(let i=0;i<a.length;i++)a[i]=(v*a[i]-(i<shift?0n:u*b[i-shift]))%prime;
      while(a.at(-1)===0n)a.pop();
    }
    [a,b]=[b,a];
  }
  return b.length===1;
}

// For a high-degree coordinate section keep the square-free layer carrying
// the pick. Do not change the carrier equation or infer surface multiplicity
// from a particular section. Other layers must be root-free on the *whole*
// local interval, including when the seed itself is an exact rational root.
export function localSectionLayer(poly:q.Poly,t:Q,interval:q.Interval):q.Poly|undefined{
  if(poly.length>13)return;
  // Bound growth from unrelated denominators before polynomial division.
  let denominator=1n;
  for(const [,d] of poly){
    denominator*=fraction(denominator,d)[1];
    if(denominator>>512n)return;
  }
  const integers=poly.map(([n,d])=>n*(denominator/d));
  if(integers.some(c=>(c<0n?-c:c)>>512n))return;
  // For powers of a decimal linear form, clearing its common denominator
  // can nearly halve the encoding. The multiplier is positive and does
  // not affect any root or its multiplicity.
  if(poly.some(c=>q.encode(c).length>96)){
    if(integers.some(c=>String(c).length>96))return;
    poly=integers.map(n=>[n,1n]);
  }
  let repeated:q.Poly=[q.one],distinct=poly;
  if(!squareFreeModPrime(integers)){
    const derivative=poly.slice(1).map((c,i)=>times(c,[BigInt(i+1),1n]));
    repeated=q.common(poly,derivative);
    distinct=q.quotient(poly,repeated);
  }
  // Distinct possible roots are now simple. Opposite signs are necessary
  // but three (or more) nearby roots still need to be ruled out.
  const [lo,hi]=interval;
  if(q.valueAt(distinct,lo)[0]*q.valueAt(distinct,hi)[0]>=0n)return;
  if(!q.valueAt(distinct,t)[0]){
    const linear=[q.negate(t),q.one];
    return q.rootTest(q.quotient(distinct,linear))(interval)?undefined:linear;
  }
  // At step m, next contains the roots of multiplicity greater than m.
  // Isolate their layer locally rather than enumerating distant roots.
  while(repeated.length>1&&distinct.length>3){
    const next=q.common(distinct,repeated);
    if(next.length<2)break;
    if(next.length<distinct.length){
      const layer=q.quotient(distinct,next);
      if(q.rootTest(layer)(interval))return q.rootTest(next)(interval)?undefined:layer;
    }
    repeated=q.quotient(repeated,next);
    distinct=next;
  }
  return distinct;
}
