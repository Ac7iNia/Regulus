import {complexMatrixResult} from './complex-matrices.ts';
import {scalarFrame} from './symbolic.ts';
import {complexInput,complexTerms} from './complex-expressions.ts';
import {literalSymbolicMatrix} from './symbolic-matrices.ts';
import type {ConstructionDefinition,ExactComplexInput,GeometryValue,ToolSpecification} from '@projective3d/contracts';
import {compute,guarded,output} from '@projective3d/library';
import {BASIC_IMPORT} from './catalog.ts';
import {bindExpressions,compile,complexFormula,expressionKinds,type Expr} from './expressions.ts';
import {splitArguments} from './formula.ts';
import {resolveParameters} from './dynamic.ts';
import {DomainError,quantities} from './quantities.ts';
import {mathLimits,matrixCellCount} from '@projective3d/contracts';

// Named dimensions opt in to a larger computation. Existing compact row
// literals keep their original bound, including the single-row grammar.
export function matrixRows(args:readonly string[],large=false){
  const axis=large?mathLimits.matrixDenseAxisLimit:mathLimits.matrixAxis;
  if(!/^\d+$/.test(args[0])){
    const max=mathLimits.compactMatrixAxis;
    if(args.length>max||args.some(row=>row.startsWith('(')&&row.endsWith(')')&&splitArguments(row.slice(1,-1)).length>max))
      throw new Error('简写矩阵至多 '+max+' 行列, 大矩阵请用 Matrix(行数,列数,(第一行),...)');
    return args;
  }
  const m=Number(args[0]),identity=args.length===1;
  const n=identity?m:/^\d+$/.test(args[1])?Number(args[1]):NaN;
  if(![m,n].every(x=>Number.isInteger(x)&&x>0&&x<=axis))
    throw new Error('矩阵行列数须在 1 到 '+axis+' 之间');
  if(args.length<=2){
    return Array.from({length:m},(_,i)=>'('+Array.from({length:n},(_,j)=>identity&&i===j?'1':'0').join(',')+')');
  }
  const rows=args.slice(2);
  if(rows.length!==m||rows.some(r=>!r.startsWith('(')||!r.endsWith(')')||splitArguments(r.slice(1,-1)).length!==n))
    throw new Error('矩阵各行必须与指定的行列数相符');
  return rows;
}

export function sparseParameters(args:readonly string[],existing:readonly ConstructionDefinition[],frameId?:string){
  const m=Number(args[0]),n=args.length===1?m:Number(args[1]);
  if(!args.length||args.slice(0,2).some(s=>!/^\d+$/.test(s))||n<1)throw new Error('请指定稀疏矩阵行列数');
  matrixCellCount(m,n,[]);
  const indices:number[]=[],cells:string[]=[],shape=[m,n] as const;
  if(args.length===1)for(let i=0;i<m;i++){indices.push(i*(n+1));cells.push('1');}
  for(const triple of args.slice(2)){
    const items=triple.startsWith('(')&&triple.endsWith(')')?splitArguments(triple.slice(1,-1)):[];
    const [r,c,source]=items,i=Number(r),j=Number(c);
    if(items.length!==3||!source||!/^\d+$/.test(r)||!/^\d+$/.test(c)||i<1||i>m||j<1||j>n)
      throw new Error('请使用 (行号,列号,精确值), 行列号从 1 开始');
    indices.push((i-1)*n+j-1);cells.push(source);
  }
  matrixCellCount(m,n,indices);
  if(cells.every(s=>/^-?\d+$/.test(s)))return {inputs:[],parameters:{shape,indices,literal:[...cells,'0']}};
  const {refs,expressions}=bindExpressions('Matrix',cells.flatMap(s=>[s,'0']),existing,frameId);
  return {inputs:refs,parameters:{shape,indices,expressions}};
}

// Each element owns two real expression slots. Keep one shared binding list
// for all rows so a slider used in several cells is still a single dependency.
export function matrixParameters(rows:readonly string[],existing:readonly ConstructionDefinition[],frameId?:string){
  const cells=rows.map(row=>{
    if(!row.startsWith('(')||!row.endsWith(')'))throw new Error('请用括号包住每一行, 例如 Matrix((1,2),(3,4))');
    return splitArguments(row.slice(1,-1));
  });
  const shape=[cells.length,cells[0]?.length??0] as const;
  if(shape.some(n=>n<1||n>mathLimits.matrixDenseAxisLimit))throw new Error('矩阵行数和列数须在 1 到 '+mathLimits.matrixDenseAxisLimit+' 之间');
  if(cells.some(r=>r.length!==shape[1]))throw new Error('矩阵每行的列数须相同');
  // Leave Complex(...) intact. Splitting at the outermost comma loses
  // the distinction between Complex(z,0) and z when z is itself complex.
  const parts=cells.flat().flatMap(cell=>{
    if(!cell)throw new Error('请填写每个元素, 复数用 Complex(实部,虚部)');
    return [cell,'0'];
  });
  if(shape.some(n=>n>mathLimits.matrixAxis)&&cells.every(row=>row.every(s=>/^-?\d+$/.test(s))))
    return {inputs:[],parameters:{shape,literal:[...cells.flat(),'0']}};
  const {expressions,refs}=bindExpressions('Matrix',parts,existing,frameId);
  return {inputs:refs,parameters:{expressions,shape}};
}

