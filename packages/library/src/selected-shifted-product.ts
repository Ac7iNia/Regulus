import {mathLimits} from '@projective3d/contracts';
import {times,plus} from './polynomial.ts';
import {add,common,compare,divide,negate,one,selectedInterval,trim,zero,type Interval,type Poly} from './roots.ts';
import {stride} from './selected-separation.ts';

type Root={f:Poly;interval:Interval};
type Tools={
  small:(a:Poly,bits:bigint)=>boolean;
  sums:(p:Poly,n:number)=>Poly;
  fromSums:(s:Poly)=>Poly;
  interpolator:(h:Poly)=>(s:Poly)=>Poly;
  verifies:(a:Root,p:Poly,b:Root)=>boolean;
};
const limit=mathLimits.extendedJoinedDegreeLimit;
const integral=(p:Poly,bits:bigint)=>p.every(([x,d])=>d===1n&&x>-(1n<<bits)&&x<1n<<bits);
const even=(p:Poly)=>p.length>=3&&p.length<=25&&p[0][0]!==0n&&integral(p,64n)&&stride(p)%2===0;
const compress=(p:Poly,s:number)=>p.filter((_,i)=>!(i%s));
function expand(p:Poly,s:number,offset=0){
  const r:Poly=Array(Math.max(0,s*(p.length-1)+1+offset)).fill(zero);
  p.forEach((q,i)=>r[i*s+offset]=q);
  return trim(r);
}
function shift(p:Poly,c:1|-1){
  const r=p.slice();
  for(let i=r.length-2;i>=0;i--)for(let j=i;j<r.length-1;j++)
    r[j]=plus(r[j],c===1?r[j+1]:negate(r[j+1]));
  return r;
}

// If a trace vanished, start later. For distinct nonzero roots the
// Hankel matrix of any 2m consecutive traces has a Vandermonde
// factorization. Fraction-free elimination recovers the monic recurrence.
function recurrence(t:bigint[],m:number):Poly|undefined{
  const rows=Array.from({length:m},(_,i)=>[...t.slice(i,i+m),-t[i+m]]);
  const bound=1n<<16384n;
  let prev=1n;
  for(let k=0;k<m;k++){
    const p=rows.findIndex((r,i)=>i>=k&&r[k]!==0n);
    if(p<0)return;
    [rows[k],rows[p]]=[rows[p],rows[k]];
    const pivot=rows[k][k];
    for(let i=k+1;i<m;i++)for(let j=k+1;j<=m;j++){
      const v=rows[i][j]*pivot-rows[i][k]*rows[k][j];
      if(v%prev||v>=bound||v<=-bound)return;
      rows[i][j]=v/prev;
    }
    prev=pivot;
  }
  const f:Poly=Array(m).fill(zero).concat([one]);
  for(let i=m-1;i>=0;i--){
    let v=rows[i][m];
    for(let j=i+1;j<m;j++)v-=rows[i][j]*f[j][0];
    if(v%rows[i][i])return;
    f[i]=[v/rows[i][i],1n];
  }
  return f;
}

