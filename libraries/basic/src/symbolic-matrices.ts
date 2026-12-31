import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort,ScalarValue,SymbolicTerm as T,ToolSpecification} from '@projective3d/contracts';
import {mathLimits} from '@projective3d/contracts';
import {coupledSquare,literalZero,squareTerms,withDomain} from './symbolic-matrix-terms.ts';
import {complexMatrix,pairedRows,pairedSlice,usesComplexMatrix} from './complex-matrices.ts';
import {matrixUnit,unit,quantityForm,unitlessCoefficient} from './symbolic-units.ts';
import {compute,multiRankProfile,output,polynomialMatrix,rankStrata,sparseElimination,sparseRankStrata} from '@projective3d/library';
import {compile,type Expr} from './expressions.ts';
import {resolveParameters} from './dynamic.ts';
import {asFormula,scalarFrame,symbolicValue} from './symbolic.ts';
import {quantities,DomainError} from './quantities.ts';

type Matrix=readonly (readonly T[])[];
const literal=(n:number,dimension=0):T=>({op:'number',value:{dimension,exact:String(n),approximation:n}});
const term=(v:ScalarValue|{tree:T}):T=>'tree' in v?v.tree:{op:'number',value:v};
const binary=(operator:string,a:T,b:T):T=>({op:'binary',operator,a,b});
function form(t:T){return quantityForm(t,asFormula(t).ids);}
function matrixResult(rows:Matrix,kernel:KernelPort,frame?:string,preferred:readonly string[]=[],expanded=false):ConstructionResult{
  // Entries untouched by a substitution can themselves be fully numerical
  // operations (e.g. 1+1 in a partially symbolic sum).
  const q=quantities(kernel,[]);
  rows=rows.map(row=>row.map(t=>{
    if(t.op==='number')return t;
    const symbolic=asFormula(t);
    if(symbolic.ids.length)return t;
    return term(symbolicValue(q,[{kind:'scalar',points:[],symbolic}],{op:'input',index:0},[]));
  }));
  const dimension=matrixUnit(rows);
  // Keep the unit on structural zeros through pivot changes and substitution.
  if(dimension)rows=rows.map(row=>row.map(t=>t.op==='number'&&t.value.exact==='0'?literal(0,dimension):t));
  if(rows.every(row=>row.every(t=>t.op==='number'))){
    const entries=rows.map(row=>row.map(t=>{
      if(t.op!=='number'||!t.value.exact)throw new DomainError('符号矩阵需要精确实数');
      return t.value.exact;
    }));
    const v=compute(kernel,{protocolVersion:1,op:'construct',tool:'Matrix',matrices:[{entries,dimension}]}) as GeometryValue;
    return output(kernel,{...v,scalarFrame:frame});
  }
  const keys=rows.map(row=>row.map(t=>asFormula(t).ids));
  // Use one variable order throughout a matrix. This also makes identical
  // nonzero conditions deduplicate across different cofactors.
  const order=[...new Set([...preferred,...keys.flat(2)])];
  const cache=new Map<T,ReturnType<typeof quantityForm>>();
  const matrixForms=rows.map((row,i)=>row.map((t,j)=>{
    const hit=cache.get(t);
    if(hit)return hit;
    const names=order.filter(k=>keys[i][j].includes(k));
    // Cramer's numerators and the common denominator are already exact.
    // A multivariate gcd for every entry can dwarf the entire solve.
    const value=quantityForm(t,names,expanded&&names.length>1?'Expand':undefined);
    cache.set(t,value);
    return value;
  }));
  return {status:'valid',display:[],value:{kind:'matrix',points:[],symbolicMatrix:rows,symbolicDimension:dimension,matrixForms,scalarFrame:frame}};
}
export function literalSymbolicMatrix(d:ConstructionDefinition,inputs:readonly GeometryValue[],refs:readonly GeometryValue[],trees:readonly Expr[],kernel:KernelPort){
  const [m,n]=d.parameters.shape!,q=quantities(kernel,refs);
  const rows=Array.from({length:m},(_,i)=>Array.from({length:n},(_,j)=>{
    const k=2*(i*n+j);
    const im=q.evalNode(trees[k+1]);
    if(im.exact!=='0'||im.dimension)throw new DomainError('符号矩阵暂只接受实数元素');
    return term(symbolicValue(q,refs,trees[k],[]));
  }));
  return matrixResult(rows,kernel,scalarFrame(d,inputs));
}
type Problem=NonNullable<GeometryValue['linearProblem']>;
const strip=(matrix:Matrix)=>matrix.map(row=>row.map(unitlessCoefficient));
function profile(ids:string[],a:Matrix,b:Matrix|undefined,paired:boolean,large:boolean){
  try{
    if(ids.length>1)return {multiRanks:multiRankProfile(polynomialMatrix(ids,strip(a),b&&strip(b),paired,large?'large':undefined))};
    if(paired)
      return {ranks:sparseRankStrata(polynomialMatrix(ids,strip(a),b&&strip(b),paired,large?'large':undefined))};
    return {ranks:rankStrata(ids[0],strip(a),b&&strip(b),large)};
  }
  catch(e){return {rankLimit:e instanceof Error?e.message:'暂不能列出全部实参数分支'};}
}
type Operation=Problem['operation'];
function validateSources(operation:Operation,sources:readonly Matrix[],paired:boolean,large:boolean){
  const stride=paired?2:1,axis=stride*(large?mathLimits.matrixDenseAxisLimit:mathLimits.matrixAxis);
  if(!/^Matrix(Rank|Nullity|Rref|Kernel|Solve)$/.test(operation)||sources.length!==(operation==='MatrixSolve'?2:1))
    throw new DomainError('请检查符号消元的操作和矩阵数量');
  for(const rows of sources){
    const width=rows[0]?.length??0;
    if(!width||width%stride||rows.length%stride||rows.some(row=>row.length!==width))
      throw new DomainError('符号消元要求完整的非空矩阵');
    if(rows.length>axis||width>axis)throw new Error('符号消元支持每个输入至多 '+axis/stride+' 行和 '+axis/stride+' 列');
  }
  if(sources[1]&&sources[1].length!==sources[0].length)throw new DomainError('系数矩阵与右端矩阵须有相同的行数');
}
// Keep the coefficient matrices upstream of any divisions. Substituting into
// an operation recomputes its pivots, including at exceptional parameter values.
function system(operation:Operation,sources:readonly Matrix[],kernel:KernelPort,frame?:string,paired=false,large=false):ConstructionResult{
  validateSources(operation,sources,paired,large);
  const [a,b]=sources;
  const all=sources.flat(),ids=[...new Set(all.flatMap(row=>row.flatMap(t=>asFormula(t).ids)))];
  const base:Problem={operation,sources,...(paired?{paired:true}:{}),...(large?{large:true}:{}),
    ...(ids.length?profile(ids,a,b,paired,large):{})};
  const solutionUnit=b?matrixUnit(b)-matrixUnit(a):0;
  if(Math.abs(solutionUnit)>128)throw new Error('矩阵量纲指数超出支持范围');
  if(!ids.length){
    const numeric=(rows:Matrix)=>{
      const r=matrixResult(rows,kernel,frame);
      if(r.status!=='valid'||!r.value.matrix)throw new Error('矩阵尚未完全代入');
      return r.value.matrix;
    };
    const matrices=sources.map(rows=>{
      if(!paired)return numeric(rows);
      // Specialize the original complex data, then let the numeric kernel
      // choose pivots again (including at poles of generic elimination).
      const re=numeric(pairedSlice(rows)).entries,im=numeric(pairedSlice(rows,true)).entries;
      const dimension=matrixUnit(rows);
      return {entries:re.map((row,i)=>row.map((x,j)=>{
        const y=im[i][j];
        return [typeof x==='string'?x:x[0],typeof y==='string'?y:y[0]] as const;
      })),dimension};
    });
    const response=kernel.evaluate({protocolVersion:1,op:'construct',tool:operation,matrices,
      ...(large?{matrixMode:'extended' as const,matrixBytes:mathLimits.matrixExtendedBytes}:{})});
    if(response.status!=='exact'){
      if(response.status==='unsupported')throw new Error('此数域暂不支持精确消元');
      throw new DomainError('线性方程组无解');
    }
    const value={...response.value as GeometryValue,scalarFrame:frame};
    if(value.measure)return {status:'valid',display:[],value:{kind:'scalar',points:[],scalarFrame:frame,
      scalar:{dimension:0,exact:value.measure.value[0],approximation:value.measure.approximation}}};
    return output(kernel,value);
  }
  // Generic elimination has an independent budget. Failure to enumerate all
  // rank loci must not prevent a generic result or exact specialization.
  const matrix=polynomialMatrix(ids,strip(a),b&&strip(b),paired,large?'large':'matrix');
  const {count,guard,inconsistent,free,answer,basis}=sparseElimination(matrix,operation,solutionUnit);
  if(operation==='MatrixRank'||operation==='MatrixNullity'){
    return {status:'valid',display:[],value:{kind:'scalar',points:[],symbolic:asFormula(count),
      scalarFrame:frame,algebra:quantityForm(count,ids),linearProblem:base}};
  }
  const part=(matrix:typeof answer,k:number)=>matrix.map(row=>row.map(pair=>pair[k]));
  const forms=(rows:Matrix)=>rows.map(row=>row.map(t=>quantityForm(t,ids)));
  const linearProblem:Problem={...base,free,inconsistent,condition:quantityForm(guard,ids),
    basis:basis&&forms(part(basis,0)),imaginaryBasis:paired&&basis?forms(part(basis,1)):undefined};
  const x=part(answer,0),y=paired?part(answer,1):undefined;
  return {status:'valid',display:[],value:{kind:'matrix',points:[],scalarFrame:frame,symbolicDimension:solutionUnit,
    symbolicMatrix:x,imaginaryMatrix:y,matrixForms:forms(x),imaginaryForms:y&&forms(y),linearProblem}};
}

