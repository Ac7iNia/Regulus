import {mathLimits} from '@projective3d/contracts';
import {coefficient,fraction,plus,times,gcd,type Rational as Q} from './polynomial.ts';

// Ascending coefficients. The zero polynomial is the empty vector.
export type Poly=Q[];
export const zero:Q=[0n,1n],one:Q=[1n,1n];
export const negate=([n,d]:Q):Q=>[-n,d];
export const divide=(a:Q,b:Q)=>fraction(a[0]*b[1],a[1]*b[0]);
export const difference=(a:Q,b:Q)=>plus(a,negate(b));
export const compare=(a:Q,b:Q)=>a[0]*b[1]-b[0]*a[1];
export const encode=([n,d]:Q)=>d===1n?String(n):n+'/'+d;
const absolute=(x:bigint)=>x<0n?-x:x;
export function trim(p:Poly){while(p.length&&!p.at(-1)![0])p.pop();return p;}
export const add=(a:Poly,b:Poly)=>trim(Array.from({length:Math.max(a.length,b.length)},(_,i)=>plus(a[i]??zero,b[i]??zero)));
export const scale=(a:Poly,b:Q)=>trim(a.map(x=>times(x,b)));
export function product(a:Poly,b:Poly){
  if(!a.length||!b.length)return [];
  if(a.length+b.length-2>36)throw new Error('限制多项式次数超过当前上限 36');
  return extensionProduct(a,b);
}
// Two bounded polynomial residues can have a product almost twice as
// long as either input. This bound is independent of geometric degree.
export function extensionProduct(a:Poly,b:Poly){
  if(!a.length||!b.length)return [];
  if(a.length+b.length-2>2*mathLimits.extendedIsolatedDegreeLimit)throw new Error('代数系数乘积超出次数预算');
  const result=Array<Q>(a.length+b.length-1).fill(zero);
  for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)if(a[i][0]&&b[j][0])result[i+j]=plus(result[i+j],times(a[i],b[j]));
  return trim(result);
}
export const valueAt=(a:Poly,t:Q)=>a.reduceRight<Q>((s,c)=>plus(c,times(t,s)),zero);
const derivative=(a:Poly)=>a.slice(1).map((c,i)=>times(c,[BigInt(i+1),1n]));
export function divRem(a:Poly,b:Poly){
  if(!b.length)throw new Error('多项式除零');
  const r=a.slice(),q=Array<Q>(Math.max(0,a.length-b.length+1)).fill(zero);
  while(r.length>=b.length){
    const i=r.length-b.length,d=divide(r.at(-1)!,b.at(-1)!);q[i]=d;
    for(let j=0;j<b.length;j++)r[i+j]=difference(r[i+j],times(d,b[j]));
    trim(r);
  }
  return {q,r};
}
export function quotient(a:Poly,b:Poly){
  const {q,r}=divRem(a,b);if(r.length)throw new Error('多项式整除校验失败');return q;
}
// Remove content without changing any signs in the Sturm sequence.
function primitive(p:Poly){
  if(!p.length)return p;
  const d=p.reduce((a,[,b])=>a/gcd(a,b)*b,1n);
  const integers=p.map(([a,b])=>a*(d/b));
  return primitiveIntegers(integers);
}
// Subresultant coefficients can be much taller than either input.
// Keep input validation separate from temporary integer row growth.
const coefficientBound=1n<<16384n,rowBound=1n<<65536n,productBound=1n<<131072n;
function primitiveIntegers(integers:bigint[],bound=coefficientBound){
  while(integers.at(-1)===0n)integers.pop();
  if(!integers.length)return [];
  const content=integers.reduce(gcd,0n);
  const result:Poly=integers.map(i=>[i/content,1n]);
  if(result.some(([n])=>absolute(n)>=bound))throw new Error('精确系数超出计算预算');
  return result;
}

