import type {NumericMode} from '@projective3d/contracts';
import {dd,ddAdd,ddSub,ddMul,ddDiv,twoSum,type DD} from './dd.ts';
import {decimalParts,rationalWords} from './binary-source.ts';
import {elementaryRange,extraBits,fixedReplay,planarRange,unit} from './elementary-range.ts';

// Absolute radii. "estimate" is sticky: native elementary functions and
// upstream engineering estimates cannot become rigorous intervals by reuse.
export type NumericBall={mid:DD;radius:number;mode:NumericMode;estimate:boolean};
const word=new Float64Array(1),bits=new BigUint64Array(word.buffer);
function above(x:number){
  if(!(x>=0&&Number.isFinite(x)))throw new RangeError('数值误差超出有限范围');
  word[0]=x||0;
  bits[0]++;
  return word[0];
}
function lower(x:number){
  if(!(x>0))return 0;
  word[0]=x;
  bits[0]--;
  return word[0];
}
const add=(x:number,y:number)=>x===0?y:y===0?x:above(x+y);
const mul=(x:number,y:number)=>x===0||y===0?0:above(x*y);
const abs=(x:bigint)=>x<0n?-x:x;
const scale=1n<<1074n;

// Every finite binary64 is an integer multiple of 2^-1074. Audit each
// DD midpoint against the exact integer residual, including subnormals.
// The largest binary product is below 4200 bits. No expansion history.
function units(x:number){
  if(x===0)return 0n;
  word[0]=Math.abs(x);
  const e=bits[0]>>52n,m=bits[0]&((1n<<52n)-1n);
  return (x<0?-1n:1n)*(e?((1n<<52n)|m)<<(e-1n):m);
}
const pairUnits=(x:DD)=>units(x.hi)+units(x.lo);
function radius(n:bigint,den=1n){
  if(!n)return 0;
  const count=(abs(n)+den-1n)/den;
  const shift=Math.max(0,count.toString(2).length-53),step=1n<<BigInt(shift);
  const value=Number((count+step-1n)/step)*2**(shift-1074);
  if(!Number.isFinite(value))throw new RangeError('数值误差溢出');
  return value;
}
function checked(hi:number,lo:number,radius:number,mode:NumericMode,estimate:boolean):NumericBall{
  if(!Number.isFinite(hi)||!Number.isFinite(lo)||!Number.isFinite(radius)||radius<0||
    (mode!=='dd'&&mode!=='f64')||mode==='f64'&&lo!==0||typeof estimate!=='boolean')
    throw new RangeError('无效的数值区间');
  return {mid:{hi,lo},radius,mode,estimate};
}
export function ball(mid:number|DD,r=0,mode:NumericMode='f64',estimate=false):NumericBall{
  return typeof mid==='number'?checked(mid,0,r,mode,estimate):checked(mid?.hi,mid?.lo,r,mode,estimate);
}
// Read each field once. Do not apply constructor defaults to an omitted
// radius or estimate flag on an incoming ball.
function verified(input:NumericBall){
  if(!input)throw new RangeError('无效的数值区间');
  const {mid,radius,mode,estimate}=input;
  return checked(mid?.hi,mid?.lo,radius,mode,estimate);
}
export function decimalBall(text:string,mode:NumericMode):NumericBall{
  if(text.length>2049)throw new RangeError('数值常量过长');
  const [a,b,...extra]=text.split('/');
  if(extra.length)throw new RangeError('无效有理常量');
  let {p,q}=decimalParts(a);
  if(b!==undefined){
    const d=decimalParts(b);
    if(!d.p)throw new RangeError('分母为零');
    p*=d.p<0n?-d.q:d.q;q*=abs(d.p);
  }
  const mid=rationalWords(p,q,mode==='dd');
  if(p&&!mid.hi)throw new RangeError('十进制数下溢');
  return ball(mid,radius(p*scale-pairUnits(mid)*q,q),mode);
}

