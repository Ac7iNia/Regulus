import {type Interval,type Poly,divide,one,scale,zero} from './roots.ts';
import {times} from './polynomial.ts';
import {integralScale} from './selected-separation.ts';
import {interpolationQuotient} from './selected-quotient.ts';
import {modularFibres} from './selected-frobenius.ts';
import {residueField} from './form-factors-residue.ts';

type Root={f:Poly;interval:Interval};
type Verify=(a:Root,p:Poly,b:Root)=>boolean;
type Separate=(a:Root,b:Root,n:number,rows:Poly[])=>{f:Poly;interval:Interval;maps:Poly[]}|undefined;
const abs=(x:bigint)=>x<0n?-x:x;
const height=(f:bigint[])=>f.reduce((h,x)=>abs(x)>h?abs(x):h,1n);
const zeros=(n:number)=>Array<bigint>(n).fill(0n);
const mod=(x:bigint,p:bigint)=>{const v=x%p;return v<0n?v+p:v;};
const centered=(x:bigint,p:bigint)=>{const v=mod(x,p);return 2n*v>p?v-p:v;};
const derivative=(f:bigint[])=>f.slice(1).map((x,i)=>x*BigInt(i+1));
const poly=(f:bigint[]):Poly=>f.map(x=>[x,1n]);
function plausible(f:bigint[],g:bigint[],numerator:bigint[]){
  for(const p of [65537,65521]){
    const field=residueField(p,{left:2_000_000});
    const reduce=(u:bigint)=>Number(mod(u,BigInt(p)));
    const h=f.map(reduce);
    if(!field.squareFree(h))continue;
    const inv=field.inverseMod(derivative(f).map(reduce),h);
    const a=field.div(field.mul(numerator.map(reduce),inv),h).r;
    let b:number[]=[];
    for(let j=g.length-1;j>=0;j--){
      b=field.div(field.mul(a,b),h).r;
      b[0]=((b[0]??0)+reduce(g[j]))%p;
    }
    return !b.some(Boolean);
  }
  return false;
}

function radius(f:bigint[]){
  const n=f.length-1;
  let l=0n,r=1n;
  const encloses=(a:bigint)=>{
    let t=1n;
    for(let i=n-1;i>=0;i--){
      t=t*a-abs(f[i]);
      if(t<=0n)return false;
    }
    return true;
  };
  while(!encloses(r))r*=2n;
  while(r-l>1n){
    const mid=(l+r)>>1n;
    if(encloses(mid))r=mid;else l=mid;
  }
  return r;
}

function powers(f:bigint[]){
  const n=f.length-1,s=[BigInt(n)];
  for(let k=1;k<=n+1;k++){
    let t=0n;
    for(let j=1;j<=Math.min(n,k);j++)t-=f[n-j]*(j===k?BigInt(k):s[k-j]);
    s.push(t);
  }
  return s;
}

// M_ij=Tr(X^i Y^j E) is integral for a rational union of pairs,
// and |M_ij|<=size R_x^i R_y^j. This rejects wrong matchings before
// lifting. An unusually small residue is never evidence of equality.
function sieve(f:bigint[],g:bigint[],size:number,p:number){
  const x=powers(f),y=powers(g),a=radius(f),b=radius(g),m=g.length-1,n=f.length-1;
  const residue=(u:bigint)=>Number(mod(u,BigInt(p)));
  const tests:{bound:number;values:number[]}[]=[];
  for(let i=1;i<=2;i++)for(let j=1;j<=2;j++){
    const limit=BigInt(size)*a**BigInt(i)*b**BigInt(j);
    if(limit*2n>=BigInt(p))continue;
    const values=Array.from({length:n*m},(_,k)=>residue(x[Math.floor(k/m)+i])*residue(y[k%m+j])%p);
    tests.push({bound:Number(limit),values});
  }
  return (e:number[])=>tests.every(({bound,values})=>{
    let t=0;
    for(let i=0;i<e.length;i++)t+=e[i]*values[i];
    return Math.min(t%p,p-t%p)<=bound;
  });
}

