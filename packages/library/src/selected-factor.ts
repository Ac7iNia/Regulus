import {fraction,gcd,type Rational} from './polynomial.ts';
import {residueField} from './form-factors-residue.ts';
import {berlekamp,oddPrimes} from './form-factors-berlekamp.ts';
import {encode,zero,type Interval,type Poly} from './roots.ts';

// The caller has already proved that the original monic polynomial is
// square-free with precisely one root in the specified open interval.
type Work={left:number};
type Image={field:ReturnType<typeof residueField>;parts:number[][];f:number[]};
const small=[3,5,7,11,13,17,19,23,29,31,37,41],wide=[257,263,269,271];
const abs=(x:bigint)=>x<0n?-x:x;
const bits=(x:bigint)=>abs(x).toString(2).length;
const mod=(x:bigint,m:bigint)=>(x%m+m)%m;
function eisenstein(f:bigint[]){
  return [2,...small,...wide].some(p=>{
    const q=BigInt(p);
    return f.at(-1)!%q&&f[0]%(q*q)&&f.slice(0,-1).every(x=>x%q===0n);
  });
}

// Every monic rational divisor G of X^n-c has |G(0)|^n=|c|^deg(G)
// since all complex roots have the same magnitude. Hence n divides
// deg(G) when the tested valuations of c and n have gcd one. This
// avoids a large modular lift on cold reads of product coordinates.
function irreducibleBinomial(f:bigint[]){
  if(!f[0]||f.slice(1,-1).some(Boolean))return false;
  let shared=BigInt(f.length-1),a=abs(f[0]),b=f.at(-1)!;
  for(const p of [2,...small,...wide]){
    const q=BigInt(p);
    let v=0n;
    while(a%q===0n){a/=q;v++;}
    while(b%q===0n){b/=q;v--;}
    if(v)shared=gcd(shared,v);
    if(shared===1n)return true;
  }
  return false;
}
function image(poly:bigint[],work:Work,height:number,allFactors=false,exhaustive=false){
  const n=poly.length-1,possible=Array<boolean>(n+1).fill(true);
  let best:Image|undefined,good=0;
  const candidates=exhaustive?oddPrimes(work):height>256?[...wide,...small]:[...small,...wide];
  for(const p of candidates){
    const q=BigInt(p),lead=Number(poly[n]%q);
    // Require both the polynomial and its derivative to retain degree.
    if(!lead||n%p===0)continue;
    if(exhaustive)work.left-=n+1;
    const field=residueField(p,work),inv=field.inverse(lead);
    const f=poly.map(x=>Number(mod(x,q))*inv%p);
    const parts=exhaustive?berlekamp(field,f,work):field.factors(f);
    if(!parts)continue;
    // Every rational divisor specializes to a union of local components
    // of the same total degree at every square-free, degree-preserving prime.
    const reachable=Array<boolean>(n+1).fill(false);
    reachable[0]=true;
    for(const g of parts)for(let i=n;i>=g.length-1;i--)reachable[i]||=reachable[i-g.length+1];
    for(let i=1;i<n;i++)possible[i]&&=reachable[i];
    if(!possible.slice(1,n).some(Boolean))return false;
    if(!best||parts.length<best.parts.length)best={field,parts,f};
    // For a complete decomposition the first few images can consume
    // the entire budget before any lift. One small local partition
    // suffices. Only retry a larger one to reduce subset enumeration.
    good++;
    if(allFactors&&n>=24){
      if(best.parts.length<=10||good>=2)break;
    }else if(best.parts.length<=3||n>96&&height<24&&best.parts.length<=12||good>=(n>96?2:4))break;
  }
  return best&&{...best,possible};
}
function multiply(a:bigint[],b:bigint[],work:Work,m?:bigint){
  if((work.left-=a.length*b.length)<0)throw new RangeError('代数因子重组超出预算');
  const c=Array<bigint>(a.length+b.length-1).fill(0n);
  for(let i=0;i<a.length;i++)if(a[i])for(let j=0;j<b.length;j++)if(b[j])c[i+j]+=a[i]*b[j];
  return m?c.map(x=>mod(x,m)):c;
}

