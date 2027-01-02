import {mathLimits} from '@projective3d/contracts';
import {fraction,gcd,plus,times} from './polynomial.ts';
import {common,compare,difference,divide,divRem,negate,one,quotient,selectedInterval,trim,zero,type Interval,type Poly} from './roots.ts';
import {interpolationQuotient,residueProduct} from './selected-quotient.ts';

type Generator={f:Poly;interval:Interval};
type Verify=(g:Generator,image:Poly,child:Generator)=>boolean;
const limit=mathLimits.extendedJoinedDegreeLimit;
const bits=(v:bigint)=>v?(v<0n?-v:v).toString(2).length:0;
const bounded=(p:Poly,b:number)=>p.every(([v,d])=>bits(v)<=b&&bits(d)<=b);
function fits(f:Poly){
  if(!bounded(f,768))return false;
  let den=1n;
  for(const [,v] of f){
    den=den/gcd(den,v)*v;
    if(bits(den)>8192)return false;
  }
  return f.reduce((sum,[v,q])=>sum+bits(v*(den/q)),0)<=8192;
}

// x and s*y satisfy exactly the same monic polynomial. The d pairs
// x=s*y all map to T=1 and must be removed, including their mixed traces.
export function diagonalSign(a:Poly,b:Poly){
  if(a.length!==b.length)return;
  if(a.every((q,i)=>!compare(q,b[i])))return one;
  if(a.every((q,i)=>!compare(q,(a.length-1-i)%2?negate(b[i]):b[i])))return negate(one);
}

// Work with integral roots x and c/y for c=g(0). No rational Newton
// recurrence and no accidental truncation of the reciprocal coefficients.
function powers(f:bigint[],n:number){
  const d=f.length-1,p=[BigInt(d)];
  for(let k=1;k<=n;k++){
    let v=0n;
    for(let j=1;j<=Math.min(k,d);j++)if(f[d-j])v-=f[d-j]*(k===j?BigInt(k):p[k-j]);
    if(bits(v)>8192)return;
    p.push(v);
  }
  return p;
}

function resolvent(a:Poly,b:Poly,omit:boolean){
  const d=a.length-1,e=b.length-1,n=d*(e-Number(omit));
  if(d<2||e<2||n>limit||!a[0][0]||!b[0][0]||
    [a,b].some(p=>!bounded(p,256)||p.some(([,v])=>v!==1n)))return;
  const c=b[0][0],scales=[1n];
  for(let i=1;i<=n;i++){
    const next=scales[i-1]*c;
    if(bits(next)>8192)return;
    scales.push(next);
  }
  const x=powers(a.map(([v])=>v),n);
  const y=powers(b.map((_,i)=>i===e?1n:b[e-i][0]*scales[e-i-1]),n);
  if(!x||!y)return;
  // h is the characteristic polynomial of U=c*x/y. The weighted
  // trace gives x*h'(U) by partial fractions, with no division by x.
  const traces=x.map((v,k)=>v*y[k]-(omit?BigInt(d)*scales[k]:0n));
  const h=Array<bigint>(n+1).fill(0n);
  h[n]=1n;
  for(let k=1;k<=n;k++){
    let v=0n;
    for(let j=1;j<=k;j++)v-=traces[j]*h[n-k+j];
    if(v%BigInt(k)||bits(v)>8192)return;
    h[n-k]=v/BigInt(k);
  }
  const full=h.map((v,i)=>fraction(v,scales[n-i]));
  // Charge each actual nonzero entry of the primitive integer row.
  // A large common denominator is not free even when all ratios are small.
  if(!fits(full))return;
  const derivative=full.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]));
  // A simple selected value can coexist with other, repeated ratios.
  // Retain only multiplicity-one factors. Never average coordinates on
  // a repeated fiber. Automatic conjugate replay uses the full chart.
  let f=full;
  if(!omit){
    const repeated=common(full,derivative);
    if(repeated.length>1){
      const support=quotient(full,repeated);
      f=quotient(support,common(support,repeated));
      if(f.length<3||!fits(f))return;
    }
  }
  return {f,images:()=>{
    const p=Array<bigint>(n).fill(0n);
    for(let k=0;k<n;k++){
      const moment=x[k+1]*y[k]-(omit?x[1]*scales[k]:0n);
      if(moment)for(let j=k+1;j<=n;j++)p[j-k-1]+=h[j]*moment;
    }
    if(p.some(v=>bits(v)>8192))return;
    const numerator=p.map((v,i)=>fraction(v,scales[n-i-1]));
    // Use the original derivative: the discarded roots still contribute
    // to its value and to the numerator at every retained simple root.
    const left=interpolationQuotient(f,f===full?numerator:divRem(numerator,f).r,derivative);
    if(!left.length||!bounded(left,2048))return;
    // y=x/T. Subtract a multiple of f to make the division exact.
    const factor=divide(left[0],f[0]);
    const right=trim(f.slice(1).map((q,i)=>difference(left[i+1]??zero,times(factor,q))));
    if(!bounded(right,2048))return;
    const check=residueProduct(f,[zero,one],right);
    if(check.length===left.length&&check.every((q,i)=>!compare(q,left[i])))return [left,right];
  }};
}