// Multiply dense bivariate representatives by Kronecker substitution.
// A slot contains at most nm products of residues. Leave m-1 zero slots
// per row to keep the Y convolution disjoint from the next X exponent.
function product(a:bigint[],b:bigint[],f:bigint[],g:bigint[],q:bigint){
  const n=f.length-1,m=g.length-1,w=2*m-1;
  const width=Math.ceil((2*q.toString(2).length+Math.ceil(Math.log2(n*m)))/4);
  const pack=(v:bigint[])=>{
    const parts:string[]=[];
    for(let i=n-1;i>=0;i--){
      if(i<n-1)parts.push('0'.repeat(width*(m-1)));
      for(let j=m-1;j>=0;j--)parts.push(v[i*m+j].toString(16).padStart(width,'0'));
    }
    return BigInt('0x'+parts.join(''));
  };
  const u=pack(a),value=(u*(a===b?u:pack(b))).toString(16).padStart((2*n-1)*w*width,'0');
  const out=Array.from({length:(2*n-1)*w},(_,k)=>{
    const j=value.length-k*width;
    return BigInt('0x'+value.slice(j-width,j));
  });
  for(let i=2*n-2;i>=n;i--)for(let j=0;j<w;j++){
    const t=out[i*w+j]%q;
    if(t)for(let k=0;k<n;k++)if(f[k])out[(i-n+k)*w+j]-=t*f[k];
  }
  for(let i=0;i<n;i++)for(let j=w-1;j>=m;j--){
    const t=out[i*w+j]%q;
    if(t)for(let k=0;k<m;k++)if(g[k])out[i*w+j-m+k]-=t*g[k];
  }
  return a.map((_,k)=>mod(out[Math.floor(k/m)*w+k%m],q));
}

type Chart=NonNullable<ReturnType<typeof modularFibres>>;
// A one-point fibre is a root of g over the X quotient. Lift one root
// per local pair, then cycle by the lifted Frobenius of X. This avoids
// repeating a full Newton iteration for every combination of phases.
function cycle(f:bigint[],chart:Chart,q:bigint){
  const {p,field,a}=chart,P=BigInt(p),n=f.length-1;
  const pad=(x:bigint[])=>x.concat(zeros(n-x.length));
  const mul=(u:bigint[],v:bigint[],r=q)=>product(u,v,f,[0n,1n],r);
  const at=(h:bigint[],v:bigint[],r:bigint)=>{
    let out=zeros(n);
    for(let i=h.length-1;i>=0;i--){
      if(i<h.length-1)out=mul(out,v,r);
      out[0]=mod(out[0]+h[i],r);
    }
    return out;
  };
  function root(h:bigint[],v:bigint[]){
    if(q===P)return v;
    const dh=derivative(h),image=at(dh,v,P).map(Number);
    while(image.length&&!image.at(-1))image.pop();
    let inv=pad(field.inverseMod(image,a).map(BigInt));
    for(let r=P;r<q;){
      r*=r;
      const delta=mul(at(h,v,r),inv,r);
      v=v.map((x,i)=>mod(x-delta[i],r));
      if(r<q){
        const u=mul(at(dh,v,r),inv,r);
        inv=mul(u.map((x,i)=>mod((i?0n:2n)-x,r)),inv,r);
      }
    }
    return v;
  }
  const sigma=root(f,pad(chart.frobenius().map(BigInt)));
  const basis=[pad([1n])];
  while(basis.length<n)basis.push(mul(basis.at(-1)!,sigma));
  return {basis,root,mul};
}
function* images(f:bigint[],g:bigint[],chart:Chart){
  const {p,partial}=chart,P=BigInt(p),n=f.length-1,m=g.length-1;
  const bound=BigInt(n*n)*height(f)*radius(g),df=derivative(f),t=powers(g);
  let q=P;
  while(q<=2n*bound)q*=q;
  if(q>=1n<<768n)return;
  const {basis,root,mul}=cycle(f,chart,q);
  const terms=new Map<number,bigint[][]>(),h=partial?[0n,...g]:g;
  const slope=df.map(v=>mod(v,q));
  let cost=0;
  for(const plan of chart.plans){
    const out=zeros(n);
    for(const {i,j,phase} of plan){
      const key=i*m+j;
      let list=terms.get(key);
      if(!list){
        cost+=n*n*(m+1);
        if(cost>1200000)return;
        const [e]=chart.parts(i,j),v=zeros(n);
        for(let k=0;k<e.length;k++)v[Math.floor(k/m)]+=BigInt(e[k])*t[1+k%m];
        let u=root(h,v.map(x=>mod(x,P)));
        list=[];
        for(let k=0;k<chart.parts(i,j).length;k++){
          list.push(mul(slope,u));
          const w=zeros(n);
          for(let l=0;l<n;l++)if(u[l])for(let r=0;r<n;r++)w[r]+=basis[l][r]*u[l];
          u=w.map(x=>x%q);
        }
        terms.set(key,list);
      }
      for(let k=0;k<n;k++)out[k]+=list[phase][k];
    }
    const numerator=out.map(v=>centered(v,q));
    if(height(numerator)<=bound)yield numerator;
  }
}

