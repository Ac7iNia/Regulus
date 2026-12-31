import {fraction,type Polynomial,type Ring} from '@projective3d/library';
import type {AlgebraValue} from './types.ts';
import {scalar} from './scalar.ts';
import {polynomialValue,ringOf,type Classical} from './classicalTypes.ts';

function rational(v:AlgebraValue){
  const [q,im]=scalar(v);
  if(im[0])throw new Error('多元多项式环仅支持有理标量');
  return q;
}

function operand(v:AlgebraValue){
  if(v.kind!=='ringPolynomial')return;
  const p=v as Classical;
  if(!p.space?.id)throw new Error('多项式缺少母环身份');
  if(!(p.forms?.[0] instanceof Map))throw new Error('多项式缺少精确代表');
  return p;
}

function power(r:Ring,source:Classical,base:Polynomial,exponent:AlgebraValue){
  const [n,d]=rational(exponent);
  if(d!==1n||n<0n||n>4096n)throw new Error('多项式指数须为 0 到 4096 的整数');
  // Keep powers in normal form throughout. A high exponent of a nilpotent
  // or idempotent can have tiny representatives even in a small quotient.
  const basis=source.space.quotient;
  const reduce=(p:Polynomial)=>basis?.length?r.divide(p,basis).r:p;
  let factor=reduce(base),result=r.scalar();
  if(!n&&!factor.size)throw new Error('0 的 0 次幂未定义');
  for(let k=n;k;){
    if(k%2n)result=reduce(r.mul(result,factor));
    k/=2n;
    if(k)factor=reduce(r.mul(factor,factor));
  }
  return result;
}

export function classicalArithmetic(op:string,a:AlgebraValue,b:AlgebraValue):Classical{
  const x=operand(a),y=operand(b),source=x??y;
  if(!source)throw new Error('需要多元多项式或商环元素');
  if(x&&y&&x.space.id!==y.space.id)throw new Error('两个多项式的母环不同, 请显式换环');
  const r=ringOf(source);
  const value=(p:Polynomial)=>polynomialValue(r,source,p);
  const embed=(v:AlgebraValue)=>r.scale(r.scalar(),rational(v));
  const left=x?.forms[0]??embed(a);
  const right=()=>y?.forms[0]??embed(b);
  switch(op){
    case '+': return value(r.sum(left,right()));
    case '-': return value(r.sub(left,right()));
    case '*': return value(r.mul(left,right()));
    case '^': return value(power(r,source,left,b));
    case '/': {
      const [n,d]=rational(b);
      if(!n)throw new Error('除数须为非零有理标量');
      return value(r.scale(left,fraction(d,n)));
    }
    default: throw new Error('不支持的多元多项式运算');
  }
}

export function classicalEqual(a:AlgebraValue,b:AlgebraValue):boolean{
  return classicalArithmetic('-',a,b).forms[0].size===0;
}
