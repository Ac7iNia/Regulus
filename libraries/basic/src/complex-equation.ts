import {mathLimits,type GeometryValue,type KernelPort} from '@projective3d/contracts';
import {complexTerms,type Pair} from './complex-expressions.ts';
import {compile,readBinary,type Expr} from './expressions.ts';
import {hasFrameSlots,resolveFrameSlots} from './frame-values.ts';
import {quantities} from './quantities.ts';

type Parts={real:string;imag:string;constant?:Pair};

// Only an outermost pair can bypass the expression evaluator. In
// particular Complex(0,1)*(x+y) ends in ')' but is a product.
export function complexPairLiteral(s:string){
  const value=s.trim();
  if(!/^Complex\(/i.test(value))return false;
  let depth=0;
  for(let i=7;i<value.length;i++){
    if(value[i]==='(')depth++;
    if(value[i]===')'&&--depth===0)return i===value.length-1;
  }
  return false;
}

// Separate occurrences of i in coefficients. The polynomial parser still
// owns expansion and homogenization, so it sees both parts before either
// is lifted. Constant operations retain the ordinary exact scalar guards.
export function complexEquationParameters(name:string,raw:readonly string[],objects:readonly GeometryValue[],
  parameters:readonly GeometryValue[],kernel:KernelPort){
  const {expressions,refs}=raw.some(hasFrameSlots)?resolveFrameSlots(kernel,name,raw,objects,parameters):
    {expressions:raw,refs:parameters};
  if(refs.some(v=>v.approximate||v.symbolic||v.symbolicComplex))throw new Error('复截线要求精确系数');
  const {trees}=compile(name,expressions,true);
  const scalar=complexTerms(quantities(kernel,refs),refs);
  const dependent=new Map<Expr,boolean>();
  function varies(e:Expr):boolean{
    const known=dependent.get(e);
    if(known!==undefined)return known;
    if(e.op==='binary'){
      let node:Expr=e;
      const stack:Extract<Expr,{op:'binary'}>[]=[];
      while(node.op==='binary'){stack.push(node);node=node.a;}
      let local=varies(node);
      while(stack.length){
        const part=stack.pop()!,right=varies(part.b);
        if(part.operator==='/'&&right)throw new Error('复截线不支持含坐标的分母');
        local||=right;
        dependent.set(part,local);
      }
      return local;
    }
    const local=e.op==='local'||(e.op==='unary'||e.op==='power')&&varies(e.a);
    if(local&&e.op==='power'&&e.exponent<=0)throw new Error('复截线的坐标幂次须为正整数');
    dependent.set(e,local);
    return local;
  }
  function constant(pair:Pair):Parts{
    const text=(v:Pair[number])=>{
      if(v.op!=='number'||!v.value.exact||v.value.dimension)throw new Error('复截线系数须为精确无量纲常量');
      return v.value.exact;
    };
    return {real:text(pair[0]),imag:text(pair[1]),constant:pair};
  }
  let work=mathLimits.expanded*64;
  function bounded(s:string){
    if(s.length>mathLimits.expanded||(work-=s.length)<0)throw new Error('复截线表达式展开超出预算');
    return s;
  }
  const product=(x:string,y:string)=>x==='0'||y==='0'?'0':x==='1'?y:y==='1'?x:bounded('('+x+')*('+y+')');
  const sum=(x:string,y:string,sign='+')=>y==='0'?x:x==='0'&&sign==='+'?y:bounded('('+x+')'+sign+'('+y+')');
  const mul=(a:Parts,b:Parts):Parts=>({
    real:sum(product(a.real,b.real),product(a.imag,b.imag),'-'),
    imag:sum(product(a.real,b.imag),product(a.imag,b.real))
  });
  function read(e:Expr):Parts{
    if(!varies(e))return constant(scalar.bind(e));
    if(e.op==='local')return {real:e.name,imag:'0'};
    if(e.op==='binary')return readBinary<Parts>(e,read,(op,a,b)=>{
      if(op==='complex'){
        if(a.imag!=='0'||b.imag!=='0')throw new Error('复数的实部和虚部须分别输入实表达式');
        return {real:a.real,imag:b.real};
      }
      if(op==='*')return mul(a,b);
      if(op==='/'){
        if(!b.constant)throw new Error('复截线不支持含坐标的分母');
        return mul(a,constant(scalar.inverse(b.constant)));
      }
      return {real:sum(a.real,b.real,op),imag:sum(a.imag,b.imag,op)};
    });
    if(e.op==='unary'){
      const a=read(e.a);
      if(e.operator==='+')return a;
      if(e.operator==='-')return {real:sum('0',a.real,'-'),imag:sum('0',a.imag,'-')};
      throw new Error('复截线要求关于坐标的多项式');
    }
    if(e.op==='power'){
      let a=read(e.a);
      if(a.imag==='0')return {real:bounded('('+a.real+')^'+e.exponent),imag:'0'};
      let p:Parts={real:'1',imag:'0'};
      for(let n=e.exponent;n;n=Math.floor(n/2)){
        if(n%2)p=mul(p,a);
        if(n>1)a=mul(a,a);
      }
      return p;
    }
    throw new Error('复截线含不支持的坐标表达式');
  }
  return trees.map((tree,i)=>{
    const {real,imag}=read(tree);
    if(name.endsWith('Budget')&&i===trees.length-1){
      if(imag!=='0')throw new Error('最高次数需要实整数');
      return /^\d+$/.test(raw[i])?raw[i]:'('+real+')';
    }
    return imag==='0'&&!complexPairLiteral(expressions[i])?real:bounded('Complex('+real+','+imag+')');
  });
}
