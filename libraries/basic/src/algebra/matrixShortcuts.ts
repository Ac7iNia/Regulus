import {mathLimits,matrixInteger} from '@projective3d/contracts';
import type {AlgebraValue} from './types.ts';
import {fraction,MatrixSnapshot,scalarStorage} from '@projective3d/library';
import {one,zero,type Scalar} from './scalar.ts';
import {inverseText,inverseValue} from './matrixQuotient.ts';

// The arrays hold exact integers. A product is at most 2^46 and the
// absolute sum of 64 products at most 2^52. Recheck the bound after
// every row step. An unsuccessful attempt never changes the input.
const bound=2**23;
function small(rows:Scalar[][],n:number,terms=n){
  // A 256-term dot product needs one fewer bit per factor to stay <= 2^52.
  const limit=terms<=64?bound:2**22;
  const a:Float64Array[]=[];
  for(const row of rows){
    const r=new Float64Array(n);
    for(let j=0;j<n;j++){
      const [[x,d],im]=row[j];
      if(im[0]||d!==1n)return;
      r[j]=Number(x);
      if(Math.abs(r[j])>limit)return;
    }
    a.push(r);
  }
  return a;
}

// A long legacy vector can have more than 64 entries. Such a dot product
// has no 2^52 bound and goes through the arbitrary-precision kernel.
export function smallProduct(left:Scalar[][],right:Scalar[][]){
  const k=right.length,n=right[0].length;
  if(Math.max(k,n,left.length)>mathLimits.matrixDenseAxisLimit)return;
  const a=small(left,k),b=a&&small(right,n,k);
  if(!a||!b)return;
  return scalarRows(productRows(a,b));
}

// Input widths and heights are already validated. Compare the actual
// integer contents, including the diagonal, before mirroring any product.
function transposePair(a:Float64Array[],b:Float64Array[]){
  if(a.length!==b[0].length)return false;
  for(let i=0;i<a.length;i++){
    const row=a[i];
    for(let j=0;j<b.length;j++)if(row[j]!==b[j][i])return false;
  }
  return true;
}

function productRows(a:Float64Array[],b:Float64Array[]){
  const symmetric=transposePair(a,b);
  if(a.length===b.length){
    const norm=tensorNorm(a);
    if(norm){
      if(symmetric)return a.map((_,i)=>{
        const row=new Float64Array(a.length);
        row[i]=Number(norm);
        return row;
      });
      const transformed=tensorProduct(a,b,false);
      if(transformed)return transformed;
    }
  }
  return pairedProduct(a,b,symmetric);
}

function addPair(u:Float64Array,v:Float64Array|undefined,row:Float64Array,x:number,y:number,start:number){
  if(x&&y&&v){
    for(let j=start;j<row.length;j++){
      const z=row[j];
      u[j]+=x*z;
      v[j]+=y*z;
    }
  }else if(x||y){
    const sums=x?u:v,f=x||y;
    if(sums)for(let j=start;j<row.length;j++)sums[j]+=f*row[j];
  }
}

// Each source row contributes to two adjacent output rows. For a verified
// Gram product, earlier row pairs already contain the mirrored entries.
function pairedProduct(a:Float64Array[],b:Float64Array[],symmetric:boolean){
  const n=b[0].length,result=a.map(()=>new Float64Array(n));
  for(let r=0;r<a.length;r+=2){
    const start=symmetric?r:0,first=a[r],second=a[r+1],u=result[r],v=result[r+1];
    for(let i=0;i<b.length;i++){
      addPair(u,v,b[i],first[i],second?.[i]??0,start);
    }
    for(let j=0;j<start;j++){
      u[j]=result[j][r];
      if(v)v[j]=result[j][r+1];
    }
  }
  return result;
}

// For A^T B, accumulate a whole solution column at once using the
// contiguous rows of square A. This keeps the longer loop contiguous
// even for a single RHS, without materializing either transpose.
function transposeProduct(a:Float64Array[],b:Float64Array[]){
  const n=b[0].length,width=a[0].length;
  const result=a.map(()=>new Float64Array(n)),column=new Float64Array(width);
  for(let r=0;r<n;r++){
    column.fill(0);
    for(let i=0;i<b.length;i++){
      const x=b[i][r];
      if(!x)continue;
      const row=a[i];
      for(let j=0;j<width;j++)column[j]+=x*row[j];
    }
    for(let j=0;j<width;j++)result[j][r]=column[j];
  }
  return result;
}

