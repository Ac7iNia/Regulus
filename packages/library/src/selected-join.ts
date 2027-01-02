import {mathLimits} from '@projective3d/contracts';
import {fraction,gcd,plus,times,type Rational as Q} from './polynomial.ts';
import {add,common,compare,difference,divide,divRem,encode,extensionProduct,negate,one,scale,selectedInterval,trim,valueAt,zero,type Interval,type Poly} from './roots.ts';
import {interpolationQuotient,residueProduct} from './selected-quotient.ts';
import {encodeSelected} from './selected-content.ts';
import {rationalImage} from './selected-relation.ts';
import {incompatibleImage,relationRow} from './selected-dense-image.ts';
import {localPair} from './selected-local-image.ts';
import {boundedSign,powerBounds} from './selected-field.ts';
import {separationCandidates,stride,validateRoots,type Axis,type ExtendedRoot,type Separation} from './selected-separation.ts';
import {diagonalSign,ratioPair,ratioProjection} from './selected-ratio.ts';
import {intersectionMethods} from './selected-intersection.ts';
import {fibrePair} from './selected-fibres.ts';
import {componentProjection,selectedComponent,selectedRatioComponent} from './selected-component.ts';
import {shiftedProducts} from './selected-shifted-product.ts';
import {radicalSums} from './selected-radical-sum.ts';
import {signAtRoot} from './research-finite.ts';

type Generator={f:Poly;interval:Interval};
const integer=(n:number):Q=>[BigInt(n),1n];
const limit=mathLimits.extendedJoinedDegreeLimit;
const small=(f:Poly,bits:bigint)=>{
  const bound=1n<<bits;
  return f.every(([x,d])=>x<bound&&x> -bound&&d<bound);
};
function monomial(n:number,c:Q){
  const f=Array<Q>(n+1).fill(zero);
  f[n]=c;
  return f;
}

const magnitude=([x,d]:Q):Q=>[x<0n?-x:x,d];
const binomial=({f}:Generator)=>f.length>=3&&f[0][0]&&!f.slice(1,-1).some(q=>q[0]);
const pow=([x,d]:Q,k:number):Q=>[x**BigInt(k),d**BigInt(k)];
function exactRoot(x:bigint,n:number){
  if(x===1n)return x;
  let a=0n,b=1n<<BigInt(Math.ceil(x.toString(2).length/n));
  while(b-a>1n){
    const m=(a+b)>>1n,t=m**BigInt(n);
    if(t===x)return m;
    if(t<x)a=m;else b=m;
  }
}

// For coprime r,s use the product T=|xy|. If i=s*j=1 mod r,
// (T^i/|x|)^r = (T^(rs))^j/|x^r|. This also recovers the input from
// a saved element with no knowledge of the other operand.
function powerImage(main:Generator,child:Generator){
  const n=main.f.length-1,r=child.f.length-1,s=n/r;
  if(!binomial(main)||!binomial(child)||n<=r||n%r||!small([main.f[0],child.f[0]],768n))return;
  for(let j=1;j<r;j++)if(j*s%r===1){
    const [a,b]=divide(pow(magnitude(main.f[0]),j),magnitude(child.f[0]));
    const c=exactRoot(a,r),d=exactRoot(b,r);
    if(!c||!d)return;
    for(const scale of [d,-d]){
      const image=monomial(s*j,fraction(scale,c));
      if(verifies(main,image,child))return image;
    }
  }
}
// A common positive lcm-th root accounts for all signs and shared powers.
function powerPair(a:Generator,b:Generator){
  const r=a.f.length-1,s=b.f.length-1;
  const n=r*s/Number(gcd(BigInt(r),BigInt(s)));
  if(!binomial(a)||!binomial(b)||n>Math.max(r,s,limit))return;
  const x=magnitude(a.f[0]),y=magnitude(b.f[0]),same=!compare(x,y);
  if(!same&&(r*s!==n||!small([x,y],256n)))return;
  const c=same?x:times(pow(x,s),pow(y,r));
  if(!small([c],768n))return;
  const f=monomial(n,one);
  f[0]=negate(c);
  const interval=selectedInterval(f,zero,plus(c,one));
  if(!same){
    const left=powerImage({f,interval},a),right=powerImage({f,interval},b);
    if(left&&right)return {f,interval,maps:[left,right]};
    return;
  }
  const maps=[a,b].map(g=>monomial(n/(g.f.length-1),signAtRoot(g.f,g.interval,[zero,one])<0n?negate(one):one));
  return {f,interval,maps};
}

// Newton sums of all roots, followed by the inverse Newton recurrence.
export function sums(f:Poly,n:number){
  const m=f.length-1,s=[integer(m)];
  for(let k=1;k<=n;k++){
    let v=zero;
    for(let j=1;j<=Math.min(k,m);j++)if(f[m-j][0])v=difference(v,times(f[m-j],k===j?integer(j):s[k-j]));
    s.push(v);
  }
  return s;
}
export function fromSums(s:Poly){
  const n=s.length-1,f=monomial(n,one);
  for(let k=1;k<=n;k++){
    let v=zero;
    for(let j=1;j<=k;j++)if(s[j][0])v=difference(v,times(s[j],f[n-k+j]));
    f[n-k]=times(v,fraction(1n,BigInt(k)));
  }
  return f;
}
function moment(x:Poly,y:Poly,k:number,shift=0){
  let value=zero,choose=1n;
  for(let j=0;j<=k;j++){
    if(x[j+shift][0]&&y[k-j][0])value=plus(value,times([choose,1n],times(x[j+shift],y[k-j])));
    choose=choose*BigInt(k-j)/BigInt(j+1);
  }
  return value;
}