// In a full product the inverse power sums of either input determine the
// other polynomial on a cold read. Zero traces leave that reconstruction
// ambiguous. The explicit witness API does not need a reversible chart.
function moments(f:Poly,n:number,reverse:boolean){
  const d=f.length-1,lead=f[reverse?0:d];
  if(!lead[0])return;
  const t:Poly=[[BigInt(d),1n]];
  for(let k=1;k<=n;k++){
    let v=zero;
    for(let j=1;j<=Math.min(k,d);j++){
      const c=f[reverse?j:d-j];
      if(c[0])v=difference(v,times(c,j===k?[BigInt(k),1n]:t[k-j]));
    }
    t.push(divide(v,lead));
    if(!bounded([t[k]],8192))return;
  }
  return t;
}
function reversible(a:Poly,b:Poly){
  const m=a.length-1,n=b.length-1;
  return m*n>128&&m*n<=limit&&Math.max(m,n)<=64&&bounded(a,256)&&bounded(b,256)&&
    a.every(c=>c[1]===1n)&&b.every(c=>c[1]===1n)&&
    moments(a,n,true)?.every(c=>c[0])&&moments(b,m,true)?.every(c=>c[0]);
}

// Seek Y D(T)=N(T), T=X/Y, in Q[X,Y]/(a,b). Multiplying by Y^k
// clears every denominator. Each column is a reduced tensor monomial,
// followed by the transformation coefficients needed to recover D,N.
// If no short relation exists, ordinary trace interpolation still applies.
function shortMaps(f:Poly,a:Poly,b:Poly){
  const d=a.length-1,e=b.length-1,k=Math.max(d,e)+1,n=d*e;
  if(k>24||n!==f.length-1)return;
  const zeros=(m:number)=>Array<bigint>(m).fill(0n);
  const basis=(p:Poly)=>{
    const m=p.length-1,v=[zeros(m)];
    v[0][0]=1n;
    for(let j=0;j<=k;j++){
      const u=v[j];
      const next=u.map((_,i)=>(u[i-1]??0n)-u[m-1]*p[i][0]);
      if(next.some(c=>bits(c)>1024))return;
      v.push(next);
    }
    return v;
  };
  const x=basis(a),y=basis(b),rows=new Map<number,bigint[]>();
  if(!x||!y)return;
  const bound=1n<<1024n;
  for(let j=0;j<2*k+2;j++){
    const i=j>>1,den=j%2===0,v=zeros(n+2*k+2);
    for(let t=0;t<d;t++)if(x[i][t])for(let r=0;r<e;r++)
      v[t*e+r]=x[i][t]*y[k-i+Number(den)][r];
    v[n+j]=den?1n:-1n;
    let pivot=0;
    while(pivot<n){
      if(!v[pivot]){pivot++;continue;}
      const row=rows.get(pivot);
      if(!row){rows.set(pivot,v);break;}
      const g=gcd(v[pivot],row[pivot]),l=row[pivot]/g,r=v[pivot]/g;
      for(let h=pivot;h<v.length;h++){
        v[h]=l*v[h]-r*row[h];
        if(v[h]>=bound||v[h]<=-bound)return;
      }
      pivot++;
    }
    if(pivot!==n)continue;
    const D:Poly=[],N:Poly=[];
    for(let h=n;h<v.length;h+=2){D.push([v[h],1n]);N.push([v[h+1],1n]);}
    if(!trim(D).length||!trim(N).length)return;
    try{
      const right=interpolationQuotient(f,N,D),left=residueProduct(f,[zero,one],right);
      if(bounded(left,2048)&&bounded(right,2048))return [left,right];
    }catch{/* A nonunit or a tall short relation does not exclude interpolation. */}
    return;
  }
}

