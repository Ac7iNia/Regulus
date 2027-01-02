import type {Equation} from '@projective3d/contracts';
import {coefficient,fraction,gcd,plus,times,type Rational as Q} from './polynomial.ts';
import {difference,divide,encode} from './roots.ts';

type Budget={left:number;maxTerms?:number};
export const weights=[257**3,257**2,257,1];
export function pack(powers:readonly number[],degree:number){
  if(powers.length!==4||degree>256||powers.some(n=>!Number.isSafeInteger(n)||n<0)||
      powers.reduce((a,b)=>a+b)!==degree)throw new Error('稠密齐次式次数无效');
  return powers.reduce((s,x,i)=>s+x*weights[i],0);
}
export const unpack=(k:number)=>weights.map(w=>Math.floor(k/w)%257);
const limit=1n<<4096n;
const check=(n:bigint)=>{
  if(n>=limit||n<=-limit)throw new Error('整数整除超出位长预算');
  return n;
};

// Clear denominators once. By Gauss's lemma a primitive divisor divides
// the primitive dividend in Q[X] iff it does so already in Z[X].
function primitive(e:Equation,keyOf=pack){
  if(e.terms.length>65536)throw new Error('整数多项式超出项数预算');
  let denominator=1n;
  const terms=e.terms.map(t=>{
    const [a,b]=coefficient(t.coefficient);
    denominator=check(denominator/gcd(denominator,b)*b);
    return {key:keyOf(t.powers,e.degree),a,b};
  });
  const p=new Map<number,bigint>();
  for(const {key,a,b} of terms)p.set(key,check((p.get(key)??0n)+a*(denominator/b)));
  let content=0n;
  for(const [key,c] of p){
    if(!c)p.delete(key);
    else if(content!==1n)content=gcd(content,c);
  }
  if(!content)throw new Error('零多项式没有确定的次数');
  if(content!==1n)for(const [key,c] of p)p.set(key,c/content);
  return {p,scale:fraction(content,denominator)};
}

// Every subtraction introduces only keys strictly smaller than the
// current leading monomial. Keep a zero slot until its key is popped so
// that cancellation followed by reappearance never duplicates a key.
class Heap{
  keys:number[]=[];
  push(key:number){
    const a=this.keys;
    let i=a.length;
    while(i){
      const j=(i-1)>>1;
      if(a[j]>=key)break;
      a[i]=a[j];i=j;
    }
    a[i]=key;
  }
  pop(){
    const a=this.keys,key=a[0],last=a.pop()!;
    if(a.length){
      let i=0;
      while(2*i+1<a.length){
        let j=2*i+1;
        if(j+1<a.length&&a[j+1]>a[j])j++;
        if(a[j]<=last)break;
        a[i]=a[j];i=j;
      }
      a[i]=last;
    }
    return key;
  }
}

export function integerQuotient(f:Equation,h:Equation,work:Budget):Equation|undefined{
  if(h.degree>f.degree)return;
  if((work.left-=f.terms.length+h.terms.length)<0)throw new Error('整数整除超出预算');
  const {p:r,scale:x}=primitive(f),{p:d,scale:y}=primitive(h);
  const factor=divide(x,y);
  const [[lead,lc],...lower]=[...d].sort(([a],[b])=>b-a);
  const head=unpack(lead),heap=new Heap(),terms=[];
  for(const key of r.keys())heap.push(key);
  let operations=0;
  // One work unit pays for a short batch of packed integer operations.
  const allowed=Math.min(4_000_000,work.left*16);
  try{
    while(heap.keys.length){
      const key=heap.pop(),c=r.get(key)!;
      r.delete(key);
      if(!c)continue;
      if(c%lc!==0n)return;
      const powers=unpack(key).map((n,i)=>n-head[i]);
      if(powers.some(k=>k<0))return;
      const q=c/lc,shift=key-lead;
      const value:Q=times(factor,[q,1n]);
      value.forEach(check);
      terms.push({powers,coefficient:encode(value)});
      operations+=d.size;
      if(operations>allowed||terms.length>65536)throw new Error('整数整除超出预算');
      for(const [k,v] of lower){
        const index=k+shift,old=r.get(index);
        if(old===undefined){
          if(r.size>=65536)throw new Error('整数整除超出项数预算');
          heap.push(index);
        }
        r.set(index,check((old??0n)-v*q));
      }
    }
    return {degree:f.degree-h.degree,terms};
  }finally{work.left-=Math.ceil(operations/16);}
}

