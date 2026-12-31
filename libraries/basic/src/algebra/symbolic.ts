import {plus,times,univariate as q,type Rational as Q} from '@projective3d/library';
import {scalarValue} from './scalar.ts';
import {check,constant,derivative,parser,reduce,type Domain,type RationalFunction,type Resolve} from './symbolicRational.ts';
import {condition,factored,polynomial,solution} from './symbolicRoots.ts';
import type {AlgebraValue} from './types.ts';

export function latex(text:string){
  if(text.length>4096)throw new Error('符号结果超过显示预算');
  return text.replace(/[{}]/g,'\\$&').replace(/_(\d+(?:_\d+)*)/g,(_,index:string)=>'_{'+index.replaceAll('_',',')+'}')
    .replace(/\^(\d+)/g,'^{$1}').replace(/(\d+)\/(\d+)/g,'\\frac{$1}{$2}')
    .replace(/sqrt\(([^()]+)\)/g,'\\sqrt{$1}').replace(/RootR\(/g,'\\operatorname{Root}_{\\mathbb R}(')
    .replaceAll('ℚ','\\mathbb{Q}').replaceAll('ℝ','\\mathbb{R}').replaceAll('ℂ','\\mathbb{C}')
    .replaceAll('∈','\\in ').replaceAll('≠','\\ne ').replaceAll('∅','\\varnothing')
    .replaceAll('∞','\\infty ').replaceAll('∪','\\cup ').replaceAll('∩','\\cap ');
}
function exact(value:Q){
  check([value]);
  return scalarValue([value,q.zero]);
}
export function output(f:RationalFunction,x:string,domain:Domain,id:string):AlgebraValue{
  const integral=id==='Integrate';
  if(!integral&&f.guard.length===1&&f.num.length<=1&&f.den.length===1)return exact(constant(f));
  const show=(p:q.Poly)=>id==='Factor'?factored(p,x,domain):polynomial(p,x);
  const n=show(f.num),d=show(f.den);
  const suffix=(integral?x==='C'?' + C_0':' + C':'')+condition(f.guard,x);
  const display=(d==='1'?n:'('+n+')/('+d+')')+suffix;
  const tex=d==='1'?latex(display):'\\frac{'+latex(n)+'}{'+latex(d)+'}'+latex(suffix);
  return {kind:'expression',display,latex:tex,variable:x,numerator:f.num.map(q.encode),
    denominator:f.den.map(q.encode),guard:f.guard.map(q.encode),...(integral?{primitive:true}:{})};
}
function differentiate(f:RationalFunction){
  if(f.den.length===1)return reduce(derivative(f.num),f.den,f.guard);
  const a=q.product(derivative(f.num),f.den);
  const b=q.product(f.num,derivative(f.den));
  return reduce(q.add(a,b.map(q.negate)),q.product(f.den,f.den),f.guard);
}
function integrate(f:RationalFunction){
  if(f.den.length!==1)throw new Error('当前仅支持多项式积分');
  return reduce(q.trim([q.zero,...f.num.map((c,i)=>q.divide(c,[BigInt(i+1),1n]))]),f.den,f.guard);
}
function integer(c:Q){
  if(c[1]!==1n)throw new Error('需要整数');
  return c[0];
}
function aggregate(f:RationalFunction,start:bigint,end:bigint,sum:boolean){
  if(end-start>=512n)throw new Error('求和或求积最多计算 512 项');
  let result=sum?q.zero:q.one;
  for(let i=start;i<=end;i++){
    const t:Q=[i,1n];
    if(!q.valueAt(f.guard,t)[0])throw new Error('范围包含原式禁点 '+i);
    const value=q.divide(q.valueAt(f.num,t),q.valueAt(f.den,t));
    result=sum?plus(result,value):times(result,value);
    check([result]);
  }
  return exact(result);
}
const arities=new Map<string,number[]>([
  ['Simplify',[1,2]],['Expand',[1,2]],['Factor',[1,2]],['Solve',[2]],['Diff',[2,3]],
  ['Integrate',[2,4]],['Sum',[4]],['Product',[4]],['Limit',[3]]
]);

export function symbolicOperation(id:string,args:string[],domain:Domain,resolve:Resolve):AlgebraValue{
  if(!arities.get(id)?.includes(args.length)||args.some(arg=>!arg.trim()))throw new Error('请检查符号运算参数');
  const [source,variable]=args.map(arg=>arg.trim());
  const read=parser(variable,domain,name=>{
    const value=resolve(name);
    if(value?.primitive&&id==='Diff'&&source===name)return {...value,primitive:false};
    return value;
  });
  const parameter=(i:number)=>constant(read.parse(args[i]));
  if(id==='Solve'){
    const parts=source.replaceAll('≤','<=').replaceAll('≥','>=').replaceAll('≠','!=').split(/(<=|>=|==|!=|=|<|>)/);
    if(parts.length!==1&&parts.length!==3)throw new Error('请输入单个一元关系式');
    const [lhs,op='=',rhs='0']=parts;
    const f=read.parse('('+lhs+')-('+rhs+')');
    const display=variable+' ∈ '+solution(f,variable,op,domain);
    return {kind:'solutions',variable,relations:[{op,num:f.num.map(q.encode),den:f.den.map(q.encode),guard:f.guard.map(q.encode)}],display,latex:latex(display),...(display.includes('RootR(')?{
      detail:'RootR(p, k) 表示按升序排列的第 k 个不同实根'}:{})};
  }
  let f=read.parse(source);
  if(id==='Diff'){
    const order=args.length===2?1n:integer(parameter(2));
    if(order<1n||order>18n)throw new Error('求导阶数限 1 至 18');
    for(let i=0n;i<order;i++)f=differentiate(f);
  }
  if(id==='Integrate'){
    f=integrate(f);
    if(args.length===4){
      const lo=parameter(2),hi=parameter(3);
      const [a,b]=q.compare(lo,hi)<=0n?[lo,hi]:[hi,lo];
      if(!q.valueAt(f.guard,a)[0]||q.rootTest(f.guard)([a,b]))throw new Error('积分区间含原式禁点');
      return exact(q.difference(q.valueAt(f.num,hi),q.valueAt(f.num,lo)));
    }
  }
  if(id==='Sum'||id==='Product')return aggregate(f,integer(parameter(2)),integer(parameter(3)),id==='Sum');
  if(id==='Limit'){
    if(/^[+-]?(?:∞|\\?infty|Infinity)$/.test(args[2].trim())){
      if(f.num.length>f.den.length)throw new Error('不存在有限极限');
      return exact(f.num.length===f.den.length?f.num.at(-1)!:q.zero);
    }
    const at=parameter(2),den=q.valueAt(f.den,at);
    if(!den[0])throw new Error('极点处不存在有限极限');
    return exact(q.divide(q.valueAt(f.num,at),den));
  }
  return output(f,read.name(),domain,id);
}
