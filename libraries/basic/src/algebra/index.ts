import {evaluateExpression,normalizeExpression} from './expressions.ts';
import {construct,formalMember,structureTools} from './structures.ts';
import {actionTools,constructAction} from './actions.ts';
import {calculusCommands,calculusNotation,calculate,symbolicArithmetic} from './calculus.ts';
import {extendedTools,extendedCommands,extendedOperation} from './extended.ts';
import {linearOperation,matrixOperands} from './extendedLinear.ts';
import {researchOperation,orbitCommands,orbitOperation} from './research.ts';
import {memberTypes} from './members.ts';
import {denseCommands,matrixOperation} from './matrices.ts';
import {partialEquation} from './geometry.ts';
import {recognizeNotation} from './syntax.ts';
import type {AlgebraTool,AlgebraValue} from './types.ts';
export type {AlgebraTool,AlgebraValue} from './types.ts';
export {memberTypes,objectType} from './members.ts';
export {normalizeExpression};
export {formulaTooLong} from './expressions.ts';
export {solutionEntry,type SolutionChart} from './solutionVectors.ts';
export {canQuotient} from './limits.ts';
export {coproductNames,coproductOptions} from './coproducts.ts';
export {hasTensorUnits} from './tensorMaps.ts';
import {markHom} from './extendedHom.ts';
export {supportsMapResult} from './extended.ts';
export {barycentricColumn} from './coordinates.ts';
export {geometryValue} from './geometry.ts';
export {installWorksheetKernel} from './worksheetKernel.ts';
export {geometrySet} from './classicalTypes.ts';
import {classicalCommands} from './classicalCommands.ts';
import {classicalOperation,failureStatus,type ClassicalFailure} from './classical.ts';
import {isClassical} from './classicalTypes.ts';
export {isClassicalInput} from './classicalCommands.ts';

// A menu entry has a persistent ID. The public worksheet command may be
// overloaded by arity, e.g. Field() and Field(Q) are separate palette entries.
const generic=structureTools.find(tool=>tool.id==='Element')!;
const mapInput=[{label:'映射, 作用, 表示或矩阵',accept:['map','action','representation','matrix','fieldMatrix','element']}];
const bases=new Map<string,AlgebraTool['params']>([
  ['Kernel',mapInput],['Image',mapInput],
  ['AbstractVectorSpace',[{label:'基域',accept:['field']}]],
  ['AbstractAlgebra',[{label:'基域',accept:['field']}]],
  ['AbstractModule',[{label:'基环',accept:['ring','field']}]]
]);
const inputOnly=new Set(['Add','Multiply','Inverse','Scale']);
// Keep every command addressable when reading older documents. A palette
// item can expose several typed constructions without duplicating buttons.
const overloads=new Map(Object.entries({
  FieldMatrix:'Matrix',LinearMap:'Homomorphism',MatrixGroup:'PermutationGroup',
  Inclusion:'Substructure',Projection:'Quotient',FactorProjection:'ProductOf',Injection:'DirectSum',MultilinearForm:'BilinearForm',Tensor:'TensorProduct',
  Subgroup:'Substructure',GeneratedSubgroup:'Substructure',Subring:'Substructure',Subfield:'Substructure',
  Subspace:'Substructure',Submodule:'Substructure',Subalgebra:'Substructure',
  QuotientGroup:'Quotient',QuotientRing:'Quotient',QuotientSpace:'Quotient',QuotientModule:'Quotient',
  DirectProduct:'ProductOf'
}));
const labels=new Map(Object.entries({Kernel:'求核',Image:'求像',Subgroup:'生成子群',Projection:'投影',BilinearForm:'双线性型',EvaluateForm:'型求值',DirectSum:'直和',TensorProduct:'张量积'}));
const tools:AlgebraTool[]=[
  {id:'Scalar',kind:'scalar',label:'标量',prefix:'a',params:[{label:'表达式',example:'1/2'}]},
  {id:'Symbol',kind:'symbol',label:'自由符号',prefix:'x',params:[]},
  {id:'TetrahedralAction',kind:'action',label:'四面体置换作用',prefix:'A',params:[{label:'群',accept:['group']}]},
  ...structureTools.filter(tool=>tool!==generic),...memberTypes,...actionTools,...extendedTools
];
export const algebraRegistry=new Map(tools.map(tool=>[tool.id,{
  ...tool,label:labels.get(tool.id)??tool.label,params:bases.get(tool.id)??tool.params,
  palette:!inputOnly.has(tool.id)&&!overloads.has(tool.id),overload:overloads.get(tool.id),command:tool.id.replace(/^Abstract/,''),package:'projective3d.basic'
}]));
if(algebraRegistry.size!==tools.length)throw new Error('代数工具标识重复');
const declarations=new Map(Object.entries({Grp:'AbstractGroup',Fld:'AbstractField',Mod:'AbstractModule',Vect:'AbstractVectorSpace',Alg:'AbstractAlgebra'}));
for(const tool of algebraRegistry.values())if(tool.id.startsWith('Abstract'))declarations.set(tool.command,tool.id);
const properties=new Set(['IsNormal','IsAbelian','IsField','IsInjective','IsSurjective','FixedPoints','ActionKernel']);
const reserved=(id:string)=>classicalCommands.has(id)||orbitCommands.has(id)||extendedCommands.has(id)||calculusCommands.has(id)||properties.has(id)||algebraRegistry.has(id)||declarations.has(id)||['Element','Matrix','LargeMatrix','SparseMatrix','Det','Determinant','Rank','Transpose'].includes(id);

