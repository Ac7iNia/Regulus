import {univariate as q,type Rational as Q} from '@projective3d/library';
import type {SymbolicTerm as Term} from '@projective3d/contracts';
import {reader} from './classification.ts';
import {format,number,pair} from './symbolicLinear.ts';
import {check,constant,derivative,parser,type Resolve,type Domain,type RationalFunction} from './symbolicRational.ts';
import {latex,output,symbolicOperation} from './symbolic.ts';
import {condition,polynomial} from './symbolicRoots.ts';
import {elementaryOperation} from './elementary.ts';
import {scalarValue} from './scalar.ts';
import type {AlgebraValue} from './types.ts';

function differentiate(t:Term,x:string,budget:{left:number}):Term{
  if(--budget.left<0)throw new Error('偏导展开超出预算');
  if(t.op==='number'||t.op==='symbol')return number(t.op==='symbol'&&t.id===x?'1':'0');
  const a=t.a,da=differentiate(a,x,budget);
  if(t.op==='unary')return {...t,a:da};
  if(t.op==='power'){
    if(t.exponent===0)return number('0');
    if(t.exponent===1)return da;
    return pair('*',number(String(t.exponent)),pair('*',{...t,exponent:t.exponent-1},da));
  }
  const b=t.b,db=differentiate(b,x,budget);
  if(t.operator==='+'||t.operator==='-')return pair(t.operator,da,db);
  const product=pair(t.operator==='*'?'+':'-',pair('*',da,b),pair('*',a,db));
  return t.operator==='*'?product:pair('/',product,{op:'power',a:b,exponent:2});
}
export function partial(args:string[],domain:Domain,lookup:Resolve):AlgebraValue{
  if(args.length<2||args.length>3)throw new Error('请输入表达式, 偏导变量和可选阶数');
  const [source,x,order='1']=args;
  if(!/^[1-4]$/.test(order))throw new Error('偏导阶数限 1 至 4');
  const r=reader(lookup,domain);
  r.symbol(x);
  const ref=lookup(source);
  let tree=ref?.tree as Term|undefined;
  if(!tree)tree=r.parse(source);
  const variables=tree===ref?.tree?ref!.variables as string[]:[...r.symbols];
  const conditions=new Set<string>(Array.isArray(ref?.conditions)?ref.conditions:[]);
  format(tree,variables).guards.forEach(c=>conditions.add(c));
  const budget={left:240};
  for(let i=0;i<Number(order);i++)tree=differentiate(tree,x,budget);
  const result=format(tree,variables);
  result.guards.forEach(c=>conditions.add(c));
  const display=[result.text,...conditions].join(', ');
  return {kind:'expression',variables,tree,conditions:[...conditions],display,latex:latex(display).replaceAll('*','\\,')};
}

// Solve P(n) - P(n-1) = p(n) in descending degree. This triangular
// identity in Q[n], together with P(lo-1)=0, proves the finite sum.
function antidifference(p:q.Poly,start:Q){
  let remainder=p,result:q.Poly=[];
  while(remainder.length){
    const degree=remainder.length,c=q.divide(remainder.at(-1)!,[BigInt(degree),1n]);
    let shifted=[c];
    for(let i=0;i<degree;i++)shifted=q.product(shifted,[q.negate(q.one),q.one]);
    const term=[...Array<Q>(degree).fill(q.zero),c];
    result=check(q.add(result,term));
    remainder=check(q.add(remainder,q.add(shifted,term.map(q.negate))));
  }
  return check(q.add(result,[q.negate(q.valueAt(result,start))]));
}
const identifier=/^[A-Za-z][A-Za-z0-9]*(?:_\d+)*$/;
export function aggregateFormula(id:string,args:string[],domain:Domain,lookup:Resolve):AlgebraValue|undefined{
  if(args.length!==4)return;
  const [source,k,lower,n]=args;
  if(!identifier.test(n)||lookup(n)&&lookup(n)?.kind!=='symbol')return;
  if(k===n||domain==='C'&&n==='i')throw new Error('上限须为独立的整数参数');
  const read=parser(k,domain,lookup),f=read.parse(source);
  const [start,d]=constant(read.parse(lower));
  if(d!==1n||start< -10000n||start>10000n)throw new Error('符号和积需要绝对值至多 10000 的整数下限');
  const prior:Q=[start-1n,1n];
  const conditions=[n+' ∈ ℤ',n+' ≥ '+(start-1n)];
  if(f.guard.length>1)throw new Error('符号范围含待核验的分母禁点');
  let formula:string;
  if(id==='Sum')formula=polynomial(antidifference(f.num,prior),n);
  else{
    const degree=f.num.length-1;
    if(degree<0||f.num.slice(0,-1).some(c=>c[0])||start<1n)
      throw new Error('符号积当前支持正整数起点的非零单项式');
    const a=q.encode(f.num[degree]),terms:string[]=[];
    if(a!=='1')terms.push('('+a+')^('+n+(start===1n?'':'-'+(start-1n))+')');
    if(degree>0){
      const factorial=n+'!'+(start<=2n?'':'/'+(start-1n)+'!');
      terms.push(degree===1?factorial:'('+factorial+')^'+degree);
    }
    formula=terms.join('*')||'1';
  }
  const display=[formula,...conditions].join(', ');
  return {kind:'expression',variable:n,formula,conditions,display,aggregate:{id,k,source,lower},
    latex:latex(display).replace('ℤ','\\mathbb{Z}').replace('≥','\\ge ').replaceAll('*','\\cdot ').replace(/\^\(([^()]+)\)/g,'^{$1}'),
    detail:id==='Sum'?'由有限差分恒等式与空和初值确定':'由阶乘乘法法则与空积初值确定'};
}

