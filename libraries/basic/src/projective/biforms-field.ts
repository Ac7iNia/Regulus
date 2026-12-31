import type {ExactComplexInput,GeometryValue} from '@projective3d/contracts';
import {coefficient,divide,encode,plus,times,univariate as U,type Rational as Q} from '@projective3d/library';

// Exact Gaussian rationals. Homogeneous forms retain their declared
// degree, including all trailing zeros (roots at infinity).
export type C=readonly [Q,Q];
export type Poly=C[];
export type Form=Poly[];
export type Pair=[C,C];
export const Z:C=[U.zero,U.zero],O:C=[U.one,U.zero];
export const scalar=(n:number):C=>[[BigInt(n),1n],U.zero];
export const empty=(n:number):Poly=>Array(n).fill(Z);
export const isZero=([r,i]:C)=>!r[0]&&!i[0];
export const neg=([r,i]:C):C=>[U.negate(r),U.negate(i)];
export class Invalid extends Error{}
export class Limited extends Error{}
const limit=1n<<4095n;
function check(a:C):C{
  for(const [n,d] of a)if(n>=limit||n<=-limit||d>=limit)throw new Limited('对应的精确系数超出计算范围');
  return a;
}
export const sum=(a:C,b:C)=>check([plus(a[0],b[0]),plus(a[1],b[1])]);
export const sub=(a:C,b:C)=>sum(a,neg(b));
export function mul([a,b]:C,[c,d]:C):C{
  if(!b[0]&&!d[0])return check([times(a,c),U.zero]);
  return check([U.difference(times(a,c),times(b,d)),plus(times(a,d),times(b,c))]);
}
export function div(a:C,[c,d]:C):C{
  if(!c[0]&&!d[0])throw new Invalid('对应的分母为零');
  if(!d[0])return check([divide(a[0],c),divide(a[1],c)]);
  const norm=plus(times(c,c),times(d,d));
  return mul(a,[divide(c,norm),divide(U.negate(d),norm)]);
}
export const transpose=(p:Form)=>p[0].map((_,j)=>p.map(row=>row[j]));
export function normalized(p:Form,message='双齐次对应不能恒为零'):Form{
  const d=p.flat().find(z=>!isZero(z));
  if(!d)throw new Invalid(message);
  return p.map(row=>row.map(a=>div(a,d)));
}
function read(z:ExactComplexInput):C{
  function q(s:string){
    if(s.length>1300||!/^[-+]?\d+(?:\/[1-9]\d*)?$/.test(s))throw new Limited('请使用有理数或实部和虚部均为有理数的复数');
    return coefficient(s);
  }
  return check(typeof z==='string'?[q(z),U.zero]:[q(z[0]),q(z[1])]);
}
export function entries(v:GeometryValue):Form{
  const m=v.matrix;
  if(!m||v.approximate)throw new Limited('对应需要精确矩阵');
  if(m.dimension||!m.entries.length||!m.entries[0].length||m.entries.some(row=>row.length!==m.entries[0].length))
    throw new Invalid('请使用无量纲矩阵');
  if(m.entries.length>17||m.entries[0].length>17)throw new Limited('对应的单侧次数不能超过 16');
  return m.entries.map(row=>row.map(read));
}
export function matrix(p:Form):GeometryValue{
  return {kind:'matrix',points:[],matrix:{dimension:0,entries:p.map(row=>row.map(([r,i])=>[encode(r),encode(i)]))}};
}
export function parameter([a,b]:Poly):Pair{
  if(!isZero(b))return [div(a,b),O];
  if(!isZero(a))return [O,Z];
  throw new Invalid('齐次参数不能同时为零');
}
export function evaluate(p:Poly,x:C){
  return p.reduceRight((s,c)=>sum(mul(s,x),c),Z);
}
export function fiber(f:Form,[a,b]:Pair){
  if(isZero(b))return f.at(-1)!;
  return transpose(f).map(row=>evaluate(row,a));
}
export function diagonal(f:Form){
  const p=empty(f.length+f[0].length-1);
  f.forEach((row,i)=>row.forEach((x,j)=>p[i+j]=sum(p[i+j],x)));
  if(p.every(isZero))throw new Invalid('对角线是对应的分量, 所有参数都是不动点');
  return p;
}

