import {mathLimits,matrixCellCount} from '@projective3d/contracts';
import {binary,isZero,one,scalar,scalarValue,zero,type Scalar} from './scalar.ts';
import {readMatrix,type Arithmetic} from './matrices.ts';
import {sparseArithmetic} from './sparseArithmetic.ts';
import type {AlgebraValue as Value} from './types.ts';

type Entry=[number,number,Scalar];
type Row=Map<number,Scalar>;
type Sheet={rows:number;columns:number;items:[number,number,Value][]};
const count=mathLimits.matrixSparseEntriesLimit;
const range=(n:number)=>Array.from({length:n},(_,i)=>i);
function shape(m:number,n:number,items:readonly (readonly [number,number,unknown])[]){
  if(n<0||!Array.isArray(items)||items.length>count)throw new Error('稀疏矩阵尺寸或非零元数量超限');
  matrixCellCount(m,n,items.map(([i,j])=>{
    if(!Number.isInteger(i)||!Number.isInteger(j)||i<0||i>=m||j<0||j>=n)throw new Error('稀疏矩阵行列号越界');
    return i*n+j;
  }));
}
export function sparseValue(m:number,n:number,entries:Entry[]):Value{
  shape(m,n,entries);
  let left=mathLimits.requestBytes;
  const items:Sheet['items']=entries.filter(t=>!isZero(t[2])).sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(([i,j,z])=>{
    const v=scalarValue(z);
    if((left-=v.display.length+20)<0)throw new Error('稀疏矩阵结果超出编码预算');
    return [i,j,v];
  });
  return {kind:'matrix',sparse:{rows:m,columns:n,items},
    display:'SparseMatrix('+[m,n,...items.map(([i,j,z])=>'('+(i+1)+','+(j+1)+','+z.display+')')].join(',')+')'};
}
export function sparseLiteral(args:string[],split:(raw:string)=>{args:string[];end:number},cell:(s:string)=>Scalar){
  const m=Number(args[0]),n=args.length===1?m:Number(args[1]);
  if(n<1||!args.length||args.slice(0,2).some(s=>!/^\d+$/.test(s))||args.length>count+2)throw new Error('稀疏矩阵行列数或元素数无效');
  shape(m,n,[]);
  if(args.length===1)return sparseValue(m,m,range(m).map(i=>[i,i,one]));
  return sparseValue(m,n,args.slice(2).map(s=>{
    const {args:t,end}=split(s);
    if(s[0]!=='('||end!==s.length||t.length!==3||t.slice(0,2).some(x=>!/^\d+$/.test(x)))
      throw new Error('稀疏矩阵需要 (行号,列号,精确值)');
    return [Number(t[0])-1,Number(t[1])-1,cell(t[2])];
  }));
}
function readRows<T>(v:Value,create:()=>T,put:(row:T,j:number,x:Scalar)=>void){
  if(v.kind!=='matrix')throw new Error('需要同一数域上的矩阵');
  if(!v.sparse){
    const a=readMatrix(v);
    const rows=a.map(row=>{
      const out=create();
      row.forEach((x,j)=>{if(!isZero(x))put(out,j,x);});
      return out;
    });
    return {m:a.length,n:a[0].length,rows};
  }
  const {rows:m,columns:n,items}=v.sparse as Sheet;
  shape(m,n,items);
  const rows=Array.from({length:m},create);
  for(const [i,j,z] of items){
    const value=scalar(z);
    if(!isZero(value))put(rows[i],j,value);
  }
  return {m,n,rows};
}
const read=(v:Value)=>readRows(v,()=>new Map<number,Scalar>(),(r,j,x)=>r.set(j,x));
// Factors are only traversed, never updated. Keep the same insertion order.
const factors=(v:Value)=>readRows(v,():[number,Scalar][]=>[],(r,j,x)=>r.push([j,x]));
const encode=(rows:Row[],n:number)=>sparseValue(rows.length,n,rows.flatMap((r,i)=>Array.from(r,([j,z]):Entry=>[i,j,z])));