// Simultaneous Hensel correction of all monic factors. The inverse of
// lc(P) times the cofactor is needed only modulo the original prime.
function lift(poly:bigint[],{field,parts,f}:Image,work:Work){
  const {p,mul,div,inverseMod}=field,q=BigInt(p),lead=poly.at(-1)!;
  const inv=parts.map(g=>inverseMod(div(f,g).q.map(x=>x*Number(lead%q)%p),g));
  const lifted=parts.map(g=>g.map(BigInt));
  let m=q;
  return (height:number)=>{
    const bound=1n<<BigInt(height);
    while(m<bound){
      const next=m*q;
      const estimate=lifted.reduce((r,g)=>multiply(r,g,work,next),[lead]);
      const error=poly.map((v,i)=>Number(mod((v-estimate[i])/m,q)));
      while(error.at(-1)===0)error.pop();
      parts.forEach((g,i)=>{
        const delta=div(mul(error,inv[i]),g).r;
        delta.forEach((x,j)=>lifted[i][j]+=m*BigInt(x));
      });
      m=next;
    }
    return {lifted,m};
  };
}
function contains(g:bigint[],[lo,hi]:Interval){
  function sign([x,d]:Rational){
    let r=g.at(-1)!,w=d;
    for(let i=g.length-2;i>=0;i--){r=r*x+g[i]*w;w*=d;}
    return r<0n?-1:r>0n?1:0;
  }
  const l=sign(lo);
  return !l||l!==sign(hi);
}

// A small monic factor need not inherit a very large denominator from
// its complement. Try integer long division before lifting to full height.
function monicQuotient(f:bigint[],g:bigint[]){
  if(g[0]?f[0]%g[0]:f[0])return;
  const r=f.slice(),q=Array<bigint>(f.length-g.length+1);
  for(let i=q.length-1;i>=0;i--){
    q[i]=r.pop()!;
    if(q[i])for(let j=0;j<g.length-1;j++)r[i+j]-=q[i]*g[j];
  }
  if(!r.some(Boolean))return q;
}

// Enumerate increasing index tuples by size. In particular a singleton
// remains cheap even when there are more than 32 local factors.
function* subsets(n:number){
  for(let k=1;2*k<=n;k++){
    const ids=Array.from({length:k},(_,i)=>i);
    while(2*k!==n||!ids[0]){
      yield ids;
      let i=k-1;
      while(i>=0&&ids[i]===n-k+i)i--;
      if(i<0)break;
      ids[i]++;
      for(let j=i+1;j<k;j++)ids[j]=ids[j-1]+1;
    }
  }
}
function factor(poly:bigint[],interval:Interval,work:Work){
  const n=poly.length-1,lead=poly[n];
  if(n<=1||eisenstein(poly)||irreducibleBinomial(poly))return;
  const max=poly.reduce((a,b)=>a>abs(b)?a:abs(b),0n);
  if(bits(max)>8192)return;
  const height=bits(max)+bits(lead);
  const photo=image(poly,work,height);
  if(!photo)return;
  // Mignotte: ||D||_inf <= 2^n ||P||_2 for every primitive divisor.
  // Scale by lc(P) to avoid guessing lc(D). sqrt(n+1)<32 for n<=256.
  const bound=height+n+6;
  const advance=lift(poly,photo,work);
  const trialMonic=height>256&&n<=96&&photo.parts.length<=10;
  // Large sparse primitive elements may have very tall coefficients
  // although every root is small. Beyond 2R each lower term contributes
  // at most 2^(-j) of the leading term, so the finite sum is below 1.
  let exponent=1;
  for(let i=0;i<n;i++)if(poly[i]){
    exponent=Math.max(exponent,1+Math.ceil((bits(poly[i])-bits(lead)+1)/(n-i)));
  }
  const radius=lead<<BigInt(exponent);
  const early=height<24||trialMonic?24:bits(radius)<20&&photo.parts.length<=16?64:bound;
  const heights=bound>80&&early<bound?[early,bound]:[bound];
  let current=poly,indices=photo.parts.map((_,i)=>i),remaining=65536;
  for(const h of heights){
    if(n*n*(1+Math.floor(h/Math.floor(Math.log2(photo.field.p))))*Math.ceil(h/1024)>16_000_000)return;
    const {lifted,m}=advance(h);
    const centered=(x:bigint)=>{const a=mod(x,m);return 2n*a>m?a-m:a;};
    // Newton sums are additive across local factors. For an integral
    // divisor each scaled sum lc(P)^k sum(root^k) is integral and its
    // centered residue must obey the same absolute root bound.
    const limits=[radius];
    while(limits.length<16&&limits.at(-1)!*radius<m/2n)limits.push(limits.at(-1)!*radius);
    const moments=lifted.map(g=>{
      const row:bigint[]=[];
      for(let k=1;k<=limits.length;k++){
        let v=0n;
        for(let j=1;j<=k&&j<g.length;j++)v+=g.at(-1-j)!*(j===k?BigInt(k):row[k-j-1]);
        row.push(centered(-v));
      }
      return row.map((s,i)=>centered(s*lead**BigInt(i+1)));
    });
    const trial=h<bound&&trialMonic;
    const combine=(ids:number[])=>ids.reduce((r,i)=>multiply(r,lifted[i],work,m),[trial?1n:lead]).map(centered);
    while(indices.length>1){
      let split=false,possible=false;
      for(const ids of subsets(indices.length)){
        if(--remaining<0)return;
        const chosen=ids.map(i=>indices[i]);
        const degree=chosen.reduce((s,i)=>s+lifted[i].length-1,0);
        if(!photo.possible[degree])continue;
        if(limits.some((max,j)=>abs(centered(chosen.reduce((s,i)=>s+moments[i][j],0n)))>BigInt(degree)*max))continue;
        possible=true;
        const c=centered(chosen.reduce((s,i)=>s*lifted[i][0]%m,lead));
        if(!trial&&(c?lead*current[0]%c:current[0]))continue;
        const others=indices.filter((_,i)=>!ids.includes(i));
        let a=combine(chosen),b=combine(others);
        if(trial){
          const q=monicQuotient(current,a);
          if(q){a=a.map(x=>lead*x);b=q;}
          else{
            const r=monicQuotient(current,b);
            if(!r)continue;
            a=r;b=b.map(x=>lead*x);
          }
        }
        if(!multiply(a,b,work).every((x,i)=>x===lead*current[i]))continue;
        const keep=contains(a,interval);
        if(keep===contains(b,interval))return;
        current=keep?a:b;
        indices=keep?chosen:others;
        split=true;
        break;
      }
      if(!possible)indices=[];
      if(!split)break;
    }
    if(indices.length<=1)break;
    if(current!==poly&&h<bound){
      const content=current.reduce(gcd,0n);
      if(eisenstein(current.map(x=>x/content)))break;
    }
  }
  if(current===poly)return;
  const result=current.map(x=>fraction(x,lead));
  if(result.every(([x])=>bits(x)<=8192))return result;
}

