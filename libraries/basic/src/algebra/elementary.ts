import {plus,times,univariate as q,type Rational as Q} from '@projective3d/library';
import {binary,parseReal,scalar,scalarValue,zero} from './scalar.ts';
import {check,constant,parser,type Domain,type Resolve} from './symbolicRational.ts';
import type {AlgebraValue} from './types.ts';

type Fn='sin'|'cos'|'exp'|'ln';
type Op='+'|'-'|'*'|'/'|'^';
type Node={size:number}&({op:'x'}|{op:'q';value:Q}|{op:Fn;a:Node}|{op:Op;a:Node;b:Node});
type Rule={node:Node;positive:boolean};
const x:Node={op:'x',size:1};
function num(value:Q):Node{check([value]);return {op:'q',size:1,value};}
const integer=(n:number)=>num([BigInt(n),1n]);
const is=(a:Node,n:number)=>a.op==='q'&&a.value[0]===BigInt(n)&&a.value[1]===1n;
function size(a:Node,b?:Node){
  const count=1+a.size+(b?.size??0);
  if(count>512)throw new Error('初等表达式超过展开预算');
  return count;
}
function fn(op:Fn,a:Node):Node{
  if(op==='ln'){
    if(a.op==='q'&&a.value[0]<=0n)throw new Error('实对数的真数必须为正');
    if(is(a,1))return integer(0);
  }else if(is(a,0))return integer(op==='sin'?0:1);
  return {op,a,size:size(a)};
}
function product(a:Node,b:Node):Node{
  if(is(a,0)||is(b,0))return integer(0);
  if(is(a,1))return b;
  if(is(b,1))return a;
  if(b.op==='q'&&a.op!=='q')return product(b,a);
  if(a.op==='q'){
    if(b.op==='q')return num(times(a.value,b.value));
    if(b.op==='*'&&b.a.op==='q')return product(num(times(a.value,b.a.value)),b.b);
  }
  return {op:'*',a,b,size:size(a,b)};
}
const neg=(a:Node)=>product(integer(-1),a);
function combine(op:Op,a:Node,b:Node):Node{
  if(op==='*')return product(a,b);
  if(op==='^'){
    if(b.op!=='q'||b.value[1]!==1n||b.value[0]< -64n||b.value[0]>64n){
      throw new Error('初等函数仅支持绝对值不超过 64 的整数幂');
    }
    if(a.op==='q')return num(binary('^',[a.value,q.zero],[b.value,q.zero])[0]);
    if(is(b,0))return integer(1);
    if(is(b,1))return a;
  }else if(op==='/'){
    if(is(b,0))throw new Error('分母不能为零');
    if(is(a,0))return integer(0);
    if(b.op==='q')return product(num(q.divide(q.one,b.value)),a);
  }else{
    if(is(b,0))return a;
    if(is(a,0))return op==='+'?b:neg(b);
    if(a===b&&op==='-')return integer(0);
    if(a.op==='q'&&b.op==='q')return num(plus(a.value,op==='+'?b.value:q.negate(b.value)));
  }
  return {op,a,b,size:size(a,b)};
}

function diff(n:Node):Node{
  if(n.op==='q'||n.op==='x')return integer(n.op==='x'?1:0);
  const a=n.a,d=diff(a);
  switch(n.op){
    case 'sin':return product(d,fn('cos',a));
    case 'cos':return product(neg(d),fn('sin',a));
    case 'exp':return product(d,n);
    case 'ln':return combine('/',d,a);
    case '+':case '-':return combine(n.op,d,diff(n.b));
    case '*':return combine('+',product(d,n.b),product(a,diff(n.b)));
    case '/':return combine('/',combine('-',product(d,n.b),product(a,diff(n.b))),combine('^',n.b,integer(2)));
    case '^':return product(product(n.b,d),combine('^',a,combine('-',n.b,integer(1))));
  }
}
function slope(a:Node):Q{
  const d=diff(a);
  if(d.op!=='q')throw new Error('需要有理系数仿射参数');
  return d.value;
}
function primitive(n:Node):Node{
  if(n.op==='q')return product(n,x);
  if(n.op==='x')return product(num([1n,2n]),combine('^',x,integer(2)));
  if(n.op==='+'||n.op==='-')return combine(n.op,primitive(n.a),primitive(n.b));
  if(n.op==='*'&&n.a.op==='q')return product(n.a,primitive(n.b));
  if(n.op==='sin'||n.op==='cos'||n.op==='exp'||n.op==='ln'){
    const a=n.a,k=slope(a);
    if(!k[0])return product(n,x);
    const p=n.op==='sin'?neg(fn('cos',a)):n.op==='cos'?fn('sin',a):n.op==='exp'?n:
      combine('-',product(a,n),a);
    return product(num(q.divide(q.one,k)),p);
  }
  throw new Error('仅支持仿射初等函数及其有理线性组合的积分');
}