function pureParameter(t:T){
  if(unit(t))throw new DomainError('符号矩阵的自由参数须代入无量纲数值');
}

function specialize(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  const problem=inputs[0].linearProblem!,target=d.inputs[1];
  const {expressions,refs}=resolveParameters(kernel,d.tool.name,d.parameters.expressions??d.parameters.scalars??[],[],inputs.slice(2));
  const tree=compile(d.tool.name,expressions).trees[0];
  return substituteSystem(problem,target,inputs[1],refs,tree,kernel,scalarFrame(d,inputs));
}

function substituteSystem(problem:Problem,target:string,variable:GeometryValue,refs:readonly GeometryValue[],
    tree:Expr,kernel:KernelPort,frame?:string){
  const large=problem.large===true,paired=problem.paired===true;
  validateSources(problem.operation,problem.sources,paired,large);
  const q=quantities(kernel,refs);
  let used=false;
  pureParameter(term(symbolicValue(q,refs,tree,[])));
  const sources=problem.sources.map(rows=>rows.map(row=>row.map(t=>{
    const symbolic=asFormula(t);
    if(!symbolic.ids.includes(target))return t;
    used=true;
    return term(symbolicValue(q,refs,tree,[{kind:'scalar',points:[],symbolic},variable],target));
  })));
  if(!used)throw new DomainError('原方程中没有这个自由符号');
  return system(problem.operation,sources,kernel,frame,paired,large);
}