function orderAt(p:q.Poly,t:Q){
  let k=0;
  while(p.length){
    const value=q.valueAt(p,t);
    if(value[0])return {k,sign:value[0]<0n?-1:1};
    p=derivative(p);k++;
  }
  return {k,sign:0};
}
function sideSign(f:RationalFunction,t:Q,side:number){
  const a=orderAt(f.num,t),b=orderAt(f.den,t);
  return a.sign*b.sign*((a.k-b.k)%2?side:1);
}
function infinity(sign:number){
  const display=sign>0?'+∞':'-∞';
  return {kind:'expression',display,latex:latex(display),status:'divergent',detail:'单侧发散, 无有限极限'};
}
export function directional(args:string[],domain:Domain,lookup:Resolve):AlgebraValue|undefined{
  const [source,x,point,requested]=args;
  if(!point||args.length>4)return;
  const suffix=/^(.+?)\s*(?:\^\s*)?(?:\(([+-])\)|([+-]))$/.exec(point);
  const direction=requested??suffix?.[2]??suffix?.[3];
  if(!direction)return;
  if(domain!=='R')throw new Error('左右极限需要实数域');
  const side=['right','+','右'].includes(direction)?1:['left','-','左'].includes(direction)?-1:0;
  if(!side||requested&&suffix)throw new Error('请指定唯一的左侧或右侧');
  const read=parser(x,domain,lookup),at=suffix?.[1]??point;
  const t=constant(read.parse(at));
  const absolute=(f:RationalFunction)=>sideSign(f,t,side)<0?{...f,num:f.num.map(q.negate)}:f;
  const log=/^(?:ln|log)\((.+)\)$/.exec(source);
  if(log){
    const f=read.parse(log[1],absolute);
    if(sideSign(f,t,side)<=0)throw new Error('该侧不在实对数定义域内');
    if(!q.valueAt(f.num,t)[0])return infinity(-1);
    if(!q.valueAt(f.den,t)[0])return infinity(1);
  }
  const elementary=elementaryOperation('Limit',[source,x,at],domain,lookup);
  return elementary??atSide(read.parse(source,absolute),t,side);
}
function atSide(f:RationalFunction,t:Q,side:number){
  const den=q.valueAt(f.den,t);
  if(!den[0])return infinity(sideSign(f,t,side));
  return scalarValue([q.divide(q.valueAt(f.num,t),den),q.zero]);
}

export function logPrimitive(args:string[],domain:Domain,resolve:Resolve):AlgebraValue|undefined{
  if(args.length!==2||domain!=='R')return;
  const [source,x]=args;
  const f=parser(x,domain,resolve).parse(source);
  if(f.den.length!==2||f.num.length!==1)return;
  const c=q.encode(f.num[0]),u=polynomial(f.den,x);
  const display=(c==='1'?'':c+'*')+'ln|'+u+'| + '+(x==='C'?'C_0':'C')+condition(f.guard,x);
  const derivative=output(f,x,domain,'Simplify');
  return {kind:'expression',variable:x,display,primitive:true,derivative,latex:latex(display).replace('ln','\\ln ').replace('*','\\cdot '),
    detail:'在定义域各连通区间上独立选取积分常数'};
}

export function reusePrimitive(args:string[],domain:Domain,lookup:Resolve):AlgebraValue|undefined{
  const [source,x,n='1']=args,ref=lookup(source);
  if(!ref?.primitive||!ref.derivative)return;
  if(args.length>3||ref.variable!==x||!/^(?:[1-9]|1[0-8])$/.test(n))throw new Error('请指定原积分变量和 1 至 18 阶');
  const derivative=ref.derivative as AlgebraValue;
  return n==='1'?derivative:symbolicOperation('Diff',[source,x,String(Number(n)-1)],domain,name=>name===source?derivative:lookup(name));
}
