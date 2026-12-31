import {fraction,plus,times,type Rational} from '@projective3d/library';

// Only control flow, indices and style numbers use this grammar. Geometry
// expressions must stay in the ordinary command parser, with their references.
export const maxDepth=32;
const limit=10n**256n;
function bounded(q:Rational):Rational{
  if(q[0]<=-limit||q[0]>=limit||q[1]>=limit)throw new Error('脚本系数超过 256 位');
  return q;
}

export function numberText([n,d]:Rational){
  return d===1n?String(n):n+'/'+d;
}

export function exact(text:string,step:()=>void):Rational{
  const tokens=text.match(/\d+(?:\.\d*)?|\.\d+|[^\s]/g)??[];
  let at=0;
  function accept(token:string){
    if(tokens[at]!==token)return false;
    at++;
    return true;
  }
  function atom(depth:number):Rational{
    step();
    if(depth>maxDepth)throw new Error('脚本表达式嵌套过深');
    if(accept('+'))return atom(depth+1);
    if(accept('-'))return times([-1n,1n],atom(depth+1));
    if(accept('(')){
      const value=sum(depth+1);
      if(!accept(')'))throw new Error('脚本表达式缺少右括号');
      return value;
    }
    const token=tokens[at++]??'';
    if(!/^[\d.]+$/.test(token)||token==='.')throw new Error('需要确定的整数或有理数');
    const [whole,places='']=token.split('.');
    if(whole.length+places.length>256)throw new Error('脚本系数超过 256 位');
    return bounded(fraction(BigInt(whole+places),10n**BigInt(places.length)));
  }
  function product(depth:number):Rational{
    let q=atom(depth);
    while(['*','/','%'].includes(tokens[at])){
      const op=tokens[at++],r=atom(depth);
      if(op==='%'){
        if(q[1]!==1n||r[1]!==1n||!r[0])throw new Error('取余需要整数和非零除数');
        q=[(q[0]%r[0]+r[0])%r[0],1n];
      }else q=bounded(times(q,op==='/'?fraction(r[1],r[0]):r));
    }
    return q;
  }
  function sum(depth:number):Rational{
    let q=product(depth);
    while(tokens[at]==='+'||tokens[at]==='-'){
      const op=tokens[at++],r=product(depth);
      q=bounded(plus(q,op==='+'?r:[-r[0],r[1]]));
    }
    return q;
  }
  const value=sum(0);
  if(at!==tokens.length)throw new Error('脚本控制表达式仅支持有理数四则运算和整数取余');
  return value;
}

export function condition(source:string,step:()=>void){
  if(/^(true|false)$/i.test(source))return /^true$/i.test(source);
  const match=/==|!=|>=|<=|>|</.exec(source);
  if(!match)throw new Error('条件未知, 请使用布尔值或确定的有理数比较');
  const [a,b]=exact(source.slice(0,match.index),step);
  const [c,d]=exact(source.slice(match.index+match[0].length),step);
  const difference=a*d-b*c;
  switch(match[0]){
    case '==':return difference===0n;
    case '!=':return difference!==0n;
    case '>=':return difference>=0n;
    case '<=':return difference<=0n;
    case '>':return difference>0n;
    default:return difference<0n;
  }
}