// A primitive-element map may have a very large condition number. Try
// progressively tighter outward enclosures before a signed gcd query.
export function extendedSign(f:Poly,interval:Interval,p:Poly){
  for(const bits of [128n,256n,512n,1024n]){
    const s=boundedSign(p,powerBounds(f,interval,bits));
    if(s)return s;
  }
  return signAtRoot(f,interval,p);
}

// Only a private cache of dyadic powers, never of acceptance decisions.
// A changed modulus or bracket forces recomputation on both projections.
const brackets=new Map<string,ReturnType<typeof powerBounds>>();
function verifiedBounds(f:Poly,interval:Interval,bits:bigint){
  const key=f.map(encode).join()+';'+interval.map(encode).join()+';'+bits;
  const stored=brackets.get(key);
  if(stored)return stored;
  const values=powerBounds(f,interval,bits);
  if(key.length<32768){
    if(brackets.size>=8)brackets.delete(brackets.keys().next().value!);
    brackets.set(key,values);
  }
  return values;
}
function verifies({f,interval}:Generator,map:Poly,g:Generator){
  // A wrong sparse proposal can have a large exponent in a dense
  // chart. As in the kernel, disjoint enclosures reject it cheaply.
  if(f.length>65&&map.length<=f.length&&map.filter(([x])=>x).length<=8){
    const bounds=verifiedBounds(f,interval,128n);
    const [lo,hi]=g.interval;
    if((boundedSign(add(map,[negate(lo)]),bounds)??0n)<0n||
      (boundedSign(add(map,[negate(hi)]),bounds)??0n)>0n)return false;
  }
  let p:Poly=[];
  for(let i=g.f.length-1;i>=0;i--){
    // Horner's constant term is the only coefficient that changes here.
    p=residueProduct(f,p,map);
    if(g.f[i][0]){
      p[0]=plus(p[0]??zero,g.f[i]);
      trim(p);
    }
  }
  if(p.length)return false;
  const [lo,hi]=g.interval;
  const l=add(map,[negate(lo)]),h=add(map,[negate(hi)]);
  if(!compare(lo,hi))return !extendedSign(f,interval,l);
  for(const bits of [128n,256n,512n,1024n]){
    const bounds=verifiedBounds(f,interval,bits);
    const x=boundedSign(l,bounds),y=boundedSign(h,bounds);
    if(x&&y)return x>0n&&y<0n;
  }
  return signAtRoot(f,interval,l)>0n&&signAtRoot(f,interval,h)<0n;
}

// Search d*y = c + a*x^i + b*x^j by matching fractional parts. The
// dyadic grid only proposes maps. No bucket hit constitutes evidence of
// equality, even when all 48 bits agree.
function sparseImage(main:Generator,child:Generator){
  const n=main.f.length-1,m=child.f.length-1;
  if(m<2||n%m||!small(main.f,256n)||!small(child.f,256n))return;
  // verifies() requires a zero remainder over the whole source polynomial.
  if(n===m&&incompatibleImage(main.f,child.f))return;
  const unit=1n<<48n,mask=(1n<<24n)-1n;
  const sample=({interval:[[x,d]]}:Generator)=>x*unit/d;
  const x=sample(main),y=sample(child);
  const terms=[{v:0n,i:0,c:0n}];
  for(let i=1,t=x;i<n&&t>-(1n<<62n)&&t<1n<<62n;i++,t=t*x/unit){
    for(let c=-8n;c<=8n;c++)if(c)terms.push({v:t*c,i,c});
  }
  const bins=new Map<bigint,typeof terms>();
  let attempts=0;
  for(const {v,i,c} of terms){
    if(i)for(let d=1n;d<=8n;d++){
      const target=y*d-v;
      for(let k=-1n;k<=1n;k++)for(const u of bins.get(((target>>24n)+k)&mask)??[]){
        if(u.i===i)continue;
        if(++attempts>12)return;
        const p=Array<Q>(i+1).fill(zero);
        p[0]=fraction((target-u.v+unit/2n)>>48n,d);
        if(u.i)p[u.i]=fraction(u.c,d);
        p[i]=fraction(c,d);
        if(verifies(main,p,child))return p;
      }
    }
    const key=(v>>24n)&mask,b=bins.get(key)??[];
    if(b.length<8)b.push({v,i,c});
    bins.set(key,b);
  }
}

const weighted=(values:Poly,w:number)=>values.map((v,i)=>times(v,[BigInt(w)**BigInt(i),1n]));
function interpolator(f:Poly){
  // For F(T)=H(U), U=T^d, P/F'=T P/(d U H'). Group P by powers
  // modulo d. A single degree n/d inverse serves every residue class.
  const n=f.length-1,step=stride(f),h=step===1?f:f.filter((_,i)=>i%step===0);
  const b=step===1?f.slice(1).map((q,i)=>times(q,integer(i+1))):h.map((q,i)=>times(q,integer(i*step)));
  const inv=interpolationQuotient(h,[one],b);
  return (moments:Poly)=>{
    const p=Array<Q>(n).fill(zero);
    for(let k=0;k<n;k++){
      const m=moments[k];
      if(m[0])for(let j=k+1;j<=n;j++)if(f[j][0])p[j-1-k]=plus(p[j-1-k],times(f[j],m));
    }
    if(step===1)return residueProduct(f,trim(p),inv);
    const image=Array<Q>(n).fill(zero);
    for(let j=0;j<step;j++){
      const a:Poly=[];
      for(let i=j;i<n;i+=step)a.push(p[i]);
      if(!trim(a).length)continue;
      const shift=(j+1)%step;
      const v=shift?a:divRem([zero,...a],h).r;
      residueProduct(h,v,inv).forEach((q,i)=>image[i*step+shift]=q);
    }
    return trim(image);
  };
}
const interpolate=({f}:Generator,moments:Poly)=>interpolator(f)(moments);