// A source coefficient may already contain the reciprocal of an axis
// scale raised to the full degree. Cancel it one factor at a time before
// clearing denominators. Never build the isolated, possibly huge power.
export function rescaleRows(e:Equation,matrix:Q[][],work:Budget,threshold=4096){
  const a=matrix.map(row=>row.slice());
  let terms=e.terms;
  const abs=(n:bigint)=>n<0n?-n:n;
  const height=(q:Q)=>Math.max(...q.map(c=>abs(c).toString(2).length));
  axis:for(const [i,row] of a.entries()){
    const peak=Math.max(...row.map(height));
    if(peak*e.degree<threshold)continue;
    let u=0n,v=1n;
    for(const [n,d] of row){
      u=gcd(u,n);
      v=check(v/gcd(v,d)*d);
    }
    if(!u||u===v)continue;
    const s=fraction(u,v);
    const unit=row.map(q=>divide(q,s));
    if(Math.max(...unit.map(height))>=peak)continue;
    const next=[];
    for(const t of terms){
      if(!t.powers[i]){next.push(t);continue;}
      let [c,d]=coefficient(t.coefficient);
      for(let k=0;k<t.powers[i];k++){
        if(--work.left<0)throw new Error('稠密换基超出预算');
        const left=gcd(s[0],d),right=gcd(s[1],c);
        if(s[0]/left>right||s[1]/right>left)continue axis;
        c=c/right*(s[0]/left);d=d/left*(s[1]/right);
      }
      next.push({...t,coefficient:encode([c,d])});
    }
    a[i]=unit;terms=next;
  }
  return {equation:{...e,terms},rows:a};
}

// A coefficient may combine a simple fraction from an entire binomial
// row with the inverse d-th power of an axis scale. Clearing denominators
// then fails before either cancellation. A convergent merely chooses the
// split: both parts are pulled back exactly, including the signed tail.
function splitPullback(e:Equation,matrix:Q[][],work:Budget,cap:number){
  type Row=Equation['terms'][number];
  if((work.left-=Math.ceil(e.terms.length/16))<0)throw new Error('稠密换基超出预算');
  const main:Row[]=[],tail:Row[]=[];
  for(const t of e.terms){
    const value=coefficient(t.coefficient);
    if(value[1]<limit){main.push(t);continue;}
    const [n,d]=value;
    let x=n<0n?-n:n,y=d,h=0n,k=1n,r=1n,s=0n;
    while(y){
      if(--work.left<0)throw new Error('稠密换基超出预算');
      const q=x/y;
      if(k+q*s>1n<<128n)break;
      [x,y]=[y,x%y];[h,r]=[r,h+q*r];[k,s]=[s,k+q*s];
    }
    const head:Q=[n<0n?-r:r,s];
    head.forEach(check);
    if(r)main.push({...t,coefficient:encode(head)});
    const rest=difference(value,head);
    if(rest[0])tail.push({...t,coefficient:encode(rest)});
  }
  if(!tail.length||!main.length)throw new Error('稠密换基超出位长预算');
  const {degree}=e,result=new Map<string,Row>();
  for(const terms of [main,tail]){
    const world=pullbackLayer({degree,terms},matrix,work,false);
    if((work.left-=Math.ceil(world.terms.length/16))<0)throw new Error('稠密换基超出预算');
    for(const t of world.terms){
      const key=t.powers.join(),old=result.get(key);
      if(!old)result.set(key,t);
      else{
        const q=plus(coefficient(old.coefficient),coefficient(t.coefficient));
        q.forEach(check);
        if(q[0])result.set(key,{powers:t.powers,coefficient:encode(q)});
        else result.delete(key);
      }
      if(result.size>cap)throw new Error('稠密换基超出项数预算');
    }
  }
  return {degree,terms:[...result.values()].sort(({powers:a},{powers:b})=>
    b[0]-a[0]||b[1]-a[1]||b[2]-a[2])};
}

