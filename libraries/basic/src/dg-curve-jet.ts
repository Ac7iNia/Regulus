import {JetProgram,dd,ddDiv,ddMul,type JetInstruction,type JetOrder} from '@projective3d/library';
import type {GeometryValue,ScalarValue,NumericMode} from '@projective3d/contracts';
import type {Expr} from './expressions.ts';
import {numberOf} from './quantities.ts';

// At x + t v, carry the value and the first three ordinary derivatives at
// t = 0. These are numerical derivatives of the defining expression, never
// a finite difference of the drawing's vertices. Polarization of the second
// derivative gives mixed partials on surfaces as well.
export type Jet=[number,number,number,number];
const constant=(x:number):Jet=>[x,0,0,0];
const add=(a:Jet,b:Jet,k=1):Jet=>[a[0]+k*b[0],a[1]+k*b[1],a[2]+k*b[2],a[3]+k*b[3]];
const multiply=([a,b,c,d]:Jet,[p,q,r,s]:Jet):Jet=>
  [a*p,b*p+a*q,c*p+2*b*q+a*r,d*p+3*c*q+3*b*r+a*s];
// Solve q * denominator = numerator by derivative order. This avoids
// raising a small denominator to its fourth power.
function divide([a,b,c,d]:Jet,[p,q,r,s]:Jet):Jet{
  if(!p)throw new Error('分母为零, 无法在这里求导');
  const u=a/p,v=(b-u*q)/p,w=(c-2*v*q-u*r)/p;
  return [u,v,w,(d-3*w*q-3*v*r-u*s)/p];
}
function unary(op:string,t:Jet,n=0):Jet{
  const [x,a,b,c]=t;
  const chain=(f:number,u:number,v:number,w:number):Jet=>[f,u*a,v*a*a+u*b,w*a*a*a+3*v*a*b+u*c];
  switch(op){
    case '+':return t;
    case '-':return [-x,-a,-b,-c];
    case 'abs':
      if(!x)throw new Error('绝对值在零点处无法保证可微');
      return x>0?t:[-x,-a,-b,-c];
    case 'sin':return chain(Math.sin(x),Math.cos(x),-Math.sin(x),-Math.cos(x));
    case 'cos':return chain(Math.cos(x),-Math.sin(x),-Math.cos(x),Math.sin(x));
    case 'tan':{
      const y=Math.tan(x),u=1+y*y;
      return chain(y,u,2*u*y,2*u*(1+3*y*y));
    }
    case 'ln':case 'log':
      if(!(x>0))throw new Error('对数的真数须为正');
      return chain(Math.log(x),1/x,-1/x/x,2/x/x/x);
    case 'exp':{
      const y=Math.exp(x);
      return chain(y,y,y,y);
    }
    case 'sqrt':
      if(!(x>0))throw new Error('在根式的边界无法保证可微');
      n=.5;
      break;
    case '^':
      if(n<=0&&!x)throw new Error('零的非正整数次幂没有定义');
      if(!n)return constant(1);
      if(n===1)return t;
      if(n===2)return multiply(t,t);
      break;
    default:throw new Error('此函数暂不支持求导');
  }
  return chain(x**n,n*x**(n-1),n*(n-1)*x**(n-2),n*(n-1)*(n-2)*x**(n-3));
}