// For each x, f(X)/(X-x) has coefficients bounded by n*height(f):
// use synthetic division from the leading end if |x|<=1, or from the
// constant end otherwise. The rational sums of these algebraic integers
// are integers. We need only the X numerator for a one-point fibre.
function* numerators(f:bigint[],g:bigint[],size:number,chart:Chart){
  const n=f.length-1,m=g.length-1;
  const bound=BigInt(n*m*size)*height(f)*height(g);
  const P=BigInt(chart.p);
  let q=P;
  while(q<=2n*bound)q*=q;
  if(q>=1n<<768n)return;
  function lift(e:bigint[]){
    for(let r=P;r<q;){
      r*=r;
      const square=product(e,e,f,g,r),cube=product(square,e,f,g,r);
      e=square.map((x,i)=>mod(3n*x-2n*cube[i],r));
    }
    return e;
  }
  const df=derivative(f),dg=derivative(g);
  const h=Array.from({length:n*m},(_,i)=>mod(df[Math.floor(i/m)]*dg[i%m],q));
  const test=sieve(f,g,size,chart.p);
  const plans=chart.plans.filter(plan=>test(chart.candidate(plan)));
  if(!plans.length)return;
  if(plans.length<=8){
    for(const plan of plans){
      const e=lift(chart.candidate(plan).map(BigInt));
      const p=product(e,h,f,g,q).map(v=>centered(v,q));
      if(height(p)<=bound)yield p;
    }
    return;
  }
  // Disjoint idempotents add after lifting. Cache each local summand
  // once, and reject nonintegral combinations coefficient by coefficient.
  const {basis}=cycle(f,chart,q),cache=new Map<string,bigint[][]>();
  let work=0;
  for(const plan of plans){
    const terms:bigint[][]=[];
    for(const {i,j,period,phase} of plan){
      const key=i+','+j+','+period;
      let list=cache.get(key);
      if(!list){
        work+=n*m*(period+8);
        if(work>120000)return;
        let e=lift(chart.candidate([{i,j,period,phase:0}]).map(BigInt));
        list=[product(e,h,f,g,q)];
        while(list.length<period){
          const w=zeros(n*m);
          for(let x=0;x<n;x++)for(let y=0;y<n;y++)if(basis[x][y])
            for(let k=0;k<m;k++)w[y*m+k]+=basis[x][y]*e[x*m+k];
          e=w.map(v=>v%q);
          list.push(product(e,h,f,g,q));
        }
        cache.set(key,list);
      }
      terms.push(list[phase]);
    }
    const out:bigint[]=[];
    for(let k=0;k<n*m;k++){
      const v=centered(terms.reduce((s,t)=>s+t[k],0n),q);
      if(abs(v)>bound)break;
      out.push(v);
    }
    if(out.length===n*m)yield out;
  }
}
function recover(f:bigint[],g:bigint[],size:number,p:bigint[]){
  const n=f.length-1,m=g.length-1;
  // f'(X)g'(Y)E is the polynomial part of f(X)g(Y) times the generating
  // series of the mixed moments at infinity. Undo both triangular steps.
  const rows=Array.from({length:size+1},()=>zeros(size+1));
  for(let j=0;j<m;j++)for(let i=0;i<=size;i++){
    let t=i<n?p[(n-i-1)*m+m-j-1]:0n;
    for(let k=1;k<=Math.min(n,i);k++)t-=f[n-k]*rows[j][i-k];
    rows[j][i]=t;
  }
  for(let i=0;i<=size;i++)for(let j=0;j<=size-i;j++){
    for(let k=1;k<=Math.min(m,j);k++)rows[j][i]-=g[m-k]*rows[j-k][i];
    if(abs(rows[j][i])>=1n<<8192n)return;
  }
  if(rows[0][0]!==BigInt(size))return;
  return {rows:rows.map(poly)};
}