// T=(X+1)Y. The two original equations are even, so X/Y and Y/X
// both collide under simultaneous sign reversal. With s the stride
// of Y, work in U=T^s and retain the full signed T on serialization.
export function shiftedProducts({small,sums,fromSums,interpolator,verifies}:Tools){
  function missing(product:Poly,known:Poly,m:number){
    const n=2*m+16;
    const b=sums(known,n);
    const first=b.slice(1,m+1).every(c=>c[0]);
    const offset=first?0:Array.from({length:17},(_,i)=>i).find(i=>b.slice(i,i+2*m).every(c=>c[0]));
    if(offset===undefined)return;
    const values=sums(product,first?m:offset+2*m-1).slice(offset).map((v,i)=>divide(v,b[i+offset]));
    if(!integral(values,8192n))return;
    const f=first?fromSums(values):recurrence(values.map(c=>c[0]),m);
    if(f&&integral(f,768n)&&f[0][0])return f;
  }
  function recover(f:Poly,known:Poly,left:boolean){
    const m=(f.length-1)/(known.length-1);
    if(left)return missing(f,shift(known,-1),m);
    const s=stride(known);
    if(stride(f)%s||m*s>128)return;
    const h=missing(compress(f,s),compress(known,s),m);
    if(!h)return;
    // h((1+X)^s) vanishes at both X and -X. The even and odd
    // parts have the common factor g(X^2) defining X.
    const p=shift(expand(h,s),1);
    const g=common(trim(compress(p,2)),trim(compress(p.slice(1),2)));
    if(2*(g.length-1)===m)return expand(g,2);
  }
  const equal=(a:Poly|undefined,b:Poly)=>a?.length===b.length&&a.every((c,i)=>!compare(c,b[i]));
  function chart(x:Poly,y:Poly){
    const m=x.length-1,n=y.length-1,s=stride(y),r=m*n/s;
    if(m*s>128||r>80)return;
    const a=shift(x,-1);
    if(!a[0][0])return;
    const u=sums(a,m*n),v=sums(compress(y,s),r);
    const h=fromSums(v.map((c,i)=>times(c,u[s*i])));
    if(!integral(h,BigInt(Math.min(768,Math.floor(8192/r)))))return;
    return {f:expand(h,s),maps:()=>{
      const interpolate=interpolator(h);
      const trace=(side:1|-1)=>v.slice(0,r).map((c,i)=>
        times(c,i===0&&side===-1?negate(divide(a[1],a[0])):u[s*i+side]));
      const left=expand(add(interpolate(trace(1)),[negate(one)]),s);
      const right=expand(interpolate(trace(-1)),s,1);
      if(small(left,2048n)&&small(right,2048n))return [left,right];
    }};
  }
  function pair(a:Root,b:Root){
    const n=(a.f.length-1)*(b.f.length-1);
    if(n<=128||n>limit||!even(a.f)||!even(b.f)||stride(a.f)===a.f.length-1&&stride(b.f)===b.f.length-1)return;
    for(const swap of [stride(a.f)>stride(b.f),stride(a.f)<=stride(b.f)]){
      const [x,y]=swap?[b,a]:[a,b];
      try{
        const data=chart(x.f,y.f);
        if(!data||!equal(recover(data.f,x.f,true),y.f)||!equal(recover(data.f,y.f,false),x.f))continue;
        // The X roots come in opposite pairs. Choose the translation
        // nearer zero, keeping high powers small in the selected chart.
        const reflect=x.interval[0][0]>0n;
        const ends=x.interval.flatMap(t=>y.interval.map(u=>times(plus(reflect?negate(t):t,one),u))).sort((a,b)=>Number(compare(a,b)));
        const root={f:data.f,interval:selectedInterval(data.f,ends[0],ends[3])};
        const maps=data.maps();
        if(maps&&reflect)maps[0]=maps[0].map(negate);
        if(maps&&verifies(root,maps[0],x)&&verifies(root,maps[1],y))
          return {...root,maps:swap?maps.reverse():maps};
      }catch{/* A collision or exhausted inverse leaves the old separators available. */}
    }
  }
  function projection(main:Root,child:Root){
    const n=main.f.length-1,m=n/(child.f.length-1);
    if(n<=128||n>limit||!Number.isInteger(m)||m<2||m>24||!even(child.f)||stride(main.f)%2||!integral(main.f,768n))return;
    for(const left of [true,false]){
      const p=recover(main.f,child.f,left);
      if(!p||!even(p))continue;
      const data=left?chart(child.f,p):chart(p,child.f);
      if(!data||!equal(data.f,main.f))continue;
      const image=data.maps()?.[left?0:1];
      if(image)for(const q of [image,image.map(negate)])if(verifies(main,q,child))return q;
    }
  }
  return {pair,projection};
}
