import type {KernelResponse} from '@projective3d/contracts';
import {decimalRatio} from './binary-source.ts';

// A binary64 is an exact multiple of 2^-1074.
// Keep a further 206 fractional bits for range reduction (including the
// largest finite angles), square roots, directed divisions and series.
export const extraBits=206n,unit=1n<<(1074n+extraBits);
const fractionBits=1074n+extraBits;
type I=[bigint,bigint];
const min=(a:bigint,b:bigint)=>a<b?a:b,max=(a:bigint,b:bigint)=>a>b?a:b;
const exact=(x:bigint):I=>[x,x],one=exact(unit);
const abs=(x:bigint)=>x<0n?-x:x;
const mag=([a,b]:I)=>max(-a,b);
const plus=([a,b]:I,[c,d]:I):I=>[a+c,b+d];
const minus=([a,b]:I,[c,d]:I):I=>[a-d,b-c];
const neg=([a,b]:I):I=>[-b,-a];
const pad=([a,b]:I,r:bigint):I=>[a-r,b+r];
const times=([a,b]:I,k:bigint):I=>k>=0n?[a*k,b*k]:[b*k,a*k];
const floor=(a:bigint,b:bigint)=>a<0n?(a-b+1n)/b:a/b; // b > 0
const over=([a,b]:I,n:bigint):I=>[floor(a,n),-floor(-b,n)];
const shift=([a,b]:I,k:bigint):I=>k<0n?[a>>-k,-(-b>>-k)]:[a<<k,b<<k];
function product([a,b]:I,[c,d]:I,bits=fractionBits):I{
  // Signed right shift is floor division even for negative BigInts.
  const lo=a>=0n?(c>=0n?a*c:b*c):b<=0n?(d>=0n?a*d:b*d):min(a*d,b*c);
  const hi=a>=0n?(d>=0n?b*d:a*d):b<=0n?(c>=0n?b*c:a*c):max(a*c,b*d);
  return [lo>>bits,-(-hi>>bits)];
}
function ratio(x:I,y:I):I{
  if(y[1]<0n)return ratio(neg(x),neg(y));
  if(y[0]<=0n)throw new RangeError('函数分母区间含零或接触极点');
  return [floor(x[0]*unit,x[0]<0n?y[0]:y[1]),-floor(-x[1]*unit,x[1]<0n?y[1]:y[0])];
}
function integerRoots(a:bigint,b:bigint):I{
  if(a<0n)throw new RangeError('平方根区间含负数');
  function isqrt(z:bigint){
    if(!z)return 0n;
    let x=1n<<BigInt(Math.ceil(z.toString(2).length/2));
    for(;;){
      const y=(x+z/x)/2n;
      if(y>=x)return x;
      x=y;
    }
  }
  const u=isqrt(a),v=isqrt(b);
  return [u,v*v===b?v:v+1n];
}
const root=([a,b]:I)=>integerRoots(a*unit,b*unit);

// Only shorten a series register when its directed unit is at most
// one 2^-32 fraction of the requested tail. Range reduction, powers of
// two and returned endpoints remain in the original fixed-point units.
function seriesShift(limit:bigint){
  return limit>=1n<<1056n?1024n:limit>=1n<<800n?768n:0n;
}

// atan or atanh. On |z|<=1/2 the tail after degree n-2 is bounded
// by 4/3 |z|^n / n. Terminate on the enclosed power, not a float.
function odd(z:I,alternating:boolean,limit:bigint){
  if(mag(z)>unit/2n)throw new RangeError('反函数约化失败');
  const drop=seriesShift(limit),work=fractionBits-drop;
  z=shift(z,-drop);limit>>=drop;
  const square=product(z,z,work),step=alternating?neg(square):square;
  let sum=z,p=z;
  for(let n=3n;n<1500n;n+=2n){
    p=product(p,step,work);
    if(mag(p)<=limit)return shift(pad(sum,2n*mag(p)),drop);
    sum=plus(sum,over(p,n));
  }
  throw new RangeError('反函数级数超过预算');
}
let circle:I|undefined,logTwo:I|undefined;
// Machin's identity, evaluated lazily at the full working precision.
function halfPi(){
  return circle??=minus(times(odd(over(one,5n),true,4n),8n),times(odd(over(one,239n),true,4n),2n));
}
function ln2(){return logTwo??=times(odd(over(one,3n),false,4n),2n);}

