import {mathLimits} from '@projective3d/contracts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {certifiedNonRealDisks,refineNonRealDisk,type RootDisk} from './isolated-disks.ts';
import {coefficient,gcd,times,type Polynomial as P} from './polynomial.ts';
import {add,common,compare,encode,negate,one,rootTest,scale,selectedInterval,valueAt,zero,type Interval,type Poly} from './roots.ts';
import {powerBounds} from './selected-field.ts';
import {residueProduct} from './selected-quotient.ts';

export type IsolatedParameter={coefficients:readonly string[]}&(
  {disk:RootDisk;interval?:never}|{interval:readonly [string,string];disk?:never});

const abs=(x:bigint)=>x<0n?-x:x;
const log=(n:bigint)=>n<=1n?0:(n-1n).toString(2).length;
const lcm=(a:bigint,b:bigint)=>a/gcd(a,b)*b;
export function rationalEntry(s:string){
  if(typeof s!=='string'||s.length>2500||!/^-?\d+(?:\/[1-9]\d*)?$/.test(s))throw new Error('需要有理数坐标');
  const x=coefficient(s);
  if(oversizedCoefficient(x)||gcd(...x)!==1n||encode(x)!==s)throw new Error('需要约化的有理数坐标');
  return x;
}

export type Embedding={f:Poly;radius:number;scale:number}&(
  {disk:RootDisk;mirror:RootDisk}|{range:Interval});
export function certifiedParameter(r:Ring,p:IsolatedParameter):Embedding{
  const {coefficients,disk,interval}=p;
  if(!Array.isArray(coefficients)||coefficients.length<2||
      coefficients.length>mathLimits.extendedIsolatedDegreeLimit+1||
      (disk===undefined)===(interval===undefined))throw new Error('隔离参数格式无效');
  const f=Array.from(coefficients,rationalEntry),n=f.length-1;
  r.spend(n*n);
  let denominator=1n,radius=0;
  for(const [i,[a,b]] of f.entries())if(a&&i<n){
    denominator=lcm(denominator,b);
    if(denominator>=1n<<8192n)throw new Error('选根公分母过大');
    // |a_i| <= R^(n-i)/n implies every root has modulus <= R.
    radius=Math.max(radius,Math.ceil(log((abs(a)*BigInt(n)+b-1n)/b)/(n-i)));
  }
  if(compare(f[n],one)||common(f,f.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]))).length!==1)
    throw new Error('需要首一无重选根多项式');
  const base={f,radius,scale:log(denominator)};
  if(disk!==undefined){
    if(!Array.isArray(disk)||disk.length!==4||typeof disk[1]!=='string'||disk[1].length>640)
      throw new Error('隔离盘无效');
    const [x,y,s,d]=disk,mirror:RootDisk=[x,String(-BigInt(y)),s,d];
    if(!certifiedNonRealDisks(f,BigInt(y)<0n?[disk,mirror]:[mirror,disk],r))
      throw new Error('隔离盘未通过选根核验');
    return {...base,disk,mirror};
  }
  if(!Array.isArray(interval)||interval.length!==2)throw new Error('实根隔离区间无效');
  const [a,b]=interval.map(rationalEntry);
  if(!compare(a,b)&&valueAt(f,a)[0])throw new Error('所选实数不是多项式的根');
  const range:Interval=compare(a,b)?selectedInterval(f,a,b):[a,b];
  return {...base,range};
}

// Let D clear the coefficients of p and the denominators needed to
// make each generator integral. Then D*p is an algebraic integer of
// degree <= N, all of whose conjugates have modulus <= 2^H. Unless p
// vanishes, the nonzero integral norm gives |p| >= 2^(-H*(N-1))/D.
function separation(p:P,roots:Embedding[]){
  const powers=roots.map(()=>0);
  let denominator=1n,height=0;
  for(const {powers:m,value:[a,b]} of p.values()){
    denominator=lcm(denominator,b);
    if(denominator>=1n<<1792n)return Infinity;
    let h=log(abs(a));
    for(const [i,k] of m.entries())if(k){
      powers[i]=Math.max(powers[i],k);
      h+=k*roots[i].radius;
    }
    height=Math.max(height,h);
  }
  let scale=log(denominator),degree=1;
  for(const [i,k] of powers.entries())if(k){
    scale+=k*roots[i].scale;
    degree*=roots[i].f.length-1;
    if(!Number.isSafeInteger(degree))return Infinity;
  }
  const bound=scale+(degree-1)*(height+scale+log(BigInt(p.size)));
  return Number.isSafeInteger(bound)?bound:Infinity;
}