// A branch slot is an index among all exceptional real parameters, including
// original poles. Specialize the source equations, never the quotient obtained
// from a generic pivot. Kernel and solution bases may change dimension.
export const linearBranch:ToolSpecification['evaluate']=(d,[source],kernel)=>{
  const problem=source.linearProblem,profile=problem?.ranks;
  if(!problem||!profile)return {status:problem?.rankLimit?'unsupported':'invalid',
    reason:problem?.rankLimit??'请选择带单个自由参数的 Rank, Nullity, Rref, Kernel 或 Solve 结果'};
  const slots=d.parameters.scalars??[],index=Number(slots[0])-1;
  if(slots.length!==1||!/^\d+$/.test(slots[0])||!Number.isSafeInteger(index)||!profile.roots[index])
    return {status:'invalid',reason:'没有此序号的例外参数'};
  const {interval:[lo,hi],ranks}=profile.roots[index];
  const text=lo===hi?lo:'alg('+(profile.polynomial.length>37?'extended;':'')+profile.polynomial.join(',')+';'+lo+';'+hi+';0,1)';
  const tree:Expr={op:'literal',text};
  try{
    if(d.tool.name.startsWith('BranchParameter_')){
      const scalar=quantities(kernel,[]).evalNode(tree);
      return {status:'valid',display:[],value:{kind:'scalar',points:[],scalar,scalarFrame:source.scalarFrame}};
    }
    if(!ranks)throw new DomainError('此参数使原式无定义');
    if(ranks.augmented!==undefined&&ranks.rank<ranks.augmented)throw new DomainError('此参数下线性方程组无解');
    const variable:GeometryValue={kind:'scalar',points:[],symbolic:asFormula({op:'symbol',id:profile.symbol})};
    return substituteSystem(problem,profile.symbol,variable,[],tree,kernel,source.scalarFrame);
  }catch(e){
    return {status:e instanceof DomainError?'invalid':'unsupported',reason:e instanceof Error?e.message:'此参数暂不支持精确代入'};
  }
};