// Both inputs have integer coefficients. A positive multiplier on each
// elimination preserves the sign of the ordinary remainder even for a
// negative divisor or a degree drop greater than one. Remove common content
// once per row rather than doing a rational gcd for every coefficient.
function primitiveRemainder(a:Poly,b:Poly){
  const r=a.map(([x])=>x),lead=b.at(-1)![0],m=absolute(lead);
  while(r.length>=b.length){
    const shift=r.length-b.length,q=r.pop()!;
    const t=lead<0n?-q:q;
    for(let i=0;i<r.length;i++){
      r[i]=r[i]*m-(i<shift?0n:t*b[i-shift][0]);
      if(absolute(r[i])>=productBound)throw new Error('精确系数超出计算预算');
    }
    while(r.at(-1)===0n)r.pop();
  }
  return primitiveIntegers(r,rowBound);
}
// A unit gcd modulo a prime certifies coprimality over Q when both
// leading coefficients survive. A non-unit gcd is inconclusive.
function coprimeImage(a:Poly,b:Poly){
  const reduce=([n]:Q)=>Number(n%65537n);
  let u=a.map(reduce),v=b.map(reduce);
  if(!u.at(-1)||!v.at(-1))return false;
  while(v.length>1){
    const lead=v.at(-1)!;
    while(u.length>=v.length){
      const shift=u.length-v.length,q=u.pop()!;
      // Absolute intermediate values are at most 2*65536², exactly
      // representable as ordinary integers before taking the residue.
      for(let i=0;i<u.length;i++)u[i]=(u[i]*lead-(i<shift?0:q*v[i-shift]))%65537;
      while(u.at(-1)===0)u.pop();
    }
    [u,v]=[v,u];
  }
  return v.length===1;
}
export function common(a:Poly,b:Poly){
  if(b.length){a=primitive(a);b=primitive(b);}
  if(a.length+b.length>24&&coprimeImage(a,b))return [one];
  while(b.length>1)[a,b]=[b,primitiveRemainder(a,b)];
  if(b.length)return [one];
  return a.length?scale(a,divide(one,a.at(-1)!)):[];
}
function signedRemainders(a:Poly,b:Poly){
  const seq=[a,b];
  while(seq.at(-1)!.length>1){
    const r=primitiveRemainder(seq.at(-2)!,seq.at(-1)!);
    if(!r.length)break;
    seq.push(r.map(negate));
  }
  return seq;
}
function sturm(p:Poly){
  return p.length<=1?[]:signedRemainders(primitive(p),primitive(derivative(p)));
}
// Homogeneous Horner evaluation of primitive integer polynomials.
function sign(p:Poly,[a,b]:Q){
  // At a dyadic endpoint |a/b| <= 2, flooring every Horner step
  // introduces less than 1+2+...+2^(n-1) ulps of total error.
  // Only decide outside that envelope, otherwise use the exact integer.
  if(p.length>=32&&b>=65536n&&!(b&(b-1n))&&absolute(a)<=2n*b){
    const shift=BigInt(b.toString(2).length-1),precision=BigInt(p.length)+80n;
    let value=p.at(-1)![0]<<precision;
    for(let i=p.length-2;i>=0;i--)value=((value*a)>>shift)+(p[i][0]<<precision);
    if(absolute(value)>=1n<<BigInt(p.length-1))return value<0n?-1:1;
  }
  let x=0n,d=1n;
  for(let i=p.length-1;i>=0;i--){x=x*a+p[i][0]*d;d*=b;}
  return x<0n?-1:x>0n?1:0;
}
function variations(seq:Poly[],t:Q){
  let prev=0,v=0;
  for(const p of seq){const s=sign(p,t);if(!s)continue;if(prev&&prev!==s)v++;prev=s;}
  return v;
}
export type Interval=readonly [Q,Q];
export const midpoint=(lo:Q,hi:Q)=>times(plus(lo,hi),[1n,2n]);
export function rootTest(p:Poly){
  const seq=sturm(p);
  return ([lo,hi]:Interval)=>seq.length>0&&(compare(lo,hi)===0n?sign(seq[0],hi)===0:variations(seq,lo)>variations(seq,hi));
}
// Sturm-Tarski: on a single-root bracket the variation difference of
// (f, f' q mod f) is exactly the sign of q, even for a very close zero.
export function selectedSigns(f:Poly,q:Poly){
  const p=primitive(f);
  const r=primitiveRemainder(extensionProduct(derivative(p),primitive(q)),p);
  const seq=r.length?signedRemainders(p,r):[];
  return ([lo,hi]:Interval)=>{
    if(!compare(lo,hi)){
      const a=valueAt(q,lo)[0];
      return a<0n?-1n:a>0n?1n:0n;
    }
    return BigInt(variations(seq,lo)-variations(seq,hi));
  };
}
export function selectedSign(f:Poly,interval:Interval,q:Poly){
  return selectedSigns(f,q)(interval);
}
export const extendedPrefix='extended;';
export const certificateParts=(s:string)=>s.slice(4,-1).replace(/^extended;/,'').split(';');
// For |x| >= 2R, each lower term divided by a_n*x^n is bounded by
// 2^-(n-i), and the finite geometric sum is strictly below one.
function rootRadius(f:Poly){
  const n=f.length-1,leading=absolute(f[n][0]).toString(2).length;
  let exponent=1;
  for(let i=0;i<n;i++)if(f[i][0]){
    const height=absolute(f[i][0]).toString(2).length;
    exponent=Math.max(exponent,1+Math.ceil((height-leading+1)/(n-i)));
  }
  return 1n<<BigInt(exponent);
}
// t -> (a+c*t)/(b+d*t) sends (0,+infinity) bijectively to (a/b,c/d).
// One sign change of (b+d*t)^n f((a+c*t)/(b+d*t)) therefore proves
// exactly one root in the open interval, counted with multiplicity.
// The modular gcd is still needed to exclude repeated roots elsewhere.
function singleVariation(f:Poly,[a,b]:Q,[c,d]:Q){
  const n=f.length-1;
  if(n<24||b<=0n||d<=0n||f.filter(([x])=>x).length<4)return false;
  const bits=(v:bigint)=>absolute(v).toString(2).length;
  // Each transformed term expands into at most 2^n products. Bound
  // the row height and the total bit work before forming any power.
  const width=Math.max(...f.map(([x])=>bits(x)))+n*(1+Math.max(...[a,b,c,d].map(bits)))+9;
  if(width>65536||width*n*n>2**30||!coprimeImage(f,derivative(f)))return false;
  const step=(p:bigint[],u:bigint,v:bigint)=>{
    p.push(p.at(-1)!*v);
    for(let j=p.length-2;j>0;j--)p[j]=p[j]*u+p[j-1]*v;
    p[0]*=u;
  };
  const row=[f[n][0]],power=[1n];
  for(let i=n-1;i>=0;i--){
    step(power,b,d);step(row,a,c);
    if(f[i][0])for(let j=0;j<row.length;j++)row[j]+=f[i][0]*power[j];
  }
  if(!row[0]||!row[n])return false;
  let prev=row[0],changes=0;
  for(const x of row)if(x){
    if((prev<0n)!==(x<0n)&&++changes>1)return false;
    prev=x;
  }
  return changes===1;
}

