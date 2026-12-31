import {mathLimits,type SymbolicTerm as Term} from '@projective3d/contracts';
import {literal} from './polynomial.ts';
import {encode} from './roots.ts';

type Atom={tree:Term;dimension:number};
// Formal parameters only. No object names or command parsing from the active
// drawing leak into the research ring. Division stays in the tree for guards.
export function formalExpression(source:string,resolve:(name:string)=>Atom,maxPower:12|36|256=12):Atom{
  if(source.length>mathLimits.scalar)throw new Error('请将有理式分段输入');
  const tokens=source.match(/\d+(?:\.\d+)?|\.\d+|[A-Za-z_]\w*|\S/g)??[];
  let position=0,depth=0;
  const take=()=>tokens[position++]??'',peek=()=>tokens[position]??'';
  function primary():Atom{
    const token=take();
    if(token==='('){
      const value=sum();
      if(take()!==')')throw new Error('括号不匹配');
      return value;
    }
    if(/^[A-Za-z_]/.test(token))return resolve(token);
    if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(token))throw new Error('请补全有理式中的数值或变量');
    return {tree:{op:'number',value:{dimension:0,exact:encode(literal(token)),approximation:null}},dimension:0};
  }
  function unary():Atom{
    if(++depth>mathLimits.nesting)throw new Error('有理式嵌套过深');
    const value=factor();
    depth--;
    return value;
  }
  function factor():Atom{
    if(peek()==='+'||peek()==='-'){
      const operator=take(),a=unary();
      return {tree:{op:'unary',operator,a:a.tree},dimension:a.dimension};
    }
    const a=primary();
    if(peek()!=='^')return a;
    take();
    const sign=peek()==='-'?(take(),-1):1,k=take();
    if(!/^\d+$/.test(k)||Number(k)>maxPower)throw new Error('指数须为 -'+maxPower+' 至 '+maxPower+' 的整数');
    const exponent=sign*Number(k);
    if(Math.abs(a.dimension*exponent)>192)throw new Error('合成次数过高');
    return {tree:{op:'power',a:a.tree,exponent},dimension:a.dimension*exponent};
  }
  function product(){
    let a=unary();
    while(peek()==='*'||peek()==='/'){
      const operator=take(),b=unary();
      a={tree:{op:'binary',operator,a:a.tree,b:b.tree},
        dimension:a.dimension+(operator==='/'?-1:1)*b.dimension};
    }
    return a;
  }
  function sum(){
    let a=product();
    while(peek()==='+'||peek()==='-'){
      const operator=take(),b=product();
      const zero=({tree}:Atom)=>tree.op==='number'&&tree.value.exact==='0';
      if(a.dimension!==b.dimension&&!zero(a)&&!zero(b))throw new Error('相加减的两项量纲不同');
      a={tree:{op:'binary',operator,a:a.tree,b:b.tree},dimension:zero(a)?b.dimension:a.dimension};
    }
    return a;
  }
  const result=sum();
  if(position!==tokens.length)throw new Error('请检查 '+peek()+' 附近的运算符, 乘法请用 *');
  return result;
}

// Recover the left-to-right sequence of a flat sum or product without
// changing parentheses on its right operands, for evaluation and printing.
type Binary=Extract<Term,{op:'binary'}>;
export function formalChain(node:Binary){
  const ops='+-'.includes(node.operator)?'+-':'*/';
  const terms:Binary[]=[node];
  let first=node.a;
  while(first.op==='binary'&&ops.includes(first.operator)){
    terms.push(first);
    first=first.a;
  }
  return {first,terms:terms.reverse()};
}
export function printFormalChain(node:Binary,print:(t:Term)=>string){
  const {first,terms}=formalChain(node);
  const parts=[print(first)];
  for(const t of terms)parts.push(t.operator,print(t.b));
  return '('+parts.join('')+')';
}
