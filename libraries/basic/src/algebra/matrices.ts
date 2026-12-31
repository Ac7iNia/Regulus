import {mathLimits} from '@projective3d/contracts';
import {integerReduce} from './matrixInteger.ts';
import {selectedMatrixOperation} from './worksheetKernel.ts';
import {integerProfile,squareReduction} from './matrixShortcuts.ts';
import {binary,largeBinary,encodeScalar,isZero,one,scalar,zero,type Scalar} from './scalar.ts';
import type {AlgebraValue} from './types.ts';

export type Arithmetic=(op:'+'|'-'|'*'|'/',a:Scalar,b:Scalar)=>Scalar;
// Keep the legacy 1 x 1024 vector contract. Larger blocks use the same
// per-axis limits as the geometry kernel, including intermediate results.
export const matrixAxis=mathLimits.matrixAxis;
export const compactEntries=1024;
export const matrixBudget=2000000;
const denseAxis=mathLimits.matrixDenseAxisLimit;
export const workLimit=(...axes:number[])=>Math.max(...axes)>matrixAxis?mathLimits.matrixExtendedWorkLimit:matrixBudget;
export function checkShape(rows:number,cols:number,compact=false){
  if(!Number.isSafeInteger(rows)||!Number.isSafeInteger(cols)||rows<1||cols<1)
    throw new Error('需要非空矩阵');
  if(rows*cols>compactEntries&&(compact||rows>denseAxis||cols>denseAxis))
    throw new Error('矩阵最多 1024 个元素, 大矩阵请使用 Matrix 并限制行列数至 '+matrixAxis);
}

export function readMatrix(value:AlgebraValue):Scalar[][]{
  const rows=value.entries;
  if(value.kind!=='matrix'||!Array.isArray(rows)||!rows.length||!Array.isArray(rows[0])||!rows[0].length){
    throw new Error('需要非空矩阵');
  }
  const width=rows[0].length;
  checkShape(rows.length,width);
  // Allocate fresh rows before swapping or augmenting. Array.from also
  // visits holes, which must never be interpreted as mathematical zeros.
  const common=new Map<string,Scalar>();
  return Array.from(rows,row=>{
    if(!Array.isArray(row)||row.length!==width)throw new Error('矩阵各行长度须一致');
    return Array.from(row,cell=>{
      if(!cell||typeof cell!=='object')throw new Error('矩阵元素需要精确标量');
      if(cell.kind==='scalar'&&cell.imaginary==='0'&&typeof cell.real==='string'&&cell.real.length<=32){
        const hit=common.get(cell.real);
        if(hit)return hit;
        const value=scalar(cell);
        if(common.size<4096)common.set(cell.real,value);
        return value;
      }
      return scalar(cell);
    });
  });
}

export function encode(rows:Scalar[][],extended=false){
  // Numerators and denominators of dense inverses grow with the order.
  const m=rows.length,n=rows[0]?.length??0;
  let remaining=extended?mathLimits.matrixExtendedBytes:Math.min(mathLimits.matrixExtendedBytes,Math.max(65536,m*n*Math.min(m,n)*12));
  // Compact JSON pairs contain two quoted ASCII components per cell.
  let bytes=mathLimits.matrixExtendedBytes-2-2*m;
  return rows.map(row=>row.map(x=>{
    const entry=encodeScalar(x,extended);
    bytes-=8+(entry.real as string).length+(entry.imaginary as string).length;
    if(bytes<0)throw new Error('矩阵结果超出序列化上限');
    remaining-=entry.display.length;
    if(remaining<0)throw new Error('矩阵结果超出显示长度上限');
    return entry;
  }));
}
export function matrix(rows:Scalar[][],extended=false):AlgebraValue{
  const entries=encode(rows,extended);
  const display='['+entries.map(row=>'['+row.map(x=>x.display).join(',')+']').join(',')+']';
  return {kind:'matrix',entries,display,...(extended?{matrixMode:'extended'}:{})};
}

