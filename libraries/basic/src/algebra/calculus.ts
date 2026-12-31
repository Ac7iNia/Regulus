import {matrixOperation} from './matrices.ts';
import {assumptionOperation} from './symbolicAssumptions.ts';
import {sample,solveParameterMatrix} from './symbolicSamples.ts';
import {aggregateFormula,partial,directional,logPrimitive,reusePrimitive} from './symbolicCalculus.ts';
import {identity,models,modelOperation} from './symbolicModels.ts';
import {solveSystem,membership} from './symbolicSystems.ts';
import type {AlgebraValue} from './types.ts';
import {argumentsOf,evaluateExpression,normalizeExpression} from './expressions.ts';
import {symbolicOperation} from './symbolic.ts';
import {elementaryOperation} from './elementary.ts';
import {diagonalLiteral,manyVariables,classify,parameterMatrix} from './classification.ts';
import {MultipleVariables,type Domain,type Resolve} from './symbolicRational.ts';

export const calculusCommands=new Set(['diag','Diag','Assume','Under','Verify','Sample','Simplify','Expand','Factor','Solve','Diff','Integrate','Sum','Product','Limit','Classify','ClassifyLarge','GenericRank','InSolution','Partial',...models]);
const transforms=new Set(['Simplify','Expand','Factor']);
// Row bindings still use the spelling at entry. The formal variable in a
// newly computed polynomial follows the current symbol, including on reload.
function currentSymbols(inputs:string[],resolve:Resolve){
  const renamed=new Map<string,AlgebraValue>();
  const args=inputs.map(input=>input.replace(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[\p{L}][\p{L}\d_]*/gu,(token,at)=>{
    if(/^[\d.]/.test(token))return token;
    if(/^(sin|cos|exp|ln|log|Rank)$/.test(token)&&/^\s*\(/.test(input.slice(at+token.length)))return token;
    const value=resolve(token);
    if(value?.kind!=='symbol'||value.display===token)return token;
    renamed.set(value.display,value);
    return value.display;
  }));
  return {args,lookup:(name:string)=>renamed.get(name)??resolve(name)};
}
export function calculate(id:string,inputs:string[],domain:Domain,resolve:Resolve){
  const {args,lookup}=currentSymbols(inputs,resolve);
  if(id==='Rank'&&args.length===1&&/^diag\s*\(/i.test(args[0])){
    const {args:entries,end}=argumentsOf(args[0],args[0].indexOf('('));
    if(end!==args[0].length)throw new Error('请检查对角矩阵');
    const matrix=evaluateExpression(diagonalLiteral(entries),domain,lookup,()=>undefined).value;
    if(matrix?.kind==='matrix')return matrixOperation('Rank',matrix);
  }
  if(id==='Diag'||id==='diag'){
    const literal=diagonalLiteral(args);
    const matrix=evaluateExpression(literal,domain,lookup,()=>undefined).value;
    return matrix??parameterMatrix(literal,domain,lookup);
  }
  if(id==='Assume'||id==='Under'||id==='Verify')return assumptionOperation(id,args,domain,lookup);
  if(id==='Sample')return sample(args,domain,lookup);
  if(id==='Solve'){
    const matrix=solveParameterMatrix(args,domain,lookup);
    if(matrix)return classify(matrix,domain,lookup);
  }
  if(id==='Partial')return partial(args,domain,lookup);
  if(id==='Sum'||id==='Product'){
    const result=aggregateFormula(id,args,domain,lookup);
    if(result)return result;
  }
  if(id==='Limit'){
    const result=directional(args,domain,lookup);
    if(result)return result;
  }
  if(id==='Diff'){
    const result=reusePrimitive(args,domain,lookup);
    if(result)return result;
  }
  if(models.includes(id))return modelOperation(id,args,domain,lookup);
  if(id==='Simplify'&&args.length){
    const transformed=identity(args,domain,lookup);
    if(transformed)return transformed;
  }
  if(id==='InSolution')return membership(args,domain,lookup);
  if(id==='Solve'&&args.some(arg=>arg.startsWith('[')))return solveSystem(args,domain,lookup);
  if(id==='GenericRank'){
    const profile=classify(args,domain,lookup).profile as {generic:{rank:number}};
    return {kind:'integer',display:String(profile.generic.rank),detail:'函数域上的一般秩'};
  }
  if(id==='Classify'||id==='ClassifyLarge'||id==='Rank')return classify(args,domain,lookup,id==='ClassifyLarge');
  if(['Diff','Integrate','Limit'].includes(id)){
    const elementary=elementaryOperation(id,args,domain,lookup);
    if(elementary)return elementary;
    if(id==='Integrate'){
      const result=logPrimitive(args,domain,lookup);
      if(result)return result;
    }
  }
  try{return symbolicOperation(id,args,domain,lookup);}
  catch(error){
    if(id==='Diff'&&error instanceof MultipleVariables)return partial(args,domain,lookup);
    if(transforms.has(id)&&args.length===1&&error instanceof MultipleVariables){
      return manyVariables(id as 'Simplify'|'Expand'|'Factor',args[0],domain,lookup);
    }
    throw error;
  }
}

// Fall back only on arithmetic involving declared symbols. In particular,
// x:=missing+1 must not silently create an independent free parameter.
export function symbolicArithmetic(input:string,domain:Domain,lookup:Resolve):AlgebraValue|undefined{
  const expr=normalizeExpression(input).split(':=',2).at(-1)!.replace(/=$/,'').trim();
  if(!expr||expr.length>2048||/[=<>\\]/.test(expr))return;
  const matrix=/^\[\s*\[/.test(expr);
  if(!matrix&&/[[\],]/.test(expr))return;
  const names=expr.match(/[\p{L}][\p{L}\d_]*/gu)??[];
  let symbolic=false;
  for(const name of new Set(names)){
    const item=lookup(name);
    if(!item)return;
    if(item.kind==='symbol'||item.kind==='expression')symbolic=true;
    else if(!['scalar','integer'].includes(item.kind))return;
  }
  if(!symbolic)return;
  if(matrix){
    const current=currentSymbols([expr],lookup);
    return parameterMatrix(current.args[0],domain,current.lookup);
  }
  return calculate('Simplify',[expr],domain,lookup);
}

// Only whole, bounded expressions are commands. A bare equality remains
// a relation. Limits, sums and integrals consume the entire trailing term.
export function calculusNotation(input:string){
  if(input.length>16384||!/[\\∑∏∫]/.test(input))return;
  const prepared=input
    .replace(/\\frac\{\s*\\partial\s*\}\{\s*\\partial\s*([A-Za-z]\w*)\s*\}/g,'∂($1)')
    .replace(/\\to\s*([+-]?\d+)\s*\^\s*\{([+-])\}/g,'→$1$2')
    .replace(/\\(?:left|right)\\([{}])/g,(_,brace)=>brace==='{'?'⦃':'⦄')
    .replace(/\\mid\b/g,'∣')
    .replace(/\\frac\{\\mathrm\{d\}\^\{(\d+)\}\}\{\\mathrm\{d\}([\p{L}][\p{L}\d_]*)\^\{\1\}\}/gu,'∂($2,$1)')
    .replace(/\\[dt]?frac\s*\{\s*(?:\\mathrm\{d\}|d)\s*\}\s*\{\s*(?:\\mathrm\{d\}|d)\s*([\p{L}][\p{L}\d_]*)\s*\}/gu,'∂($1)')
    .replace(/\\(?:sum|prod|int|lim)(?![a-zA-Z])/g,x=>({'\\sum':'∑','\\prod':'∏','\\int':'∫','\\lim':'ℓ'}[x]!))
    .replace(/\\(?:to|rightarrow)\b/g,'→').replace(/\\infty\b/g,'∞')
    .replace(/\\(?:limits|nolimits)(?![a-zA-Z])/g,'');
  const text=normalizeExpression(prepared);
  const at=text.indexOf(':='),prefix=at<0?'':text.slice(0,at+2);
  const rhs=text.slice(at<0?0:at+2).trim().replace(/=$/,'').trim();
  const call=(id:string,...args:string[])=>prefix+id+'('+args.join(',')+')';
  let m=/^∂\(([\p{L}\d_]+)(?:,(\d+))?\)\s*(.+)$/u.exec(rhs);
  if(m)return call('Diff',m[3],m[1],...(m[2]?[m[2]]:[]));
  m=/^⦃\s*([\p{L}\d_]+)\s*∣\s*(.+)⦄(?:_\(([\p{L}\d_]+)\))?$/u.exec(rhs);
  if(m)return m[3]?call('Classify',m[2],m[1],m[3]):call('Solve',m[2],m[1]);
  m=/^rank_\(([\p{L}\d_]+)\)\s*\((.+)\)$/u.exec(rhs);
  if(m)return call('Classify',m[2],m[1]);
  m=/^ℓ\s*_\s*\(\s*([\p{L}\d_]+)\s*→\s*([^()]+)\)\s*(.+)$/u.exec(rhs);
  if(m)return call('Limit',m[3],m[1],m[2]);
  m=/^([∑∏])\s*_\s*\(\s*([\p{L}\d_]+)\s*=\s*([^()]+)\)\s*\^\s*(?:\(([^()]+)\)|([\p{L}\d]))\s*(.+)$/u.exec(rhs);
  if(m)return call(m[1]==='∑'?'Sum':'Product',m[6],m[2],m[3],m[4]??m[5]);
  m=/^∫\s*(?:_\s*(?:\(([^()]+)\)|([\p{L}\d]))\s*\^\s*(?:\(([^()]+)\)|([\p{L}\d]))\s*)?(.+?)\s*d\s*([\p{L}](?:_\d+)?)$/u.exec(rhs);
  if(m)return call('Integrate',m[5],m[6],...((m[1]??m[2])?[m[1]??m[2],m[3]??m[4]]:[]));
}