// For separated support, a leading block of P can be a lower-degree
// factor times X^i. A gap is only a proposal. Test G*H=L*P over Z,
// where L=lc(P)=lc(G)=lc(H). This uses the same denominator bound
// as recombination and never constructs large rational quotients.
function separatedBlock(poly:bigint[],work:Work){
  const n=poly.length-1,L=poly[n];
  if(n<17||!poly[0])return;
  const support=poly.flatMap((x,i)=>x?[i]:[]);
  if(support.length<4||support.length>32)return;
  const bound=bits(L)+Math.max(...poly.map(bits))+n+6;
  let attempts=0;
  for(const i of support){
    if(i*2<n||i===n||L*poly[0]%poly[i])continue;
    if(++attempts>6)break;
    work.left-=2*n;
    const g=poly.slice(i),active=support.filter(k=>k>=i).map(k=>k-i);
    const r=poly.map(x=>L*x),h=Array<bigint>(i+1).fill(0n);
    let valid=true;
    for(let j=i;j>=0;j--){
      const x=r[j+n-i];
      if(!x)continue;
      if(x%L||bits(x)>bound+bits(L)){valid=false;break;}
      work.left-=active.length;
      const q=h[j]=x/L;
      for(const k of active)r[j+k]-=q*g[k];
    }
    if(valid&&!r.some(Boolean))return [g,h].map(a=>a.map(x=>fraction(x,L)));
  }
}

