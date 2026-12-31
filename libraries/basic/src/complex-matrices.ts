import type {ConstructionDefinition,ConstructionResult,GeometryValue as Value,KernelPort,SymbolicTerm as T} from '@projective3d/contracts';
import {mathLimits} from '@projective3d/contracts';
import {compute,output} from '@projective3d/library';
import {complexInput,complexTerms,pairResult,type Pair} from './complex-expressions.ts';
import {complexFormula,type Expr} from './expressions.ts';
import {quantities,DomainError} from './quantities.ts';
import {asFormula,symbolicValue} from './symbolic.ts';
import {matrixUnit,quantityForm,unit} from './symbolic-units.ts';
import {coupledSquare,literalZero,squareTerms,withDomain} from './symbolic-matrix-terms.ts';

type Matrix=readonly (readonly Pair[])[];
const fixed=(exact:string,dimension=0):T=>({op:'number',value:{exact,dimension,approximation:null}});
const one:Pair=[fixed('1'),fixed('0')];
const projections=['MatrixRealPart','MatrixImaginaryPart','RealBlock','RealBlockBudget'];
export function usesComplexMatrix(d:ConstructionDefinition,values:readonly Value[]){
  const name=d.tool.name;
  if(projections.includes(name))return true;
  if(name==='MatrixScale'&&d.parameters.expressions?.some(complexFormula))return true;
  // Fully specialized operations still run in the exact numeric kernel.
  if(!values.some(v=>v.symbolicMatrix||v.symbolic||v.symbolicComplex))return false;
  return name==='MatrixConjugate'||values.some(v=>v.imaginaryMatrix||complexInput(v)||
    v.matrix?.entries.some(row=>row.some(z=>typeof z!=='string'&&z[1]!=='0')));
}

export function complexMatrixResult(a:Matrix,kernel:KernelPort,frame?:string,
  layout?:{indices:readonly number[];shape:readonly [number,number]}):ConstructionResult{
  const dimension=matrixUnit(a.flat());
  if(a.every(row=>row.every(pair=>pair.every(t=>t.op==='number')))){
    const entries=a.map(row=>row.map(pair=>pair.map(t=>{
      if(t.op!=='number'||!t.value.exact)throw new Error('矩阵需要精确元素');
      return t.value.exact;
    }) as [string,string]));
    const sparse=layout&&{rows:layout.shape[0],columns:layout.shape[1],entries:layout.indices.map((p,i)=>
      [Math.floor(p/layout.shape[1])+1,p%layout.shape[1]+1,entries[0][i]] as const)};
    const result=compute(kernel,{protocolVersion:1,op:'construct',tool:'Matrix',matrices:[{entries:sparse?[]:entries,dimension,sparse}]}) as Value;
    return output(kernel,{...result,scalarFrame:frame});
  }
  if(layout)throw new Error('稀疏矩阵需要已求值的精确元素');
  const rows=(i:number)=>a.map(row=>row.map(pair=>{
    const t=pair[i];
    return t.op==='number'&&t.value.exact==='0'?fixed('0',dimension):t;
  }));
  // Only a literal zero is domain-free. An imaginary part simplifying to
  // zero may still own a pole which must survive a later substitution.
  const complex=a.some(row=>row.some(([,b])=>b.op!=='number'||b.value.exact!=='0'));
  const ids=[...new Set(a.flat(2).flatMap(t=>asFormula(t).ids))];
  const forms=(m:T[][])=>m.map(row=>row.map(t=>{
    const keys=asFormula(t).ids;
    return quantityForm(t,ids.filter(k=>keys.includes(k)));
  }));
  const real=rows(0),imaginary=complex?rows(1):undefined;
  return {status:'valid',display:[],value:{kind:'matrix',points:[],scalarFrame:frame,symbolicDimension:dimension,
    symbolicMatrix:real,matrixForms:forms(real),imaginaryMatrix:imaginary,imaginaryForms:imaginary&&forms(imaginary)}};
}

function matrix(v:Value):Matrix{
  if(v.linearProblem?.inconsistent)throw new DomainError('当前条件下无解, 请先代入参数');
  if(v.symbolicMatrix?.[0]?.length===0||v.matrix?.emptyColumns)throw new Error('暂不支持零列矩阵');
  if(v.symbolicMatrix)return v.symbolicMatrix.map((row,i)=>row.map((x,j)=>[x,v.imaginaryMatrix?.[i][j]??fixed('0',unit(x))]));
  if(!v.matrix)throw new DomainError('需要矩阵');
  const {entries,dimension}=v.matrix;
  return entries.map(row=>row.map(z=>typeof z==='string'?[fixed(z,dimension),fixed('0',dimension)]:
    [fixed(z[0],dimension),fixed(z[1],dimension)]));
}