export function ratioPair(a:Generator,b:Generator,verify:Verify,automatic=false){
  const sign=diagonalSign(a.f,b.f);
  const [lo,hi]=b.interval;
  if(lo[0]*hi[0]<=0n)return;
  if(automatic&&!sign&&!reversible(a.f,b.f))return;
  const data=resolvent(a.f,sign?a.f:b.f,!!sign);
  if(!data)return;
  const {f}=data;
  if(automatic&&!sign&&f.length-1!==(a.f.length-1)*(b.f.length-1))return;
  const bounds=a.interval.flatMap(x=>b.interval.map(y=>divide(x,times(sign??one,y))))
    .sort((u,v)=>Number(compare(u,v)));
  const bracket=selectedInterval(f,bounds[0],bounds[3]);
  const interval:Interval=compare(...bracket)?bracket:[bounds[0],bounds[3]];
  const maps=(automatic&&!sign?shortMaps(f,a.f,b.f):undefined)??data.images();
  if(!maps)return;
  if(sign?.[0]===-1n)maps[1]=maps[1].map(negate);
  if(verify({f,interval},maps[0],a)&&verify({f,interval},maps[1],b))
    return {f,interval,maps,sign:sign??one};
}

// For T=X/Y, Tr(T^k)=Tr(X^k)Tr(Y^-k). With X known, use 1/T
// instead. Newton's recurrence proposes the absent polynomial. Rebuild
// the entire resolvent and certify the requested root before using a map.
function independentProjection(main:Generator,child:Generator,verify:Verify){
  const d=child.f.length-1,n=main.f.length-1,e=n/d;
  if(n<=128||n>limit||d<2||e<2||n%d||Math.max(d,e)>64||!fits(main.f)||
    !bounded(child.f,256)||child.f.some(c=>c[1]!==1n))return;
  const t=moments(child.f,e,true);
  if(!t?.every(c=>c[0]))return;
  for(const left of [true,false]){
    const s=moments(main.f,e,left);
    if(!s)continue;
    const f:Poly=Array(e).fill(zero).concat([one]);
    for(let i=1;i<=e;i++){
      s[i]=divide(s[i],t[i]);
      if(s[i][1]!==1n||!bounded([s[i]],8192))break;
      let sum=zero;
      for(let j=1;j<=i;j++)sum=plus(sum,times(s[j],f[e-i+j]));
      const c=fraction(-sum[0],BigInt(i));
      if(c[1]!==1n||!bounded([c],256))break;
      f[e-i]=c;
    }
    if(!f[0][0])continue;
    const [a,b]=left?[child.f,f]:[f,child.f];
    const data=resolvent(a,b,false);
    if(!data||data.f.length!==n+1||data.f.some((v,i)=>compare(v,main.f[i])))continue;
    const p=(shortMaps(main.f,a,b)??data.images())?.[left?0:1];
    if(p&&verify(main,p,child))return p;
  }
}

// A saved quotient of two distinct conjugates is invariant under
// simultaneous reflection. Both orientations still need the child's
// original polynomial and strict bracket, even after a cold restart.
export function ratioProjection(main:Generator,child:Generator,verify:Verify){
  const d=child.f.length-1,n=main.f.length-1;
  if(n!==d*(d-1)||compare(main.f[0],one)||
    main.f.some((v,i)=>compare(v,main.f[n-i])))return independentProjection(main,child,verify);
  const data=resolvent(child.f,child.f,true);
  if(!data||data.f.some((v,i)=>compare(v,main.f[i])))return;
  return data.images()?.find(p=>verify(main,p,child));
}
