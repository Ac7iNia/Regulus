import type {ConstructionDefinition,ConstructionResult,GeometryValue as Value,ScalarValue,SymbolicTerm as T} from '@projective3d/contracts';
import type {AlgebraMode} from '@projective3d/library';
import {readBinary,type Expr} from './expressions.ts';
import {asFormula,scalarFrame,symbolicValue} from './symbolic.ts';
import {DomainError,quantities} from './quantities.ts';
import {homogeneousUnit,quantityForm,unit} from './symbolic-units.ts';

export type Pair=readonly [T,T];
const fixed=(value:ScalarValue):T=>({op:'number',value});
const literal=(s:string,dimension=0)=>fixed({exact:s,dimension,approximation:null});
const term=(v:ReturnType<typeof symbolicValue>)=>'tree' in v?v.tree:fixed(v);
const source=(tree:T):Value=>({kind:'scalar',points:[],symbolic:asFormula(tree)});
const zero=literal('0');
export const complexCommands=['Complex','Re','Im','Conjugate','AbsSquared'];
export const complexInput=(v:Value)=>!!v.symbolicComplex||!!v.measure&&v.measure.value[1]!=='0';

// All symbols are real. Keep a pair of real expressions, with exact
// denominator guards on both parts, even when projecting a single part.
export function complexTerms(q:ReturnType<typeof quantities>,refs:readonly Value[]){
  const op=(operator:string,a:T,b:T):T=>a.op==='number'&&b.op==='number'?
    fixed(q.binary(operator,a.value,b.value)):{op:'binary',operator,a,b};
  const neg=(a:T)=>op('*',literal('-1'),a);
  const mul=(x:T,y:T)=>op('*',x,y);
  const norm=([a,b]:Pair)=>op('+',mul(a,a),mul(b,b));
  function product([a,b]:Pair,[c,e]:Pair):Pair{
    return [op('-',mul(a,c),mul(b,e)),op('+',mul(a,e),mul(b,c))];
  }
  function inverse(z:Pair):Pair{
    const denominator=norm(z);
    return [op('/',z[0],denominator),op('/',neg(z[1]),denominator)];
  }
  function pow(z:Pair,n:number):Pair{
    if(n<0)return pow(inverse(z),-n);
    if(!n){
      const h=norm(z),guard=op('/',h,h);
      return [guard,mul(zero,guard)];
    }
    if(n===1)return z;
    const h=pow(z,Math.floor(n/2)),square=product(h,h);
    return n%2?product(z,square):square;
  }
  function real(t:T):Pair{return [t,literal('0',unit(t))];}
  const isReal=([,im]:Pair)=>im.op==='number'&&im.value.exact==='0';
  function compose(x:Pair,y:Pair):Pair{
    if(!isReal(x)||!isReal(y))throw new DomainError('复数的实部和虚部须分别输入实表达式');
    const dim=homogeneousUnit([[x[0],y[0]]]);
    const typed=(t:T)=>t.op==='number'&&t.value.exact==='0'?literal('0',dim):t;
    return [typed(x[0]),typed(y[0])];
  }
  function component(fn:string,pair:Pair):Pair{
    if(fn==='conjugate')return [pair[0],neg(pair[1])];
    if(fn==='abssquared')return real(norm(pair));
    const [x,y]=fn==='re'?pair:[pair[1],pair[0]];
    return real(op('+',x,mul(zero,y)));
  }
  function bind(e:Expr):Pair{
    if(e.op==='input'){
      const v=refs[e.index];
      if(v.symbolicComplex)return [v.symbolicComplex.real,v.symbolicComplex.imaginary];
      if(v.symbolic)return real(v.symbolic.tree);
      if(v.measure)return [literal(v.measure.value[0],v.measure.dimension),literal(v.measure.value[1],v.measure.dimension)];
    }
    if(e.op==='power'){
      const pair=bind(e.a);
      if(!isReal(pair))return pow(pair,e.exponent);
      const a=pair[0],exponent=e.exponent;
      return real(a.op==='number'?fixed(q.power(a.value,exponent)):{op:'power',a,exponent});
    }
    if(e.op==='binary')return readBinary<Pair>(e,bind,(operator,a,b)=>{
      if(operator==='complex')return compose(a,b);
      // Do not manufacture an imaginary 0 / t when both operands are real.
      // Keep the denominator guard in the real term itself.
      if(isReal(a)&&isReal(b))return real(op(operator,a[0],b[0]));
      if(operator==='*')return product(a,b);
      if(operator==='/')return product(a,inverse(b));
      return [op(operator,a[0],b[0]),op(operator,a[1],b[1])];
    });
    if(e.op==='unary'){
      const [a,b]=bind(e.a);
      if(['re','im','conjugate','abssquared'].includes(e.operator))return component(e.operator,[a,b]);
      if(e.operator==='-')return [neg(a),neg(b)];
      if(e.operator==='+')return [a,b];
      if(b.op!=='number'||b.value.exact!=='0'||a.op!=='number')
        throw new Error('复表达式仅支持四则运算和整数次幂');
      return real(fixed(q.unary(e.operator,a.value)));
    }
    return real(fixed(q.evalNode(e)));
  }
  return {bind,component,compose,product,inverse,op,neg,isReal,real};
}