const namePattern=/^[A-Za-zΑ-Ωα-ωϕϵϑϱ][A-Za-zΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*$/;
const priorities=new Map<string,number>([['+',1],['-',1],['*',2],['/',2],['^',4]]);
function parse(source:string,variable:string,resolve:Resolve,rules:Rule[]){
  if(source.length>2048)throw new Error('初等表达式过长');
  const tokens=source.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-zΑ-Ωα-ωϕϵϑϱ][A-Za-zΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*|\S/g)??[];
  if(tokens.length>256)throw new Error('初等表达式超过预算');
  // Record restrictions before folding constants, even in 0*ln(x) and u^0.
  function restrict(node:Node,positive=false){
    if(node.op==='q'){
      if(positive?node.value[0]<=0n:!node.value[0])throw new Error(positive?'对数真数必须为正':'分母或非正次幂的底数不能为零');
    }else if(node.op!=='exp')rules.push({node,positive});
  }
  let i=0;
  function read(min:number,depth:number):Node{
    if(depth>36)throw new Error('初等表达式嵌套过深');
    const token=tokens[i++];
    let left:Node;
    if(!token)throw new Error('初等表达式缺少参数');
    if(token==='('){
      left=read(0,depth+1);
      if(tokens[i++]!==')')throw new Error('括号不匹配');
    }else if(token==='+'||token==='-'){
      left=read(3,depth+1);
      if(token==='-')left=neg(left);
    }else if(/^[\d.]/.test(token))left=num(parseReal(token));
    else if(/^(sin|cos|exp|ln|log)$/.test(token)&&tokens[i]==='('){
      i++;
      const argument=read(0,depth+1);
      if(tokens[i++]!==')')throw new Error('请检查初等函数的参数');
      const op=token==='log'?'ln':token as Fn;
      if(op==='ln')restrict(argument,true);
      left=fn(op,argument);
    }else if(token===variable)left=x;
    else if(namePattern.test(token)){
      const value=resolve(token);
      if(!value||value.kind==='symbol'||tokens[i]==='(')throw new Error('仅支持一个变量和有理参数');
      const [r,im]=scalar(value);
      if(im[0])throw new Error('参数必须是有理数');
      left=num(r);
    }else throw new Error('无法解析初等表达式');
    while(i<tokens.length){
      const next=tokens[i],prev=tokens[i-1];
      const implicit=next==='('||namePattern.test(next)&&(/^[\d.]/.test(prev)||prev===')');
      const op=(implicit?'*':next) as Op;
      const rank=priorities.get(op);
      if(!rank||rank<min)break;
      if(!implicit)i++;
      const right=read(op==='^'?rank:rank+1,depth+1);
      if(op==='/')restrict(right);
      if(op==='^'&&right.op==='q'&&right.value[0]<=0n)restrict(left);
      left=combine(op,left,right);
    }
    return left;
  }
  const result=read(0,0);
  if(i!==tokens.length)throw new Error('初等表达式未完整解析');
  return result;
}

function print(n:Node,variable:string,tex=false,min=0):string{
  const part=(v:Node,p=0)=>print(v,variable,tex,p);
  const wrap=(s:string,p:number)=>p<min?'('+s+')':s;
  if(n.op==='x')return tex?variable.replace(/_(\d+(?:_\d+)*)/g,(_,digits:string)=>'_{'+digits.replaceAll('_',',')+'}'):variable;
  if(n.op==='q'){
    const [a,b]=n.value;
    const value=tex&&b!==1n?(a<0n?'-':'')+'\\frac{'+(a<0n?-a:a)+'}{'+b+'}':q.encode(n.value);
    return wrap(value,a<0n?3:b!==1n?2:6);
  }
  if(!('b' in n))return (tex?'\\':'')+n.op+'('+part(n.a)+')';
  const {a,b,op}=n;
  if(op==='^')return wrap(part(a,5)+'^'+(tex?'{'+part(b)+'}':part(b,4)),4);
  if(op==='/'&&tex)return '\\frac{'+part(a)+'}{'+part(b)+'}';
  if(op==='*'&&is(a,-1))return wrap('-'+part(b,3),3);
  if(op==='*'||op==='/')return wrap(part(a,2)+(op==='*'&&tex?'\\cdot ':op)+part(b,op==='/'?3:2),2);
  return wrap(part(a,1)+' '+op+' '+part(b,op==='-'?2:1),1);
}

