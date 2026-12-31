import type {Equation} from '@projective3d/contracts';
import {Ring,certifiedBasis,homogeneousIdeal,idealGenerator,saturateIdeal,withRingBudget} from '@projective3d/library';
import {argumentsOf} from './expressions.ts';
import {named,requireArgs,sequence,type Resolve} from './extendedCommon.ts';
import {classicalCommands} from './classicalCommands.ts';
import {geometrySet,isClassical,polynomialValue,ringOf,ringText,setValue,showForms,
  type Classical,type Space} from './classicalTypes.ts';
import {basisOperation} from './classicalBasis.ts';
import {closureOperation} from './classicalClosure.ts';
import {invariantOperation} from './classicalInvariants.ts';
import {localOperation} from './classicalLocal.ts';
import type {AlgebraValue} from './types.ts';

const overloads=new Set(['Ideal','Polynomial','RingElement','Element','QuotientRing','Quotient','Dimension']);
function polynomialRing(args:string[],resolve:Resolve):Classical{
  if(args.length!==2&&args.length!==3)throw new Error('需要系数域, 变量表和可选的单项式序');
  const [key,list,order='lex']=args;
  if(key!=='Q'&&!/^Field\(\s*Q\s*\)$/.test(key)){
    const base=named(key,resolve);
    if(base?.kind!=='field'||base.family!=='Q')throw new Error('多元环目前只支持有理数域 Q');
  }
  if(order!=='lex'&&order!=='grevlex')throw new Error('单项式序需要 lex 或 grevlex');
  const r=new Ring(sequence(list),order);
  const space:Space={names:r.names,order,id:crypto.randomUUID()};
  return {kind:'ring',classical:true,space,forms:[],display:ringText(space),detail:'有理系数多项式环, '+order};
}
function generator(r:Ring,source:Classical,key:string,resolve:Resolve){
  // Indeterminates are local binders. Never look up a worksheet namesake.
  const ref=r.names.includes(key)?undefined:named(key,resolve);
  if(!ref)return idealGenerator(r,key);
  if(!isClassical(ref)||ref.kind!=='ringPolynomial'||source.space.id!==ref.space.id)
    throw new Error('生成元需要同一母环中的多项式');
  return {form:ref.forms[0],guards:[]};
}
function closedForms(source:Classical){
  const r=ringOf(source);
  let forms=source.forms;
  for(const g of source.guards??[])forms=saturateIdeal(r,forms,[g]);
  return forms;
}
function quotient(source:Classical,coordinate=false):Classical{
  const r=ringOf(source),forms=closedForms(source);
  const projective=source.kind==='projectiveSet';
  const basis=certifiedBasis(r,projective?homogeneousIdeal(r,forms):forms).basis;
  const space={...source.space,id:crypto.randomUUID(),quotient:basis};
  return {kind:'ring',classical:true,space,forms,display:ringText(space)+' / '+showForms(r,basis),
    detail:coordinate?(projective?'齐次坐标环':'仿射坐标环')+' (保留重数)':'多项式商环',
    evidence:[{label:'关系理想',value:showForms(r,forms)},{label:'约化基',value:showForms(r,basis)}]};
}
function construct(id:string,source:Classical,args:string[],resolve:Resolve):Classical{
  requireArgs(id,args,2);
  const r=ringOf(source),{space}=source,key=args[1];
  if(source.kind!=='ring')throw new Error('需要多元多项式环或其商环');
  if(id==='Polynomial'||id==='Element'||id==='RingElement'){
    const {form,guards}=generator(r,source,key,resolve);
    if(guards.length)throw new Error('多项式的分母必须是非零常数');
    return {...polynomialValue(r,source,form),representative:key};
  }
  if(space.quotient)throw new Error('请在原多项式环中定义理想和关系');
  if(id==='Ideal'){
    const originals=key.startsWith('[')?sequence(key):[key];
    if(originals.length>80)throw new Error('理想至多接受 80 个生成元');
    const input=originals.map(raw=>generator(r,source,raw,resolve));
    const forms=input.map(item=>item.form),guards=input.flatMap(item=>item.guards);
    return {kind:'ideal',classical:true,space,forms,guards,originals,display:showForms(r,forms),
      detail:ringText(space)+(guards.length?' 中带分母限制的理想':' 中的理想'),
      evidence:[{label:'原式',value:'['+originals.join(', ')+']'},
        ...guards.map(g=>({label:'原分母',value:r.print(g)+' ≠ 0'}))]};
  }
  const ideal=resolve(key);
  if(!isClassical(ideal)||ideal.kind!=='ideal'||space.id!==ideal.space.id)throw new Error('商环需要同一母环中的理想');
  return quotient(ideal);
}

