import type {SymbolicTerm as Term} from '@projective3d/contracts';
import {coefficient,times,univariate as q,type Rational as Q} from '@projective3d/library';
import {list} from './classification.ts';
import {number,format} from './symbolicLinear.ts';
import {check,constant,parser,type Resolve,type Domain} from './symbolicRational.ts';
import {parseReal,scalarValue} from './scalar.ts';
import type {AlgebraValue as Value} from './types.ts';

function specialize(t:Term,bindings:Map<string,string>):Term{
  if(t.op==='number')return t;
  if(t.op==='symbol'){
    const value=bindings.get(t.id);
    if(!value)throw new Error('缺少参数样值');
    return number(value);
  }
  if(t.op==='binary')return {...t,a:specialize(t.a,bindings),b:specialize(t.b,bindings)};
  return {...t,a:specialize(t.a,bindings)};
}

// A row is not a univariate polynomial. Retain the scalar bound without
// imposing the polynomial degree limit on its number of entries.
function checkedRow(row:Q[]){
  for(const x of row)check([x]);
  return row;
}
function rank(matrix:Q[][]){
  const a=matrix.map(row=>row.slice());
  let i=0;
  for(let j=0;j<a[0].length;j++){
    const pivot=a.findIndex((row,k)=>k>=i&&row[j][0]!==0n);
    if(pivot<0)continue;
    [a[i],a[pivot]]=[a[pivot],a[i]];
    for(let k=i+1;k<a.length;k++){
      if(!a[k][j][0])continue;
      const scale=q.divide(a[k][j],a[i][j]);
      a[k]=checkedRow(a[k].map((v,l)=>q.difference(v,times(scale,a[i][l]))));
    }
    i++;
  }
  return i;
}

function matrixSample(value:Value,samples:Q[]):Value{
  const names=value.variables;
  if(!Array.isArray(names)||names.some(name=>typeof name!=='string'))throw new Error('参数列表无效');
  if(names.length!==samples.length)throw new Error('样值数与参数数不符');
  const values=samples.map(q.encode),bindings=new Map(names.map((name,i)=>[name,values[i]]));
  const fill=(matrix:Term[][])=>matrix.map(row=>checkedRow(row.map(t=>coefficient(format(specialize(t,bindings),[]).text))));
  const a=fill((value.matrix??value.terms) as Term[][]);
  const dimension=rank(a);
  const assignment=names.map((name,i)=>name+'='+values[i]).join(', ');
  let result='秩 '+dimension;
  if(value.rhs){
    const b=fill(value.rhs as Term[][]);
    const augmented=rank(a.map((row,i)=>row.concat(b[i])));
    result+=dimension<augmented?', 无解':dimension===a[0].length?', 唯一解':', 无穷多解';
  }
  return {kind:'sample',variables:names,values,rank:dimension,entries:a.map(row=>row.map(q.encode)),
    display:assignment+', '+result,detail:'原矩阵精确代入并消元, 样值不影响一般分类'};
}

function amount(input:string,domain:Domain,lookup:Resolve){
  const read=parser(undefined,domain,name=>{
    const value=lookup(name);
    if(value?.kind==='sample'&&typeof value.exact==='string')return scalarValue([parseReal(value.exact),q.zero]);
    if(!value||!['integer','scalar'].includes(value.kind))throw new Error('样值仅接受有理数, 滑动条或已核验样值');
    return value;
  });
  return constant(read.parse(input));
}

export function sample(args:string[],domain:Domain,lookup:Resolve):Value{
  if(args.length!==2)throw new Error('请指定对象和样值');
  const [target,source]=args,value=lookup(target);
  if(!value)throw new Error('请选择自由符号, 一元表达式或参数分类');
  if(value.kind==='parameterMatrix'||value.kind==='classification'){
    return matrixSample(value,list(source).map(v=>amount(v,domain,lookup)));
  }
  const t=amount(source,domain,lookup);
  let result=t;
  const variable=value.kind==='symbol'?value.display:value.variable;
  if(typeof variable!=='string')throw new Error('需要单个自由符号');
  const ref=lookup(source);
  if(ref?.kind==='sample'&&ref.variable&&ref.variable!==variable)throw new Error('样值所属变量不符');
  if(value.kind==='expression'&&!value.primitive&&Array.isArray(value.numerator)){
    const f=parser(variable,domain,lookup).parse(target);
    if(!q.valueAt(f.guard,t)[0])throw new Error('样值位于原式禁点');
    result=q.divide(q.valueAt(f.num,t),q.valueAt(f.den,t));
    check([result]);
  }else if(value.kind!=='symbol')throw new Error('需要自由符号或一元有理式');
  const exact=q.encode(result);
  return {kind:'sample',display:variable+'='+q.encode(t)+(value.kind==='symbol'?'':', '+target+'='+exact),exact,
    variable,argument:q.encode(t),detail:'仅用于样值, 不改变符号定义和证明条件'};
}

export function solveParameterMatrix(args:string[],domain:Domain,lookup:Resolve){
  if(args.length!==2)return;
  const left=lookup(args[0]),right=lookup(args[1]);
  if(left?.kind!=='parameterMatrix'&&right?.kind!=='parameterMatrix')return;
  const names=[...new Set([left,right].flatMap(m=>m?.kind==='parameterMatrix'?m.variables as string[]:[]))];
  if(domain!=='R'||!names.length||names.length>10)throw new Error('含参数线性系统需要 1 至 10 个实参数');
  const source=(v:Value|undefined,text:string)=>{
    if(!v&&text.startsWith('[['))return text;
    if(v?.kind==='parameterMatrix'){
      const terms=v.terms as Term[][];
      // Keep exact original denominators, including removable singularities.
      function print(t:Term):string{
        if(t.op==='number')return '('+t.value.exact+')';
        if(t.op==='symbol')return t.id;
        if(t.op==='power')return '('+print(t.a)+')^'+t.exponent;
        if(t.op==='unary')return '('+t.operator+print(t.a)+')';
        return '('+print(t.a)+t.operator+print(t.b)+')';
      }
      return '['+terms.map(row=>'['+row.map(print).join(',')+']').join(',')+']';
    }
    if(v?.kind!=='matrix'||!Array.isArray(v.entries))throw new Error('需要有理数矩阵或实参数矩阵');
    return '['+v.entries.map((r:Value[])=>'['+r.map(entry=>{
      if(entry.kind!=='scalar'||entry.imaginary!=='0')throw new Error('参数系统需要有理系数');
      return entry.real;
    }).join(',')+']').join(',')+']';
  };
  return [source(left,args[0]),source(right,args[1]),'['+names.join(',')+']'];
}
