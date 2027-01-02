import {mathLimits} from '@projective3d/contracts';
import {fraction,gcd,plus,times,type Rational as Q} from './polynomial.ts';
import {add,compare,difference,divide,divRem,negate,one,scale,selectedInterval,zero,type Interval,type Poly} from './roots.ts';
import {integralScale,stride} from './selected-separation.ts';

type Root={f:Poly;interval:Interval};
type Cover={pole:Q;q:Q;h:Poly};
type Chart=Cover&{unit:Q};
type Arithmetic={
  small:(p:Poly,bits:bigint)=>boolean;
  exactRoot:(v:bigint,n:number)=>bigint|undefined;
  sums:(p:Poly,n:number)=>Poly;
  fromSums:(p:Poly)=>Poly;
  interpolate:(main:Root,moments:Poly)=>Poly;
  verifies:(main:Root,map:Poly,child:Root)=>boolean;
};
const integer=(i:number):Q=>[BigInt(i),1n];
const square=(q:Q)=>times(q,q);
const equal=(a:Poly,b:Poly)=>a.length===b.length&&a.every((v,i)=>!compare(v,b[i]));
const reflect=(p:Poly)=>p.map((c,i)=>i%2?negate(c):c);

// Match the extended ratio_projection range above the ordinary product
// limit. A symmetric value in T=x_i/x_j may descend under T -> 1/T but
// then omit the ordered pair needed to reopen with either original root.
// Retain any such chart conservatively when its provenance is unknown.
function possibleOrderedRatios(f:Poly){
  const n=f.length-1;
  if(n<=24||n>mathLimits.extendedJoinedDegreeLimit||compare(f[0],one))return false;
  let d=2;
  while(d*(d-1)<n)d++;
  return d*(d-1)===n&&f.every((v,i)=>!compare(v,f[n-i]));
}

// U=T+1/T, U^m=c, |c|>2^m excludes all ratios on the unit circle,
// including the ratio of any nonreal conjugate pair. All-real inputs
// would give d(d-1) distinct real ratios, but at most four are possible.
function excludesOrderedRatios({pole,q,h}:Cover,binomial:boolean){
  const [c,b]=h[0];
  return binomial&&!pole[0]&&!compare(q,one)&&(c<0n?-c:c)>(b<<BigInt(h.length-1));
}

function budget(p:Poly,bits:number){
  let d=1n;
  for(const [,v] of p){
    d=d/gcd(d,v)*v;
    if(d>=1n<<BigInt(bits))return false;
  }
  return true;
}
function shift(f:Poly,c:Q){
  if(!c[0])return f;
  const p=f.slice();
  for(let i=p.length-2;i>=0;i--)for(let j=i;j<p.length-1;j++)p[j]=plus(p[j],times(c,p[j+1]));
  return p;
}

// For f(c+X)=X^m H(X+q/X), the first two Taylor coefficients give
// q f'(c)=f(c)(2mc+a_(2m-1)), q^m=f(c). Sieve all finite poles in
// small residue fields. Only unambiguous images enter reconstruction.
function* poles(f:Poly){
  const n=f.length-1,m=n/2;
  yield zero;
  if(f[n-1][0])yield divide(negate(f[n-1]),integer(n));
  let value=0,modulus=1;
  for(const p of [127,131,137,139]){
    const mod=(x:bigint)=>(Number(x%BigInt(p))+p)%p,inv=[0,1];
    if(f.some(([,d])=>!mod(d)))continue;
    for(let i=2;i<p;i++)inv[i]=p-Math.floor(p/i)*inv[p%i]%p;
    const a=f.map(([u,v])=>mod(u)*inv[mod(v)]%p);
    let root=-1;
    for(let c=0;c<p;c++){
      let x=1,y=0,z=0;
      for(let i=n-1;i>=0;i--){z=(z*c+y)%p;y=(y*c+x)%p;x=(x*c+a[i])%p;}
      if(!x||!y)continue;
      const q=x*(n*c+a[n-1])*inv[y]%p;
      const b=(n*(n-1)/2*c*c+(n-1)*a[n-1]*c+a[n-2])%p;
      if(!q||z*q*q%p!==x*b%p)continue;
      let t=1;
      for(let i=0;i<m;i++)t=t*q%p;
      if(t!==x)continue;
      if(root>=0){root=-1;break;}
      root=c;
    }
    if(root<0)continue;
    value+=modulus*((root+p-value%p)*inv[modulus%p]%p);
    modulus*=p;
  }
  if(!value)return;
  let a=modulus,b=value,u=0,v=1;
  while(2*b*b>modulus){
    const d=Math.floor(a/b);
    [a,b]=[b,a-d*b];[u,v]=[v,u-d*v];
  }
  if(b&&2*v*v<=modulus)yield fraction(BigInt(b),BigInt(v));
}