function evaluate(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort,count:number,large=false):ConstructionResult{
  const name=d.tool.name,frame=scalarFrame(d,inputs),objects=inputs.slice(0,count);
  const {expressions,refs}=resolveParameters(kernel,name,d.parameters.expressions??d.parameters.scalars??[],objects,inputs.slice(count));
  const q=quantities(kernel,refs),trees=expressions.length?compile(name,expressions).trees:[];
  if(usesComplexMatrix(d,inputs)){
    if(/^Matrix(Rank|Nullity|Rref|Kernel|Solve)$/.test(name))
      return system(name as Operation,objects.map(v=>pairedRows(v,large)),kernel,frame,true,large);
    return complexMatrix(d,objects,refs,trees,kernel,frame,large);
  }
  function matrix(v:GeometryValue):Matrix{
    if(v.linearProblem?.inconsistent)throw new DomainError('当前条件下无解, 请先代入参数');
    if(v.symbolicMatrix?.[0]?.length===0||v.matrix?.emptyColumns)throw new Error('暂不支持含零列矩阵的符号运算');
    if(v.symbolicMatrix)return v.symbolicMatrix;
    if(!v.matrix)throw new DomainError('需要实矩阵');
    const {dimension}=v.matrix;
    return v.matrix.entries.map(row=>row.map(x=>{
      if(typeof x!=='string'&&x[1]!=='0')throw new DomainError('符号运算要求实矩阵');
      return {op:'number',value:{dimension,exact:typeof x==='string'?x:x[0],approximation:null}};
    }));
  }
  const a=matrix(objects[0]),m=a.length,n=a[0].length;
  const preferred=objects.flatMap(v=>v.matrixForms?.flatMap(row=>row.flatMap(f=>f.ids))??[]);
  const result=(rows:Matrix)=>matrixResult(rows,kernel,frame,preferred);
  function scalar(t:T):ConstructionResult{
    const symbolic=asFormula(t);
    if(!symbolic.ids.length){
      const scalar=symbolicValue(q,[{kind:'scalar',points:[],symbolic}],{op:'input',index:0},[]);
      if(!('tree' in scalar))return {status:'valid',display:[],value:{kind:'scalar',points:[],scalar,scalarFrame:frame}};
    }
    return {status:'valid',display:[],value:{kind:'scalar',points:[],symbolic,algebra:form(t),symbolicDimension:unit(t),scalarFrame:frame}};
  }
  if(name==='MatrixSubstitute'){
    pureParameter(term(symbolicValue(q,refs,trees[0],[])));
    const target=d.inputs[1];let used=false;
    const rows=a.map(row=>row.map(t=>{
      const symbolic=asFormula(t);
      if(!symbolic.ids.includes(target))return t;
      used=true;
      return term(symbolicValue(q,refs,trees[0],[{kind:'scalar',points:[],symbolic},objects[1]],target));
    }));
    if(!used)throw new DomainError('矩阵中未引用这个符号');
    return result(rows);
  }
  if(name==='MatrixEntry'){
    const [i,j]=trees.map(t=>{const v=q.evalNode(t);if(v.dimension||!v.exact||!/^\d+$/.test(v.exact))throw new DomainError('请用正整数下标');return Number(v.exact)-1;});
    if(!a[i]?.[j])throw new DomainError('下标超出矩阵范围');
    return scalar(withDomain(a[i][j],a));
  }
  if(name==='MatrixTranspose')return result(a[0].map((_,j)=>a.map(row=>row[j])));
  if(name==='MatrixScale'){
    const k=term(symbolicValue(q,refs,trees[0],[]));
    if(unit(k))throw new DomainError('数乘系数要求纯数');
    return result(a.map(row=>row.map(t=>binary('*',k,t))));
  }
  if(/^Matrix(Rank|Nullity|Rref|Kernel|Solve)$/.test(name))return system(name as Operation,objects.map(matrix),kernel,frame,false,large);
  if(name==='MatrixDet'||name==='MatrixInverse'){
    if(m!==n)throw new DomainError('需要方阵');
    const dimension=n*matrixUnit(a);
    if(name==='MatrixDet'&&Math.abs(dimension)>1024)throw new Error('行列式量纲指数超出支持范围');
    const coupled=coupledSquare(a,false,name==='MatrixInverse',large);
    if(coupled)return name==='MatrixDet'?scalar(coupled.determinant()[0]):
      matrixResult(coupled.answer.map(row=>row.map(([x])=>x)),kernel,frame,preferred,large);
    const terms=squareTerms(a,literal(1),literal(0),binary,literalZero);
    const det=terms.large?withDomain(literalZero(terms.det)?literal(0,dimension):terms.det,a,true):terms.det;
    if(name==='MatrixDet')return scalar(det);
    if(form(det).text==='0')throw new DomainError('行列式恒为零');
    if(terms.triangular)return result(terms.solve(x=>binary('/',literal(1),x)));
    return result(a.map((row,i)=>row.map((_,j)=>{
      const z=terms.cofactor(i,j);
      return binary('/',(i+j)%2?binary('*',literal(-1),z):z,det);
    })));
  }
  const b=matrix(objects[1]);
  if(name==='MatrixMultiply'){
    if(n!==b.length)throw new DomainError('左矩阵列数须等于右矩阵行数');
    return result(a.map(row=>b[0].map((_,j)=>row.map((x,k)=>binary('*',x,b[k][j])).reduce((x,y)=>binary('+',x,y)))));
  }
  if(matrixUnit(a)!==matrixUnit(b))throw new DomainError('矩阵加减要求相同的量纲');
  if(m!==b.length||n!==b[0].length)throw new DomainError('矩阵形状不同');
  return result(a.map((row,i)=>row.map((x,j)=>binary(name==='MatrixAdd'?'+':'-',x,b[i][j]))));
}
const symbolicOperation=/^Matrix(Add|Subtract|Multiply|Transpose|Scale|Entry|Inverse|Det|Rank|Nullity|Rref|Kernel|Solve|RealPart|ImaginaryPart|Conjugate)$/;

