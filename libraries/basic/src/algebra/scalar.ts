import {fraction,plus,times,type Rational} from '@projective3d/library';
import {mathLimits} from '@projective3d/contracts';
import type {AlgebraValue} from './types.ts';

// Arithmetic is exact in Q(i). Store each component as canonical text at
// the worksheet boundary so snapshots need no BigInt serialization.
export type Scalar=readonly [Rational,Rational];
const q0=fraction(0n),q1=fraction(1n);
export const zero:Scalar=[q0,q0],one:Scalar=[q1,q0],imaginaryUnit:Scalar=[q0,q1];
export const isZero=([a,b]:Scalar)=>!a[0]&&!b[0];
const ordinary=1n<<BigInt(mathLimits.worksheetScalarBits),large=1n<<BigInt(mathLimits.matrixCoefficientBits);
function checked(q:Rational,limit:bigint){
  if(q[0]<=-limit||q[0]>=limit||q[1]>=limit)throw new Error('标量超出精确计算上限');
  return q;
}
export const parseReal=(source:string)=>parseComponent(source,false);
export function parseComponent(source:string,extended:boolean):Rational{
  const limit=extended?large:ordinary;
  if(source==='0')return q0;
  if(source==='1')return q1;
  if(source.length<=15&&/^-?\d+$/.test(source))return [BigInt(source),1n];
  if(source.length>(extended?5000:2500))throw new Error('数字过长');
  // Avoid the ambiguous decimal/exponent split on thousands of digits.
  // BigInt reads integers directly. The publication bound still applies.
  if(/^[+-]?\d+$/.test(source))return checked([BigInt(source),1n],limit);
  if(/^[+-]?\d+\/[+-]?\d+$/.test(source)){
    const [n,d]=source.split('/');
    return checked(fraction(BigInt(n),BigInt(d)),limit);
  }
  const scientific=/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))[eE]([+-]?\d+)$/.exec(source);
  if(scientific){
    const exponent=Number(scientific[2]);
    if(Math.abs(exponent)>(extended?2466:1200))throw new Error('科学记数法指数超出上限');
    const scale=10n**BigInt(Math.abs(exponent));
    return checked(times(parseComponent(scientific[1],extended),exponent<0?[1n,scale]:[scale,1n]),limit);
  }
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(source))throw new Error('需要有理数');
  const [whole,decimals='']=source.split('.');
  return checked(fraction(BigInt(whole+decimals),10n**BigInt(decimals.length)),limit);
}
export function scalar(value:AlgebraValue):Scalar{
  if(value.kind==='integer')return [parseReal(value.display),q0];
  if(value.kind==='scalar'&&typeof value.real==='string'&&typeof value.imaginary==='string'){
    const extended=value.matrixMode==='extended';
    return [parseComponent(value.real,extended),parseComponent(value.imaginary,extended)];
  }
  if(value.kind==='symbol')throw new Error('自由符号没有数值');
  throw new Error('需要精确标量');
}
const text=([n,d]:Rational)=>d===1n?String(n):n+'/'+String(d);
export const scalarValue=(x:Scalar)=>encodeScalar(x,false);
export function encodeScalar([a,b]:Scalar,extended:boolean):AlgebraValue{
  const limit=extended?large:ordinary;
  checked(a,limit);
  checked(b,limit);
  const real=text(a),imaginary=text(b);
  const coefficient=imaginary==='1'?'':imaginary==='-1'?'-':imaginary;
  const display=!b[0]?real:(a[0]?real+(b[0]>0n?'+':''):'')+coefficient+'i';
  const result:AlgebraValue={kind:'scalar',display,real,imaginary};
  if(extended)result.matrixMode='extended';
  return result;
}
const neg=([n,d]:Rational):Rational=>[-n,d];

// Only an explicit large matrix (or a scalar derived from it) opts into
// the larger bound. No global switch, even during nested evaluation.
function arithmetic(extended:boolean){
  const limit=extended?large:ordinary;
  const check=(q:Rational)=>checked(q,limit);
  function product([a,b]:Scalar,[c,d]:Scalar):Scalar{
    return [check(plus(times(a,c),neg(times(b,d)))),check(plus(times(a,d),times(b,c)))];
  }
  function inverse([a,b]:Scalar):Scalar{
    const [n,d]=plus(times(a,a),times(b,b));
    if(!n)throw new Error('分母不能为 0');
    return [check(times(a,[d,n])),check(times(neg(b),[d,n]))];
  }
  function power(z:Scalar,[[n,d],im]:Scalar){
    if(im[0]||d!==1n)throw new Error('仅支持整数次幂');
    const max=BigInt(extended?mathLimits.matrixCoefficientBits:mathLimits.worksheetScalarBits);
    if(n< -max||n>max)throw new Error('指数超出计算上限');
    if(!n&&isZero(z))throw new Error('0 的 0 次幂未定义');
    if(n<0n){z=inverse(z);n=-n;}
    let result=one;
    while(n){
      if(n%2n)result=product(result,z);
      n/=2n;
      if(n)z=product(z,z);
    }
    return result;
  }
  return (op:string,a:Scalar,b:Scalar):Scalar=>{
    switch(op){
      case '+': return [check(plus(a[0],b[0])),check(plus(a[1],b[1]))];
      case '-': return [check(plus(a[0],neg(b[0]))),check(plus(a[1],neg(b[1])))];
      case '*': return product(a,b);
      case '/': return product(a,inverse(b));
      case '^': return power(a,b);
      default: throw new Error('不支持的标量运算');
    }
  };
}
export const binary=arithmetic(false),largeBinary=arithmetic(true);