// Verify just the claimed open interval. Refinement needs only the sign
// of the original polynomial once we have certified one simple root.
export function selectedInterval(p:Poly,lo:Q,hi:Q):Interval{
  if(p.length<2||p.length>mathLimits.extendedIsolatedDegreeLimit+1||compare(lo,hi)>=0n)
    throw new Error('代数根隔离区间或次数无效');
  const oversized=(q:Q,bits:bigint)=>q.some(v=>absolute(v)>=1n<<bits);
  if(oversized(lo,2048n)||oversized(hi,2048n)||p.some(c=>oversized(c,8192n)))
    throw new Error('代数根证书超出位长预算');
  let denominator=1n;
  for(const [,d] of p){
    denominator=denominator/gcd(denominator,d)*d;
    if(denominator>=1n<<8192n)throw new Error('代数根公分母超出位长预算');
  }
  const f=primitive(p);
  if(-lo[0]>lo[1]<<128n||hi[0]>hi[1]<<128n){
    const radius=rootRadius(f);
    if(-lo[0]>radius*lo[1])lo=[-radius,1n];
    if(hi[0]>radius*hi[1])hi=[radius,1n];
  }
  const left=sign(f,lo);
  if(compare(lo,hi)>=0n||!left||!sign(f,hi))
    throw new Error('代数根证书必须无重根且开区间内有一个实根');
  if(!singleVariation(f,lo,hi)){
    const seq=signedRemainders(f,primitive(derivative(p)));
    if(seq.at(-1)?.length!==1||variations(seq,lo)-variations(seq,hi)!==1)
      throw new Error('代数根证书必须无重根且开区间内有一个实根');
  }
  while(compare(difference(hi,lo),[1n,1n<<48n])>0n){
    const mid=midpoint(lo,hi),s=sign(f,mid);
    if(!s)return [mid,mid];
    if(oversized(mid,2048n))break;
    if(s===left)lo=mid;else hi=mid;
  }
  return [lo,hi];
}
export function integerRoot(n:bigint){
  if(!n)return 0n;
  let x=1n<<BigInt(Math.ceil(n.toString(2).length/2));
  for(;;){
    const y=(x+n/x)>>1n;
    if(y>=x)return x;
    x=y;
  }
}