// For F=X^d+aX+b, the product v=xy gives v^d=a²v+ab(x+y)+b².
// Distinct unordered pairs have distinct products when ab!=0. Computing
// the k-th trace as (P_k²-P_2k)/2 keeps the coordinate maps sparse even
// when interpolating the opposite projection would exceed a scalar.
export function pairProductProjection(f:Poly,source=f){
  const d=source.length-1,m=f.length-1,n=m*(m-1)/2,[b,a]=source;
  const height=BigInt(Math.floor(2048/(n+1)));
  // Removing rational real roots can make f dense. Only its remaining
  // roots enter the pair count and Newton sums. The sparse identity
  // for x+y still holds because both x and y are roots of source.
  // A trinomial of this form has at most three distinct real roots.
  if(d<10||2*n>mathLimits.extendedMixedTowerDegreeLimit||d<m||d>m+3||
    compare(f[m],one)||compare(source[d],one)||!a[0]||!b[0]||source.slice(2,-1).some(q=>q[0])||
    !small(f,height)||source!==f&&(!small(source,height)||divRem(source,f).r.length))return;
  const powers=sums(f,2*n);
  const p=fromSums(Array.from({length:n+1},(_,k)=>
    times(difference(times(powers[k],powers[k]),powers[2*k]),[1n,2n])));
  if(!small(p,BigInt(Math.min(768,Math.floor(8192*stride(p)/n)))))return;
  const sum=monomial(d,divide(one,times(a,b)));
  sum[0]=negate(divide(b,a));
  sum[1]=negate(divide(a,b));
  return {f:p,coords:[[zero,one],sum],byProduct:true};
}

// On the unordered pairs of distinct roots, use s=x+y first, as in
// the quotient solver. The kth trace with weight (xy)^j is half the
// ordered trace after removing the diagonal, where s=2x. If s does
// does not separate all pairs, return null only for a proven collision.
// An inconclusive budget guard must not change the separator order.
export function pairSumProjection(f:Poly){
  const d=f.length-1,n=d*(d-1)/2;
  if(n<2||2*n>mathLimits.extendedMixedTowerDegreeLimit||compare(f[d],one)||
    !small(f,BigInt(Math.min(64,Math.floor(4096/(n+1))))))return;
  if(stride(f)%2===0)return null;
  let denominator=1n;
  for(const [,b] of f)denominator=denominator/gcd(denominator,b)*b;
  if(denominator>=1n<<BigInt(Math.floor(4096/(n+1))))return;
  const powers=sums(f,n+1),shifted=powers.slice(1);
  function trace(k:number,product:boolean){
    const values=product?shifted:powers;
    const diagonal=times([1n<<BigInt(k),1n],powers[k+(product?2:0)]);
    return times(difference(moment(values,values,k),diagonal),[1n,2n]);
  }
  const p=fromSums(Array.from({length:n+1},(_,k)=>trace(k,false)));
  if(!small(p,BigInt(Math.min(768,Math.floor(8192*stride(p)/n)))))return;
  const derivative=p.slice(1).map((q,k)=>times(q,integer(k+1)));
  if(common(p,derivative).length!==1)return null;
  const v=interpolator(p)(Array.from({length:n},(_,k)=>trace(k,true)));
  if(!small(v,4095n))return;
  return {f:p,coords:[v,[zero,one]]};
}

// On unordered pairs w=xy, the mixed trace of (x+y)w^j is
// P_(j+1) P_j - P_(2j+1). A repeated product is the only reason
// to try a different chart; preserve that distinction for the caller.
export function pairProductTraces(f:Poly){
  const d=f.length-1,n=d*(d-1)/2;
  if(n<2||2*n>mathLimits.extendedMixedTowerDegreeLimit||compare(f[d],one)||
    !small(f,BigInt(Math.min(64,Math.floor(2048/(n+1))))))return;
  let denominator=1n;
  for(const [,b] of f)denominator=denominator/gcd(denominator,b)*b;
  if(denominator>=1n<<BigInt(Math.floor(2048/(n+1))))return;
  const powers=sums(f,2*n);
  const p=fromSums(Array.from({length:n+1},(_,k)=>
    times(difference(times(powers[k],powers[k]),powers[2*k]),[1n,2n])));
  if(!small(p,BigInt(Math.min(768,Math.floor(8192*stride(p)/n)))))return;
  if(common(p,p.slice(1).map((q,i)=>times(q,integer(i+1)))).length!==1)return null;
  const sum=interpolator(p)(Array.from({length:n},(_,k)=>
    difference(times(powers[k],powers[k+1]),powers[2*k+1])));
  if(small(sum,4095n))return {f:p,coords:[[zero,one],sum]};
}