// Eliminate M by row operations, applying each inverse operation in
// discovery order to F. After k steps the invariant is F_original(Mx) =
// F_current(M_current x). A shear expands one binomial per monomial,
// never a product of four dense powers. This is for invertible frames.
export function integerPullback(e:Equation,matrix:Q[][],work:Budget):Equation{
  return pullbackLayer(e,matrix,work,true);
}
function pullbackLayer(e:Equation,matrix:Q[][],work:Budget,split:boolean):Equation{
  if(!Number.isSafeInteger(e.degree)||e.degree<0||e.degree>1024||matrix.length!==4||matrix.some(row=>row.length!==4))
    throw new Error('稠密换基超出次数或维数预算');
  if(e.terms.length>65536)throw new Error('整数多项式超出项数预算');
  // Only the change of basis uses the larger radix. Its largest key is
  // below 1025^4, exact even in the presence of carries during a shear.
  const base=e.degree+1,w=[base**3,base**2,base,1];
  const index=(powers:readonly number[],degree:number)=>{
    if(powers.length!==4||powers.some(n=>!Number.isSafeInteger(n)||n<0)||
      powers.reduce((a,b)=>a+b)!==degree)throw new Error('稠密齐次式次数无效');
    return powers.reduce((s,x,i)=>s+x*w[i],0);
  };
  const powersOf=(key:number)=>w.map(n=>Math.floor(key/n)%base);
  const {equation,rows:a}=rescaleRows(e,matrix,work);
  const cap=Math.min(work.maxTerms??65536,65536);
  if(split&&equation.terms.some(t=>t.coefficient.length>1200&&coefficient(t.coefficient)[1]>=limit))
    return splitPullback(equation,a,work,cap);
  let {p,scale}=primitive(equation,index);
  const spend=(n:number)=>{
    if((work.left-=Math.ceil(n/16))<0)throw new Error('稠密换基超出预算');
  };
  const safe=(q:Q)=>{q.forEach(check);return q;};
  function swap(i:number,j:number){
    spend(p.size);
    const out=new Map<number,bigint>();
    for(const [key,c] of p){
      const powers=powersOf(key);
      out.set(key+(powers[j]-powers[i])*(w[i]-w[j]),c);
    }
    p=out;
  }
  // j === i scales X_i by u/v, otherwise X_i -> X_i + (u/v) X_j.
  // A previous shear may have collapsed an entire high-power layer.
  // Only the actual X_i degree can affect the next denominator.
  function substitute(i:number,j:number,[u,v]:Q){
    if(i===j&&u===v||i!==j&&!u)return;
    const pos=[1n],den=[1n];
    const exponent=(key:number)=>Math.floor(key/w[i])%base;
    let high=0;
    for(const key of p.keys())high=Math.max(high,exponent(key));
    if(!high)return;
    for(let k=0;k<high;k++){
      pos.push(check(pos[k]*u));den.push(check(den[k]*v));
    }
    const powers=pos.map((c,k)=>check(c*den[high-k]));
    const out=new Map<number,bigint>(),rows:bigint[][]=[];
    let operations=0;
    for(const [key,c] of p){
      const n=exponent(key);
      if(i===j){out.set(key,check(c*powers[n]));operations++;continue;}
      if(!rows[n]){
        let binomial=1n;
        const row:bigint[]=[];
        for(let k=0;k<=n;k++){
          row.push(check(binomial*powers[k]));
          binomial=binomial*BigInt(n-k)/BigInt(k+1);
        }
        rows[n]=row;
      }
      operations+=n+1;
      if(operations>work.left*16)throw new Error('稠密换基超出预算');
      for(let k=0;k<=n;k++){
        const target=key+k*(w[j]-w[i]);
        const sum=check((out.get(target)??0n)+c*rows[n][k]);
        if(sum)out.set(target,sum);else out.delete(target);
      }
      if(out.size>cap)throw new Error('稠密换基超出项数预算');
    }
    spend(operations);
    let content=0n;
    if(i===j||v!==1n)for(const c of out.values()){
      content=gcd(content,c);
      if(content===1n)break;
    }
    if(content>1n)for(const [key,c] of out)out.set(key,c/content);
    scale=safe(times(scale,[content||1n,den[high]]));
    p=out;
  }
  for(let i=0;i<4;i++){
    const k=a.findIndex((r,j)=>j>=i&&!!r[i][0]);
    if(k<0)throw new Error('四个顶点共面');
    if(k!==i){[a[i],a[k]]=[a[k],a[i]];swap(i,k);}
    const pivot=a[i][i];
    // Prefer a small shear before scaling. Rows with e.g. +/-B in
    // column i then cancel exactly before any term involves B^degree.
    if(pivot[0]!==pivot[1])for(let j=0;j<4;j++)if(j!==i&&a[j][i][0]){
      const c=a[j][i],ratio=divide(c,pivot);
      if((ratio[0]<0n?-ratio[0]:ratio[0])>(c[0]<0n?-c[0]:c[0])||ratio[1]>c[1])continue;
      a[j]=a[j].map((q,k)=>safe(difference(q,times(ratio,a[i][k]))));
      substitute(j,i,ratio);
    }
    a[i]=a[i].map(c=>safe(divide(c,pivot)));
    substitute(i,i,pivot);
    for(let j=0;j<4;j++)if(j!==i&&a[j][i][0]){
      const c=a[j][i];
      a[j]=a[j].map((q,k)=>safe(difference(q,times(c,a[i][k]))));
      substitute(j,i,c);
    }
  }
  if(p.size>cap)throw new Error('稠密换基超出项数预算');
  return {degree:e.degree,terms:[...p].sort(([x],[y])=>y-x).map(([k,c])=>
    ({powers:powersOf(k),coefficient:encode(safe(times([c,1n],scale)))}))};
}