const tolerance=(z:I,bits:bigint)=>max(4n,mag(z)>>bits);
function logPoint(x:bigint,bits:bigint){
  if(x<=0n)throw new RangeError('对数区间接触零或负数');
  const k=x>=unit/2n&&x<=2n*unit?0n:BigInt(x.toString(2).length-unit.toString(2).length);
  const y=shift(exact(x),-k),z=ratio(minus(y,one),plus(y,one));
  return plus(times(ln2(),k),times(odd(z,false,tolerance(z,bits)),2n));
}
const log=([a,b]:I,bits:bigint):I=>[logPoint(a,bits)[0],logPoint(b,bits)[1]];
function atan(z:I,bits=192n):I{
  if(z[1]<0n)return neg(atan(neg(z),bits));
  if(z[0]>unit)return minus(halfPi(),atan(ratio(one,z),bits));
  let count=0n;
  while(mag(z)>unit/2n){
    if(++count>4n)throw new RangeError('反正切约化失败');
    z=ratio(z,plus(one,root(plus(one,product(z,z)))));
  }
  return shift(odd(z,true,tolerance(z,bits)),count);
}
function reduce(x:bigint,p:I){
  // The integer only suggests a shift. Its validity follows from the
  // residual bound checked with both endpoints of the period.
  const k=floor(2n*x+p[0],2n*p[0]),z=minus(exact(x),times(p,k));
  if(mag(z)>unit)throw new RangeError('初等函数约化失败');
  return {k,z};
}
// Sine and cosine share both series, as do the three exponential
// functions at x and -x. Keep only the two endpoints and their negatives.
type Terms={lo:bigint;hi:bigint;bits:bigint;even:I;odd:I};
const circular:Terms[]=[],exponential:Terms[]=[];
function series(z:I,trig:boolean,bits:bigint){
  // |z|<=1. Successive terms after the first are at most half the
  // preceding one. Twice the next term encloses either omitted tail.
  const memo=trig?circular:exponential,[lo,hi]=z;
  for(const pair of memo)if(pair.lo===lo&&pair.hi===hi&&pair.bits===bits)return pair;
  const target=tolerance(z,bits),drop=seriesShift(target),limit=target>>drop,work=fractionBits-drop;
  z=shift(z,-drop);
  let even=exact(1n<<work),odd=exact(0n),term=even;
  const terms=bits>384n?256n:128n;
  for(let i=1n;i<=terms;i++){
    term=over(product(term,z,work),i);
    if(mag(term)<=limit){
      const r=2n*mag(term);
      const pair={lo,hi,bits,even:shift(pad(even,r),drop),odd:shift(pad(odd,r),drop)};
      if(memo.length===4)memo.shift();
      memo.push(pair);
      return pair;
    }
    const t=trig&&(i&2n)?neg(term):term;
    if(i%2n)odd=plus(odd,t);else even=plus(even,t);
  }
  throw new RangeError('初等函数级数超过预算');
}
function exp(x:bigint,bits:bigint){
  if(x>711n*unit||x< -746n*unit)throw new RangeError('指数超出有限范围或下溢');
  const {k,z}=reduce(x,ln2()),{even,odd}=series(z,false,bits);
  return shift(plus(even,odd),k);
}
function trig(op:string,lo:bigint,hi:bigint,bits:bigint):I{
  const period=halfPi(),tangent=op==='tan';
  if(hi-lo>=8n*unit){
    if(tangent)throw new RangeError('正切区间含极点');
    return [-unit,unit];
  }
  function endpoint(x:bigint){
    const {k,z}=reduce(x,period),{even:c,odd:s}=series(z,true,bits);
    const all=[s,c,neg(s),neg(c)],sin=all[Number(k&3n)],cos=all[Number((k+1n)&3n)];
    if(tangent)return ratio(sin,cos);
    const [a,b]=op==='sin'?sin:cos;
    return [max(-unit,a),min(unit,b)] as I;
  }
  const a=endpoint(lo);
  if(lo===hi)return a;
  const b=endpoint(hi);
  let lower=min(a[0],b[0]),upper=max(a[1],b[1]);
  // Reduced midpoint has absolute value <= 1, half-width <= 4.
  // Since pi/2 > 3/2, only these seven quarter turns can meet the box.
  // Include every possible extremum and reject even an undecidable pole.
  const {k}=reduce((lo+hi)>>1n,period);
  for(let j=k-3n;j<=k+3n;j++){
    const phase=(op==='cos'?j+1n:j)&3n;
    if(!(phase&1n))continue;
    const [left,right]=times(period,j);
    if(left>hi||right<lo)continue;
    if(tangent)throw new RangeError('正切区间含极点');
    if(phase===1n)upper=unit;else lower=-unit;
  }
  return [lower,upper];
}

