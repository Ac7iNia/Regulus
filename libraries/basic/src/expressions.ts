import {mathLimits} from '@projective3d/contracts';
import {constructionLimits,featureKey,frameAliases,inferredEquationNames} from '@projective3d/library';
import {framePlan,hasFrameSlots} from './frame-values.ts';
export {readableSlots as readableExpressions} from './frame-values.ts';
import type {ConstructionDefinition,ObjectKind} from '@projective3d/contracts';

type RefKind='point'|'scalar'|'vector';
export type Expr=
  |{op:'local';axis:0|1|2;name:string}
  |{op:'literal';text:string}
  |{op:'input';index:number}
  |{op:'coordinate';index:number;axis:number}
  |{op:'distance';a:number;b:number}
  |{op:'binary';operator:string;a:Expr;b:Expr}
  |{op:'unary';operator:string;a:Expr}
  |{op:'power';a:Expr;exponent:number};
type Binary=Extract<Expr,{op:'binary'}>;
// Binary operators are left-associative. Walk the left spine on the heap
// so a long sum does not recurse per term. Preserve division and evaluation
// order, including noncommuting or inexact operands.
export function readBinary<T>(root:Binary,read:(e:Expr)=>T,step:(op:string,a:T,b:T)=>T){
  if(root.a.op!=='binary')return step(root.operator,read(root.a),read(root.b));
  const pending:Binary[]=[];
  let at:Expr=root;
  while(at.op==='binary'){pending.push(at);at=at.a;}
  let value=read(at);
  for(let i=pending.length-1;i>=0;i--){
    const part=pending[i];
    value=step(part.operator,value,read(part.b));
  }
  return value;
}
type Compiled={kinds:RefKind[];trees:Expr[]};
const cache=new Map<string,Compiled>(),longCache=new Set<string>();
const functions=['sinh','cosh','tanh','asin','acos','atan','asinh','acosh','atanh','sqrt','sin','cos','tan','log','ln','exp','abs','x','y','z','vx','vy','vz','distance'];
export const isFunction=(name:string)=>functions.includes(name.toLowerCase());
export const complexFunction=(name:string)=>/^(complex|re|im|conjugate|abssquared)$/i.test(name);
export const complexFormula=(s:string)=>/(?:^|[^a-z_])(?:complex|re|im|conjugate|abssquared)\s*\(/i.test(s);
export const acceptsComplexFormula=(tool:string)=>complexFunction(tool)||
  /^(?:Bary)?ImplicitCurve(?:Points|Budget)?$/.test(tool)||
  /^(?:Scalar|Factor|Expand|Simplify|Matrix|MatrixScale|Point|VectorComponents|CubicPoint(?:Pair)?|HomogeneousPoint|HomogeneousPlane|PluckerLine|QuadricForm|(?:Bary)?LineComplex(?:Points)?|Bary(?:Point|Vector|Line|Plane|Quadric)(?:Points)?)$/.test(tool);
// Keep polynomial division by constants exact. Look only inside the
// denominator, including nested brackets, for a local parameter.
function variableDenominator(source:string){
  for(const match of source.matchAll(/\/\s*[+-]?\s*(\(|[tuvxyz]\b)/g)){
    if(match[1]!=='(')return true;
    let depth=1;
    for(let i=match.index+match[0].length;i<source.length&&depth;i++){
      if(source[i]==='(')depth++;
      else if(source[i]===')')depth--;
      else if(/[tuvxyz]/.test(source[i]))return true;
    }
  }
  return false;
}
export const homogeneousMap=(tool:string)=>/^(Bary|Homogeneous)(Curve|Surface)(Points)?$/.test(tool);
export const affineImplicit=(tool:string,sources:readonly string[])=>tool==='ImplicitSurface'&&!sources.some(s=>/\b[XYZWw]\b/.test(s));
export const realMap=(tool:string,sources:readonly string[])=>(['Curve','Surface'].includes(tool)||homogeneousMap(tool)||affineImplicit(tool,sources))&&sources.some((s,i)=>
  /(?:^|[^\p{L}_])(?:(?:pi|e)\b|(?:sinh|cosh|tanh|asin|acos|atan|asinh|acosh|atanh|sqrt|sin|cos|tan|exp|log|ln|abs|x|y|z|distance)\s*\()/iu.test(s)
  ||i<(homogeneousMap(tool)?4:3)&&(variableDenominator(s)||/\^\s*\(?\s*-/.test(s)));
// Variables in a function argument or denominator require the real plotting
// path. A function of coefficients alone can be folded before homogenizing.
export function requiresRealPlot(source:string){
  if(!realMap('ImplicitSurface',[source]))return false;
  if(/\b(?:[xyz]|distance)\s*\(/i.test(source))return true;
  // Inspect syntax only, before the document assigns IDs to new coefficients.
  const shape=source.replace(identifier,name=>isFunction(name)||['pi','e'].includes(name)?name:'@0');
  const tree=compile('ImplicitSurface',[shape],true).trees[0];
  return !polynomialInLocals(tree);
}
// 0: constant, 1: polynomial in local coordinates, 2: real plot only.
function localKind(e:Expr):number{
  switch(e.op){
    case 'local':return 1;
    case 'binary':return readBinary(e,localKind,(op,a,b)=>op==='/'&&b?2:Math.max(a,b));
    case 'power':{
      const base=localKind(e.a);
      return e.exponent<0&&base?2:base;
    }
    case 'unary':return e.operator==='+'||e.operator==='-'?localKind(e.a):localKind(e.a)?2:0;
    default:return 0;
  }
}
export const polynomialInLocals=(tree:Expr)=>localKind(tree)!==2;
export function baryCoefficients(tool:string,sources:readonly string[]){
  return tool.startsWith('BaryImplicit')&&sources.some(s=>/\b(?:pi|e)\b|\b(?:sinh|cosh|tanh|asin|acos|atan|asinh|acosh|atanh|sqrt|sin|cos|tan|exp|log|ln|abs)\s*\(/i.test(s));
}
export const polynomialTools=['ImplicitSurface','ImplicitCurve','Curve','Surface',...inferredEquationNames,
  ...['Curve','Surface'].flatMap(k=>['Homogeneous'+k,'Bary'+k,'Bary'+k+'Points','BaryImplicit'+k,'BaryImplicit'+k+'Points',
    'Implicit'+k+'Budget','BaryImplicit'+k+'Budget'])];

// An affine equation with slider coefficients can safely serve as a plane
// input even when its normal changes. Never infer a degree by assigning a
// sample value: a*x^2+z degenerates to a plane only for some slider ticks.
export function linearTemplate(d:ConstructionDefinition,definitions:readonly ConstructionDefinition[]){
  const raw=d.parameters.expressions;
  if(!raw||raw.length!==1||raw[0].length>4096||raw.some(hasFrameSlots)||realMap(d.tool.name,raw))return false;
  const ids=d.inputs.slice(d.tool.name.startsWith('Bary')?1:0);
  if(!ids.length||!ids.every(id=>{
    const d=definitions.find(item=>item.id===id);
    return d?.kind==='scalar'&&(d.tool.name==='Slider'||d.tool.name==='Scalar'&&
      d.parameters.expressions?.every(s=>/^[0-9.\s+*/^()\-]+$/.test(s)));
  }))return false;
  function degree(e:Expr):number{
    switch(e.op){
      case 'input':case 'literal':return 0;
      case 'local':return 1;
      case 'unary':return e.operator==='+'||e.operator==='-'?degree(e.a):2;
      case 'power':return e.exponent<0?2:degree(e.a)*e.exponent;
      case 'binary':return readBinary(e,degree,(op,a,b)=>op==='*'?a+b:op==='/'&&b?2:Math.max(a,b));
      default:return 2;
    }
  }
  try{return degree(compile(d.tool.name,raw,true).trees[0])===1;}catch{return false;}
}
const identifier=/[\p{L}_][\p{L}\p{N}_]*'*/gu;
function localNames(tool:string,index:number,source:string){
  if(tool==='MetricChart3')return ['u','v','w'];
  if(tool==='MetricChart2')return ['u','v'];
  if(tool.includes('Implicit'))return ['x','y','z','w','X','Y','Z','W',...(tool.startsWith('Bary')&&!/\b[xyzwXYZW]\b/.test(source)?['a','b','c','d']:[])];
  if(index<4&&homogeneousMap(tool))return tool.includes('Curve')?['t']:['u','v'];
  if(index<3&&tool==='Curve')return ['t'];
  if(index<3&&tool==='Surface')return ['u','v'];
  return [];
}

// The persisted notation uses argument slots, never mutable object names.
// Geometric inputs precede expression inputs in the dependency graph.
export function bindExpressions(tool:string,sources:readonly string[],definitions:readonly ConstructionDefinition[],frameId?:string){
  const frame=definitions.find(d=>d.id===frameId&&d.kind==='tetrahedron');
  const aliases=frameAliases(definitions,frame);
  const refs:ConstructionDefinition[]=[];
  const polynomials=polynomialTools.includes(tool)&&!realMap(tool,sources);
  const indexByName=definitions.length>24&&sources.some(s=>s.length>128)
    ?new Map(definitions.map(d=>[d.name,d])):undefined;
  const expressions=sources.map((source,i)=>{
    if(/[@#]/.test(source))throw new Error('请使用对象名称');
    const locals=localNames(tool,i,source);
    return source.replace(identifier,(name,offset)=>{
      if(locals.includes(name)||name==='pi'||(isFunction(name)||complexFunction(name))&&/^\s*\(/.test(source.slice(offset+name.length)))return name;
      const object=indexByName?indexByName.get(name):definitions.find(d=>d.name===name);
      const key=name==='k'&&!object&&(frame||tool.startsWith('Bary'))?'k_op':featureKey(name);
      const feature=key&&(!object||tool.startsWith('Bary'));
      if(feature&&tool.startsWith('Bary'))return '#'+key;
      if(feature&&!frame)throw new Error('请先选择四面体标架后再使用 '+name);
      const target=feature?frame:object??aliases.get(name);
      if(!target){
        if(name==='e')return 'e';
        if(polynomials)return name;
        throw new Error('未知对象或函数: '+name);
      }
      if(!feature&&polynomials&&target.kind!=='scalar'&&target.kind!=='segment')return name;
      let index=refs.indexOf(target);
      if(index<0){index=refs.length;refs.push(target);}
      return '@'+index+(feature?'.'+key:'');
    }).replace(/\b([xyz])\s*\(\s*@(\d+)\s*\)/gi,(call,axis,index)=>
      refs[Number(index)]?.kind==='vector'?'v'+axis.toLowerCase()+'(@'+index+')':call);
  });
  const kinds=boundKinds(tool,expressions);
  if(refs.some((ref,i)=>ref.kind!==kinds[i]&&!(kinds[i]==='scalar'&&ref.kind==='segment')))throw new Error('表达式需要对应的标量, 点或向量');
  if(tool==='Slider'&&refs.length)throw new Error('滑动条范围需要常数');
  return {expressions,refs:refs.map(r=>r.id)};
}
function boundKinds(tool:string,sources:readonly string[]){
  if(!sources.some(hasFrameSlots))return compile(tool,sources).kinds;
  const {values,expressions}=framePlan(tool,sources);
  const {kinds}=compile(tool,expressions);
  const inputs:ObjectKind[]=[];
  if(kinds.length!==values.length)throw new Error('特征量引用无效');
  values.forEach(({index,key},i)=>{
    if(key&&kinds[i]!=='scalar')throw new Error('特征量只能作为数值');
    if(index===-1)return;
    const kind=key?'tetrahedron':kinds[i];
    if(!Number.isSafeInteger(index)||index<0||index>inputs.length||inputs[index]&&inputs[index]!==kind)throw new Error('标架引用无效');
    inputs[index]=kind;
  });
  return inputs;
}
export function compile(tool:string,sources:readonly string[],sampleOnly=false):Compiled{
  const chart=tool==='MetricChart2'||tool==='MetricChart3';
  if(chart){
    // Use the same string snapshot for both the cache key and the parser.
    // A caller-owned array may supply a different serialization.
    sources=Array.from({length:sources.length},(_,i)=>{
      const s=sources[i];
      if(typeof s!=='string')throw new Error('坐标图表达式无效');
      return s;
    });
  }
  if(sources.some(source=>source.length>(sampleOnly?mathLimits.expanded:mathLimits.scalar)))
    throw new Error('表达式过长, 每项最多 '+mathLimits.scalar+' 个字符');
  const key=JSON.stringify([tool,sources,sampleOnly]),hit=cache.get(key);
  if(hit)return hit;
  const kinds:RefKind[]=[];
  function ref(token:string,kind:RefKind){
    if(!/^@(?:0|[1-9]\d*)$/.test(token))throw new Error('请指定'+(kind==='point'?'点':'标量')+'对象');
    const index=Number(token.slice(1));
    if(index>kinds.length||index>=64||kinds[index]&&kinds[index]!==kind)throw new Error('公式引用无效');
    kinds[index]=kind;
    return index;
  }
  if(!acceptsComplexFormula(tool)&&sources.some(complexFormula))
    throw new Error('请先将复数表达式保存为独立数值, 再引用它的名称');
  const template=!sampleOnly&&polynomialTools.includes(tool)&&!realMap(tool,sources);
  const budgeted=/^(?:Bary)?Implicit(?:Curve|Surface)Budget$/.test(tool);
  const staticImplicit=/^(?:Bary)?Implicit(?:Curve|Surface)(?:Points)?$/.test(tool)&&!sources.some(s=>s.includes('@')||hasFrameSlots(s));
  const trees=template?[]:sources.map((source,i)=>{
    if(tool.includes('Implicit')){
      const sides=source.split('=');
      if(sides.length>2||sides.some(s=>!s.trim()))throw new Error('请输入一个完整的方程');
      if(sides.length===2)source='('+sides[0]+')-('+sides[1]+')';
    }
    const locals=localNames(tool,i,source);
    if(tool.includes('Implicit'))source=source.replace(/[a-zA-Z]+/g,word=>[...word].every(c=>locals.includes(c))?[...word].join('*'):word);
    return parse(source,ref,locals,staticImplicit||budgeted&&i<(tool.includes('Curve')?2:1),budgeted);
  });
  if(template)for(const s of sources)for(const m of s.matchAll(/@\d+/g))ref(m[0],'scalar');
  // A live formula may be reused every frame. Do not retain hundreds of
  // obsolete expression trees when a long formula is edited repeatedly.
  if(key.length>4096){
    if(longCache.size>=4)for(const old of longCache){cache.delete(old);longCache.delete(old);break;}
    longCache.add(key);
  }
  if(cache.size>=512){const old=cache.keys().next().value!;cache.delete(old);longCache.delete(old);}
  const entry={kinds,trees};
  if(chart){
    // A shared chart tree can feed both geodesic flows and exact proofs.
    // Lock the parser-owned nodes once per miss, without recursive descent.
    const pending=trees.slice();
    while(pending.length){
      const node=pending.pop()!;
      if(node.op==='binary')pending.push(node.a,node.b);
      else if(node.op==='power'||node.op==='unary')pending.push(node.a);
      Object.freeze(node);
    }
    Object.freeze(kinds);
    Object.freeze(trees);
    Object.freeze(entry);
  }
  cache.set(key,entry);
  return entry;
}
function parse(source:string,ref:(token:string,kind:RefKind)=>number,locals:string[],implicit:boolean,extended=false):Expr{
  const tokens=source.match(/@\d+|(?:\d+(?:\.\d+)?|\.\d+)|[A-Za-z_]+|\S/g)??[];
  if(source.length>mathLimits.expanded)throw new Error('表达式过长');
  let i=0,depth=0,highPower=false;
  const peek=()=>tokens[i]??'';
  const take=()=>tokens[i++]??'';
  function expect(token:string){if(take()!==token)throw new Error('表达式缺少 '+token);}
  function atom():Expr{
    const token=take();
    if(token==='('){const n=sum();expect(')');return n;}
    if(locals.includes(token))return {op:'local',name:token,axis:token==='z'||token==='w'?2:token==='v'||token==='y'?1:0};
    if(token.startsWith('@'))return {op:'input',index:ref(token,'scalar')};
    if(token==='pi'||token==='e'||/^[\d.]+$/.test(token)&&token!=='.')return {op:'literal',text:token};
    if(!isFunction(token)&&!complexFunction(token))throw new Error(token?'请检查对象名或数值 '+token:'表达式不完整, 请补上数值或对象名');
    expect('(');
    const fn=token.toLowerCase();
    if(fn==='complex'){
      const a=sum();expect(',');const b=sum();expect(')');
      return {op:'binary',operator:fn,a,b};
    }
    if(fn==='distance'){
      const a=ref(take(),'point');expect(',');const b=ref(take(),'point');expect(')');
      return {op:'distance',a,b};
    }
    if(/^(?:v)?[xyz]$/.test(fn)){
      const index=ref(take(),fn.length===2?'vector':'point');expect(')');
      return {op:'coordinate',index,axis:'xyz'.indexOf(fn.slice(-1))};
    }
    const a=sum();expect(')');
    return {op:'unary',operator:fn,a};
  }
  function unary():Expr{
    if(++depth>mathLimits.nesting)throw new Error('表达式嵌套过深');
    const result=parseUnary();
    depth--;
    return result;
  }
  function parseUnary():Expr{
    if(peek()==='-'||peek()==='+')return {op:'unary',operator:take(),a:unary()};
    const a=atom();
    if(peek()!=='^')return a;
    take();
    if(a.op==='literal'&&a.text==='e')return {op:'unary',operator:'exp',a:unary()};
    const group=peek()==='(';if(group)take();
    const sign=peek()==='-'?(take(),-1):1;
    const n=take();
    const high=implicit&&sign>0&&Number(n)>12&&localKind(a)===1;
    const limit=high?(extended?Number.MAX_SAFE_INTEGER:constructionLimits.maxExponent):12;
    if(!/^\d+$/.test(n)||Number(n)>limit)throw new Error('指数须为 -12 到 '+limit+' 的整数');
    highPower||=high;
    if(group)expect(')');
    return {op:'power',a,exponent:sign*Number(n)};
  }
  function product():Expr{
    let a=unary();
    while(peek()==='*'||peek()==='/'||peek()==='('||peek().startsWith('@')||peek()==='pi'||peek()==='e'||locals.includes(peek())||isFunction(peek())||complexFunction(peek())){
      const operator=peek()==='*'||peek()==='/'?take():'*';
      a={op:'binary',operator,a,b:unary()};
    }
    return a;
  }
  function sum():Expr{
    let a=product();
    while(peek()==='+'||peek()==='-')a={op:'binary',operator:take(),a,b:product()};
    return a;
  }
  const tree=sum();
  if(peek())throw new Error('请检查 '+peek()+' 附近的运算符或括号');
  if(highPower&&!polynomialInLocals(tree))throw new Error('非多项式表达式的指数须为 -12 到 12 的整数');
  return tree;
}
export function expressionKinds(d:ConstructionDefinition,count:number):readonly ObjectKind[]{
  const expressions=d.parameters.expressions;
  if(!expressions)return [];
  if(expressions.length!==count||d.parameters.coordinates||d.parameters.scalars)throw new Error('表达式参数数量或类型不匹配');
  const kinds=boundKinds(d.tool.name,expressions);
  if(d.tool.name==='Slider'&&kinds.length)throw new Error('滑动条界限不能依赖其他对象');
  return kinds;
}