type Resolve=(name:string)=>AlgebraValue|undefined;
type FormulaResult=ReturnType<typeof evaluateExpression>&{recognized?:string;operation?:string;identity?:boolean;status?:ClassicalFailure};
// Capture only complete registered calls with bare names. All other syntax,
// overloaded types and the reserved imaginary unit use the expression parser.
const matrixCall=/^\s*(?:([A-Za-z][A-Za-z0-9]*)\s*:=\s*)?(?:(Rank|Det|Determinant|Inverse|Kernel)\s*\(\s*([A-Za-z][A-Za-z0-9]*)|(Solve|Multiply|Add)\s*\(\s*([A-Za-z][A-Za-z0-9]*)\s*,\s*([A-Za-z][A-Za-z0-9]*))\s*\)\s*(=)?\s*$/;
function ordinary(v?:AlgebraValue):v is AlgebraValue{
  return v?.kind==='matrix'&&!v.formal&&!v.owner&&!v.algebraic&&!isClassical(v);
}
export function evaluateFormula(input:string,domain:'R'|'C'|'Q',resolve:Resolve,restore=false):FormulaResult{
  const match=input.length<=16384?matrixCall.exec(input):null;
  if(!match||domain==='C'&&match.includes('i'))return expressionFormula(input,domain,resolve,restore,!!match);
  const [,name,unary,key,paired,left,right,trailing]=match;
  const operation=unary??paired;
  // A worksheet resolver may import an entire geometry value. Keep even
  // misses local to this one evaluation, including an overload fallback.
  const values=new Map<string,AlgebraValue|undefined>();
  const lookup=(id:string)=>{
    if(!values.has(id))values.set(id,resolve(id));
    return values.get(id);
  };
  const meta={...(name?{name}:{}),recognized:undefined,operation,identity:false};
  try{
    const a=lookup(key??left);
    if(ordinary(a)){
      const b=paired?lookup(right):undefined;
      if(!paired||ordinary(b)){
        const value=paired||a.sparse?matrixOperands(operation,a,b):matrixOperation(operation,a);
        return {...meta,value};
      }
    }
  }catch(error){
    if(error instanceof SyntaxError&&!name&&!trailing)return meta;
    return {...meta,error:error instanceof Error?error.message:'表达式无效'};
  }
  return expressionFormula(input,domain,lookup,restore,true);
}
function expressionFormula(input:string,domain:'R'|'C'|'Q',resolve:Resolve,restore:boolean,plain:boolean):FormulaResult{
  const recognized=plain?undefined:calculusNotation(input)??recognizeNotation(input,resolve,reserved);
  const command=recognized??input;
  let operation:string|undefined;
  let classicalInput=false;
  const result=evaluateExpression(command,domain,key=>{
    const value=resolve(key);
    if(isClassical(value))classicalInput=true;
    return value;
  },(id,args,lookup)=>{
    operation=id;
    if(classicalCommands.has(id)||id==='PolynomialRing'&&args[1]?.startsWith('['))classicalInput=true;
    const classical=classicalOperation(id,args,lookup);
    if(classical)return classical;
    // Generic ideal and module constructors lack a multivariate reduction
    // law. Do not let them silently interpret a quotient as a scalar ring.
    if(id!=='SameObject'&&id!=='MathematicallyEqual'){
      const legacy=lookup;
      lookup=key=>{
        const value=legacy(key);
        if(isClassical(value))throw new Error(id+' 暂不支持多元对象, 请使用环与理想中的命令');
        return value;
      };
    }
    if(denseCommands.includes(id)&&args.length===(id==='Subtract'?2:1)){
      const matrices=args.map(arg=>lookup(arg.trim()));
      if(matrices.every(v=>v?.kind==='matrix'&&!v.sparse&&!v.formal&&!v.owner))
        return matrixOperation(id,matrices[0]!,matrices[1]);
    }
    if(plain&&!(domain==='C'&&args.includes('i'))){
      const a=lookup(args[0]);
      if(a?.kind==='matrix'&&!a.formal&&!a.owner){
        if(args.length===1&&!a.sparse)return matrixOperation(id,a);
        if(a.sparse||lookup(args[1])?.kind==='matrix')return linearOperation(id,args,lookup);
      }
    }
    if(id==='Partial'&&args.length){
      const source=lookup(args[0]);
      if(source?.kind==='polynomial')return partialEquation(source,args);
    }
    if(orbitCommands.has(id))return orbitOperation(id,args,domain,lookup);
    const extended=extendedOperation(id,args,domain,lookup);
    if(extended)return extended;
    if(calculusCommands.has(id)||id==='Rank'&&(args.length>=2||args.length===1&&(lookup(args[0])?.kind==='parameterMatrix'||/^diag\s*\(/i.test(args[0]))))
      return calculate(id,args,domain,lookup);
    if(properties.has(id)||id==='TetrahedralAction'||(['Orbit','Stabilizer','Representation'].includes(id)&&
        args.length===2&&lookup(args[0])?.family==='tetrahedral')){
      return researchOperation(id,args.map(arg=>{
        const value=lookup(arg);
        if(!value)throw new Error('请选择有效的研究对象 '+arg);
        return value;
      }));
    }
    if(['Transpose','Rank','Inverse','Kernel'].includes(id)&&args.length===1){
      const matrix=lookup(args[0].trim());
      if(matrix?.kind==='matrix'){
        const output=matrixOperation(id,matrix);
        // A transposed barycentric column is still in the same basis, but
        // is no longer the point itself.
        if(id==='Transpose'&&matrix.frameId)output.frameId=matrix.frameId;
        return output;
      }
      if(id==='Transpose'||id==='Rank')throw new Error('请选择矩阵');
    }
    if(id==='Ring'&&args.length===1&&args[0]==='Commutative')
      return {...construct('AbstractRing',[]),commutative:true,declared:true,detail:'声明为交换环'};
    if(id==='Algebra'&&args.length===2&&args[1]==='Commutative'){
      const base=lookup(args[0]);
      if(base?.kind!=='field')throw new Error('请选择基域');
      return {...construct('AbstractAlgebra',[]),base,commutative:true,declared:true,detail:'声明为交换代数'};
    }
    const declaration=declarations.get(id)??id;
    if(!args.length||args.length===1&&bases.has(declaration))id=declaration;
    // Version 1 workbooks written before based declarations retain exactly
    // their original unbased value. Never infer a field for them.
    if(restore&&!args.length&&bases.has(id))return construct(id,[]);
    const tool=id==='Element'?generic:algebraRegistry.get(id);
    if(!tool||id==='Symbol')return;
    const member=id==='Element'||memberTypes.some(spec=>spec.id===id);
    const formal=member&&args.length===1;
    if(!formal&&args.length!==tool.params.length)throw new Error(tool.label+'需要 '+tool.params.length+' 个参数');
    if(id==='Scalar'){
      const result=evaluateExpression(args[0]+'=',domain,lookup,()=>undefined);
      if(!result.value||!['scalar','integer'].includes(result.value.kind))throw new Error(result.error??'请输入标量');
      return result.value;
    }
    const values:(string|AlgebraValue)[]=[];
    args.forEach((raw,i)=>{
      const {accept,label,choices}=tool.params[i];
      const arg=raw.trim();
      if(!arg)throw new Error('请填写'+label);
      if(choices){
        if(!choices.includes(arg))throw new Error(label+'无效');
        values.push(arg);return;
      }
      if(member&&i===1&&typeof values[0]!=='string'&&values[0].family==='abstract'){values.push(arg);return;}
      const value=/^[\p{L}][\p{L}\d_]*$/u.test(arg)?lookup(arg):undefined;
      if(accept){
        if(!value||!accept.includes(value.kind))throw new Error('请选择有效的'+label);
        values.push(value);return;
      }
      if(value){
        if(value.kind!=='scalar'&&value.kind!=='integer')throw new Error(label+'需要数值');
        values.push(value.display);return;
      }
      values.push(arg);
    });
    if(formal){
      const name=normalizeExpression(command).split(':=')[0].trim();
      return formalMember(values[0] as AlgebraValue,name);
    }
    if(bases.has(id))return {...construct(id,[]),base:values[0]};
    if(actionTools.some(tool=>tool.id===id))return constructAction(id,values);
    const value=construct(member?'Element':id,values);
    if(id==='Projection'||id==='Inclusion')return markHom(value);
    return value;
  });
  if(result.error&&classicalInput)return {...result,recognized,operation,status:failureStatus(result.error)};
  if(!operation&&result.error&&['自由符号没有数值','需要精确标量'].includes(result.error)&&input.length<=16384){
    try{
      const value=symbolicArithmetic(command,domain,resolve);
      if(value)return {name:result.name,value,recognized};
    }catch(error){return {name:result.name,error:error instanceof Error?error.message:'符号式无效'};}
  }
  const identity=!result.name&&result.value?.rule==='identity'&&operation==='IdentityMap';
  if(identity){
    const owner=/^IdentityMap\s*\(\s*([\p{L}][\p{L}\d_]*)\s*\)\s*=?$/u.exec(normalizeExpression(command));
    if(owner)result.name='id_'+owner[1];
  }
  return {...result,recognized,operation,identity};
}