function point(op:string,x:bigint,bits:bigint):I{
  const a=exact(x),sign=x<0n?-1n:1n;
  switch(op){
    case '+':return a;
    case '-':return neg(a);
    case 'abs':return exact(abs(x));
    case 'sqrt':return root(a);
    case 'exp':return exp(x,bits);
    case 'log':case 'ln':return logPoint(x,bits);
    case 'sinh':return over(minus(exp(x,bits),exp(-x,bits)),2n);
    case 'cosh':return over(plus(exp(x,bits),exp(-x,bits)),2n);
    case 'tanh':{
      // e > 2 implies 1 - tanh(x) < 2^-699 for x >= 350.
      if(abs(x)>=350n*unit)return times([unit-(unit>>699n),unit],sign);
      const z=exp(-2n*abs(x),bits);
      return times(ratio(minus(one,z),plus(one,z)),sign);
    }
    case 'atan':return atan(a,bits);
    case 'asin':case 'acos':{
      if(abs(x)===unit)return times(halfPi(),op==='asin'?sign:1n-sign);
      // Near +1 avoid subtracting nearly equal angles. The small
      // difference 1-x is exact in fixed-point units.
      if(op==='acos'&&x>unit/2n)
        return times(atan(root(ratio(minus(one,a),plus(one,a))),bits),2n);
      const angle=times(atan(ratio(a,plus(one,root(minus(one,product(a,a))))),bits),2n);
      return op==='asin'?angle:minus(halfPi(),angle);
    }
    case 'asinh':return times(log(plus(exact(abs(x)),root(plus(one,product(a,a)))),bits),sign);
    case 'acosh':
      if(x<unit)throw new RangeError('反双曲余弦区间越界');
      return log(plus(a,root(minus(product(a,a),one))),bits);
    case 'atanh':
      if(abs(x)>=unit)throw new RangeError('反双曲正切区间越界');
      return over(log(ratio(plus(one,a),minus(one,a)),bits),2n);
    default:throw new RangeError('不支持的初等函数');
  }
}

/** Inputs in binary64 subnormal units, result in finer fixed-point units. */
export function elementaryRange(op:string,center:bigint,radius:bigint):I{
  const x=center<<extraBits,r=radius<<extraBits;
  return apply(op,[x-r,x+r],192n);
}
function apply(op:string,[lo,hi]:I,bits:bigint):I{
  if(op==='sin'||op==='cos'||op==='tan')return trig(op,lo,hi,bits);
  const a=point(op,lo,bits);
  if(lo===hi)return a;
  // Each remaining operation is monotone on its domain or has only
  // one possible interior extremum, at the origin.
  const b=point(op,hi,bits);
  const lower=(op==='abs'||op==='cosh')&&lo<=0n&&hi>=0n?point(op,0n,bits)[0]:min(a[0],b[0]);
  return [lower,max(a[1],b[1])];
}

// The real-interval protocol returns dyadic endpoints at a common
// working precision (possibly reduced). Verify the requested width in
// integers before converting either endpoint to the replay scale.
function embedding(response:KernelResponse,bits:number):I{
  if(!response||response.protocolVersion!==1||response.status!=='exact'||
    !Number.isSafeInteger(bits)||bits<1||bits>1024)throw new RangeError('精确实数区间不可用');
  const source=response.value as {bits:number;workBits:number;interval:unknown}|null;
  const work=source?.workBits,pair=source?.interval;
  if(source?.bits!==bits||work===undefined||!Number.isSafeInteger(work)||work<bits||work>10240||
    !Array.isArray(pair)||pair.length!==2||!Object.hasOwn(pair,0)||!Object.hasOwn(pair,1))
    throw new RangeError('精确实数区间无效');
  const denominator=1n<<BigInt(work);
  function read(text:unknown){
    if(typeof text!=='string'||text.length>12288||!/^-?\d+(?:\/[1-9]\d*)?$/.test(text))
      throw new RangeError('精确实数端点无效');
    const [p,q=1n]=text.split('/').map(BigInt);
    if(denominator%q)throw new RangeError('精确实数端点精度不一致');
    return p*(denominator/q);
  }
  const a=read(pair[0]),b=read(pair[1]);
  if(a>b||((b-a)<<BigInt(bits))>denominator)throw new RangeError('精确实数区间宽度无效');
  return shift([a,b],fractionBits-BigInt(work));
}