// Keep interleaved real and imaginary sources for later substitutions.
// Sparse elimination reads each pair as a single complex coefficient.
export function pairedRows(v:Value,large=false){
  const a=matrix(v);
  const max=large?mathLimits.matrixDenseAxisLimit:mathLimits.matrixAxis;
  if(a.length>max||a[0].length>max)throw new Error('含参复矩阵的消元支持每个输入至多 '+max+' 行 '+max+' 列');
  return a.flatMap(row=>[
    row.flatMap(([x,y])=>[x,{op:'unary' as const,operator:'-',a:y}]),
    row.flatMap(([x,y])=>[y,x])
  ]);
}

export function pairedSlice<T>(rows:readonly (readonly T[])[],im=false){
  return rows.filter((_,i)=>i%2===Number(im)).map(row=>row.filter((_,j)=>j%2===0));
}

function blockSize(d:ConstructionDefinition,m:number,n:number){
  const expanded=d.tool.name==='RealBlockBudget';
  const source=d.parameters.scalars?.[0]??'';
  const limit=expanded?Number(source):mathLimits.compactMatrixAxis;
  if(expanded&&(!/^\d+$/.test(source)||!Number.isSafeInteger(limit)||limit<1||limit>mathLimits.matrixAxis))
    throw new DomainError('最大行列数须为 1 到 '+mathLimits.matrixAxis+' 的整数');
  const k=Math.floor(limit/2);
  if(m>k||n>k)throw new DomainError('实表示的行列数会加倍, 原矩阵至多 '+k+' 行 '+k+' 列'+
    (expanded?'':', 大矩阵请用 RealBlock(A,'+mathLimits.matrixAxis+')'));
}

// Specialized entries already carry a common dimension. Assemble the
// real blocks before one kernel call, without manufacturing four copies
// of symbolic trees or making an ABI call per imaginary coefficient.
function projectExact(d:ConstructionDefinition,v:Value,kernel:KernelPort,frame?:string){
  if(v.linearProblem?.inconsistent)throw new DomainError('当前条件下无解, 请先代入参数');
  const a=v.matrix!,m=a.entries.length,n=a.entries[0]?.length;
  if(!n||a.emptyColumns)throw new Error('暂不支持零列矩阵');
  const name=d.tool.name,block=name==='RealBlock'||name==='RealBlockBudget';
  if(block)blockSize(d,m,n);
  const entries:string[][]=[];
  const negative=(s:string)=>s==='0'?s:/^-?\d+(?:\/[1-9]\d*)?$/.test(s)?
    (s[0]==='-'?s.slice(1):'-'+s):'-('+s+')';
  a.entries.forEach((row,i)=>{
    const upper:string[]=entries[i]=[];
    const lower:string[]=block?entries[i+m]=[]:[];
    row.forEach((z,j)=>{
      const re=typeof z==='string'?z:z[0],im=typeof z==='string'?'0':z[1];
      upper[j]=name==='MatrixImaginaryPart'?im:re;
      if(block){upper[n+j]=negative(im);lower[j]=im;lower[n+j]=re;}
    });
  });
  const result=compute(kernel,{protocolVersion:1,op:'construct',tool:'Matrix',matrices:[{entries,dimension:a.dimension}]}) as Value;
  return output(kernel,{...result,scalarFrame:frame});
}

