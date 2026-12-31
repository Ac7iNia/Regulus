import {mathLimits,type GeometryValue as Value,type SymbolicTerm as Term,type ExactComplexInput} from '@projective3d/contracts';
import {DomainError} from './quantities.ts';

function shape(v:Value){
  if(v.linearProblem?.inconsistent)throw new DomainError('当前条件下无解, 请先代入参数');
  const sparse=v.matrix?.sparse;
  if(sparse){
    if(!sparse.rows||!sparse.columns)throw new DomainError('方程组需要非空矩阵块');
    return {rows:sparse.rows,columns:sparse.columns,unit:v.matrix!.dimension};
  }
  const rows=v.matrix?.entries??v.symbolicMatrix;
  if(!rows?.[0]?.length)throw new DomainError('方程组需要非空矩阵块');
  return {rows:rows.length,columns:rows[0].length,unit:v.matrix?.dimension??v.symbolicDimension??0};
}
const literal=(exact:string,dimension:number):Term=>({op:'number',value:{dimension,exact,approximation:null}});

// The input blocks remain ordinary homogeneous matrices. Normalize each
// equation by one unit of its coefficient block, not by a possibly zero
// matrix entry. Leave symbols, original denominators and source IDs intact.
function stack(blocks:readonly Value[],dimension:number):Value{
  const frames=new Set(blocks.map(v=>v.scalarFrame).filter(Boolean));
  if(frames.size>1)throw new DomainError('同一方程组的特征量请使用同一个四面体标架');
  const scalarFrame=[...frames][0];
  if(blocks.every(v=>v.matrix)){
    const shapes=blocks.map(shape),columns=shapes[0].columns;
    const rows=shapes.reduce((n,b)=>n+b.rows,0);
    if(rows>mathLimits.matrixSparseAxisLimit||columns>mathLimits.matrixSparseAxisLimit)
      throw new Error('分块矩阵行列数超出稀疏矩阵范围');
    if(rows>mathLimits.matrixDenseAxisLimit||blocks.some(b=>b.matrix!.sparse)){
      // Rebase only the 1-based row indices. Never materialize a large zero block.
      const entries:[number,number,ExactComplexInput][]=[];
      function append(i:number,j:number,z:ExactComplexInput){
        if(z==='0'||typeof z!=='string'&&z[0]==='0'&&z[1]==='0')return;
        if(entries.length>=mathLimits.matrixSparseEntriesLimit)throw new Error('分块矩阵非零项数量超限');
        entries.push([i,j,z]);
      }
      let offset=0;
      for(const block of blocks){
        const {sparse,entries:source}=block.matrix!;
        if(sparse){
          for(const [i,j,z] of sparse.entries)append(i+offset,j,z);
          offset+=sparse.rows;
        }else{
          for(const row of source){
            ++offset;
            row.forEach((z,j)=>append(offset,j+1,z));
          }
        }
      }
      return {kind:'matrix',points:[],matrix:{dimension,entries:[],sparse:{rows,columns,entries}},scalarFrame};
    }
    const entries=blocks.flatMap(v=>v.matrix!.entries);
    return {kind:'matrix',points:[],matrix:{entries,dimension},scalarFrame};
  }
  function component(v:Value,imaginary:boolean){
    if(v.matrix)return v.matrix.entries.map(row=>row.map(x=>
      literal(typeof x==='string'?(imaginary?'0':x):x[Number(imaginary)],dimension)));
    const shift=dimension-(v.symbolicDimension??0);
    return v.symbolicMatrix!.map((row,i)=>row.map((real,j):Term=>{
      const t=imaginary?v.imaginaryMatrix?.[i][j]:real;
      if(!t)return literal('0',dimension);
      if(t.op==='number')return {...t,value:{...t.value,dimension}};
      return shift?{op:'binary',operator:'*',a:t,b:literal('1',shift)}:t;
    }));
  }
  const complex=blocks.some(v=>v.imaginaryMatrix||v.matrix?.entries.some(row=>row.some(x=>typeof x!=='string'&&x[1]!=='0')));
  return {kind:'matrix',points:[],symbolicDimension:dimension,scalarFrame,
    symbolicMatrix:blocks.flatMap(v=>component(v,false)),
    imaginaryMatrix:complex?blocks.flatMap(v=>component(v,true)):undefined};
}

export function blockSystem(left:readonly Value[],right?:readonly Value[],extended=false){
  if(!left.length)throw new DomainError('方程组需要非空矩阵块');
  if(right&&left.length!==right.length)throw new DomainError('系数和右端的矩阵块数量须相同');
  const a=left.map(shape),b=right?.map(shape);
  if(a.some(x=>x.columns!==a[0].columns)||b?.some(y=>y.columns!==b[0].columns))
    throw new DomainError('同一侧的各矩阵块须有相同的列数');
  const all=right?[...left,...right]:left;
  const exact=all.every(v=>v.matrix);
  const large=all.some(v=>v.matrix?.sparse)||[...a,...b??[]].some(x=>Math.max(x.rows,x.columns)>mathLimits.compactMatrixAxis);
  const height=a.reduce((n,x)=>n+x.rows,0);
  if(!exact&&extended){
    if(b?.some((y,i)=>y.rows!==a[i].rows))throw new DomainError('左右对应矩阵块须有相同的行数');
    if(Math.max(height,a[0].columns,b?.[0].columns??0)>mathLimits.matrixDenseAxisLimit)
      throw new Error('含参分块的合计行列数超出稠密矩阵范围');
    // Mixed systems use the polynomial solver. Materialise only after
    // the combined dense dimensions have passed the explicit limit.
    function dense(v:Value):Value{
      const sparse=v.matrix?.sparse;
      if(!sparse)return v;
      const entries=Array.from({length:sparse.rows},()=>Array<ExactComplexInput>(sparse.columns).fill('0'));
      for(const [i,j,z] of sparse.entries)entries[i-1][j-1]=z;
      return {...v,matrix:{entries,dimension:v.matrix!.dimension}};
    }
    left=left.map(dense);right=right?.map(dense);
  }else if(!exact&&all.some(v=>v.matrix?.sparse))throw new Error('稀疏分块需要精确矩阵, 请先代入参数');
  if(height>mathLimits.compactMatrixAxis&&!extended&&!(exact&&large))
    throw new Error('常规分块方程组最多支持 8 行, 大型精确分块请用扩展命令');
  if(!b||!right)return [stack(left,0)];
  if(b.some((y,i)=>y.rows!==a[i].rows))throw new DomainError('左右对应矩阵块须有相同的行数');
  const unit=b[0].unit-a[0].unit;
  if(b.some((y,i)=>y.unit-a[i].unit!==unit))throw new DomainError('各分块中右端项与系数矩阵的量纲差须保持一致');
  if(Math.abs(unit)>128)throw new Error('解的量纲指数超出支持范围');
  return [stack(left,0),stack(right,unit)];
}