export function intersectionMethods({small,exactRoot,sums,fromSums,interpolate,verifies}:Arithmetic){
  function* covers(f:Poly):Generator<Cover>{
    const m=(f.length-1)/2;
    if(m<2||m>32||!Number.isInteger(m)||!small(f,256n)||!budget(f,512))return;
    for(const pole of poles(f)){
      if(!small([pole],32n))continue;
      const t=shift(f,pole),[u,v]=t[0];
      if(!u||!small(t,512n))continue;
      const a=exactRoot(u<0n?-u:u,m),b=exactRoot(v,m);
      if(!a||!b)continue;
      for(const q of [fraction(a,b),fraction(-a,b)]){
        if(!small([q],64n))continue;
        let power=one,h=[t[m]],prev=[integer(2)],p=[zero,one];
        for(let i=1;i<=m;i++){
          power=times(power,q);
          if(compare(t[m-i],times(power,t[m+i])))break;
          // D_i(X+q/X)=X^i+(q/X)^i. The mirror equations certify
          // all coefficients of f(c+X), including the nonzero constant.
          h=add(h,scale(p,t[m+i]));
          if(i===m&&small(h,128n))yield {pole,q,h};
          [prev,p]=[p,add([zero,...p],scale(prev,negate(q)))];
        }
      }
    }
  }

  // Normalize each trace independently, so a saved chart also determines
  // the scale to use without knowing the other input. Try both real signs.
  function* charts(f:Poly,both=true):Generator<Chart>{
    for(const x of covers(f)){
      const m=x.h.length-1,mean=divide(negate(x.h[m-1]),integer(m));
      const centered=shift(x.h,mean);
      if(!centered.slice(0,-1).some(c=>c[0]))continue;
      const s=integralScale(centered);
      const units=s&&small([s],32n)&&compare(s,one)?[one,s]:[one];
      for(const t of units)for(const unit of both?[t,negate(t)]:[t]){
        const h=x.h.slice();
        for(let i=m-1,k=unit;i>=0;i--,k=times(k,unit))h[i]=times(h[i],k);
        const q=times(x.q,square(unit));
        if(small(h,128n)&&small([q],64n))yield {h,q,pole:x.pole,unit};
      }
    }
  }
  const restore=(x:Chart,p:Poly)=>add(scale(p,divide(one,x.unit)),[x.pole]);
  const bound=(x:Chart,a:Root,i:number)=>times(x.unit,difference(a.interval[x.unit[0]<0n?1-i:i],x.pole));

  // X+q/X=W-d and Y+r/Y=W+d. For T=X+Y, R=T-W satisfies
  // R^4-(W^2+d^2-2(q+r))R^2+(r-q-dW)^2=0, 2X=T-d+(r-q-dW)/R.
  // rows[j][i]=Tr(W^i R^(2j)). Odd powers of R have zero trace.
  function resolvent(h:Poly,d:Q,q:Q,r:Q,diff:boolean){
    const n=4*(h.length-1);
    const input=[...h,d,q,r],bits=Math.floor(4096/n);
    if(!r[0]||(!d[0]&&!compare(q,r))||!small(input,BigInt(bits))||!budget(input,bits))return;
    if(diff&&(d[0]||stride(h)%2===0||!h[0][0]))return;
    const a=difference(square(d),times(integer(2),plus(q,r))),b=difference(r,q);
    const b2=square(b),d2=square(d),db=times(integer(2),times(d,b));
    const w=sums(h,n);
    if(!small(w,8192n))return;
    const rows=[w.map(x=>times(x,integer(4)))];
    for(let j=1;j<=n/2;j++){
      const row:Poly=[],u=rows[j-1],v=rows[j-2];
      for(let i=0;i<=n-2*j;i++){
        const x=plus(u[i+2],times(a,u[i]));
        row.push(j===1?divide(x,integer(2)):
          difference(plus(x,times(db,v[i+1])),plus(times(b2,v[i]),times(d2,v[i+2]))));
      }
      if(!small(row,8192n))return;
      rows.push(row);
    }
    // At d=0, X-Y has the same relative moments as R. Its odd moments
    // vanish, and 2X=W+T+(r-q)/T gives a smaller map in this chart.
    if(diff){
      const trace=Array.from({length:n+1},(_,i)=>i%2?zero:rows[i/2][0]);
      const f=fromSums(trace);
      if(!small(f,BigInt(Math.min(768,Math.floor(8192*stride(f)/n)))))return;
      const moments=Array.from({length:n},(_,k)=>divide(k%2?
        plus(trace[k+1],times(b,trace[k-1])):rows[k/2][1],integer(2)));
      return {f,moments};
    }
    const trace:Poly=[],mixed:Poly=[];
    for(let k=0;k<=n;k++){
      let t=zero,z=zero,c=1n;
      for(let j=0;j<=k;j++){
        const row=rows[j>>1],i=k-j;
        const x=j%2?difference(times(b,row[i]),times(d,row[i+1])):row[i];
        if(j%2)z=plus(z,times(x,[c,1n]));
        else t=plus(t,times(x,[c,1n]));
        c=c*BigInt(k-j)/BigInt(j+1);
      }
      trace.push(t);mixed.push(z);
    }
    const f=fromSums(trace);
    if(!small(f,BigInt(Math.min(768,Math.floor(8192*stride(f)/n)))))return;
    const moments=Array.from({length:n},(_,k)=>
      divide(difference(plus(trace[k+1],mixed[k]),times(d,trace[k])),integer(2)));
    return {f,moments};
  }

  function pair(a:Root,b:Root){
    if(a.f.length!==b.f.length||equal(a.f,b.f))return;
    const xs=[...charts(a.f,false)];
    if(!xs.length)return;
    for(const y of charts(b.f))for(const x of xs){
      const m=x.h.length-1,d=divide(difference(x.h[m-1],y.h[m-1]),integer(2*m));
      if(!small([d],64n))continue;
      const h=shift(x.h,negate(d));
      if(!equal(h,shift(y.h,d)))continue;
      for(const diff of [true,false]){
        const data=resolvent(h,d,x.q,y.q,diff);
        if(!data)continue;
        const {f,moments}=data;
        const end=(i:number)=>plus(bound(x,a,i),diff?negate(bound(y,b,1-i)):bound(y,b,i));
        try{
          const main={f,interval:selectedInterval(f,end(0),end(1))};
          const p=interpolate(main,moments),left=restore(x,p);
          const right=restore(y,diff?add([zero,negate(one)],p):add([zero,one],p.map(negate)));
          if(small(left,2048n)&&small(right,2048n)&&verifies(main,left,a)&&verifies(main,right,b))
            return {...main,maps:[left,right]};
        }catch{/* A repeated or oversized chart need not be the last one. */}
      }
    }
  }

  // V=X-a, divrem(F,V)=(p,F(a)), so V^(-1)=-p/F(a) modulo F.
  // Use the same invariant and height limits when projecting a saved
  // value and when recovering it from an ordinary pair of certificates.
  function invariant(f:Poly,x:Cover){
    const v=[negate(x.pole),one],{q,r}=divRem(f,v);
    if(!r[0]?.[0])return;
    const map=add(v,scale(q,divide(negate(x.q),r[0])));
    if(small(map,BigInt(Math.min(2048,Math.floor(16384/(f.length-1))))))return map;
  }

  // In Q[U,V]/(H(U), V^2-UV+q), every residue has one expression
  // A(U)+V B(U). Since F(a+V)=V^m H(V+q/V) and q!=0, this algebra
  // is the entire old chart. No factorization or field assumption.
  function* coordinates(main:Root,values:Poly[],requireGenerator:boolean){
    const m=(main.f.length-1)/2;
    // A nonconstant invariant of degree <=m is impossible. Multiplying
    // p(a+V)-p(a+q/V) by V^m would give a multiple of F(a+V) with
    // opposite leading/constant ratio, or a nonzero polynomial of lower degree.
    if(!Number.isInteger(m)||m>32||values.some(p=>p.length>1&&p.length<=m+1))return;
    let remaining=500_000;
    // Squares can be invariant for both signs of q. Prefer fewer terms
    // so a sparse shared H is tried before a translated polynomial.
    const preserveRatios=possibleOrderedRatios(main.f);
    const size=({h}:Cover)=>h.filter(c=>c[0]).length;
    for(const x of [...covers(main.f)].sort((a,b)=>size(a)-size(b))){
      const {pole,q,h}=x;
      const binomial=h[0][0]!==0n&&!h.slice(1,-1).some(c=>c[0]);
      if((requireGenerator&&!binomial)||(preserveRatios&&!excludesOrderedRatios(x,binomial)))continue;
      const project=(p:Poly)=>{
        if(p.length<2)return p;
        let a:Poly=[],b:Poly=[];
        for(let i=p.length-1;i>=0;i--){
          if((remaining-=8*m)<0)return;
          // Multiply by X=a_pole+V. Only U B can reach degree m.
          const next=add([p[i]],add(scale(a,pole),scale(b,negate(q))));
          b=add(a,add(scale(b,pole),[zero,...b]));
          if(b.length>m)b=add(b,scale(h,negate(b[m])));
          a=next;
          if(!small(a,2048n)||!small(b,2048n))return;
        }
        if(!b.length)return a;
      };
      const maps:Poly[]=[];
      for(const value of values){
        const map=project(value);
        if(!map)break;
        maps.push(map);
      }
      if(maps.length!==values.length)continue;
      // Do not displace an existing smaller chart. For U^m=c!=0 a
      // single affine multiple of U^j generates U when gcd(m,j)=1.
      if(requireGenerator&&!maps.some(p=>p.length>1&&!p.slice(1,-1).some(t=>t[0])&&
        gcd(BigInt(p.length-1),BigInt(m))===1n))continue;
      const b=invariant(main.f,x);
      if(!b)continue;
      // Enclose the two short rational terms directly. Evaluating the
      // dense inverse polynomial here can lose all useful interval bits.
      const [l,r]=main.interval.map(t=>difference(t,pole));
      if(l[0]*r[0]<=0n)continue;
      const pad=fraction(1n,1n<<96n);
      const lo=difference(plus(l,divide(q,q[0]<0n?l:r)),pad);
      const hi=plus(plus(r,divide(q,q[0]<0n?r:l)),pad);
      const radius=plus(one,h[0][0]<0n?negate(h[0]):h[0]);
      const bracket:Interval=binomial&&lo[0]>0n?[zero,radius]:
        binomial&&hi[0]<0n?[negate(radius),zero]:[lo,hi];
      yield {b,f:h,maps,bracket};
    }
  }

  // T's first two moments determine the missing translation and norm.
  // Reconstruct and compare the entire polynomial before interpolation.
  function projection(main:Root,child:Root){
    const n=main.f.length-1;
    if(n!==2*(child.f.length-1)||!small(main.f,768n))return;
    for(const x of charts(child.f))for(const diff of [true,false]){
      if(diff&&stride(main.f)%2)continue;
      const m=n/4,t=sums(main.f,2);
      const d=diff?zero:plus(divide(t[1],integer(n)),divide(x.h[m-1],integer(m)));
      if(!small([d],64n))continue;
      const h=shift(x.h,negate(d));
      const s=plus(times(integer(diff?2:6),sums(h,2)[2]),times(integer(2*m),square(d)));
      const r=difference(divide(difference(s,t[2]),integer(n)),x.q);
      const data=resolvent(h,d,x.q,r,diff);
      if(!data||!equal(data.f,main.f))continue;
      try{
        const map=restore(x,interpolate(main,data.moments));
        if(!small(map,2048n))continue;
        if(verifies(main,map,child))return map;
        if(diff&&verifies(main,reflect(map),child))return reflect(map);
      }catch{/* A failed inverse gives no projection. */}
    }
    for(const x of covers(main.f)){
      if(!equal(x.h,child.f))continue;
      const map=invariant(main.f,x);
      if(map&&verifies(main,map,child))return map;
    }
  }
  return {pair,projection,coordinates};
}
