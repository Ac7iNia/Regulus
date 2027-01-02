import {mathLimits} from '@projective3d/contracts';
import {integerReduce} from './matrixInteger.ts';
import {quotientText} from './matrixQuotient.ts';
import {selectedMatrixOperation} from './worksheetKernel.ts';
import {integerInverse,integerProfile,squareReduction} from './matrixShortcuts.ts';
import {binary,largeBinary,encodeScalar,isZero,one,scalar,zero,type Scalar} from './scalar.ts';
import type {AlgebraValue} from './types.ts';

export type Arithmetic=(op:'+'|'-'|'*'|'/',a:Scalar,b:Scalar)=>Scalar;
// Keep the legacy 1 x 1024 vector contract. Larger blocks use the same
// per-axis limits as the geometry kernel, including intermediate results.
export const matrixAxis=mathLimits.matrixAxis;
export const compactEntries=1024;
export const matrixBudget=2000000;
export const denseCommands=['Conjugate','Subtract','DualTransform','Rref','Nullity','Inertia'];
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

type MatrixRows=Scalar[][]|Float64Array[];
type ScaledRows={rows:Float64Array[];denominator:number};
export function encode(input:MatrixRows|ScaledRows,extended=false){
  const rows=Array.isArray(input)?input:input.rows;
  const d=Array.isArray(input)?1:input.denominator;
  if(!Number.isSafeInteger(d)||d<1)throw new Error('矩阵分母需要正整数');
  // Numerators and denominators of dense inverses grow with the order.
  const m=rows.length,n=rows[0]?.length??0;
  let remaining=extended?mathLimits.matrixExtendedBytes:Math.min(mathLimits.matrixExtendedBytes,Math.max(65536,m*n*Math.min(m,n)*12));
  // Compact JSON pairs contain two quoted ASCII components per cell.
  let bytes=mathLimits.matrixExtendedBytes-2-2*m;
  function check(entry:AlgebraValue){
    bytes-=8+(entry.real as string).length+(entry.imaginary as string).length;
    if(bytes<0)throw new Error('矩阵结果超出序列化上限');
    remaining-=entry.display.length;
    if(remaining<0)throw new Error('矩阵结果超出显示长度上限');
    return entry;
  }
  return rows.map(row=>{
    if(!(row instanceof Float64Array))return row.map(x=>check(encodeScalar(x,extended)));
    // Bounded dot products are exact integers, below either scalar bit
    // budget. Encode them directly, charging the same bytes and display.
    const cells=new Array<AlgebraValue>(row.length);
    for(let j=0;j<row.length;j++){
      const x=row[j];
      if(!Number.isSafeInteger(x))throw new Error('矩阵元素需要精确整数');
      const real=d===1?String(x):quotientText(x,d);
      const entry:AlgebraValue={kind:'scalar',display:real,real,imaginary:'0'};
      if(extended)entry.matrixMode='extended';
      cells[j]=check(entry);
    }
    return cells;
  });
}
export function matrix(rows:MatrixRows|ScaledRows,extended=false):AlgebraValue{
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

// Inertia is invariant under real congruence. For an off-diagonal
// nonzero a_ij with both diagonals zero, e_i + e_j has norm 2 a_ij.
function inertia(a:Scalar[][],extended:boolean){
  const n=a.length;
  if(n!==a[0].length)throw new Error('惯性指数需要方阵');
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const [[x,d],[im]]=a[i][j],[[y,e]]=a[j][i];
    if(im||x!==y||d!==e)throw new Error('惯性指数需要实对称矩阵');
  }
  let budget=workLimit(n),positive=0,negative=0;
  function step(op:'+'|'-'|'*'|'/',x:Scalar,y:Scalar){
    if((budget-=Math.max(cost(x),cost(y)))<0)throw new Error('矩阵消元超出精确计算预算');
    return largeBinary(op,x,y);
  }
  for(let k=0;k<n;k++){
    let i=k;
    while(i<n&&isZero(a[i][i]))i++;
    if(i===n){
      i=k;
      while(i<n&&!a[i].some((x,j)=>j>=k&&!isZero(x)))i++;
      if(i===n)break;
      const j=a[i].findIndex((x,j)=>j>=k&&!isZero(x));
      for(let t=k;t<n;t++)a[i][t]=step('+',a[i][t],a[j][t]);
      for(let t=k;t<n;t++)a[t][i]=step('+',a[t][i],a[t][j]);
    }
    if(i!==k){
      [a[k],a[i]]=[a[i],a[k]];
      for(const r of a)[r[k],r[i]]=[r[i],r[k]];
    }
    if(a[k][k][0][0]>0n)positive++;
    else negative++;
    for(let r=k+1;r<n;r++){
      if(isZero(a[r][k]))continue;
      const ratio=step('/',a[r][k],a[k][k]);
      for(let j=r;j<n;j++)if(!isZero(a[k][j]))
        a[j][r]=a[r][j]=step('-',a[r][j],step('*',ratio,a[k][j]));
    }
  }
  return matrix([[positive,negative,n-positive-negative].map((x):Scalar=>[[BigInt(x),1n],zero[1]])],extended);
}

export function matrixOperation(id:string,value:AlgebraValue,right?:AlgebraValue):AlgebraValue{
  const selected=selectedMatrixOperation(id,value,right);
  if(selected)return selected;
  const extended=value.matrixMode==='extended'||right?.matrixMode==='extended',op=extended?largeBinary:binary;
  if(id==='Rank'||id==='Det'||id==='Determinant'){
    const info=integerProfile(value);
    if(info)return id==='Rank'?{kind:'integer',display:String(info.rank)}:encodeScalar([[info.det,1n],zero[1]],extended);
  }
  if(id==='Inverse'){
    const inverse=integerInverse(value,extended);
    if(inverse)return Array.isArray(inverse)?matrix(inverse,extended):inverse;
  }
  const rows=readMatrix(value),width=rows[0].length;
  switch(id){
    case 'Inertia': return inertia(rows,extended);
    case 'Conjugate': return matrix(rows.map(r=>r.map(([x,[n,d]]):Scalar=>[x,[-n,d]])),extended);
    case 'Subtract': {
      if(!right)throw new Error('矩阵差需要两个矩阵');
      const b=readMatrix(right);
      if(rows.length!==b.length||width!==b[0].length)throw new Error('矩阵相减需要相同形状');
      return matrix(rows.map((r,i)=>r.map((x,j)=>op('-',x,b[i][j]))),extended);
    }
    case 'Rref': {
      reduce(rows,width,false,op);
      return matrix(rows,extended);
    }
    case 'Nullity': return {kind:'integer',display:String(width-reduce(rows,width,true,op).length)};
    case 'DualTransform': return matrixOperation('Transpose',matrixOperation('Inverse',value));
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