// A selected real root needs just one divisor. Absolute components need
// *all* monic Q-irreducible factors of the square-free parameter, including
// factors with no real root. Share the same good images and Hensel lift,
// but never conclude irreducibility from a failed or partial search.
export function rationalOrbits(f:Poly,charge:(steps:number)=>void,limit:number,exhaustive=false):Poly[]|undefined{
  const n=f.length-1;
  if(n<1||n>256||f[n][0]!==1n||f[n][1]!==1n||limit<=0)return;
  if(n===1)return [f];
  const exhausted=Symbol();
  let remaining=limit;
  const work={
    get left(){return remaining;},
    set left(next:number){
      if(next<0)throw exhausted;
      charge(remaining-next);
      remaining=next;
    }
  };
  try{
    let lead=1n;
    for(const [,b] of f){
      work.left--;
      if(b<=0n)return;
      lead=lead/gcd(lead,b)*b;
      if(bits(lead)>4096)return;
    }
    const poly=f.map(([a,b])=>a*(lead/b));
    const height=bits(poly.reduce((a,b)=>a>abs(b)?a:abs(b),0n))+bits(lead);
    if(height>8192)return;
    work.left-=2*poly.length+small.length+wide.length;
    if(eisenstein(poly)||irreducibleBinomial(poly))return [f];
    let split=exhaustive?undefined:separatedBlock(poly,work);
    if(!exhaustive&&!split&&n>=16&&poly[0]){
      let stride=BigInt(n);
      for(let i=1;i<n&&stride>1n;i++)if(poly[i])stride=gcd(stride,BigInt(i));
      const k=Number(stride);
      if(k>1&&k<n){
        // Compression preserves products but not primality: after
        // substituting X^k every lifted block needs its own proof.
        const base=f.filter((_,i)=>i%k===0);
        const parts=rationalOrbits(base,v=>{work.left-=v;},Math.floor(work.left/3));
        if(parts&&parts.length>1)split=parts.map(h=>
          Array.from({length:k*(h.length-1)+1},(_,j)=>j%k?zero:h[j/k]));
      }
    }
    if(split){
      const factors:Poly[]=[];
      for(const block of split){
        const parts=rationalOrbits(block,n=>{work.left-=n;},work.left);
        if(!parts)return;
        for(const part of parts){
          // This path did not require a square-free good image for
          // the parent. Never pass a repeated divisor off as simple.
          work.left-=1+part.length*factors.length;
          if(factors.some(a=>a.length===part.length&&a.every(([x,y],i)=>
            x*part[i][1]===part[i][0]*y)))return;
          factors.push(part);
        }
      }
      return factors;
    }
    const photo=image(poly,work,height,true,exhaustive);
    if(photo===false)return [f]; // No proper degree survives all good images.
    if(!photo)return;
    // For a primitive divisor G of the integral polynomial P, Mignotte
    // bounds every coefficient by 2^n ||P||_2. Since lc(G) divides L,
    // the scaled monic divisor L*G/lc(G) is integral. Above twice
    // its bound, centered reconstruction is unique for every subset.
    const {lifted,m}=lift(poly,photo,work)(height+n+6);
    const center=(x:bigint)=>{const a=mod(x,m);return 2n*a>m?a-m:a;};
    const collect=(ids:number[])=>ids.reduce((p,i)=>multiply(p,lifted[i],work,m),[lead]).map(center);
    const factors:Poly[]=[];
    const store=(p:bigint[])=>factors.push(p.map(x=>fraction(x,lead)));
    let current=poly,indices=lifted.map((_,i)=>i);
    // Verify that every lifted local factor still belongs to this
    // polynomial. A failed reconstruction invalidates the entire proof.
    const check=collect(indices);
    if(check.length!==poly.length||!check.every((v,i)=>v===poly[i]))return;
    while(indices.length>1){
      let found=false;
      // The first exact divisor in increasing subset cardinality is
      // irreducible. Any proper divisor would use strictly fewer local
      // factors and would already have been tested. For an even split
      // the complementary subset has the same size, so one side suffices.
      for(const ids of subsets(indices.length)){
        work.left-=1+ids.length;
        const chosen=ids.map(i=>indices[i]);
        const degree=chosen.reduce((sum,i)=>sum+lifted[i].length-1,0);
        if(!photo.possible[degree])continue;
        const c=center(chosen.reduce((v,i)=>v*lifted[i][0]%m,lead));
        if(c?lead*current[0]%c:current[0])continue;
        const others=indices.filter((_,i)=>!ids.includes(i));
        const a=collect(chosen),b=collect(others),check=multiply(a,b,work);
        if(check.length!==current.length||!check.every((v,i)=>v===lead*current[i]))continue;
        store(a);
        current=b;indices=others;found=true;
        break;
      }
      if(!found)break;
    }
    store(current);
    return factors;
  }catch(error){
    if(error!==exhausted)throw error;
  }
}

// A failed modular search leaves the original valid embedding intact.
// Cache only after validation, and copy both dimensions of the result.
const recent=new Map<string,Poly>();
export function selectedFactor(f:Poly,interval:Interval){
  const key=f.map(encode).join()+';'+interval.map(encode).join();
  const copy=(g:Poly)=>g.map(([a,b]):Rational=>[a,b]);
  const known=recent.get(key);
  if(known)return copy(known);
  const d=f.reduce((a,[,b])=>a/gcd(a,b)*b,1n),work={left:80_000_000};
  let result=f;
  try{
    result=factor(f.map(([a,b])=>a*(d/b)),interval,work)??f;
  }catch(error){if(work.left>=0)throw error;}
  if(key.length<=32768){
    if(recent.size>=12)recent.delete(recent.keys().next().value!);
    recent.set(key,copy(result));
  }
  return result;
}