// Independent, fully populated 1x1 and 2x2 diagonal blocks in row order.
// Validate all cells before spending any arithmetic budget, as read() does.
export function diagonalBlocks(a:Value,determinant:boolean,op:Arithmetic):Value|undefined{
  if(a.kind!=='matrix'||!a.sparse)return;
  const {rows:m,columns:n,items}=a.sparse as Sheet;
  if(m!==n||!Number.isInteger(n)||n<1||n>mathLimits.matrixSparseAxisLimit||
     !Array.isArray(items)||items.length<n||items.length>2*n)return;
  let k=0;
  for(let i=0;i<n;i++){
    if(items[k]?.[0]!==i||items[k][1]!==i)return;
    k++;
    if(items[k]?.[0]!==i)continue;
    if(items[k][1]!==i+1||items[k+1]?.[0]!==i+1||items[k+1][1]!==i||
       items[k+2]?.[0]!==i+1||items[k+2][1]!==i+1)return;
    k+=3;
    i++;
  }
  if(k!==items.length)return;
  shape(m,n,items);
  const cells=items.map(item=>scalar(item[2]));
  if(cells.some(isZero))return;
  let rank=0,det=one;
  function pivot(i:number,lead:Scalar){
    // After a singular block, each later pivot swaps with an empty row.
    if(determinant)det=op('*',det,i===rank?lead:op('-',zero,lead));
    rank++;
  }
  for(let j=0;j<cells.length;){
    const i=items[j][0],x=cells[j++];
    pivot(i,x);
    if(items[j]?.[0]!==i)continue;
    const y=cells[j++],u=cells[j++],v=cells[j++];
    const scaled=x[0][0]===x[0][1]&&!x[1][0]?y:op('/',y,x);
    const next=op('-',v,op('*',u,scaled));
    if(!isZero(next))pivot(i+1,next);
  }
  return determinant?scalarValue(rank===n?det:zero):{kind:'integer',display:String(rank)};
}

// Reuse one bounded accumulator across rows. A touched column keeps the
// zero sentinel on cancellation so re-entry changes fill but cannot emit twice.
export function sparseProduct(a:Value,b:Value,work:number):Value{
  const {m,n,rows}=factors(a),rhs=factors(b);
  if(rhs.m!==n)throw new Error('矩阵乘法内维不同');
  let fill=rows.reduce((s,r)=>s+r.length,0);
  // The product has already passed the ordinary scalar bound. Charge every
  // addition, including zero + product, before reusing that checked value.
  const op=sparseArithmetic(work,(token,u,v)=>token==='+'&&u===zero?v:binary(token,u,v));
  const sums=new Array<Scalar|undefined>(rhs.n),touched:number[]=[],result:Entry[]=[];
  for(let i=0;i<m;i++){
    for(const left of rows[i])for(const right of rhs.rows[left[0]]){
      const j=right[0],prior=sums[j],next=op('+',prior??zero,op('*',left[1],right[1]));
      if(!prior)touched.push(j);
      if(isZero(next)){
        if(prior&&prior!==zero)fill--;
        sums[j]=zero;
      }else{
        if((!prior||prior===zero)&&++fill>2*count)throw new Error('稀疏矩阵消元填充超限');
        sums[j]=next;
      }
    }
    for(const j of touched){
      const x=sums[j]!;
      if(x!==zero)result.push([i,j,x]);
      sums[j]=undefined;
    }
    touched.length=0;
  }
  return sparseValue(m,rhs.n,result);
}

