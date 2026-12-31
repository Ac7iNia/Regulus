import {univariate as q} from '@projective3d/library';
import {constant,parser,type Domain,type Resolve,type RationalFunction} from './symbolicRational.ts';
import {output,latex} from './symbolic.ts';
import {exclusion,polynomial} from './symbolicRoots.ts';
import {scalarValue} from './scalar.ts';
import type {AlgebraValue} from './types.ts';

export const models=['Polynomial','FractionField','Function','RationalMap','Morphism','Equivalent','At'];
const sets={R:'ℝ',Q:'ℚ',C:'ℂ'};
const formal=(model:unknown)=>model==='FractionField'||model==='RationalMap';
function hasRoots(p:q.Poly,domain:Domain){
  if(p.length<2)return false;
  if(domain==='C')return true;
  return (domain==='Q'?q.rationalRoots(p):q.decompose(p).roots).length>0;
}
function same(p:q.Poly,r:q.Poly){return p.length===r.length&&p.every((v,i)=>!q.compare(v,r[i]));}

// Equality of partial functions compares the excluded loci in the chosen
// field. A rational map or a field element compares on a common dense open.
export function modelOperation(id:string,args:string[],domain:Domain,lookup:Resolve):AlgebraValue{
  if(args.length!==2)throw new Error('此运算需要两个参数');
  const [a,b]=args;
  const get=(name:string)=>{
    const v=lookup(name);
    if(!v||!models.includes(String(v.model))||typeof v.variable!=='string')throw new Error('需要已命名的一元函数或多项式');
    return v;
  };
  const read=(x:string)=>parser(x,domain,name=>{
    const v=lookup(name);
    if(v?.primitive)throw new Error('请先确定积分常数');
    return v;
  });
  if(id==='At'||id==='Equivalent'){
    const left=get(a),x=String(left.variable);
    const f=read(x).parse(a);
    if(id==='At'){
      if(left.model==='FractionField')throw new Error('分式域元素请先指定函数定义域');
      const t=constant(read(x).parse(b));
      if(!q.valueAt(f.guard,t)[0])throw new Error('代入点为原式禁点');
      return scalarValue([q.divide(q.valueAt(f.num,t),q.valueAt(f.den,t)),q.zero]);
    }
    const right=get(b);
    if(left.model!==right.model)throw new Error('请先将对象转换为同一种数学模型');
    const g=read(String(right.variable)).parse(b);
    const common=q.common(f.guard,g.guard);
    const sameDomain=formal(left.model)||(!hasRoots(q.quotient(f.guard,common),domain)&&!hasRoots(q.quotient(g.guard,common),domain));
    const equal=same(f.num,g.num)&&same(f.den,g.den)&&sameDomain;
    return {kind:'boolean',display:equal?'真':'假',equal,detail:formal(left.model)?'比较约分后的有理式':sameDomain?'定义域一致':'定义域不同'};
  }
  const f=read(b).parse(a);
  if((id==='Polynomial'||id==='Morphism')&&(f.den.length!==1||f.guard.length!==1))
    throw new Error('仿射直线上的多项式与态射需要无禁点的多项式表示');
  const plain=output(f,b,domain,'Simplify');
  const prefix=id==='Polynomial'?sets[domain]+'['+b+']':id==='FractionField'?sets[domain]+'('+b+')':
    id==='Function'?b+' ↦':id==='RationalMap'?'𝔸¹ ⇢ 𝔸¹':'𝔸¹ → 𝔸¹';
  return {kind:'expression',model:id,variable:b,domain,numerator:f.num.map(q.encode),
    denominator:f.den.map(q.encode),guard:f.guard.map(q.encode),display:prefix+' '+plain.display,
    detail:formal(id)?'按稠密开集上的值判等, 保留原式禁点供代入检查':'按给定定义域判等'};
}