export function complexResult(d:ConstructionDefinition,inputs:readonly Value[],objects:readonly Value[],refs:readonly Value[],
  trees:readonly Expr[],q:ReturnType<typeof quantities>):ConstructionResult{
  const name=d.tool.name,scalarFrameId=scalarFrame(d,inputs);
  const {compose,bind,component}=complexTerms(q,refs);
  function substitute():Pair{
    const pair=objects[0]?.symbolicComplex;
    if(!pair||refs.some(complexInput))throw new DomainError('自由实符号只能代入实数表达式');
    const id=d.inputs[1];
    if(!pair.forms[0].ids.includes(id))throw new DomainError('表达式中没有这个自由符号');
    const replacement=term(symbolicValue(q,refs,trees[0],[]));
    if(unit(replacement))throw new DomainError('复表达式的自由参数须为无量纲实数');
    function replace(t:T){
      const v=source(t);
      return v.symbolic!.ids.includes(id)?term(symbolicValue(q,refs,trees[0],[v,objects[1]],id)):t;
    }
    return [replace(pair.real),replace(pair.imaginary)];
  }
  function read():Pair{
    if(name==='Substitute')return substitute();
    if(name==='Complex')return compose(bind(trees[0]),bind(trees[1]));
    const pair=bind(trees[0]);
    return complexCommands.includes(name)?component(name.toLowerCase(),pair):pair;
  }
  return pairResult(read(),q,scalarFrameId,name);
}

export function pairResult([a,b]:Pair,q:ReturnType<typeof quantities>,scalarFrameId?:string,name='Scalar'):ConstructionResult{
  const {isReal}=complexTerms(q,[]);
  const dimension=homogeneousUnit([[a,b]]);
  const common={kind:'scalar' as const,points:[],scalarFrame:scalarFrameId};
  const done=(value:Value):ConstructionResult=>({status:'valid',display:[],value});
  if(a.op==='number'&&b.op==='number'){
    if(!a.value.exact||!b.value.exact)throw new Error('复数运算需要精确实部和虚部');
    if(b.value.exact==='0')return done({...common,scalar:{...q.evalNode({op:'literal',text:a.value.exact}),dimension}});
    return done({...common,measure:{dimension,value:[a.value.exact,b.value.exact],approximation:null}});
  }
  const ids=[...new Set([...asFormula(a).ids,...asFormula(b).ids])];
  const mode=(['Simplify','Expand','Factor'].includes(name)?name:'Simplify') as AlgebraMode;
  const form=(t:T)=>quantityForm(t,ids,mode);
  if(name==='Re'||name==='Im'||name==='AbsSquared'||name!=='Complex'&&isReal([a,b]))
    return done({...common,symbolic:asFormula(a),symbolicDimension:dimension,algebra:form(a)});
  return done({...common,symbolicDimension:dimension,
    symbolicComplex:{real:a,imaginary:b,forms:[form(a),form(b)]}});
}