// The k-th Newton sum of all products is the product of the two k-th
// Newton sums. For addition, use the binomial convolution instead.
function witness(a:Generator,b:Generator,{x,y,kind}:Separation){
  const n=(a.f.length-1)*(b.f.length-1);
  const u=sums(x.f,n),v=sums(y.f,n);
  const trace=(k:number,shift=0)=>kind==='product'?times(u[k+shift],v[k]):moment(u,v,k,shift);
  const f=fromSums(u.map((_,i)=>trace(i)));
  if(!small(f,BigInt(Math.min(768,Math.floor(8192*stride(f)/n)))))
    throw new Error('合域插值超出位长预算');
  const op=kind==='product'?times:plus;
  const bounds=x.interval.flatMap(t=>y.interval.map(s=>op(t,s))).sort((u,v)=>Number(compare(u,v)));
  const bracket=selectedInterval(f,bounds[0],bounds[3]);
  const interval:Interval=compare(...bracket)?bracket:[bounds[0],bounds[3]];
  const project=interpolator(f);
  const first=project(v.slice(0,n).map((_,i)=>trace(i,1)));
  const second=kind==='product'?project(u.slice(0,n).map((q,i)=>times(v[i+1],q))):
    add([zero,one],first.map(negate));
  const primitive=kind==='product'?residueProduct(f,first,second):add(first,second);
  const restore=(p:Poly,t:Axis)=>scale(add(p,[negate(t.offset)]),divide(one,t.scale));
  const left=restore(first,x),right=restore(second,y);
  if(primitive.length!==2||primitive[0][0]||compare(primitive[1],one)||!small(left,2048n)||!small(right,2048n)||
    !verifies({f,interval},left,a)||!verifies({f,interval},right,b))
    throw new Error('无法分离或认证所选嵌入');
  return encodeWitness(f,interval,left,right);
}
function encodeWitness(f:Poly,interval:Interval,left:Poly,right:Poly){
  const prefix='alg(extended;'+f.map(encode).join()+';'+interval.map(encode).join(';')+';';
  const code=(p:Poly)=>{
    const s=encodeSelected(prefix,p,true);
    if(s.length>mathLimits.scalar)throw new Error('合域证书长度超出预算');
    return s;
  };
  return {generator:code([zero,one]),left:code(left),right:code(right)};
}

export function joinProductWitness(a:ExtendedRoot,b:ExtendedRoot){
  validateRoots(a,b,limit);
  const axis=(g:Generator):Axis=>{
    if(g.f.some(q=>q[1]!==1n))throw new Error('乘积合域需要整系数扩展嵌入');
    return {f:g.f,interval:selectedInterval(g.f,...g.interval),scale:one,offset:zero};
  };
  return witness(a,b,{kind:'product',x:axis(a),y:axis(b)});
}

// Each candidate is verified in the original coordinates before encoding
// it. The relation explains the primitive element; it grants no authority
// to the reader, which still validates ordinary extended certificates.
export function joinSelectedWitness(a:ExtendedRoot,b:ExtendedRoot){
  validateRoots(a,b,limit);
  const label=(t:Axis)=>[encode(t.scale),encode(t.offset)] as const;
  for(const chart of separationCandidates(a,b)){
    try{
      const result=witness(a,b,chart);
      return {...result,relation:{kind:chart.kind,left:label(chart.x),right:label(chart.y)}};
    }catch{/* A failed chart does not exclude the next separating element. */}
  }
  const pair=ratioPair(a,b,verifies);
  if(pair){
    const {f,interval,maps:[left,right],sign}=pair;
    return {...encodeWitness(f,interval,left,right),
      relation:{kind:'ratio' as const,left:['1','0'] as const,right:[encode(sign),'0'] as const}};
  }
  throw new Error('预算内未找到可认证的分离生成元');
}

// For two distinct conjugates the diagonal consists of the known points
// (x,x). Remove their contribution before forming the resolvent.
const diagonal=(s:Poly,w:number,k:number,shift:number)=>times(s[k+shift],[BigInt(1+w)**BigInt(k),1n]);
function conjugateProjection(main:Generator,child:Generator,p:Poly,q:Poly){
  const n=p.length-1;
  for(let w=2;w<=6;w++){
    const z=weighted(q,w);
    const trace=(k:number,shift:number)=>difference(moment(q,z,k,shift),diagonal(q,w,k,shift));
    if(p.some((v,k)=>compare(v,trace(k,0))))continue;
    const left=interpolate(main,Array.from({length:n},(_,k)=>trace(k,1)));
    const right=scale(add([zero,one],left.map(negate)),fraction(1n,BigInt(w)));
    for(const image of [left,right])if(small(image,2048n)&&verifies(main,image,child))return image;
  }
}