// Enclose the square root before division, so two near-coincident roots
// stay separated. The extra bits protect the small root at large |b|.
export function quadraticIntervals([c,b,a]:bigint[],precision=48n):Interval[]{
  const disc=b*b-4n*a*c;
  if(disc<0n)return [];
  const leading=2n*absolute(a),center=a<0n?b:-b;
  const guard=BigInt(56+absolute(b).toString(2).length-leading.toString(2).length);
  const bits=precision>guard?precision:guard;
  const scaled=disc<<(2n*bits),lo=integerRoot(scaled),hi=lo*lo===scaled?lo:lo+1n;
  const q=(x:bigint)=>fraction((center<<bits)+x,leading<<bits);
  return [[q(-hi),q(-lo)],[q(lo),q(hi)]];
}

function identifyRational(f:Poly,a:Q,b:Q):Interval{
  const mid=midpoint(a,b),lead=absolute(f.at(-1)![0]);
  let x=absolute(mid[0]),y=mid[1],h=0n,k=1n,r=1n,s=0n;
  while(y){
    const q=x/y;[x,y]=[y,x%y];[h,r]=[r,h+q*r];[k,s]=[s,k+q*s];
    if(s>lead)break;
    const candidate:Q=[mid[0]<0n?-r:r,s];
    if(compare(a,candidate)<0n&&compare(candidate,b)<0n&&sign(f,candidate)===0)return [candidate,candidate];
  }
  return [a,b];
}
type IsolationMode='relative'|'rational'|'chart'|'chartRational';
function isolate(p:Poly,mode:IsolationMode='relative'){
  const certifyRationals=mode==='rational'||mode==='chartRational';
  const chart=mode==='chart'||mode==='chartRational';
  const f=primitive(p),n=f.length-1,lead=absolute(f[n][0]);
  // In an interactive sign chart, keep the short absolute-width labels
  // and the original 224-bit reconstruction budget. An exhausted search
  // says nothing about irrationality. General field operations can spend
  // their full budget, including direct quadratic reconstruction.
  if(mode==='chartRational'&&2n*lead*lead>1n<<224n)
    throw new Error('判号表有理根恢复超出预算');
  if(!chart&&n===2&&f.some(([c])=>absolute(c)>=1n<<128n)){
    const intervals=quadraticIntervals(f.map(([c])=>c));
    // Ordinary sections preserve the dyadic presentation of large
    // rational roots. Only rationalRoots requests exhaustive recovery.
    if(certifyRationals||intervals.every(i=>compare(...i)!==0n))return intervals;
  }
  const seq=signedRemainders(f,primitive(derivative(f)));
  const radius=rootRadius(f),roots:Interval[]=[];
  // A rational root has denominator <= lead. At this width Legendre's
  // criterion makes that root a convergent of the interval midpoint.
  const precision=certifyRationals?2n*lead*lead:1n<<44n;
  type Cell={l:bigint;h:bigint;d:bigint;vl:number;vh:number;guard:number};
  const stack:Cell[]=[{l:-radius,h:radius,d:1n,vl:variations(seq,[-radius,1n]),vh:variations(seq,[radius,1n]),guard:0}];
  let work=64_000_000;
  const rowCost=seq.reduce((s,p)=>s+p.length,0),maxDenominator=1n<<32768n;
  while(stack.length){
    const {l,h,d,vl,vh,guard}=stack.pop()!;
    if(vl===vh)continue;
    // Keep a common denominator. Bisect integers until a fractional
    // endpoint is needed, then double the denominator on each split.
    const scale=d===1n&&((l+h)&1n)===0n?1n:2n;
    const a=l*scale,b=h*scale,w=d*scale,t=(a+b)/2n;
    const single=vl-vh===1;
    work-=single?f.length:rowCost;
    if(work<0||w>=maxDenominator)throw new Error('实根隔离未在预算内完成');
    let vm:number;
    if(single){
      const right=sign(f,[h,d]);
      if(!right){const z=fraction(h,d);roots.push([z,z]);continue;}
      // A short absolute interval may still be a poor enclosure of a
      // tiny root. Also refine a few bits past the last cluster split.
      const relative=chart||certifyRationals||((h-l)<<54n)<=absolute(l);
      if(!guard&&relative&&(h-l)*precision<=d&&sign(f,[l,d])!==0){
        roots.push(identifyRational(f,fraction(l,d),fraction(h,d)));
        continue;
      }
      // A unique simple root separates opposite signs. The left
      // endpoint can itself be a root excluded by the Sturm count.
      vm=sign(f,[t,w])===-right?vl:vh;
    }else vm=variations(seq,[t,w]);
    const next=single?Math.max(0,guard-1):4;
    if(vm!==vh)stack.push({l:t,h:b,d:w,vl:vm,vh,guard:next});
    if(vl!==vm)stack.push({l:a,h:t,d:w,vl,vh:vm,guard:next});
  }
  return roots;
}
// Distinct rational roots only. A budget failure is never a test of irrationality.
export function rationalRoots(p:Poly):Q[]{
  if(!p.length)throw new Error('限制多项式恒为零');
  if(p.length===1)return [];
  if(p.length===2)return [divide(negate(p[0]),p[1])];
  if(!p[0][0])return [zero,...rationalRoots(p.slice(p.findIndex(q=>q[0]!==0n)))];
  const reduced=quotient(p,common(p,derivative(p)));
  if(reduced.length===2)return rationalRoots(reduced);
  return isolate(reduced,'rational').flatMap(([a,b])=>compare(a,b)===0n?[a]:[]);
}
// The union of the cuts in a sign chart is already square-free. Avoid
// computing its square-free layers twice, including for repeated rows.
export function signChartCuts(squareFree:Poly){
  const intervals=squareFree.length>1?isolate(squareFree,'chart'):[];
  const rationals=()=>squareFree.length<=2?rationalRoots(squareFree):
    isolate(squareFree,'chartRational').flatMap(([a,b])=>compare(a,b)===0n?[a]:[]);
  return {intervals,rationals};
}
// A full set of disjoint sign changes already proves existence,
// uniqueness and simplicity by the degree bound. Floating proposals are
// never endpoints: certify both dyadic endpoints on the primitive input.
// A single bad probe discards the entire proposal, including earlier roots.
export function certifiedSimpleIntervals(p:Poly,hints:readonly number[]):Interval[]|undefined{
  const n=p.length-1;
  if(n<1||n>mathLimits.extendedIsolatedDegreeLimit||hints.length!==n||!p[n][0])return;
  const size=Math.max(1,...hints.map(Math.abs));
  const bits=50-Math.ceil(Math.log2(size));
  if(!Number.isFinite(bits)||bits<0)return;
  const d=1n<<BigInt(bits),s=2**bits,points:Interval[]=[];
  const f=primitive(p);
  let previous:bigint|undefined;
  for(const x of hints){
    const mid=BigInt(Math.round(x*s)),lo=mid-2n,hi=mid+2n;
    if(previous!==undefined&&previous>=lo)return;
    const a:Q=[lo,d],b:Q=[hi,d];
    if(sign(f,a)*sign(f,b)!==-1)return;
    points.push(identifyRational(f,fraction(lo,d),fraction(hi,d)));
    previous=hi;
  }
  return points;
}

