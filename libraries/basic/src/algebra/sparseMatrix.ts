import {mathLimits,matrixCellCount} from '@projective3d/contracts';
import {binary,isZero,one,scalar,scalarValue,zero,type Scalar} from './scalar.ts';
import {cost,readMatrix} from './matrices.ts';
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
  const items:Sheet['items']=entries.filter(t=>!isZero(t[2])).sort(([i,j],[r,c])=>i-r||j-c).map(([i,j,z])=>{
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
function read(v:Value){
  if(v.kind!=='matrix')throw new Error('需要同一数域上的矩阵');
  if(!v.sparse){
    const a=readMatrix(v);
    return {m:a.length,n:a[0].length,rows:a.map(row=>new Map(row.flatMap((x,j)=>isZero(x)?[]:[[j,x] as const])))};
  }
  const {rows:m,columns:n,items}=v.sparse as Sheet;
  shape(m,n,items);
  const rows=range(m).map(()=>new Map<number,Scalar>());
  for(const [i,j,z] of items){
    const value=scalar(z);
    if(!isZero(value))rows[i].set(j,value);
  }
  return {m,n,rows};
}
const encode=(rows:Row[],n:number)=>sparseValue(rows.length,n,rows.flatMap((r,i)=>Array.from(r,([j,z]):Entry=>[i,j,z])));

// Pivot only in A. An augmented right block carries all RHS columns through
// the same row operations. Track fill separately from arithmetic work.
export function sparseOperation(id:string,a:Value,b?:Value):Value{
  const {m,n,rows}=read(a),rhs=b&&read(b);
  let work:number=mathLimits.matrixExtendedWorkLimit,fill=rows.reduce((s,r)=>s+r.size,0);
  const op=(token:'+'|'-'|'*'|'/',u:Scalar,v:Scalar)=>{
    if((work-=Math.max(cost(u),cost(v)))<0)throw new Error('稀疏矩阵计算预算耗尽');
    return binary(token,u,v);
  };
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
  if(id==='Multiply'&&rhs){
    if(rhs.m!==n)throw new Error('矩阵乘法内维不同');
    return encode(rows.map(r=>{
      const out:Row=new Map();
      for(const [k,u] of r)for(const [j,v] of rhs.rows[k])put(out,j,op('+',out.get(j)??zero,op('*',u,v)));
      return out;
    }),rhs.n);
  }
  const invert=id==='Inverse',determinant=id==='Det'||id==='Determinant',solve=id==='Solve';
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
  const particular=sparseValue(n,invert?n:rhs!.n,pivots.flatMap((p,i)=>Array.from(rows[i]).flatMap(([j,x]):Entry[]=>j<n?[]:[[p,j-n,x]])));
  if(rank===n)return particular;
  const basis=nullspace();
  return {kind:'linearSolution',status:'affine',particular,nullspace:basis,display:'特解 '+particular.display+', 各列可加 '+basis.display};
}