// Recover an input of a saved primitive element gamma=w*alpha+delta.
// The moments of delta are determined recursively from gamma and alpha.
// They only identify candidates. Verify both equation and real embedding.
function projection(main:Generator,child:Generator){
  const n=main.f.length-1,d=child.f.length-1;
  if(n<=d||n%d||n>limit||!small(main.f,768n)||!small(child.f,768n))return;
  if(d===1)return [negate(child.f[0])];
  const ratio=ratioProjection(main,child,verifies)??shifted.projection(main,child);
  if(ratio)return ratio;
  const p=sums(main.f,n),q=sums(child.f,n);
  if(n===d*(d-1)){
    const image=conjugateProjection(main,child,p,q);
    if(image)return image;
  }
  for(let w=1;w<=6;w++){
    const a=weighted(q,w),m=n/d,b=[integer(m)];
    // The first m moments determine a monic degree-m companion. Its
    // remaining moments must agree one by one with the mixed traces.
    for(let k=1;k<=m;k++){
      b.push(zero);
      b[k]=times(difference(p[k],moment(a,b,k)),fraction(1n,BigInt(d)));
    }
    const companion=fromSums(b);
    let match=true;
    for(let k=m+1;k<n;k++){
      let v=zero;
      for(let j=1;j<=m;j++)v=difference(v,times(companion[m-j],b[k-j]));
      b.push(v);
      if(compare(moment(a,b,k),p[k])){match=false;break;}
    }
    if(!match){
      const image=relativeProjection(main,child,p,companion,w);
      if(image)return image;
      continue;
    }
    const y=weighted(q.slice(1),w);
    const image=interpolate(main,b.map((_,k)=>moment(y,b,k)));
    if(small(image,2048n)&&verifies(main,image,child))return image;
  }
}

// Recover f=H(P) with H centered and monic of degree d. The polynomial
// part of f^(1/d) at infinity determines P; division certifies the rest.
function decomposition(f:Poly,d:number){
  const n=f.length-1,r=n/d,p=monomial(r,one),h:Poly=[];
  for(let j=1;j<=r;j++){
    let v=zero;
    for(let i=1;i<=j;i++)v=plus(v,times(integer((d+1)*i-d*j),times(f[n-i],p[r-j+i])));
    p[r-j]=divide(v,integer(d*j));
  }
  if(!small(p,128n))return;
  while(f.length){
    const step=divRem(f,p);
    if(step.r.length>1||!small(step.q,512n))return;
    h.push(step.r[0]??zero);
    f=step.q;
  }
  return {p,h};
}

// If Q(y)=k P(x), their centered monic equations obey G_i=k^(d-i) H_i.
// Recover a rational scale from one coefficient and check every other one.
function commonScales(h:Poly,g:Poly){
  const d=h.length-1;
  let j=d-1;
  while(j>=0&&!h[j][0])j--;
  if(j<0||!g[j][0])return [];
  const [u,v]=magnitude(divide(g[j],h[j]));
  const a=exactRoot(u,d-j),b=exactRoot(v,d-j);
  if(!a||!b)return [];
  return [fraction(a,b),fraction(-a,b)].filter(k=>small([k],64n)&&
    h.every((c,i)=>!compare(g[i],times(c,pow(k,d-i)))));
}

// A linear-fractional change with pole c is affine in t=1/(x-c).
// The inverse x=c+1/t is a polynomial in t since the constant of
// t^n f(c+1/t)/f(c) is nonzero. Keep the original embedding for replay.
type Chart=Generator&{back?:Poly};

// For f(c+z)^(1/d), a decomposition after inversion forces all
// coefficients r+1,...,2r-1 to vanish (r=n/d). Sieve small rational
// poles in two residue fields, then redo the actual decomposition over Q.
function* poles(f:Poly){
  yield* [0,1,-1,2,-2].map(integer);
  const n=f.length-1;
  if(n>16)return;
  const divisors=Array.from({length:Math.floor(n/2)-1},(_,i)=>i+2).filter(d=>!(n%d));
  if(!divisors.length)return;
  const tests=[127,131].flatMap(p=>{
    const inv=[0,1];
    for(let i=2;i<p;i++)inv[i]=p-Math.floor(p/i)*inv[p%i]%p;
    const mod=(x:bigint)=>(Number(x%BigInt(p))+p)%p;
    if(f.some(([,d])=>!mod(d)))return [];
    const source=f.map(([x,d])=>mod(x)*inv[mod(d)]%p);
    const possible=Array.from({length:p},(_,c)=>{
      const t=source.slice();
      for(let i=n-1;i>=0;i--)for(let j=i;j<n;j++)t[j]=(t[j]+c*t[j+1])%p;
      return !t[0]||divisors.some(d=>{
        const r=n/d,a=[1];
        for(let j=1;j<2*r;j++){
          let v=0;
          for(let i=1;i<=j;i++)v+=((d+1)*i-d*j)*t[i]*a[j-i];
          a[j]=v%p*inv[d*j*t[0]%p]%p;
          if(j>r&&a[j])return false;
        }
        return true;
      });
    });
    return [(a:number,b:number)=>possible[(p+a)*inv[b]%p]];
  });
  if(!tests.length)return;
  let count=0;
  for(let b=1;b<=16;b++)for(let a=-16;a<=16;a++){
    if(!a||b===1&&Math.abs(a)<=2||!tests.every(test=>test(a,b)))continue;
    const v=fraction(BigInt(a),BigInt(b));
    if(v[1]!==BigInt(b))continue;
    yield v;
    if(++count===12)return;
  }
}