function rounding(op:string,a:NumericBall,b:NumericBall,z:DD){
  if(a.mode==='f64'){
    if(op==='+'||op==='-')return Math.abs(twoSum(a.mid.hi,op==='+'?b.mid.hi:-b.mid.hi).lo);
    if(!z.hi)return 0;
    const x=Math.abs(z.hi);
    return above(x)-x;
  }
  const x=pairUnits(a.mid),y=pairUnits(b.mid),q=pairUnits(z);
  if(op==='+')return radius(x+y-q);
  if(op==='-')return radius(x-y-q);
  if(op==='*')return radius(x*y-q*scale,scale);
  return radius(x*scale-q*y,abs(y));
}
const magnitude=(x:DD)=>add(Math.abs(x.hi),Math.abs(x.lo));
type Sum={readonly center:bigint;readonly uncertainty:number};
const sums=new WeakMap<NumericBall,Sum>();
// Consecutive +/- nodes may cancel a large high word. Accumulate their
// binary midpoints without rounding each partial sum and charge the
// conversion back to DD once. Input uncertainty is never cancelled.
export function ballSum(op:'+'|'-',a:NumericBall,b:NumericBall,left?:Sum,right?:Sum){
  if((op!=='+'&&op!=='-')||left!==undefined&&sums.get(a)!==left||right!==undefined&&sums.get(b)!==right)
    throw new RangeError('累加状态与输入区间不匹配');
  a=verified(a);b=verified(b);
  if(a.mode!=='dd'||b.mode!=='dd')throw new RangeError('累加要求双双精度输入');
  const center=(left?.center??pairUnits(a.mid))+(op==='+'?1n:-1n)*(right?.center??pairUnits(b.mid));
  const uncertainty=add(left?.uncertainty??a.radius,right?.uncertainty??b.radius);
  const signed=(n:bigint)=>n<0n?-radius(n):radius(n);
  const hi=signed(center),mid=dd(hi,signed(center-units(hi)));
  const value=ball(mid,add(uncertainty,radius(center-pairUnits(mid))),'dd',a.estimate||b.estimate);
  // Only this immutable value may replace its conversion error with the
  // exact pre-rounding center. Copies keep the ordinary full radius.
  const sum=Object.freeze({center,uncertainty});
  Object.freeze(value.mid);
  Object.freeze(value);
  sums.set(value,sum);
  return {value,sum};
}

export function ballBinary(op:string,a:NumericBall,b:NumericBall):NumericBall{
  return binary(op,verified(a),verified(b));
}
function binary(op:string,a:NumericBall,b:NumericBall):NumericBall{
  if(a.mode!==b.mode||!['+','-','*','/'].includes(op))throw new RangeError('数值运算模式不一致');
  const {mode,mid:x}=a,{mid:y}=b;
  const lo=op==='/'?lower(lower(Math.abs(y.hi)-Math.abs(y.lo))-b.radius):1;
  if(!lo)throw new RangeError('除数区间含零或精度不足');
  const z=mode==='dd'?(op==='+'?ddAdd:op==='-'?ddSub:op==='*'?ddMul:ddDiv)(x,y):
    dd(op==='+'?x.hi+y.hi:op==='-'?x.hi-y.hi:op==='*'?x.hi*y.hi:x.hi/y.hi);
  if((op==='*'||op==='/')&&x.hi&&y.hi&&!z.hi)throw new RangeError('数值下溢');
  const r=rounding(op,a,b,z),u=a.radius,v=b.radius;
  let drift=0;
  if(u||v){
    if(op==='*')drift=add(add(mul(magnitude(x),v),mul(magnitude(y),u)),mul(u,v));
    else if(op==='/'){
      const exactQuotient=add(magnitude(z),r);
      drift=above(add(u,mul(exactQuotient,v))/lo);
    }else drift=add(u,v);
  }
  return ball(z,add(drift,r),mode,a.estimate||b.estimate);
}
export function ballPower(a:NumericBall,n:number):NumericBall{
  if(!Number.isSafeInteger(n))throw new RangeError('数值幂次无效');
  a=verified(a);
  const one=ball(1,0,a.mode,a.estimate);
  if(n===0&&Math.abs(a.mid.hi)<=add(a.radius,Math.abs(a.mid.lo)))throw new RangeError('零的非正次幂未定义');
  let result=one,p=n<0?binary('/',one,a):a;
  for(let k=Math.abs(n);k;k=Math.floor(k/2)){
    if(k%2)result=binary('*',result,p);
    if(k>=2)p=binary('*',p,p);
  }
  return result;
}

// Convert the entire fixed-point result to a midpoint plus an upward
// absolute radius, retaining every input estimate.
function image([lo,hi]:[bigint,bigint],mode:NumericMode,estimate:boolean){
  const value=rationalWords(lo+hi,2n*unit,mode==='dd');
  const center=pairUnits(value)<<extraBits,a=abs(lo-center),b=abs(hi-center);
  return ball(value,radius(a>b?a:b,1n<<extraBits),mode,estimate);
}
export function ballUnary(op:string,input:NumericBall):NumericBall{
  const {mid,radius:r,mode,estimate}=verified(input);
  const value=image(elementaryRange(op,pairUnits(mid),units(r)),mode,estimate);
  if(op==='exp'&&!value.mid.hi)throw new RangeError('指数下溢');
  return value;
}
function planar(angle:boolean,x:NumericBall,y:NumericBall){
  const a=verified(x),b=verified(y);
  if(a.mode!==b.mode)throw new RangeError('数值运算模式不一致');
  return image(planarRange(angle,pairUnits(a.mid),units(a.radius),pairUnits(b.mid),units(b.radius)),
    a.mode,a.estimate||b.estimate);
}
export const ballHypot=(x:NumericBall,y:NumericBall)=>planar(false,x,y);
export const ballAtan2=(y:NumericBall,x:NumericBall)=>planar(true,x,y);
export const scalarReplay=()=>fixedReplay(bounds=>{
  const result=image(bounds,'dd',false);
  if(!result.mid.hi&&(bounds[0]>0n||bounds[1]<0n))throw new RangeError('高精度重算输出下溢');
  return result;
});