function at(n:Node,t:Q):Node{
  if(n.op==='q')return n;
  if(n.op==='x')return num(t);
  const a=at(n.a,t);
  if(!('b' in n))return fn(n.op,a);
  return combine(n.op,a,at(n.b,t));
}
function exact(n:Node):Q{
  if(n.op!=='q')throw new Error('无法精确认证此处的值');
  return n.value;
}
function definite(n:Node,rules:Rule[],lo:Q,hi:Q){
  for(const {node,positive} of rules){
    slope(node);
    const left=exact(at(node,lo))[0],right=exact(at(node,hi))[0];
    if(positive?left<=0n||right<=0n:left*right<=0n)throw new Error('积分区间不在原式定义域内');
  }
  if(!q.compare(lo,hi))return integer(0);
  return combine('-',at(n,hi),at(n,lo));
}
function limit(n:Node,rules:Rule[],t:Q){
  // A rational center with all proper subexpressions analytic. Permit a
  // puncture only at the outer quotient, then certify the first nonzero
  // denominator derivative instead of inferring a limit from nearby values.
  for(const {node,positive} of rules){
    const v=exact(at(node,t))[0];
    if(positive?v<=0n:!v&&(n.op!=='/'||node!==n.b))throw new Error('无法认证极限点附近的原式定义域');
  }
  if(n.op!=='/')return at(n,t);
  let a=n.a,b=n.b;
  for(let order=0;order<=6;order++){
    const d=at(b,t),u=at(a,t);
    if(exact(d)[0])return combine('/',u,d);
    if(exact(u)[0])throw new Error('未能认证有限极限');
    if(order<6){a=diff(a);b=diff(b);}
  }
  throw new Error('极限的消失阶超过认证预算');
}

export function elementaryOperation(id:string,args:string[],domain:Domain,resolve:Resolve):AlgebraValue|undefined{
  if(!['Diff','Integrate','Limit'].includes(id))return;
  const [source,variable]=args.map(s=>s.trim());
  if(!source)return;
  const ref=namePattern.test(source)?resolve(source):undefined;
  if(!ref?.elementary&&!/(?:^|[^\p{L}_])(?:sin|cos|ln|log|exp)\s*\(/u.test(source))return;
  if(domain!=='R')throw new Error('初等微积分暂仅支持实数域');
  const lengths=id==='Diff'?[2,3]:id==='Integrate'?[2,4]:[3];
  if(!lengths.includes(args.length)||args.some(s=>!s.trim()))throw new Error('初等微积分参数不完整');
  const parameters=parser(variable,domain,name=>{
    const value=resolve(name);
    if(value?.primitive)throw new Error('不定积分含任意常数, 不能作为运算参数');
    return value;
  });
  const parameter=(i:number)=>constant(parameters.parse(args[i]));
  const rules:Rule[]=[];
  const conditions=new Map<string,string>();
  let formula=source;
  if(ref?.elementary){
    if(id!=='Diff'||ref.variable!==variable||typeof ref.formula!=='string')throw new Error('初等式结果仅支持对原变量继续求导');
    formula=ref.formula;
    if(Array.isArray(ref.conditions)&&Array.isArray(ref.conditionLatex)){
      for(let i=0;i<ref.conditions.length;i++)conditions.set(ref.conditions[i],ref.conditionLatex[i]);
    }
  }
  const expression=parse(formula,variable,resolve,rules);
  const integral=id==='Integrate'&&args.length===2;
  let value:Node;
  if(id==='Diff'){
    const [order,d]=args.length===3?parameter(2):q.one;
    if(order<1n||order>6n||d!==1n)throw new Error('初等函数求导阶数限 1 至 6');
    value=expression;
    for(let i=0n;i<order;i++)value=diff(value);
  }else if(id==='Integrate'){
    const p=primitive(expression);
    value=integral?p:definite(p,rules,parameter(2),parameter(3));
  }else value=limit(expression,rules,parameter(2));
  if(integral||id==='Diff')for(const {node,positive} of rules){
    const label=print(node,variable);
    if(positive)conditions.delete(label+' ≠ 0');
    if(!conditions.has(label+' > 0')){
      conditions.set(label+(positive?' > 0':' ≠ 0'),print(node,variable,true)+(positive?' > 0':' \\ne 0'));
    }
  }
  if(!integral&&!conditions.size&&value.op==='q')return scalarValue([value.value,zero[1]]);
  formula=print(value,variable);
  const suffix=(labels:string[])=>(integral?variable==='C'?' + C_0':' + C':'')+labels.map(s=>', '+s).join('');
  const display=formula+suffix([...conditions.keys()]);
  if(display.length>4096)throw new Error('初等表达式超过显示预算');
  const conditionLatex=[...conditions.values()];
  const latex=print(value,variable,true)+suffix(conditionLatex);
  return {kind:'expression',display,latex,variable,formula,elementary:true,conditions:[...conditions.keys()],conditionLatex,
    ...(integral?{primitive:true}:{})};
}