function dispatch(id:string,args:string[],lookup:Resolve,depth:number):AlgebraValue|undefined{
  if(depth>20)throw new Error('代数表达式嵌套过深');
  if(id==='PolynomialRing')return args[1]?.startsWith('[')?polynomialRing(args,lookup):undefined;
  if(!overloads.has(id)&&!classicalCommands.has(id))return;
  function resolve(input:string):AlgebraValue|undefined{
    const match=/^([A-Za-z]+)\s*\(/.exec(input);
    if(!match)return named(input,lookup);
    const {args,end}=argumentsOf(input,match[0].length-1);
    if(end!==input.length)throw new Error('嵌套命令格式无效');
    return dispatch(match[1],args,lookup,depth+1);
  }
  let source=args.length?resolve(args[0]):undefined;
  if(source?.kind==='polynomial'&&source.equation&&classicalCommands.has(id))
    source=geometrySet([source.equation as Equation],source.frameId as string|undefined);
  if(!isClassical(source)){
    if(overloads.has(id))return;
    throw new Error('请选择已定义的多元代数对象');
  }
  if(overloads.has(id)&&id!=='Dimension')return construct(id,source,args,resolve);
  const r=ringOf(source),{space}=source;
  if(id==='ProjectiveSet'||id==='AffineSet'){
    requireArgs(id,args,1);
    const projective=id==='ProjectiveSet';
    if(source.kind!=='ideal'&&!(projective&&source.kind==='projectiveSet'))throw new Error('需要多元理想');
    const forms=closedForms(source),output=projective?homogeneousIdeal(r,forms):forms;
    return {...setValue(space,output,projective),evidence:[...(source.evidence??[]),
      {label:projective?'按无关理想饱和':'仿射闭包',value:showForms(r,output)}]};
  }
  if(id==='CoordinateRing'||id==='DefiningIdeal'){
    requireArgs(id,args,1);
    if(!['affineSet','projectiveSet'].includes(source.kind))throw new Error('需要仿射或射影零集');
    if(id==='CoordinateRing')return quotient(source,true);
    return {kind:'ideal',classical:true,space,forms:source.forms,display:showForms(r,source.forms),detail:'定义理想'};
  }
  const value=closureOperation(id,source,args,resolve)??invariantOperation(id,source,args)??localOperation(id,source,args,resolve);
  if(value)return value;
  // Restrict each input to its original denominator domain before computing
  // a basis. Elimination above still needs the unsaturated input for fibres.
  const close=(v:Classical)=>v.guards?.length?{...v,forms:closedForms(v),guards:[]}:v;
  const result=basisOperation(id,close(source),args,key=>{
    const v=resolve(key);
    return isClassical(v)?close(v):v;
  });
  if(!result)throw new Error('该命令需要理想或代数集');
  return result;
}
export type ClassicalFailure='undefined'|'unsupported'|'unknown';
// Preserve the detailed diagnostic from the sparse polynomial engine while
// distinguishing a failed proof from a statement outside its domain.
export function failureStatus(message:string):ClassicalFailure{
  if(/预算|上限|过大|超过|超出|未能认证|验证失败|未能确定|未能证明|无法确认/.test(message))return 'unknown';
  if(/只支持|仅支持|不支持|有理坐标|精确有理|多元对象|暂不/.test(message))return 'unsupported';
  return 'undefined';
}
export function classicalOperation(id:string,args:string[],lookup:Resolve){
  if(id!=='PolynomialRing'&&!overloads.has(id)&&!classicalCommands.has(id))return;
  try{return withRingBudget(()=>dispatch(id,args,lookup,0));}
  catch(error){
    if(error instanceof SyntaxError)throw new Error(error.message);
    throw error;
  }
}