export function trim(p:Poly){
  while(p.length&&isZero(p.at(-1)!))p.pop();
  return p;
}
export function product(a:Poly,b:Poly){
  const p=empty(a.length+b.length-1);
  a.forEach((u,i)=>b.forEach((v,j)=>p[i+j]=sum(p[i+j],mul(u,v))));
  return p;
}
export function minus(a:Poly,b:Poly){
  return empty(Math.max(a.length,b.length)).map((_,i)=>sub(a[i]??Z,b[i]??Z));
}
function divRem(a:Poly,b:Poly){
  if(!b.length||isZero(b.at(-1)!))throw new Invalid('多项式除数不能为零');
  const r=trim(a.slice()),q=empty(Math.max(0,r.length-b.length+1));
  while(r.length>=b.length){
    const i=r.length-b.length;
    q[i]=div(r.at(-1)!,b.at(-1)!);
    for(let j=0;j<b.length;j++)r[i+j]=sub(r[i+j],mul(b[j],q[i]));
    trim(r);
  }
  return {q,r};
}
export function exact(a:Poly,b:Poly){
  const {q,r}=divRem(a,b);
  if(r.length)throw new Limited('未能验证多项式整除');
  return q;
}
export function gcd(a:Poly,b:Poly){
  a=trim(a.slice());b=trim(b.slice());
  while(b.length)[a,b]=[b,divRem(a,b).r];
  return a.map(c=>div(c,a.at(-1)!));
}
function sqrtQ([n,d]:Q):Q|undefined{
  if(n<0n)return;
  function root(t:bigint){
    if(!t)return 0n;
    let x=1n<<BigInt(Math.ceil(t.toString(2).length/2));
    for(;;){
      const y=(x+t/x)/2n;
      if(y>=x)return x;
      x=y;
    }
  }
  const a=root(n),b=root(d);
  if(a*a===n&&b*b===d)return [a,b];
}
export function sqrt([a,b]:C):C|undefined{
  if(!b[0]){
    const r=sqrtQ(a[0]<0n?U.negate(a):a);
    if(r)return a[0]<0n?[U.zero,r]:[r,U.zero];
    return;
  }
  const norm=sqrtQ(plus(times(a,a),times(b,b)));
  const re=norm&&sqrtQ(times(plus(norm,a),[1n,2n]));
  if(re?.[0])return check([re,divide(b,plus(re,re))]);
}
function split(p:Poly):Poly[]{
  const out:Poly[]=[];
  // An iterated double cover can split through u² even if there are
  // no rational roots in u. Only recurse on strictly smaller factors.
  if(p.length>3&&p.every((z,i)=>!(i%2)||isZero(z))){
    const reduced=split(p.filter((_,i)=>!(i%2)));
    if(reduced.length>1)return reduced.flatMap(q=>split(q.flatMap(z=>[z,Z]).slice(0,-1)));
  }
  if(p.length>3&&p.every(z=>!z[1][0])){
    let roots:Q[];
    // Isolation only refines this already verified square-free layer.
    // If it runs out of budget the entire layer still carries its multiplicity.
    try{roots=U.rationalRoots(p.map(z=>z[0]));}
    catch{return [p];}
    for(const a of roots){
      const f:Poly=[[U.negate(a),U.zero],O];
      p=exact(p,f);out.push(f);
    }
  }
  if(p.length===3){
    const [a,b,c]=p,d=sqrt(sub(mul(b,b),mul(scalar(4),mul(a,c))));
    if(d){
      const f=[div(sum(b,d),mul(scalar(2),c)),O];
      out.push(f);
      p=exact(p,f);
    }
  }
  if(p.length>1)out.push(p);
  return out;
}
// Square-free layers over Q(i). The coefficient row [1,0] represents
// the homogeneous coordinate v and not a constant in this operation.
export function factors(p:Poly){
  const finite=trim(p.slice());
  if(!finite.length)throw new Invalid('整条参数直线均满足方程, 没有有限根集');
  const out:Poly[]=[];
  let repeated=gcd(finite,finite.slice(1).map((z,i)=>mul(z,scalar(i+1))));
  let distinct=exact(finite,repeated);
  for(let m=1;distinct.length>1;m++){
    const next=gcd(distinct,repeated),part=exact(distinct,next);
    const pieces=split(part);
    for(let i=0;i<m;i++)out.push(...pieces);
    distinct=next;repeated=exact(repeated,next);
  }
  for(let j=finite.length;j<p.length;j++)out.push([O,Z]);
  return out;
}