function dividedInteger(x:number,d:bigint):Scalar{
  if(!x)return zero;
  return [d===1n||Math.abs(x)===1?[BigInt(x),d]:fraction(BigInt(x),d),zero[1]];
}
function scalarRows(rows:Float64Array[],denominator=1n){
  return rows.map(sums=>Array.from(sums,x=>dividedInteger(x,denominator)));
}

// One content-checked snapshot, shared by rank, determinant and solves.
// No Scalar, pivot array or result owned by a caller is kept in this cache.
type Triangular={lu:Float64Array[];order:number[];pivots:number[];product:bigint};
const last=new MatrixSnapshot<Float64Array[],Triangular>(sameSquare);
const squareStorage=(n:number)=>256+n*(192+8*n);
function sameSquare(source:Float64Array[],previous:Float64Array[]){
  const n=source.length;
  if(n!==previous.length)return false;
  for(let i=0;i<n;i++){
    const row=source[i],old=previous[i];
    for(let j=0;j<n;j++)if(row[j]!==old[j])return false;
  }
  return true;
}
function triangular(source:Float64Array[]){
  const n=source.length;
  const known=last.get(source);
  if(known)return known;
  const lu=source.map(r=>r.slice()),order=source.map((_,i)=>i),pivots:number[]=[];
  let product=1n;
  for(let j=0;j<n;j++){
    const i=pivots.length;
    let p=i;
    while(p<n&&!lu[p][j])p++;
    if(p===n)continue;
    // Preserve first-pivot fallback for the compact kernel. Search for
    // cheaper pivots only at the shared factorization threshold.
    for(let k=p+1;n>=32&&k<n;k++){
      const x=Math.abs(lu[k][j]);
      if(!x||x>Math.abs(lu[p][j]))continue;
      if(x<Math.abs(lu[p][j]))p=k;
      let t=j+1;
      while(t<n&&!lu[k][t])t++;
      if(t===n){p=k;if(x===1)break;}
    }
    if(p!==i){[lu[i],lu[p]]=[lu[p],lu[i]];[order[i],order[p]]=[order[p],order[i]];product=-product;}
    const row=lu[i],pivot=row[j];
    product*=BigInt(pivot);
    pivots.push(j);
    for(let k=i+1;k<n;k++){
      const below=lu[k];
      if(!below[j])continue;
      if(below[j]%pivot)return;
      const factor=below[j]/pivot;
      below[j]=factor;
      for(let t=j+1;t<n;t++){
        below[t]-=factor*row[t];
        if(Math.abs(below[t])>bound)return;
      }
    }
  }
  const result={lu,order,pivots,product:pivots.length===n?product:0n};
  if(n>=32)last.save(source,result,2*squareStorage(n)+32*n+scalarStorage(product));
  return result;
}

// The worksheet already stores canonical real and imaginary strings.
// Read them directly into the exact integer buffer, without serializing
// a second dense matrix through rational pairs on every scalar query.
function readIntegerRow(row:unknown,v:Float64Array,limit:number){
  if(!Array.isArray(row)||row.length!==v.length)return false;
  for(let j=0;j<v.length;j++){
    const z=row[j];
    if(z?.kind!=='scalar'||z.imaginary!=='0'||typeof z.real!=='string')return false;
    const s=z.real;
    const x=s==='0'?0:s==='1'?1:s==='-1'?-1:matrixInteger(s);
    if(!(Math.abs(x)<=limit))return false;
    v[j]=x;
  }
  return true;
}
function readIntegers(value:AlgebraValue,height:number,width:number,limit:number){
  const rows=value.entries;
  if(value.kind!=='matrix'||value.formal||value.owner||value.sparse||
     !Array.isArray(rows)||rows.length!==height)return;
  const source=new Array<Float64Array>(height),storage=new Float64Array(height*width);
  for(let i=0;i<height;i++){
    const v=storage.subarray(i*width,(i+1)*width);
    if(!readIntegerRow(rows[i],v,limit))return;
    source[i]=v;
  }
  return source;
}