// Pivot only in A. An augmented right block carries all RHS columns through
// the same row operations. Track fill separately from arithmetic work.
export function sparseOperation(id:string,a:Value,b?:Value):Value{
  if(id==='Multiply'&&b)return sparseProduct(a,b,mathLimits.matrixExtendedWorkLimit);
  const op=sparseArithmetic(mathLimits.matrixExtendedWorkLimit,binary);
  const determinant=id==='Det'||id==='Determinant';
  if(!b&&(determinant||id==='Rank')){
    const result=diagonalBlocks(a,determinant,op);
    if(result)return result;
  }
  const {m,n,rows}=read(a),rhs=b&&read(b);
  let fill=rows.reduce((s,r)=>s+r.size,0);
  let supports:Set<Row>[]|undefined;
  function put(row:Row,j:number,x:Scalar){
    if(isZero(x)){if(row.delete(j)){fill--;supports?.[j]?.delete(row);}return;}
    if(!row.has(j)&&++fill>2*count)throw new Error('稀疏矩阵消元填充超限');
    row.set(j,x);
    supports?.[j]?.add(row);
  }
  if(!n&&id==='Transpose')throw new Error('转置结果没有行');
  if(id==='Transpose')return sparseValue(n,m,rows.flatMap((r,i)=>Array.from(r,([j,z]):Entry=>[j,i,z])));
  if(id==='Add'&&rhs){
    if(rhs.m!==m||rhs.n!==n)throw new Error('矩阵形状不同');
    rhs.rows.forEach((r,i)=>r.forEach((x,j)=>put(rows[i],j,op('+',rows[i].get(j)??zero,x))));
    return encode(rows,n);
  }
  const invert=id==='Inverse',solve=id==='Solve';
  if((invert||determinant)&&m!==n)throw new Error('需要方阵');
  if(solve&&rhs?.m!==m)throw new Error('方程组行数不一致');
  const original=id==='Image'?rows.map(r=>new Map(r)):undefined;
  if(solve||invert)rows.forEach((r,i)=>{
    if(invert)put(r,n+i,one);
    else rhs!.rows[i].forEach((v,j)=>put(r,n+j,v));
  });
  const pivots:number[]=[];
  let det=one;
  // Index the actual row objects. Pivoting only exchanges positions,
  // so a fill or cancellation changes exactly one column's membership.
  const position=new Map(rows.map((row,i)=>[row,i]));
  supports=range(n).map(()=>new Set<Row>());
  for(const row of rows)for(const j of row.keys())supports[j]?.add(row);
  const echelon=determinant||id==='Rank'||id==='Image';
  for(let j=0;j<n&&pivots.length<m;j++){
    const i=pivots.length;
    let k=-1;
    for(const row of supports[j]){
      const r=position.get(row)!;
      if(r>=i&&(k<0||row.size<rows[k].size))k=r;
    }
    if(k<0)continue;
    [rows[i],rows[k]]=[rows[k],rows[i]];
    position.set(rows[i],i);position.set(rows[k],k);
    const pivot=rows[i],lead=pivot.get(j)!;
    if(determinant)det=op('*',det,i===k?lead:op('-',zero,lead));
    pivot.set(j,one);
    if(lead[0][0]!==lead[0][1]||lead[1][0])for(const [c,x] of pivot)if(c!==j)pivot.set(c,op('/',x,lead));
    for(const row of supports[j]){
      if(row===pivot||echelon&&position.get(row)!<i)continue;
      const v=row.get(j)!;
      put(row,j,zero);
      for(const [c,x] of pivot)if(c!==j)put(row,c,op('-',row.get(c)??zero,op('*',v,x)));
    }
    pivots.push(j);
  }
  const rank=pivots.length;
  if(determinant)return scalarValue(rank===n?det:zero);
  if(id==='Rank')return {kind:'integer',display:String(rank)};
  function space(kind:string,d:number,entries:Entry[]):Value{
    const vectors=d?sparseValue(d,kind==='image'?m:n,entries):undefined;
    return {kind,dimension:d,vectors,display:vectors?'span('+vectors.display+')':'{0}'};
  }
  if(original)return space('image',rank,pivots.flatMap((j,k)=>original.flatMap((r,i):Entry[]=>r.has(j)?[[k,i,r.get(j)!]]:[])));
  if(invert&&rank<n)throw new Error('矩阵奇异, 不可逆');
  if(solve&&rows.slice(rank).some(r=>r.size))return {kind:'linearSolution',status:'inconsistent',display:'无解'};
  const nullspace=()=>{
    const used=new Set(pivots);
    const free=range(n).filter(j=>!used.has(j));
    const items:Entry[]=free.map((j,k)=>[k,j,one]);
    const index=new Map(free.map((j,k)=>[j,k]));
    pivots.forEach((p,i)=>rows[i].forEach((x,j)=>{
      if(index.has(j))items.push([index.get(j)!,p,op('-',zero,x)]);
    }));
    return space('nullspace',free.length,items);
  };
  if(id==='Kernel')return nullspace();
  if(!solve&&!invert)throw new Error('不支持的稀疏矩阵运算');
  const entries:Entry[]=[];
  for(let i=0;i<rank;i++)for(const [j,x] of rows[i])if(j>=n)entries.push([pivots[i],j-n,x]);
  const particular=sparseValue(n,invert?n:rhs!.n,entries);
  if(rank===n)return particular;
  const basis=nullspace();
  return {kind:'linearSolution',status:'affine',particular,nullspace:basis,display:'特解 '+particular.display+', 各列可加 '+basis.display};
}