function* reciprocalCharts({f,interval}:Generator):IterableIterator<Chart>{
  const n=f.length-1;
  if(n<4||n>32||!small(f,64n))return;
  const charts:{height:number;chart:Chart}[]=[];
  for(const c of poles(f)){
    const [l,h]=interval.map(t=>difference(t,c));
    if(l[0]*h[0]<=0n)continue;
    const translated=f.slice();
    if(c[0])for(let i=n-1;i>=0;i--)for(let j=i;j<n;j++)
      translated[j]=plus(translated[j],times(c,translated[j+1]));
    if(!translated[0][0])continue;
    const leading=translated[0];
    const g=scale(translated.reverse(),divide(one,leading));
    if(!small(g,64n))continue;
    const back=add([c],scale(g.slice(1),divide(negate(one),g[0])));
    const height=g.reduce((s,[x,d])=>s+(x?magnitude([x,d])[0].toString(2).length:0)+d.toString(2).length,0);
    charts.push({height,chart:{f:g,interval:[divide(one,h),divide(one,l)],back}});
  }
  for(const {chart} of charts.sort((a,b)=>a.height-b.height))yield chart;
}
function originalMap(main:Generator,child:Generator,chart:Chart,image:Poly){
  if(!chart.back)return image;
  const p=chart.back.reduceRight<Poly>((v,c)=>add(residueProduct(main.f,v,image),[c]),[]);
  if(small(p,2048n)&&verifies(main,p,child))return p;
}

// Upon reopening gamma=w*x+y, estimate Q(y)/P(w*x) only to propose
// a continued-fraction convergent. Every mixed moment and the original
// root certificate must still match. No equality uses this estimate.
function proposedScale(main:Generator,child:Generator,p:Poly,q:Poly,w:number){
  if(main.f.length>65||child.f.length>33)return;
  const sample=(g:Generator):Q=>[verifiedBounds(g.f,g.interval,128n)[1][0],1n<<128n];
  const x=times(integer(w),sample(child)),y=difference(sample(main),x);
  const den=valueAt(p,x);
  if(!den[0])return;
  const ratio=divide(valueAt(q,y),den);
  let [a,b]=magnitude(ratio),u=0n,v=1n,l=1n,h=0n;
  while(b){
    const r=a/b;
    if(l+r*h>1n<<32n)break;
    [u,v]=[v,u+r*v];[l,h]=[h,l+r*h];[a,b]=[b,a%b];
  }
  if(!v||!h||v>=1n<<64n)return;
  const k=fraction(ratio[0]<0n?-v:v,h);
  if(compare(magnitude(difference(ratio,k)),[1n,1n<<56n])<0n)return k;
}

// For each root x of f take only the roots y with Q(y)=P(x). Newton
// sums in y give M[j][i]=sum x^i y^j without ever enumerating pairs.
function relativeTraces(f:Poly,p:Poly,q:Poly,n:number){
  const s=q.length-1,extra=Math.max(0,p.length-q.length);
  const width=(j:number)=>n-j+Math.floor((n-j)/s)*extra;
  const base=sums(f,width(0)),rows=[base.map(v=>times(v,integer(s)))];
  for(let j=1;j<=n;j++){
    const row:Poly=[];
    for(let i=0;i<=width(j);i++){
      let v=zero;
      for(let k=1;k<=Math.min(j,s);k++)if(q[s-k][0])
        v=difference(v,times(q[s-k],k===j?times(integer(j),base[i]):rows[j-k][i]));
      if(j>=s)for(let k=0;k<p.length;k++)if(p[k][0])v=plus(v,times(p[k],rows[j-s][i+k]));
      row.push(v);
    }
    rows.push(row);
  }
  return rows;
}

// In a saved gamma=w*x+y the first s moments of y still recover Q,
// since P has trace zero. Rebuild the mixed moments before interpolation.
function relativeProjection(main:Generator,child:Generator,t:Poly,q:Poly,w:number){
  const n=t.length-1,m=child.f.length-1,s=q.length-1;
  if(m<4||!small(q,128n)||!small(child.f,64n))return;
  const rescale=(f:Poly,degree:number)=>f.map((c,i)=>times(c,[BigInt(w)**BigInt(degree-i),1n]));
  const f=rescale(child.f,m);
  for(let d=Math.floor(m/2);d>=2;d--){
    const r=m/d;
    if(m%d||r*m>512||w>1&&r<s)continue;
    const x=decomposition(f,d);
    if(!x)continue;
    const candidate=proposedScale(main,child,x.p,q,w);
    const factors:Q[]=candidate?[candidate]:[];
    for(let k=1;k<=(w===1&&r<=s?6:1);k++)for(const sign of [1n,-1n]){
      const value=fraction(sign*BigInt(k)**BigInt(s),BigInt(w)**BigInt(r));
      if(!candidate||compare(candidate,value))factors.push(value);
    }
    for(const factor of factors){
      const p=scale(x.p,factor);
      const rows=relativeTraces(f,p,q,n);
      if(t.some((c,i)=>compare(c,relativeMoment(rows,1,i))))continue;
      const values=Array.from({length:n},(_,i)=>divide(relativeMoment(rows,1,i,1),integer(w)));
      const image=interpolate(main,values);
      if(small(image,2048n)&&verifies(main,image,child))return image;
    }
  }
}
function relativeMoment(rows:Poly[],w:number,k:number,shift=0){
  let v=zero,c=1n;
  for(let j=0;j<=k;j++){
    const t=rows[j][k-j+shift];
    if(t[0])v=plus(v,times(t,[c,1n]));
    c=c*BigInt((k-j)*w)/BigInt(j+1);
  }
  return v;
}