// If every quadrant is a rational multiple of the leading one, removing
// a 2 x 2 scaled orthogonal tensor factor preserves equal orthogonal rows.
// Check every coefficient by cross multiplication (at most 2^46), and
// accept only an exactly representable positive row norm.
function tensorNorm(a:Float64Array[]){
  return (gram.get(a)??tensorProof(a))?.tensor;
}
function tensorProof(a:Float64Array[]){
  const n=a.length,x=a[0][0];
  if(!x||n<32||(n&(n-1)))return;
  for(let h=n>>1;h;h>>=1){
    const y=a[0][h],u=a[h][0],v=a[h][h];
    if(x*u+y*v||x*x+y*y!==u*u+v*v)return;
    for(let i=0;i<h;i++){
      const r=a[i],s=a[i+h];
      for(let j=0;j<h;j++){
        const z=r[j];
        if(r[j+h]*x!==z*y||s[j]*x!==z*u||s[j+h]*x!==z*v)return;
      }
    }
  }
  let d=0;
  for(let j=0;j<n;j++)d+=a[0][j]**2;
  if(Number.isSafeInteger(d)){
    const tensor=BigInt(d),proof={rows:Array<bigint>(n).fill(tensor),tensor};
    gram.save(a,proof,squareStorage(n)+n*128);
    return proof;
  }
}

// Apply A or its transpose one tensor factor at a time to the private RHS.
// Only signs and zeros are used in the butterflies, so the same n-term
// bound applies. General rotations keep the ordinary exact dot product.
function tensorProduct(a:Float64Array[],b:Float64Array[],transpose:boolean){
  const n=a.length,x=a[0][0];
  for(let h=n>>1;h;h>>=1){
    for(const y of [a[0][h],a[h][0],a[h][h]])
      if(y&&Math.abs(y)!==Math.abs(x))return;
  }
  for(let h=n>>1;h;h>>=1){
    const y=(transpose?a[h][0]:a[0][h])/x,u=(transpose?a[0][h]:a[h][0])/x,v=a[h][h]/x;
    for(let i=0;i<n;i+=2*h)for(let k=i;k<i+h;k++){
      const top=b[k],bottom=b[k+h];
      for(let j=0;j<top.length;j++){
        const r=top[j],s=bottom[j];
        top[j]=r+y*s;
        bottom[j]=u*r+v*s;
      }
    }
  }
  // The ordinary dot product starts at +0. Negative signs in a butterfly
  // can instead produce -0 even before the final scale is applied.
  if(!transpose||x!==1)for(const row of b)for(let j=0;j<row.length;j++){
    const scaled=x*row[j];
    row[j]=!transpose&&scaled===0?0:scaled;
  }
  return b;
}

export function integerProfile(value:AlgebraValue){
  if(!Array.isArray(value.entries))return;
  const n=value.entries.length;
  if(n<32||n>mathLimits.matrixDenseAxisLimit)return;
  const source=readIntegers(value,n,n,bound);
  if(!source)return;
  const norm=tensorNorm(source);
  if(norm)return {rank:n,det:norm**BigInt(n/2)};
  const f=triangular(source);
  if(f)return {rank:f.pivots.length,det:f.product};
}

// Only bounded, square, real integral inputs. Every running dot product
// is an exact integer of magnitude at most 2^52, including cancellation.
type Gram={rows:bigint[];tensor?:bigint;inverse?:ReturnType<typeof inverseText>};
const gram=new MatrixSnapshot<Float64Array[],Gram>(sameSquare);
function gramDiagonal(a:Float64Array[],tested=false):Gram|undefined{
  const n=a.length,d:bigint[]=[];
  const known=gram.get(a)??(tested?undefined:tensorProof(a));
  if(known)return known;
  for(let i=0;i<n;i++){
    const r=a[i];
    for(let j=0;j<=i;j++){
      const s=a[j];
      let dot=0;
      for(let k=0;k<n;k++)dot+=r[k]*s[k];
      if(i===j){if(!dot)return;d.push(BigInt(dot));}
      else if(dot)return;
    }
  }
  const proof={rows:d};
  if(n>=32)gram.save(a,proof,d.reduce((s,x)=>s+scalarStorage(x)+8,squareStorage(n)));
  return proof;
}

// Inverse(A) has an implicit identity RHS. For certified orthogonal rows
// emit A^T D^-1 without allocating rational copies of both A and I.
export function integerInverse(value:AlgebraValue,extended:boolean){
  if(!Array.isArray(value.entries))return;
  const n=value.entries.length;
  if(n<32||n>mathLimits.matrixDenseAxisLimit)return;
  const a=readIntegers(value,n,n,n<=64?bound:bound/2);
  if(!a)return;
  const info=gramDiagonal(a),d=info?.rows;
  if(info?.inverse)return inverseValue(info.inverse,n,extended);
  if(d&&d.every(x=>x===d[0])){
    const inverse=inverseText(a,d[0]);
    gram.save(a,{rows:d,tensor:info?.tensor,inverse},squareStorage(n)+n*128+inverse.bytes);
    return inverseValue(inverse,n,extended);
  }
  if(d)return a.map((_,i)=>a.map((row,j)=>dividedInteger(row[i],d[j])));
  // Use the same integral triangular solve as [A|I], still falling back
  // to the general reduction on divisibility or coefficient overflow.
  const identity=a.map((_,i)=>{
    const row=Array<bigint>(n).fill(0n);
    row[i]=1n;
    return row;
  });
  const symmetric=a.every((row,i)=>{
    for(let j=0;j<i;j++)if(row[j]!==a[j][i])return false;
    return true;
  });
  return solveIntegers(a,identity,d,symmetric);
}

