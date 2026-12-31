import {times,univariate as q,type Rational as Q} from '@projective3d/library';
import {parseReal,scalar} from './scalar.ts';
import type {AlgebraValue} from './types.ts';

type P=q.Poly;
export type Domain='R'|'Q'|'C';
export type Resolve=(name:string)=>AlgebraValue|undefined;
export type RationalFunction={num:P;den:P;guard:P};
const unit=[q.one];
export const derivative=(p:P)=>p.slice(1).map((c,i)=>times(c,[BigInt(i+1),1n]));
export function check(p:P){
  const bound=1n<<1024n;
  if(p.length>19||p.some(([n,d])=>n>=bound||n<=-bound||d>=bound))throw new Error('多项式次数或系数超出计算预算');
  return p;
}
export function monic(p:P){
  if(!p.length)throw new Error('原式分母恒为 0');
  return check(q.scale(p,q.divide(q.one,p.at(-1)!)));
}
export function distinct(p:P){
  return monic(q.quotient(p,q.common(p,derivative(p))));
}
// Preserve exclusions separately from the reduced denominator. In particular,
// 1/(1/x), 0*(1/x) and x^0 all retain the puncture at zero.
function exclude(a:P,b:P){
  if(!b.length)throw new Error('原式分母恒为 0');
  if(b.length===1)return a;
  const p=distinct(b);
  return check(q.product(a,q.quotient(p,q.common(p,a))));
}
export function reduce(num:P,den:P=unit,guard:P=unit):RationalFunction{
  check(num);check(den);
  if(!den.length)throw new Error('原式分母恒为 0');
  const common=q.common(num,den);
  const d=q.quotient(den,common);
  return {num:check(q.scale(q.quotient(num,common),q.divide(q.one,d.at(-1)!))),den:monic(d),guard:exclude(guard,den)};
}
export function constant(f:RationalFunction):Q{
  if(f.num.length>1||f.den.length>1||f.guard.length>1)throw new Error('需要无条件的有理常数');
  return f.num[0]??q.zero;
}
function power(p:P,n:number):P{
  if(!n)return unit;
  if(n===1)return p;
  const half=power(p,Math.floor(n/2)),square=check(q.product(half,half));
  return n%2?check(q.product(square,p)):square;
}
export function combine(a:RationalFunction,b:RationalFunction,op:string){
  if(op==='^'){
    const [n,d]=constant(b);
    if(d!==1n||n>64n||n< -64n)throw new Error('仅支持绝对值不超过 64 的整数幂');
    const k=Math.abs(Number(n));
    const guard=n<=0n?exclude(a.guard,a.num):a.guard;
    return reduce(power(n<0n?a.den:a.num,k),power(n<0n?a.num:a.den,k),guard);
  }
  const guard=exclude(a.guard,b.guard);
  if(op==='/')return reduce(q.product(a.num,b.den),q.product(a.den,b.num),guard);
  const d=q.product(a.den,b.den);
  if(op==='*')return reduce(q.product(a.num,b.num),d,guard);
  const right=q.product(a.den,b.num);
  return reduce(q.add(q.product(a.num,b.den),op==='-'?right.map(q.negate):right),d,guard);
}

const identifier=/^[A-Za-zΑ-Ωα-ωϕϵϑϱ][A-Za-zΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*$/;
const precedence=new Map([['+',1],['-',1],['*',2],['/',2],['^',4]]);
function stored(input:unknown){
  if(!Array.isArray(input)||input.length>19||input.some(c=>typeof c!=='string'))throw new Error('符号式系数无效');
  return check(q.trim(input.map(parseReal)));
}
export class MultipleVariables extends Error{}
export function parser(variable:string|undefined,domain:Domain,resolve:Resolve){
  function bind(name:string){
    if(!identifier.test(name)||domain==='C'&&name==='i')throw new Error('需要有效的一元变量名');
    if(variable&&name!==variable)throw new MultipleVariables('仅支持一个形式变量, 其余参数须为有理数');
    variable=name;
  }
  if(variable!==undefined){
    bind(variable);
    const value=resolve(variable);
    if(value&&value.kind!=='symbol')throw new Error('变量名已绑定非符号对象');
  }
  function atom(name:string){
    const value=resolve(name);
    if(!value||value.kind==='symbol'){
      bind(name);
      return reduce([q.zero,q.one]);
    }
    if(value.primitive)throw new Error('不定积分含任意常数, 请先求导');
    if(value.kind==='expression'&&typeof value.variable==='string'){
      bind(value.variable);
      return reduce(stored(value.numerator),stored(value.denominator),distinct(stored(value.guard)));
    }
    const [real,imaginary]=scalar(value);
    if(imaginary[0])throw new Error('仅支持有理系数');
    return reduce(q.trim([real]));
  }
  function parse(source:string,absolute?:(operand:RationalFunction)=>RationalFunction):RationalFunction{
    if(source.length>2048)throw new Error('符号表达式过长');
    const tokens:string[]=source.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-zΑ-Ωα-ωϕϵϑϱ][A-Za-zΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*|\S/g)??[];
    if(tokens.length>256)throw new Error('符号表达式超过运算预算');
    let i=0;
    function expression(min:number,depth:number):RationalFunction{
      if(depth>36)throw new Error('符号表达式嵌套过深');
      const token=tokens[i++];
      if(!token)throw new Error('表达式缺少操作数');
      let left:RationalFunction;
      // A one-sided limit can resolve an absolute value locally. Parse it as
      // one atom so every surrounding operator keeps its original precedence.
      if(absolute&&(token==='|'||token==='abs'&&tokens[i]==='(')){
        if(token==='abs')i++;
        const operand=expression(0,depth+1);
        if(tokens[i++]!==(token==='|'?'|':')'))throw new Error('绝对值未闭合');
        left=absolute(operand);
      }else if(token==='('){
        left=expression(0,depth+1);
        if(tokens[i++]!==')')throw new Error('括号不匹配');
      }else if(token==='-'||token==='+'){
        left=expression(3,depth+1);
        if(token==='-')left={...left,num:left.num.map(q.negate)};
      }else if(/^[\d.]/.test(token))left=reduce(q.trim([parseReal(token)]));
      else if(identifier.test(token)){
        // Without an explicit variable, accept x(x+1) only when its single
        // letter occurs again. Unknown calls such as sin(x) stay unsupported.
        const repeated=variable===undefined&&token.length===1&&tokens.includes(token,i+1);
        if(tokens[i]==='('&&token!==variable&&!repeated&&!resolve(token))throw new Error('不支持该函数调用');
        left=atom(token);
      }else throw new Error('仅支持一元有理式');
      while(i<tokens.length){
        const next=tokens[i];
        const implicit=next==='('||identifier.test(next)&&(/^[\d.]/.test(tokens[i-1])||tokens[i-1]===')');
        const op=implicit?'*':next,rank=precedence.get(op);
        if(rank===undefined||rank<min)break;
        if(!implicit)i++;
        left=combine(left,expression(op==='^'?rank:rank+1,depth+1),op);
      }
      return left;
    }
    const result=expression(0,0);
    if(i!==tokens.length)throw new Error('表达式存在无法识别的部分');
    return result;
  }
  return {parse,name:()=>variable??'x'};
}