// Exact operands enter once. A caller may ask for a rounded image at
// any node, but subsequent operations read the original integer endpoints.
export function fixedReplay<T>(convert:(bounds:I)=>T,bits:384n|768n|1152n=384n){
  const slots:I[]=[],limit=1n<<4096n;
  const load=(i:number)=>{
    if(!Number.isSafeInteger(i)||!slots[i])throw new RangeError('高精度表达式寄存器无效');
    return slots[i];
  };
  function keep(x:I){
    if(slots.length>=2048||mag(x)>limit)throw new RangeError('高精度表达式超过预算');
    return slots.push(x)-1;
  }
  function power(x:I,n:number){
    if(!Number.isSafeInteger(n)||n<=0&&x[0]<=0n&&x[1]>=0n)throw new RangeError('高精度幂的定义域无效');
    if(n<0)x=ratio(one,x);
    let y=one;
    for(let k=Math.abs(n);k;k=Math.floor(k/2)){
      if(k%2)y=product(y,x);
      if(k>=2)x=product(x,x);
      if(mag(x)>limit||mag(y)>limit)throw new RangeError('高精度幂超过位长预算');
    }
    return keep(y);
  }
  return {
    dyadic(subnormalUnits:bigint){
      if(typeof subnormalUnits!=='bigint'||abs(subnormalUnits)>=1n<<2099n)
        throw new RangeError('双字输入超过数值范围');
      return keep(exact(subnormalUnits<<extraBits));
    },
    embedding:(response:KernelResponse,bits:number)=>keep(embedding(response,bits)),
    literal(text:string){
      if(text==='pi')return keep(times(halfPi(),2n));
      if(text==='e')return keep(exp(unit,bits));
      // Preserve the existing larger combined budget for exact integer
      // strings. Decimal operands share the primary converter's bounds.
      if(typeof text==='string'&&text.length<=2049&&/^[-+]?\d+(?:\/\d+)?$/.test(text)){
        const [p,q=1n]=text.split('/').map(BigInt);
        if(!q)throw new RangeError('分母为零');
        return keep(over(exact(p*unit),q));
      }
      const {p,q}=decimalRatio(text);
      return keep(over(exact(p*unit),q));
    },
    unary:(op:string,a:number)=>keep(apply(op,load(a),bits)),
    power:(a:number,n:number)=>power(load(a),n),
    binary(op:string,a:number,b:number){
      const x=load(a),y=load(b);
      if(op==='+')return keep(plus(x,y));
      if(op==='-')return keep(minus(x,y));
      if(op==='*')return keep(product(x,y));
      if(op==='/')return keep(ratio(x,y));
      throw new RangeError('不支持的高精度运算');
    },
    value:(a:number)=>convert(load(a)),
  };
}

/** A principal argument is coordinatewise monotone when the other
 * coordinate is fixed and no branch cut or origin lies in the box. */
export function planarRange(angle:boolean,cx:bigint,rx:bigint,cy:bigint,ry:bigint):I{
  if(!angle){
    const sum=(a:bigint,b:bigint)=>(a*a+b*b)<<(2n*extraBits);
    return integerRoots(sum(max(0n,abs(cx)-rx),max(0n,abs(cy)-ry)),sum(abs(cx)+rx,abs(cy)+ry));
  }
  if(abs(cx)<=rx&&abs(cy)<=ry)throw new RangeError('方向区间包含零向量');
  if(cx<rx&&cy<ry&&cy>=-ry)throw new RangeError('方向区间接触负实轴分支切口');
  const range:I[]=[];
  for(const x of [cx-rx,cx+rx])for(const y of [cy-ry,cy+ry]){
    const sign=y<0n?-1n:1n;
    if(!x)range.push(times(halfPi(),sign));
    else{
      const argument=atan(ratio(exact(y),exact(x)));
      range.push(x<0n?plus(argument,times(halfPi(),2n*sign)):argument);
    }
  }
  return [range.map(a=>a[0]).reduce(min),range.map(a=>a[1]).reduce(max)];
}