// Bound coefficient growth independently of machine speed.
const small=1n<<256n,medium=1n<<1024n;
export function cost(z:Scalar){
  let weight=1;
  for(const [n,d] of z){
    if(n<=-medium||n>=medium||d>=medium)return 256;
    if(n<=-small||n>=small||d>=small)weight=16;
  }
  return weight;
}
export function reduce(rows:Scalar[][],width:number,rankOnly:boolean,operate:Arithmetic=binary,det?:{value:Scalar}){
  if((operate===binary||operate===largeBinary)&&rows.length<=denseAxis&&width<=denseAxis&&rows.some(row=>{
    let found=false;
    for(let j=0;j<width;j++)if(!isZero(row[j])){
      if(found)return true;
      found=true;
    }
    return false;
  }))return squareReduction(rows,width,rankOnly,det)??integerReduce(rows,width,rankOnly,workLimit(rows.length,width,rows[0].length-width),det,operate===largeBinary);
  let budget=rows.length*width>compactEntries?workLimit(rows.length,width):100000;
  function arithmetic(op:'/'|'*'|'-',a:Scalar,b:Scalar){
    budget-=Math.max(cost(a),cost(b));
    if(budget<0)throw new Error('矩阵消元超出精确计算预算');
    return operate(op,a,b);
  }
  const pivots:number[]=[];
  // Only the original columns can be pivots, even when computing [A|I].
  for(let j=0;j<width&&pivots.length<rows.length;j++){
    const i=pivots.length;
    let pivot=i;
    while(pivot<rows.length&&isZero(rows[pivot][j]))pivot++;
    if(pivot===rows.length)continue;
    [rows[i],rows[pivot]]=[rows[pivot],rows[i]];
    if(det){
      const value=arithmetic('*',det.value,rows[i][j]);
      det.value=pivot===i?value:arithmetic('-',zero,value);
    }
    pivots.push(j);
    const row=rows[i];
    if(rankOnly&&i===rows.length-1)break;
    const columns:number[]=[];
    for(let k=j+1;k<row.length;k++)if(!isZero(row[k]))columns.push(k);
    if(columns.length){
      const factor=arithmetic('/',one,row[j]);
      for(const k of columns)row[k]=arithmetic('*',row[k],factor);
    }
    row[j]=one;
    for(let r=rankOnly?i+1:0;r<rows.length;r++){
      const multiplier=rows[r][j];
      if(r===i||isZero(multiplier))continue;
      rows[r][j]=zero;
      for(const k of columns){
        rows[r][k]=arithmetic('-',rows[r][k],arithmetic('*',multiplier,row[k]));
      }
    }
  }
  return pivots;
}

export function kernel(rows:Scalar[][],pivots:number[],width:number,operate:Arithmetic=binary):AlgebraValue{
  const dimension=width-pivots.length;
  if(dimension)checkShape(dimension,width);
  // Set one free coordinate to 1 at a time. The free-coordinate block
  // of the basis is the identity, including for a zero matrix.
  const vectors:Scalar[][]=[];
  for(let j=0;j<width;j++){
    if(pivots.includes(j))continue;
    const v=Array<Scalar>(width).fill(zero);
    v[j]=one;
    pivots.forEach((column,i)=>v[column]=operate('-',zero,rows[i][j]));
    vectors.push(v);
  }
  const basis=encode(vectors,operate===largeBinary);
  const display=dimension?'span{'+basis.map(v=>'('+v.map(x=>x.display).join(',')+')').join(',')+'}':'{0}';
  return {kind:'nullspace',dimension,basis,display};
}

export function matrixOperation(id:string,value:AlgebraValue):AlgebraValue{
  const selected=selectedMatrixOperation(id,value);
  if(selected)return selected;
  const extended=value.matrixMode==='extended',op=extended?largeBinary:binary;
  if(id==='Rank'||id==='Det'||id==='Determinant'){
    const info=integerProfile(value);
    if(info)return id==='Rank'?{kind:'integer',display:String(info.rank)}:encodeScalar([[info.det,1n],zero[1]],extended);
  }
  const rows=readMatrix(value),width=rows[0].length;
  switch(id){
    case 'Det':
    case 'Determinant': {
      if(rows.length!==width)throw new Error('行列式需要方阵');
      const det={value:one};
      return encodeScalar(reduce(rows,width,true,op,det).length===width?det.value:zero,extended);
    }
    case 'Transpose': return matrix(rows[0].map((_,j)=>rows.map(row=>row[j])),extended);
    case 'Rank': return {kind:'integer',display:String(reduce(rows,width,true,op).length)};
    case 'Kernel': return kernel(rows,reduce(rows,width,false,op),width,op);
    case 'Inverse': {
      if(rows.length!==width)throw new Error('逆矩阵需要方阵');
      rows.forEach((row,i)=>{
        for(let j=0;j<width;j++)row.push(i===j?one:zero);
      });
      if(reduce(rows,width,false,op).length!==width)throw new Error('矩阵奇异, 不可逆');
      return matrix(rows.map(row=>row.slice(width)),extended);
    }
    default: throw new Error('不支持此矩阵操作');
  }
}