export function matrixCells(shape:readonly [number,number],parts:readonly string[]){
  return Array.from({length:shape[0]},(_,i)=>Array.from({length:shape[1]},(_,j)=>{
    const k=2*(i*shape[1]+j);
    return parts[k+1]==='0'?parts[k]:'Complex('+parts[k]+','+parts[k+1]+')';
  }));
}

export {validate as matrixInputs};
function validate(d:ConstructionDefinition){
  const {shape,expressions,literal,coordinates,scalars}=d.parameters;
  if(!shape||shape.length!==2||!shape.every((n,i)=>Number.isInteger(n)&&n>=(literal&&i===1?0:1)&&n<=mathLimits.matrixSparseAxisLimit)||coordinates||scalars)
    throw new Error('矩阵行列数或参数无效');
  const count=matrixCellCount(...shape,d.parameters.indices);
  if(expressions&&!literal)return expressionKinds(d,count*2);
  if(!expressions&&literal?.length===count+1)return [];
  throw new Error('矩阵元素数量错误');
}

export const matrixReference={package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name:'Matrix'};
export const matrixTool:ToolSpecification={
  reference:matrixReference,
  inputs:[],acceptsSymbolic:true,output:'matrix',guarantee:'dynamic-expression',expressionInputs:validate,
  domain:'Rectangular exact complex matrix',degeneracy:'Zero and singular matrices are valid',
  evaluate:/* @__PURE__ */ guarded((d,inputs,kernel)=>{
    const {expressions:raw,shape,literal,indices}=d.parameters;
    let dimension=0,values:readonly ExactComplexInput[];
    try{
      validate(d);
      if(raw){
        const {expressions,refs}=resolveParameters(kernel,'Matrix',raw,[],inputs);
        const q=quantities(kernel,refs);
        const trees=compile('Matrix',expressions).trees;
        // Older files can store an independent imaginary expression in
        // the second slot. Preserve that expression and its exact domain.
        const nested=expressions.some(complexFormula)||refs.some(complexInput);
        if(nested){
          const {bind}=complexTerms(q,refs);
          const [m,n]=indices?[1,indices.length]:shape!;
          const rows=Array.from({length:m},(_,i)=>Array.from({length:n},(_,j)=>{
            const k=2*(i*n+j),a=trees[k],b=trees[k+1];
            const tree:Expr=b.op==='literal'&&b.text==='0'?a:{op:'binary',operator:'complex',a,b};
            return bind(tree);
          }));
          return complexMatrixResult(rows,kernel,scalarFrame(d,inputs),indices&&{indices,shape:shape!});
        }
        if(indices&&refs.some(r=>r.symbolic))throw new Error('稀疏矩阵需要已求值的精确元素');
        if(refs.some(r=>r.symbolic))return literalSymbolicMatrix(d,inputs,refs,trees,kernel);
        const units=new Set<number>();
        function component(index:number){
          const v=q.evalNode(trees[index]);
          if(v.exact===undefined)throw new Error('矩阵需要精确元素');
          if(v.exact!=='0'||v.dimension!==0)units.add(v.dimension);
          return v.exact;
        }
        values=Array.from({length:trees.length/2},(_,i)=>[component(2*i),component(2*i+1)] as const);
        if(units.size>1)throw new DomainError('矩阵各元素须同量纲');
        dimension=units.values().next().value??0;
      }else{
        const unit=literal!.at(-1);
        if(typeof unit!=='string'||!/^[-]?\d+$/.test(unit))throw new DomainError('矩阵量纲无效');
        dimension=Number(unit);
        values=literal!.slice(0,-1);
      }
      if(Math.abs(dimension)>128)throw new Error('矩阵量纲指数超出支持范围');
    }catch(e){
      return {status:e instanceof DomainError?'invalid':'unsupported',reason:e instanceof Error?e.message:String(e)};
    }
    const [m,n]=shape!;
    const sparse=indices&&{rows:m,columns:n,entries:indices.map((p,i)=>[Math.floor(p/n)+1,p%n+1,values[i]] as const)};
    const entries=sparse?[]:Array.from({length:m},(_,i)=>values.slice(i*n,i*n+n));
    const value=compute(kernel,{protocolVersion:1,op:'construct',tool:'Matrix',matrices:[{entries,dimension,sparse,...(n===0?{emptyColumns:true}:{})}]}) as GeometryValue;
    return output(kernel,value);
  })
};