// Read worksheet operands before building rational pairs or [A|B].
// The native field and sparse paths retain their own arithmetic.
export function integerPair(op:'Solve'|'Multiply',left:AlgebraValue,right:AlgebraValue,buffered=false){
  if(!Array.isArray(left.entries)||!Array.isArray(right.entries))return;
  const h=left.entries.length,n=right.entries.length,m=right.entries[0]?.length;
  if(!Number.isInteger(m)||!m||h<1||n<32||Math.max(h,n,m)>mathLimits.matrixDenseAxisLimit||
     op==='Solve'&&h!==n)return;
  const limit=n<=64?bound:bound/2;
  const a=readIntegers(left,h,n,limit),b=a&&readIntegers(right,n,m,limit);
  if(!a||!b)return;
  if(op==='Multiply'){
    const product=productRows(a,b);
    return buffered?product:scalarRows(product);
  }
  // For a common squared norm D, A^-1 B = (A^T B)/D. The original
  // input bounds already certify every partial sum. No row scaling or
  // intermediate BigInt conversion is needed, even when B has many columns.
  const tensor=tensorNorm(a);
  const norm=tensor?undefined:gramDiagonal(a,true)?.rows;
  const common=tensor??(norm&&norm.every(x=>x===norm[0])?norm[0]:undefined);
  if(common){
    const rows=(tensor?tensorProduct(a,b,true):undefined)??transposeProduct(a,b);
    return buffered?{rows,denominator:Number(common)}:scalarRows(rows,common);
  }
  return solveIntegers(a,b.map(r=>Array.from(r,BigInt)),norm);
}

// Real rows only. If A A^T = D with nonzero diagonal D, then
// A^-1 = A^T D^-1. Check the entire augmented identity before using it.
function orthogonalInverse(rows:Scalar[][],a:Float64Array[]){
  const n=a.length;
  for(let i=0;i<n;i++){
    for(let j=0;j<n;j++){
      const [[x,y],im]=rows[i][n+j];
      if(im[0]||y!==1n||x!==(i===j?1n:0n))return;
    }
  }
  const d=gramDiagonal(a)?.rows;
  if(!d)return;
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    rows[i][j]=i===j?one:zero;
    rows[i][n+j]=dividedInteger(a[j][i],d[j]);
  }
  return a.map((_,j)=>j);
}

// Use only exactly divisible steps. Both factorizations operate on private
// buffers. A failed divisibility test leaves the original system intact.
function integralSolve(rows:Scalar[][],n:number,a:Float64Array[]){
  const m=rows[0].length-n;
  if(m<=0||m>mathLimits.matrixDenseAxisLimit)return;
  const rhs:bigint[][]=[];
  for(const row of rows){
    const r:bigint[]=[];
    for(let j=n;j<n+m;j++){
      const [[x,d],im]=row[j];
      if(im[0]||d!==1n||x>2147483647n||x< -2147483647n)return;
      r.push(x);
    }
    rhs.push(r);
  }
  const x=solveIntegers(a,rhs,gramDiagonal(a)?.rows);
  if(!x)return;
  for(let i=0;i<n;i++){
    rows[i].fill(zero,0,n);
    rows[i][i]=one;
    for(let j=0;j<m;j++)rows[i][n+j]=x[i][j];
  }
  return rows.map((_,j)=>j);
}