// A bound tree captures a particular revision of its scalar inputs. Never
// reuse constants from a different binding of the same parsed expression.
type Binding={trees:readonly Expr[];constants:Map<Expr,ScalarValue>;mode:NumericMode;homogeneous:boolean;frame?:readonly (readonly number[])[]};
const charts=new WeakMap<GeometryValue,Binding>();
const rational=/^[+-]?\d+(?:\/\d+)?$/;
const pi=dd('3.141592653589793238462643383279502884');
function jetConstant(q:ScalarValue,mode:NumericMode){
  if(mode==='dd'){
    if(q.numericPair)return q.numericPair;
    const token=q.exact??q.piFactor;
    if(token&&rational.test(token)){
      const [a,b='1']=token.split('/');
      const x=ddDiv(dd(a),dd(b));
      return q.piFactor?ddMul(pi,x):x;
    }
  }
  return numberOf(q);
}
// Frame vertices of real maps have already passed through displayVertices.
// Preserve the backend choice but report the actual input precision.
export function jetHasRoundedInput(source:GeometryValue){
  const binding=charts.get(source);
  if(!binding)return false;
  if(binding.frame?.some(row=>row.some(x=>!Number.isSafeInteger(x))))return true;
  for(const [node,q] of binding.constants)
    if(node.op!=='literal'&&!rational.test(q.exact??q.piFactor??''))return true;
  return false;
}
export function jetFrame(source:GeometryValue){return charts.get(source)?.frame;}
// Recompose the current real expression, including its bound constants.
// Deliberately expose no setters or shared cache of projected charts.
export function realCurveBinding(source:GeometryValue){
  return source.kind==='curve'?charts.get(source):undefined;
}
const programs=new WeakMap<Binding,Map<string,JetProgram>>();
export function chartProgram(source:GeometryValue,dimension:number,order:JetOrder,mode?:NumericMode){
  const chart=charts.get(source);
  if(!chart)return;
  mode??=chart.mode;
  let cache=programs.get(chart);
  if(!cache)programs.set(chart,cache=new Map());
  const key=[dimension,order,mode].join('/');
  const cached=cache.get(key);
  if(cached)return cached;
  const code:JetInstruction[]=[],ids=new Map<Expr,number>();
  for(const root of chart.trees){
    const stack:[Expr,boolean][]=[[root,false]];
    while(stack.length){
      const [node,ready]=stack.pop()!;
      if(ids.has(node))continue;
      if(!ready&&(node.op==='binary'||node.op==='power'||node.op==='unary')){
        stack.push([node,true],[node.a,false]);
        if(node.op==='binary')stack.push([node.b,false]);
        continue;
      }
      ids.set(node,code.length);
      switch(node.op){
        case 'local':code.push(node);break;
        case 'binary':code.push({...node,a:ids.get(node.a)!,b:ids.get(node.b)!});break;
        case 'unary':case 'power':code.push({...node,a:ids.get(node.a)!});break;
        default:{
          const literal=mode==='dd'&&node.op==='literal'?
            node.text==='pi'?'3.141592653589793238462643383279502884':node.text==='e'?'2.718281828459045235360287471352662498':node.text:undefined;
          code.push({op:'constant',value:literal?dd(literal):jetConstant(chart.constants.get(node)!,mode)});
        }
      }
    }
  }
  const program=new JetProgram(code,chart.trees.map(t=>ids.get(t)!),dimension,order,mode);
  cache.set(key,program);
  return program;
}

// Omitted trailing variables are set to one (e.g. homogeneous w = 1).
export function polynomialJet(terms:readonly {powers:readonly number[];coefficient:number}[],coords:readonly Jet[]):Jet{
  let result=constant(0);
  for(const term of terms){
    let monomial=constant(term.coefficient);
    for(let i=0;i<coords.length;i++){
      const degree=term.powers[i];
      if(degree)monomial=multiply(monomial,unary('^',coords[i],degree));
    }
    result=add(result,monomial);
  }
  return result;
}

export function affineJets(raw:Jet[],frame?:readonly (readonly number[])[]):Jet[]{
  const weight=frame?raw.reduce((x,y)=>add(x,y)):raw[3];
  const xyz=frame?[0,1,2].map(k=>raw.reduce((acc,q,i)=>add(acc,q,frame[i][k]),constant(0))):raw.slice(0,3);
  return xyz.map(x=>divide(x,weight));
}

const buffers=new WeakMap<JetProgram,ReturnType<JetProgram['workspace']>>();
export function associateJet(source:GeometryValue,trees:readonly Expr[],scalar:(e:Expr)=>ScalarValue,
  homogeneous=false,frame?:readonly (readonly number[])[],mode:NumericMode='f64'){
  const constants=new Map<Expr,ScalarValue>();
  charts.set(source,{trees,constants,homogeneous,frame,mode});
  return (node:Expr)=>{
    const q=scalar(node);
    constants.set(node,q);
    return q;
  };
}
export function directionalJet(source:GeometryValue,base:readonly number[],direction:readonly number[]){
  const chart=charts.get(source);
  if(!chart)return;
  const program=chartProgram(source,1,3)!;
  let work=buffers.get(program);
  if(!work)buffers.set(program,work=program.workspace());
  program.evaluate(work,base,direction);
  const v=work.hi;
  const raw=chart.trees.map((_,i):Jet=>[v[4*i],v[4*i+1],v[4*i+2],v[4*i+3]]);
  const jets=chart.homogeneous?affineJets(raw,chart.frame):raw;
  if(!jets.every(row=>row.every(Number.isFinite)))throw new Error('导数超出数值范围');
  const column=(i:number)=>jets.map(row=>row[i]);
  return {point:column(0),d1:column(1),d2:column(2),d3:column(3)};
}