// Match the Rust separating form gamma = alpha + w beta. Interpolation
// recovers alpha via the polynomial part of f(X) sum m_k / X^(k+1).
function separate(a:Generator,b:Generator,n:number,relative?:Poly[],distinct=false){
  const x=sums(a.f,n),y=sums(b.f,n);
  for(let w=distinct?2:1;w<=6;w++){
    const z=weighted(y,w);
    const trace=(k:number,shift=0)=>relative?relativeMoment(relative,w,k,shift):
      difference(moment(x,z,k,shift),distinct?diagonal(x,w,k,shift):zero);
    const f=fromSums(Array.from({length:n+1},(_,k)=>trace(k)));
    if(!small(f,768n))continue;
    // The fraction-free resultant can grow by a coefficient height per
    // effective elimination row. Estimate the work before starting Sturm,
    // counting repeated powers only once as in the interpolation below.
    if(n>128){
      let step=n;
      for(let i=1;i<n&&step>1;i++)if(f[i][0])step=Number(gcd(BigInt(step),BigInt(i)));
      if(!small(f,BigInt(Math.floor(8192*step/n))))continue;
    }
    const [lo,hi]=a.interval.map((t,i)=>plus(t,times(integer(w),b.interval[i])));
    let interval:Interval;
    try{interval=selectedInterval(f,lo,hi);}catch{continue;}
    const moments=Array.from({length:n},(_,k)=>trace(k,1));
    const component=selectedComponent(a,b,{f,interval},moments,w,verifies);
    if(component)return component;
    const left=interpolate({f,interval},moments);
    const right=scale(add([zero,one],left.map(negate)),fraction(1n,BigInt(w)));
    if(small(left,2048n)&&small(right,2048n)&&verifies({f,interval},left,a)&&verifies({f,interval},right,b))
      return {f,interval,maps:[left,right]};
  }
}

function sharedPair(a:Generator,b:Generator):ReturnType<typeof separate>{
  const m=a.f.length-1,n=b.f.length-1;
  if(m>n){
    const result=sharedPair(b,a);
    if(result)return {...result,maps:[result.maps[1],result.maps[0]]};
    return;
  }
  if(m<2||m*n>limit*m||!small(a.f,64n)||!small(b.f,64n))return;
  const common=Number(gcd(BigInt(m),BigInt(n))),degrees:number[]=[];
  for(let d=common;d>=2&&m*n<=limit*d;d--)
    if(common%d===0&&(d!==m||d!==n))degrees.push(d);
  if(!degrees.length)return;
  const charts=(g:Generator):Chart[]=>m*n/degrees[0]<=64?[g,...reciprocalCharts(g)]:[g];
  const left=charts(a),right=charts(b);
  for(const d of degrees){
    const size=m*n/d;
    const parts=(list:Chart[])=>list.flatMap(chart=>{
      if(size>64&&chart.back)return [];
      const dec=decomposition(chart.f,d);
      return dec?[{chart,...dec}]:[];
    });
    const ys=parts(right);
    for(const x of parts(left))for(const y of ys)for(const k of commonScales(x.h,y.h)){
      if(d===m){
        const image=add(scale(y.p,divide(one,k)),[negate(x.p[0])]);
        if(!verifies(y.chart,image,x.chart))continue;
        const first=originalMap(y.chart,a,x.chart,image);
        const second=originalMap(y.chart,b,y.chart,[zero,one]);
        if(first&&second)return {f:y.chart.f,interval:y.chart.interval,maps:[first,second]};
        continue;
      }
      const target=scale(x.p,k);
      if(extendedSign(x.chart.f,x.chart.interval,target)*extendedSign(y.chart.f,y.chart.interval,y.p)<0n)continue;
      const rows=relativeTraces(x.chart.f,target,y.p,size);
      const pair=separate(x.chart,y.chart,size,rows);
      if(!pair)continue;
      const first=originalMap(pair,a,x.chart,pair.maps[0]),second=originalMap(pair,b,y.chart,pair.maps[1]);
      if(first&&second)return {...pair,maps:[first,second]};
    }
  }
}
function hiddenProjection(main:Generator,child:Generator){
  const n=main.f.length-1,m=child.f.length-1;
  if(n<=m||n>64||n%m)return;
  for(const chart of reciprocalCharts(child)){
    for(let d=2;d<=m/2;d++)if(!(m%d)&&decomposition(chart.f,d)){
      const image=projection(main,chart);
      if(image)return originalMap(main,child,chart,image);
      break;
    }
  }
}
// H(P(X))=f(X) gives an m-dimensional basis U=P(X). For an isomorphism
// y=sum c_i U^i, m*y-Tr(y)=sum_{i>0} c_i (m*U^i-Tr(U^i)). This removes
// the potentially very tall constant from the search. Recover it exactly
// from the original trace, and verify the entire map in Q[X]/f.
function traceImage(main:Generator,child:Generator){
  const n=main.f.length-1,m=child.f.length-1;
  if(m<2||m>20||n>64||n*m<=limit||n%m||!small(main.f,256n)||!small(child.f,256n)||
    incompatibleImage(main.f,child.f))return;
  const basis=n===m?{p:[zero,one],h:main.f}:decomposition(main.f,m);
  if(!basis||basis.h.length!==m+1)return;
  const {p,h}=basis,unit=1n<<192n;
  const sample=(g:Generator)=>powerBounds(g.f,g.interval,192n)[1][0];
  const fixed=([a,d]:Q)=>a*unit/d;
  const x=sample(main);
  if(x>16n*unit||x< -16n*unit)return;
  const u=p.reduceRight((v,c)=>v*x/unit+fixed(c),0n);
  if(!u||u>16n*unit||u< -16n*unit)return;
  const traces=sums(h,m-1),target=negate(child.f[m-1]),values:bigint[]=[];
  if(!small(traces,512n))return;
  for(let i=1,t=u;i<m;i++,t=t*u/unit)values.push(BigInt(m)*t-fixed(traces[i]));
  values.push(BigInt(m)*sample(child)-fixed(target));
  if(values.some(v=>v>=unit<<28n||v<=-(unit<<28n)))return;
  const row=relationRow(values,Math.min(3072,Math.floor(800000/(m*m))));
  if(!row?.[m-1])return;
  let c=target,map:Poly=[];
  for(let i=m-1;i>0;i--){
    const a=fraction(row[i-1],-row[m-1]);
    c=difference(c,times(a,traces[i]));
    map=extensionProduct(add(map,[a]),p);
    if(!small(map,512n))return;
  }
  map=add(map,[divide(c,integer(m))]);
  if(small(map,BigInt(Math.floor(8192/m)))&&verifies(main,map,child))return map;
}
function fractional(main:Generator,child:Generator){
  const n=main.f.length-1,m=child.f.length-1;
  if(n<4||m<2||n%m||m*n>4096||!small(main.f,256n)||!small(child.f,256n))return;
  return rationalImage(main.f,child.f,main.interval,child.interval,p=>
    small(p,BigInt(Math.floor(8192/m)))&&verifies(main,p,child))??(n===m?traceImage(main,child):undefined);
}
const intersection=intersectionMethods({small,exactRoot,sums,fromSums,interpolate,verifies});
export const reciprocalValues=intersection.coordinates;
const shifted=shiftedProducts({small,sums,fromSums,interpolator,verifies});
const radicalPair=radicalSums({small,sums,fromSums,interpolator,verifies});
function joinedPair(a:Generator,b:Generator){
  const variable=[zero,one];
  const same=a.f.length===b.f.length&&a.f.every((c,i)=>!compare(c,b.f[i]));
  if(same&&verifies(a,variable,b))
    return {...a,maps:[variable,variable]};
  const common=powerPair(a,b);
  if(common)return common;
  try{
    const pair=radicalPair(a,b);
    if(pair)return pair;
  }catch{/* An unproved presentation leaves the original join available. */}
  const left=powerImage(b,a)??componentProjection(b,a,verifies,sums,fromSums)??intersection.projection(b,a)??sparseImage(b,a)??(b.f.length>a.f.length?traceImage(b,a):undefined)??projection(b,a)??hiddenProjection(b,a);
  if(left)return {...b,maps:[left,variable]};
  const right=powerImage(a,b)??componentProjection(a,b,verifies,sums,fromSums)??intersection.projection(a,b)??sparseImage(a,b)??(a.f.length>b.f.length?traceImage(a,b):undefined)??projection(a,b)??hiddenProjection(a,b);
  if(right)return {...a,maps:[variable,right]};
  const shared=intersection.pair(a,b)??sharedPair(a,b);
  if(shared)return shared;
  if(!same&&!(binomial(a)&&binomial(b))){
    const x=fractional(b,a);
    if(x)return {...b,maps:[x,variable]};
    const y=fractional(a,b);
    if(y)return {...a,maps:[variable,y]};
  }
  const fibres=fibrePair(a,b,verifies,separate)??localPair(a,b,extendedSign);
  if(fibres)return fibres;
  const n=(a.f.length-1)*(b.f.length-1-Number(same));
  if(n>limit||!small(a.f,256n)||!small(b.f,256n))throw new Error('系数合域超出次数或位长预算');
  const result=(!same?shifted.pair(a,b):undefined)??separate(a,b,n,undefined,same);
  if(result)return result;
  if(n>128||diagonalSign(a.f,b.f)){
    const pair=ratioPair(a,b,verifies,true);
    if(pair)return selectedRatioComponent(a,b,pair,verifies);
    const swapped=ratioPair(b,a,verifies,true);
    if(swapped)return selectedRatioComponent(a,b,{...swapped,maps:[swapped.maps[1],swapped.maps[0]]},verifies);
  }
  throw new Error('无法认证代数系数的共同实嵌入');
}