// A nested matrix operation has already evaluated its arguments. Supply
// scalar slots in the same order as the corresponding top-level command.
// Substitution still targets the original free symbol's stable ID.
export function nestedMatrix(source:ConstructionDefinition,name:string,objects:readonly GeometryValue[],
    parameters:readonly GeometryValue[],kernel:KernelPort,target?:string,large=false){
  if(!symbolicOperation.test(name)&&name!=='MatrixSubstitute')throw new Error('此运算需要先代入自由符号');
  const d={...source,tool:{...source.tool,name},parameters:{expressions:parameters.map((_,i)=>'@'+i)},
    inputs:target?[source.inputs[0],target]:source.inputs};
  const inputs=[...objects,...parameters];
  const result=target&&objects[0].linearProblem?specialize(d,inputs,kernel):evaluate(d,inputs,kernel,objects.length,large);
  if(result.status==='valid')return result.value;
  if(result.status==='invalid')throw new DomainError(result.reason);
  throw new Error(result.reason);
}

export function matrixAware(tool:ToolSpecification):ToolSpecification{
  const substitute=['MatrixSubstitute','Substitute'].includes(tool.reference.name);
  if(!substitute&&!/^RealBlock(?:Budget)?$/.test(tool.reference.name)&&!symbolicOperation.test(tool.reference.name))return tool;
  return {...tool,acceptsSymbolic:true,evaluate(d,inputs,kernel){
    if(!inputs.some(v=>v.symbolicMatrix||v.symbolic)&&!usesComplexMatrix(d,inputs))return tool.evaluate(d,inputs,kernel);
    try{
      if(substitute&&inputs[0]?.linearProblem)return specialize(d,inputs,kernel);
      if(tool.reference.name==='Substitute')return tool.evaluate(d,inputs,kernel);
      return evaluate(d,inputs,kernel,tool.inputs.length);
    }
    catch(e){return {status:e instanceof DomainError?'invalid':'unsupported',reason:e instanceof Error?e.message:'符号矩阵运算超出范围'};}
  }};
}