export function decompose(p:Poly){
  if(p.length<2)return {roots:[],factors:[]};
  let repeated=common(p,derivative(p)),distinct=quotient(p,repeated);
  const intervals=isolate(distinct),support=distinct.length;
  const factors:{coefficients:string[];multiplicity:number;nonReal:number}[]=[];
  const multiplicities=new Map<Interval,number>();
  for(let m=1;distinct.length>1;m++){
    const next=common(distinct,repeated),factor=quotient(distinct,next);
    if(factor.length>1){
      // If this factor is the entire square-free support, a second
      // Sturm membership check of every isolated interval is redundant.
      const real=factor.length===support?intervals:intervals.filter(rootTest(factor));
      for(const interval of real)multiplicities.set(interval,m);
      factors.push({coefficients:factor.map(encode),multiplicity:m,nonReal:factor.length-1-real.length});
    }
    distinct=next;repeated=quotient(repeated,next);
  }
  return {factors,roots:intervals.map(interval=>({interval,multiplicity:multiplicities.get(interval)!}))};
}

// Encode a coordinate map in Q[α] at one isolated root. Only the square-free
// layer containing that root is needed. Keep the multiplicity on the root.
export function isolatedCoordinates(factors:ReturnType<typeof decompose>['factors'],map:Poly[]){
  const layers=new Map(factors.map(f=>{
    const p=f.coefficients.map(coefficient);
    const monic=scale(p,divide(one,p.at(-1)!));
    const coordinates=map.map(q=>divRem(q,monic).r.map(encode));
    const prefix=monic.length>37?extendedPrefix:'';
    return [f.multiplicity,monic.length>mathLimits.extendedIsolatedDegreeLimit+1?undefined:
      {polynomial:prefix+monic.map(encode).join(','),coordinates}] as const;
  }));
  return (multiplicity:number,lo:string,hi:string)=>{
    const layer=layers.get(multiplicity);
    if(!layer||lo===hi)return undefined;
    const values=layer.coordinates.map(q=>q.length<=1?q[0]??'0':
      'alg('+layer.polynomial+';'+lo+';'+hi+';'+q.join(',')+')');
    return values.every(x=>x.length<=mathLimits.scalar)?values:undefined;
  };
}
