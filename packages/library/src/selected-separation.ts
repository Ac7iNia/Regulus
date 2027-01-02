import {fraction,gcd,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,divide,negate,one,selectedInterval,zero,type Interval,type Poly} from './roots.ts';

export type ExtendedRoot={f:Poly;interval:Interval;extended:boolean};
export type Axis={f:Poly;interval:Interval;scale:Q;offset:Q};
export type Separation={kind:'sum'|'product';x:Axis;y:Axis};
export function stride(f:Poly){
  let d=f.length-1;
  for(let i=1;i<f.length-1&&d>1;i++)if(f[i][0])d=Number(gcd(BigInt(d),BigInt(i)));
  return d;
}

// For the new coordinate t=x+c, substitute t-c by triangular Horner.
function translate(f:Poly,c:Q){
  if(!c[0])return f;
  const out=f.slice();
  const shift=negate(c);
  for(let i=f.length-2;i>=0;i--)for(let j=i;j<f.length-1;j++)
    out[j]=plus(out[j],times(shift,out[j+1]));
  return out;
}

// For u=s*x the coefficient of u^i is a_i*s^(n-i). Strip weighted
// content at small primes, and clear the remaining denominators in full.
// This only chooses the scale. Check every resulting coefficient below.
export function integralScale(f:Poly){
  const n=f.length-1;
  let d=1n;
  for(const [,q] of f){
    d=d/gcd(d,q)*q;
    if(d>=1n<<1024n)return;
  }
  let a=1n,b=1n;
  for(const p of [2n,3n,5n,7n,11n,13n,17n,19n,23n,29n,31n]){
    let power=-Infinity;
    for(let i=0;i<n;i++){
      let [v,w]=f[i],k=0;
      if(!v)continue;
      while(!(v%p)){v/=p;k--;}
      while(!(w%p)){w/=p;k++;}
      power=Math.max(power,Math.ceil(k/(n-i)));
    }
    while(!(d%p))d/=p;
    if(power>0)a*=p**BigInt(power);
    if(power<0)b*=p**BigInt(-power);
  }
  return fraction(a*d,b);
}
function rescale(f:Poly,s:Q){
  const result=f.slice();
  for(let i=f.length-2,p=s;i>=0;i--,p=times(p,s)){
    if(!f[i][0])continue;
    const q=times(f[i],p);
    if(q[1]!==1n||q[0]>=1n<<256n||q[0]<=-(1n<<256n))return;
    result[i]=q;
  }
  return result;
}
function transform(interval:Interval,s:Q,c:Q):Interval{
  const at=(x:Q)=>plus(times(s,x),c);
  return s[0]>0n?[at(interval[0]),at(interval[1])]:[at(interval[1]),at(interval[0])];
}
const height=(f:Poly)=>f.reduce((h,[v])=>Math.max(h,(v<0n?-v:v).toString(2).length),0);
function normalize(g:ExtendedRoot){
  const n=g.f.length-1;
  const interval=selectedInterval(g.f,...g.interval);
  const center=divide(g.f[n-1],[BigInt(n),1n]);
  let best:Axis|undefined,cost=Infinity;
  for(const shift of center[0]?[zero,center]:[zero]){
    const t=translate(g.f,shift),scale=integralScale(t);
    if(!scale)continue;
    const f=rescale(t,scale);
    if(!f)continue;
    const score=height(f)/stride(f);
    if(score>=cost)continue;
    const offset=times(shift,scale);
    best={f,interval:transform(interval,scale,offset),scale,offset};
    cost=score;
  }
  if(!best)throw new Error('合域整化超出系数位长预算');
  return best;
}
function move(g:Axis,k:bigint,t=0n):Axis|undefined{
  const s:Q=[k,1n],c:Q=[t,1n];
  const p=rescale(g.f,s);
  if(!p)return;
  const f=translate(p,c);
  if(height(f)>256)return;
  return {f,interval:transform(g.interval,s,c),scale:times(g.scale,s),offset:plus(times(g.offset,s),c)};
}

// A root set with stride d is invariant under the d-th roots of unity.
// A shared nontrivial rotation makes a product repeat, since the other
// coordinate can rotate inversely. A translation destroys that symmetry.
// Prefer charts that preserve a large stride in the resolvent.
export function separationCandidates(a:ExtendedRoot,b:ExtendedRoot){
  const x=normalize(a),y=normalize(b);
  const candidates:(Separation&{score:number})[]=[];
  function add(kind:Separation['kind'],x?:Axis,y?:Axis){
    if(!x||!y)return;
    const r=stride(x.f),s=stride(y.f),d=Number(gcd(BigInt(r),BigInt(s)));
    if(kind==='product'&&(d>1||!x.f[0][0]||!y.f[0][0]))return;
    const step=kind==='sum'?d:r*s;
    // The inverse and both coordinate maps operate on a dense matrix
    // of effective order n/step. Here n is common to every candidate.
    const score=(height(x.f)+height(y.f))/(step*step);
    candidates.push({kind,x,y,score});
  }
  add('product',x,y);
  add('sum',x,y);
  for(const t of [1n,-1n]){
    add('product',move(x,1n,t),y);
    add('product',x,move(y,1n,t));
    add('sum',x,move(y,2n*t));
    add('sum',move(x,2n*t),y);
  }
  return candidates.sort((a,b)=>a.score-b.score);
}

export function validateRoots(a:ExtendedRoot,b:ExtendedRoot,limit:number){
  if((a.f.length-1)*(b.f.length-1)>limit||[a,b].some(g=>!g.extended||g.f.length<3||
    compare(g.f.at(-1)!,one)||g.f.some(([v,d])=>v>=1n<<256n||v<=-(1n<<256n)||d<1n||d>=1n<<256n)))
    throw new Error('合域需要预算内的首一扩展嵌入');
}
