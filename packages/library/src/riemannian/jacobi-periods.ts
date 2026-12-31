import {compare,encode} from '../roots.ts';
import {fraction,type Rational as Q} from '../polynomial.ts';

// Machin's identity. Each integer division truncates by less than one
// unit. The omitted alternating tail is bounded by its first term.
const scale=1n<<256n;
function atan(n:bigint){
  let sum=0n,p=n;
  for(let k=0n;;k++){
    const a=scale/(p*(2n*k+1n));
    if(!a)return {sum,error:k+1n};
    sum+=k%2n?-a:a;
    p*=n*n;
  }
}
const a=atan(5n),b=atan(239n),pi=16n*a.sum-4n*b.sum,error=16n*a.error+4n*b.error;
function root(n:bigint){
  if(n===0n)return 0n;
  let x=1n<<BigInt(Math.ceil(n.toString(2).length/2));
  for(;;){
    const next=(x+n/x)/2n;
    if(x<=next)return x;
    x=next;
  }
}
const approx=([n,d]:Q)=>Number(n)/Number(d);

export type SeparateTimes={distinctCount:2;rationalIntervals:{left:string;right:string}[]};

// This bracket already has certified total count two. Independently
// locate one zero of each sine mode, even if the DD times coincide.
export function periodWitness(slow:Q,fast:Q,left:Q,right:Q):'commensurate'|SeparateTimes|undefined{
  function locate(q:Q){
    // A rounded index only proposes a candidate. Accept it solely by
    // exact comparisons against both endpoints of the proved bracket.
    const k=Math.round(.5*(approx(left)+approx(right))*Math.sqrt(approx(q))/Math.PI);
    if(!Number.isSafeInteger(k)||k<1)return;
    const m=BigInt(k)**2n*q[1],at=(p:bigint)=>root(m*p*p/q[0]);
    const lo=fraction(at(pi-error),scale),hi=fraction(at(pi+error)+1n,scale);
    if(compare(left,lo)<0n&&compare(hi,right)<0n)return {lo,hi,square:fraction(m,q[0])};
  }
  const x=locate(slow),y=locate(fast);
  if(!x||!y)return;
  const order=compare(x.square,y.square);
  if(!order)return 'commensurate';
  const pair=order<0n?[x,y]:[y,x];
  if(compare(pair[0].hi,pair[1].lo)<0n)return {distinctCount:2,
    rationalIntervals:pair.map(t=>({left:encode(t.lo),right:encode(t.hi)}))};
}