// Cache verified pairs only. Keys include both exact brackets, and the
// caller receives private arrays so a mutated equation cannot poison reuse.
const recent=new Map<string,ReturnType<typeof joinedPair>>();
function verifiedPair(a:Generator,b:Generator){
  const key=[a,b].map(g=>g.f.map(encode).join()+';'+g.interval.map(encode).join()).join('|');
  const known=recent.get(key);
  if(known)return structuredClone(known);
  const pair=joinedPair(a,b);
  if(key.length<32768){
    if(recent.size>=8)recent.delete(recent.keys().next().value!);
    recent.set(key,structuredClone(pair));
  }
  return pair;
}
export function joinedGenerators(generators:Generator[]){
  const order=generators.map((_,i)=>i).sort((i,j)=>generators[j].f.length-generators[i].f.length);
  let chart=generators[order[0]];
  const maps:Poly[]=[];
  maps[order[0]]=[zero,one];
  for(const i of order.slice(1)){
    const {f,interval,maps:[left,right]}=verifiedPair(chart,generators[i]);
    if(left.length!==2||left[0][0]||compare(left[1],one)){
      maps.forEach((p,j)=>{
        maps[j]=p.reduceRight<Poly>((r,c)=>add(residueProduct(f,r,left),[c]),[]);
        if(!small(maps[j],2048n))throw new Error('代数数嵌入超出位长预算');
      });
    }
    maps[i]=right;
    chart={f,interval};
  }
  return {...chart,maps};
}