function solveIntegers(a:Float64Array[],rhs:bigint[][],norm:bigint[]|undefined,symmetricInverse=false):Scalar[][]|undefined{
  const n=a.length,m=rhs[0].length;
  const limit=1n<<4096n;
  let denominator=1n;
  function include(d:bigint){
    let x=denominator,y=d<0n?-d:d;
    while(y)[x,y]=[y,x%y];
    denominator*=d/x;
    if(denominator<0n)denominator=-denominator;
    return denominator<limit;
  }
  let out=rhs;
  if(norm){
    if(!norm.every(include))return;
    // A^-1 B = A^T (D^-1 B). Clear D once per RHS row. Re-check
    // the integer bound after scaling, before converting any value.
    const scaled=rhs.map((row,k)=>{
      const scale=denominator/norm[k];
      return row.map(x=>scale*x);
    });
    const max=BigInt(n<=64?bound:bound/2);
    if(scaled.every(r=>r.every(x=>x>=-max&&x<=max)))
      return scalarRows(transposeProduct(a,scaled.map(r=>Float64Array.from(r,Number))),denominator);
    out=rhs.map(()=>Array<bigint>(m).fill(0n));
    for(let k=0;k<n;k++){
      const v=scaled[k];
      for(let i=0;i<n;i++){
        const c=BigInt(a[k][i]);
        if(c)for(let j=0;j<m;j++)out[i][j]+=c*v[j];
      }
    }
  }else{
    const factors=triangular(a);
    if(!factors||factors.pivots.length!==n)return;
    const {lu,order}=factors;
    out=order.map(i=>rhs[i]);
    for(let i=0;i<n;i++){
      if(!include(BigInt(lu[i][i])))return;
      for(let k=0;k<i;k++){
        const c=BigInt(lu[i][k]);
        if(c)for(let j=0;j<m;j++)if(out[k][j])out[i][j]-=c*out[k][j];
      }
    }
    for(let i=n-1;i>=0;i--){
      const pivot=lu[i][i],f=denominator/BigInt(pivot);
      // Row swaps permute equations only. For a symmetric inverse, every
      // solved row k > i already contains the required prefix through i.
      const width=symmetricInverse?i+1:m;
      for(let j=0;j<width;j++)out[i][j]*=f;
      for(let k=i+1;k<n;k++){
        if(lu[i][k]%pivot)return;
        const c=BigInt(lu[i][k]/pivot);
        if(c)for(let j=0;j<width;j++)if(out[k][j])out[i][j]-=c*out[k][j];
      }
    }
    if(symmetricInverse)for(let i=1;i<n;i++)for(let j=0;j<i;j++)out[j][i]=out[i][j];
  }
  if(out.some(r=>r.some(x=>x>=limit||x<=-limit)))return;
  return out.map(r=>r.map((x):Scalar=>[fraction(x,denominator),zero[1]]));
}

// Z[i] -> F_65537 via i -> 256. A nonzero determinant in the image
// certifies full rank. A zero determinant says nothing about the input.
// Both products in each difference are bounded by 2^32.
function fullRank(rows:Scalar[][]){
  const n=rows.length,a:Float64Array[]=[],limit=1n<<64n;
  for(const row of rows){
    const r=new Float64Array(n);
    for(let j=0;j<n;j++){
      const [[x,u],[y,v]]=row[j];
      if(u!==1n||v!==1n||x<=-limit||x>=limit||y<=-limit||y>=limit)return false;
      r[j]=(Number(x%65537n)+256*Number(y%65537n))%65537;
    }
    a.push(r);
  }
  for(let j=0;j<n;j++){
    let p=j;
    while(p<n&&!a[p][j])p++;
    if(p===n)return false;
    if(p!==j)[a[p],a[j]]=[a[j],a[p]];
    const lead=a[j][j];
    for(let i=j+1;i<n;i++){
      const f=a[i][j];
      if(f)for(let k=j+1;k<n;k++)a[i][k]=(lead*a[i][k]-f*a[j][k])%65537;
    }
  }
  return true;
}

export function squareReduction(rows:Scalar[][],n:number,rankOnly:boolean,det?:{value:Scalar}){
  if(!n||rows.length!==n||n>mathLimits.matrixDenseAxisLimit)return;
  const width=rows[0].length;
  if(!rankOnly&&width>n){
    const a=small(rows,n);
    if(!a)return;
    return (width===2*n?orthogonalInverse(rows,a):undefined)??(n>=8?integralSolve(rows,n,a):undefined);
  }
  if(width!==n)return;
  if(rankOnly){
    const a=small(rows,n),f=a&&triangular(a);
    if(f){
      if(det)det.value=[[f.product,1n],zero[1]];
      return f.pivots.slice();
    }
  }
  if(det||!fullRank(rows))return;
  if(!rankOnly)rows.forEach((row,i)=>{row.fill(zero);row[i]=one;});
  return rows.map((_,i)=>i);
}