export function fibrePair(a:Root,b:Root,verifies:Verify,separate:Separate):ReturnType<Separate>{
  const m=a.f.length-1,n=b.f.length-1;
  if(Math.min(m,n)<2||Math.max(m,n)>64||n*m>2048||[...a.f,...b.f].some(([x,d])=>abs(x)>=1n<<256n||d>=1n<<256n))return;
  if([a,b].some(x=>x.f.some(c=>c[1]!==1n))){
    const normalize=(z:Root)=>{
      const s=integralScale(z.f);
      if(!s||abs(s[0])>=1n<<32n||s[1]>=1n<<32n)return;
      const f=z.f.slice();
      for(let i=f.length-2,t=s;i>=0;i--,t=times(t,s)){
        f[i]=times(f[i],t);
        if(f[i][1]!==1n)return;
      }
      const interval:Interval=[times(z.interval[0],s),times(z.interval[1],s)];
      return {f,interval,s};
    };
    const x=normalize(a),y=normalize(b);
    if(!x||!y)return;
    const result=fibrePair(x,y,verifies,separate);
    if(!result)return;
    const left=scale(result.maps[0],divide(one,x.s)),right=scale(result.maps[1],divide(one,y.s));
    if(verifies(result,left,a)&&verifies(result,right,b))return {...result,maps:[left,right]};
    return;
  }
  if(m>n||m===n&&height(a.f.map(c=>c[0]))<height(b.f.map(c=>c[0]))){
    const result=fibrePair(b,a,verifies,separate);
    if(result)return {...result,maps:[result.maps[1],result.maps[0]]};
    return;
  }
  const f=b.f.map(c=>c[0]),g=a.f.map(c=>c[0]);
  for(let d=m;d>=2&&n*m<=64*d;d--){
    if(n%d||m%d)continue;
    if(d<m&&m===n&&f.every((c,i)=>c===g[i]))break;
    try{
      const chart=modularFibres(f,g,d);
      if(!chart)continue;
      if(d===m){
        for(const numerator of images(f,g,chart)){
          if(!plausible(f,g,numerator))continue;
          const map=interpolationQuotient(b.f,poly(numerator),poly(derivative(f)));
          if(map.every(([x,d])=>abs(x)<1n<<2048n&&d<1n<<2048n)&&verifies(b,map,a))
            return {...b,maps:[map,[zero,one]]};
        }
        continue;
      }
      const size=n*m/d;
      for(const p of numerators(f,g,size,chart)){
        const result=recover(f,g,size,p);
        if(result?.rows){
          const joined=separate(b,a,size,result.rows);
          if(joined)return {...joined,maps:[joined.maps[1],joined.maps[0]]};
        }
      }
    }catch{/* A bad image or exhausted lift is inconclusive. */}
  }
}