function realExpression(formula:string,variable:string,conditions:string[],detail:string,guard?:q.Poly){
  return {formula,variable,conditions,detail,guard};
}
export function identity(args:string[],domain:Domain,resolve:Resolve):AlgebraValue|undefined{
  const result=identityRule(args,domain,resolve);
  if(!result)return;
  const {formula,variable,conditions,detail}=result;
  const parts=[formula,...conditions];
  return {kind:'expression',variable,display:parts.join(', '),latex:parts.map(latex).join(', '),conditions,detail};
}
function printable(f:RationalFunction,x:string){
  const n=polynomial(f.num,x),d=polynomial(f.den,x);
  return d==='1'?n:'('+n+')/('+d+')';
}
function residue(n:bigint){
  if(n>100000000n)throw new Error('根式超出提取平方因子预算');
  if(!n)return [0n,1n];
  let outside=1n;
  for(let k=2n;k*k<=n;k++)while(n%(k*k)===0n){n/=k*k;outside*=k;}
  return [outside,n];
}
export function identityRule(args:string[],domain:Domain,resolve:Resolve){
  const source=args[0].replace(/\\sqrt\b/g,'sqrt').replace(/\^\(2\)/g,'^2').trim();
  const sqrt=/^sqrt\((.+)\)$/.exec(source);
  const trig=/^(sin|cos)\(([^()]*)\)\^2\s*\+\s*(sin|cos)\(([^()]*)\)\^2$/.exec(source);
  const inverse=/^(ln|log|exp)\((ln|log|exp)\((.+)\)\)$/.exec(source);
  if(!sqrt&&!trig&&!inverse)return;
  if(domain!=='R')throw new Error('这些恒等变形要求实数工作表');
  if(args.length>3)throw new Error('请检查变形参数');
  const conditional=args[1]?.includes('=');
  if(conditional&&args.length>2)throw new Error('请只提供一个条件');
  const assumption=conditional?args[1]:args[2];
  const reader=parser(conditional?undefined:args[1],domain,name=>{
    const value=resolve(name);
    if(value?.primitive)throw new Error('不能忽略任意常数');
    return value;
  });
  const f=reader.parse((sqrt?.[1]??trig?.[2]??inverse![3]));
  const x=reader.name(),conditions=f.guard.length>1?[exclusion(f.guard,x)]:[];
  if(assumption&&!sqrt)throw new Error('该变形不接受额外条件');
  if(trig){
    const g=reader.parse(trig[4]);
    if(trig[1]===trig[3]||!same(f.num,g.num)||!same(f.den,g.den))throw new Error('需要同一角度的正弦与余弦平方和');
    if(g.guard.length>1)conditions.push(exclusion(g.guard,x));
    return realExpression('1',x,[...new Set(conditions)],'同角平方恒等式');
  }
  const text=printable(f,x);
  if(inverse){
    const exponential=inverse[1]==='exp';
    if(exponential===(inverse[2]==='exp'))throw new Error('需要一对互逆的指数和对数');
    if(exponential){
      if(f.num.length<2&&f.den.length===1&&(f.num[0]?.[0]??0n)<=0n)throw new Error('实对数的真数必须为正');
      conditions.push(text+' > 0');
    }
    return realExpression(text,x,conditions,'实指数与实对数互逆');
  }
  if(f.num.length<=1&&f.den.length===1&&!assumption){
    const [n,d]=f.num[0]??q.zero;
    if(n<0n)throw new Error('实平方根的被开方式必须非负');
    const [a,b]=residue(n),[c,e]=residue(d);
    const coefficient=q.encode(q.divide([a,1n],[c*e,1n]));
    return realExpression(b*e===1n?coefficient:(coefficient==='1'?'':coefficient)+'sqrt('+b*e+')',x,conditions,'提取完全平方因子');
  }
  // Parse the base separately and verify that the *whole* radicand is
  // that square. A trailing exponent alone does not justify sqrt(x+y²).
  const match=/^(.+)\^2$/.exec(sqrt![1]);
  if(!match)throw new Error('仅支持有理常数或显式平方的实根式');
  const base=reader.parse(match[1]);
  if(!same(f.num,q.product(base.num,base.num))||!same(f.den,q.product(base.den,base.den)))
    throw new Error('未能核验完全平方式');
  const arg=printable(base,x);
  if(!assumption)return realExpression('|'+arg+'|',x,conditions,'实平方根取非负分支');
  const sign=assumption.replaceAll(' ','').replace('≥','>=').replace('≤','<=');
  if(![arg+'>=0',arg+'<=0'].includes(sign)||arg!==x)throw new Error('请指定变量非负或非正');
  return realExpression((sign.includes('<')?'-':'')+arg,x,[...conditions,sign],'按所给条件选取实分支',f.guard);
}