// Centres and L1 error radii all have the same dyadic denominator.
type Ball=readonly [bigint,bigint,bigint];
function evaluate(r:Ring,p:P,roots:Embedding[],bits:number){
  const unit=1n<<BigInt(bits);
  function root(t:Embedding):Ball{
    if('disk' in t){
      const row=bits<=96?t.disk:refineNonRealDisk(t.f,t.disk,bits,r);
      if(!row)throw new Error('复根细化在预算内未决');
      const [a,b,s,d]=row.map(BigInt);
      return [a*unit/d,b*unit/d,2n*s*unit/d+3n];
    }
    const [a,b]=t.range;
    if(!compare(a,b)||t.f.length===2){
      const [n,d]=t.f.length===2?[-t.f[0][0],t.f[0][1]]:a;
      return [n*unit/d,0n,1n];
    }
    r.spend(t.f.length*bits);
    const [lo,hi]=powerBounds(t.f,t.range,BigInt(bits))[1];
    return [lo,0n,hi-lo];
  }
  const size=([x,y]:Ball)=>abs(x)+abs(y);
  function mul(a:Ball,b:Ball):Ball{
    const [x,y,s]=a,[u,v,t]=b;
    const width=Math.max(log(size(a)+s),log(size(b)+t));
    if(width>16384)throw new Error('隔离盘乘积超出位长预算');
    r.spend(1+Math.ceil(width/256)**2);
    return [(x*u-y*v)/unit,(x*v+y*u)/unit,(s*size(b)+t*size(a)+s*t)/unit+3n];
  }
  const powers=roots.map(()=>new Map<number,Ball>());
  function power(i:number,k:number):Ball{
    let v=powers[i].get(k);
    if(v)return v;
    if(k===1)v=root(roots[i]);
    else{
      const t=power(i,k>>1);
      v=mul(t,t);
      if(k%2)v=mul(v,power(i,1));
    }
    powers[i].set(k,v);
    return v;
  }
  let x=0n,y=0n,s=0n;
  for(const {powers:m,value:[n,d]} of p.values()){
    let v:Ball=[n*unit/d,0n,1n];
    for(const [i,k] of m.entries())if(k)v=mul(v,power(i,k));
    x+=v[0];y+=v[1];s+=v[2];
  }
  return {x,y,centre:abs(x)+abs(y),error:s};
}

// A selected factor can annihilate a residue which is nonzero in the
// full tensor quotient. Its own disk proof selects that factor alone.
function factorZero(r:Ring,t:Embedding,p:Poly){
  if(!p.length)return true;
  r.spend(1+t.f.length*p.length);
  const g=common(t.f,p);
  if(g.length===1)return false;
  if('range' in t)return rootTest(g)(t.range);
  const pair=BigInt(t.disk[1])<0n?[t.disk,t.mirror]:[t.mirror,t.disk];
  if(certifiedNonRealDisks(g,pair,r))return true;
}

// For U(X)Y-V(X), certify that V/U lies strictly in Y's disk and
// satisfies its defining equation. Test the latter by homogeneous
// Horner modulo X's equation, never by a small numerical residual.
function rationalImage(r:Ring,p:P,roots:Embedding[],axes:Set<number>){
  for(const {value} of p.values())if(value.some(q=>abs(q)>=1n<<64n))return false;
  for(const j of axes){
    const y=roots[j];
    if(!('disk' in y)||[...p.values()].some(t=>t.powers[j]>1))continue;
    const i=[...axes].find(k=>k!==j)!,x=roots[i];
    const u:P=new Map(),v:P=new Map(),a:Poly=[],b:Poly=[];
    for(const {value,powers} of p.values()){
      const d=powers[i],linear=powers[j],row=linear?a:b,q=linear?value:negate(value);
      while(row.length<=d)row.push(zero);
      row[d]=q;
      const m=powers.slice();m[j]=0;
      (linear?u:v).set(m.join(),{powers:m,value:q});
    }
    const [h,k,radius,den]=y.disk.map(BigInt);
    const A=evaluate(r,u,roots,192),B=evaluate(r,v,roots,192);
    const lower=(abs(A.x)>abs(A.y)?abs(A.x):abs(A.y))-A.error;
    const upper=abs(B.x*den-h*A.x+k*A.y)+abs(B.y*den-h*A.y-k*A.x)+
      den*B.error+(abs(h)+abs(k))*A.error;
    if(upper>=radius*lower)continue;
    const product=(s:Poly,t:Poly)=>{
      r.spend(1+s.length*t.length);
      return residueProduct(x.f,s,t);
    };
    let value=[one],power=[one];
    for(let l=y.f.length-2;l>=0;l--){
      value=product(value,b);
      power=product(power,a);
      if(y.f[l][0])value=add(value,scale(power,y.f[l]));
      if(value.some(oversizedCoefficient)||power.some(oversizedCoefficient))return false;
    }
    if(factorZero(r,x,value))return true;
  }
  return false;
}

export function selectedZero(r:Ring,p:P,roots:Embedding[]){
  if(!p.size)return true;
  if(p.size===1&&[...p.values()][0].powers.every(k=>!k))return false;
  let bound:number|undefined;
  for(const bits of [96,192,384,768,1280,1792]){
    r.spend(p.size*(1+roots.length));
    const {centre,error}=evaluate(r,p,roots,bits);
    if(centre>error)return false;
    bound??=separation(p,roots);
    if(bits===96){
      const axes=new Set<number>();
      for(const {powers} of p.values())powers.forEach((k,i)=>{if(k)axes.add(i);});
      if(axes.size===1){
        const [i]=axes,q:Poly=[];
        for(const {powers,value} of p.values()){
          while(q.length<=powers[i])q.push(zero);
          q[powers[i]]=value;
        }
        const answer=factorZero(r,roots[i],q);
        if(answer!==undefined)return answer;
      }else if(axes.size===2&&bound>768&&rationalImage(r,p,roots,axes))return true;
    }
    if(bound<=bits&&centre+error<1n<<BigInt(bits-bound))return true;
  }
  throw new Error('所选复嵌入未能在预算内判零');
}