export function complexMatrix(d:ConstructionDefinition,objects:readonly Value[],refs:readonly Value[],
    trees:readonly Expr[],kernel:KernelPort,frame?:string,large=false):ConstructionResult{
  const name=d.tool.name;
  if(projections.includes(name)&&objects[0].matrix&&!objects[0].symbolicMatrix)
    return projectExact(d,objects[0],kernel,frame);
  const q=quantities(kernel,refs),{op,neg,bind,component,product,inverse,real}=complexTerms(q,refs);
  const a=matrix(objects[0]),m=a.length,n=a[0].length,domain=a.flat();
  const finish=(rows:Matrix)=>complexMatrixResult(rows,kernel,frame);
  const combine=(fn:string,x:Pair,y:Pair):Pair=>fn==='*'?product(x,y):[op(fn,x[0],y[0]),op(fn,x[1],y[1])];
  const map=(f:(p:Pair)=>Pair)=>a.map(row=>row.map(f));
  if(name==='MatrixSubstitute'){
    const target=d.inputs[1];
    if(refs.some(complexInput))throw new DomainError('自由实符号只能代入实数表达式');
    const val=symbolicValue(q,refs,trees[0],[]);
    if('tree' in val?unit(val.tree):val.dimension)throw new DomainError('符号矩阵的自由参数须代入无量纲数值');
    let used=false;
    function replace(t:T):T{
      const symbolic=asFormula(t);
      if(!symbolic.ids.includes(target))return t;
      used=true;
      const v=symbolicValue(q,refs,trees[0],[{kind:'scalar',points:[],symbolic},objects[1]],target);
      return 'tree' in v?v.tree:{op:'number',value:v};
    }
    const rows=map(([x,y])=>[replace(x),replace(y)]);
    if(!used)throw new DomainError('矩阵中未引用这个符号');
    return finish(rows);
  }
  if(name==='MatrixRealPart'||name==='MatrixImaginaryPart')
    return finish(map(p=>component(name==='MatrixRealPart'?'re':'im',p)));
  if(name==='RealBlock'||name==='RealBlockBudget'){
    blockSize(d,m,n);
    const block=(i:number,negative=false)=>map(p=>real(negative?neg(p[i]):p[i]));
    const join=(p:Matrix,r:Matrix)=>p.map((row,i)=>[...row,...r[i]]);
    return finish([...join(block(0),block(1,true)),...join(block(1),block(0))]);
  }
  if(name==='MatrixConjugate')return finish(map(p=>component('conjugate',p)));
  if(name==='MatrixTranspose')return finish(a[0].map((_,j)=>a.map(row=>row[j])));
  if(name==='MatrixScale'){
    const z=bind(trees[0]);
    if(matrixUnit([z]))throw new DomainError('矩阵数乘要求无量纲系数');
    return finish(map(p=>product(p,z)));
  }
  if(name==='MatrixEntry'){
    const [i,j]=trees.map(t=>{
      const v=q.evalNode(t);
      if(v.dimension||!v.exact||!/^\d+$/.test(v.exact))throw new DomainError('请用正整数下标');
      return Number(v.exact)-1;
    });
    if(!a[i]?.[j])throw new DomainError('下标超出矩阵范围');
    const [x,y]=a[i][j];
    return pairResult([withDomain(x,domain),withDomain(y,domain)],q,frame);
  }
  if(name==='MatrixDet'||name==='MatrixInverse'){
    if(m!==n)throw new DomainError('需要方阵');
    const dimension=n*matrixUnit(domain);
    if(name==='MatrixDet'&&Math.abs(dimension)>1024)throw new Error('行列式量纲指数超出支持范围');
    const coupled=n>mathLimits.compactMatrixAxis&&(large||n<=32)?
      coupledSquare(pairedRows(objects[0],large),true,name==='MatrixInverse',large):undefined;
    if(coupled)return name==='MatrixDet'?pairResult(coupled.determinant(),q,frame):finish(coupled.answer);
    const terms=squareTerms<Pair>(a,one,[fixed('0'),fixed('0')],combine,p=>p.every(literalZero));
    const component=(x:T)=>withDomain(literalZero(x)?fixed('0',dimension):x,domain,true);
    const det:Pair=terms.large?[component(terms.det[0]),component(terms.det[1])]:terms.det;
    if(name==='MatrixDet')return pairResult(det,q,frame);
    if(det.every(t=>quantityForm(t,asFormula(t).ids).text==='0'))throw new DomainError('行列式恒为零');
    if(terms.triangular)return finish(terms.solve(inverse));
    const rec=inverse(det);
    return finish(a.map((row,i)=>row.map((_,j)=>{
      const [x,y]=terms.cofactor(i,j);
      return product((i+j)%2?[neg(x),neg(y)]:[x,y],rec);
    })));
  }
  if(!['MatrixMultiply','MatrixAdd','MatrixSubtract'].includes(name))
    throw new Error('含参复矩阵请先用 RealBlock 转成实表示, 或将参数全部代入后再消元');
  const b=matrix(objects[1]);
  if(name==='MatrixMultiply'){
    if(n!==b.length)throw new DomainError('左矩阵列数须等于右矩阵行数');
    return finish(a.map(row=>b[0].map((_,j)=>row.map((x,k)=>product(x,b[k][j])).reduce((x,y)=>combine('+',x,y)))));
  }
  if(matrixUnit(domain)!==matrixUnit(b.flat()))throw new DomainError('矩阵加减要求相同的量纲');
  if(m!==b.length||n!==b[0].length)throw new DomainError('矩阵形状不同');
  return finish(a.map((row,i)=>row.map((x,j)=>combine(name==='MatrixAdd'?'+':'-',x,b[i][j]))));
}
