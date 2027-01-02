import {mathLimits} from '@projective3d/contracts';
import {fraction,matrixSlotBytes,MatrixSnapshot,scalarStorage,type Rational} from '@projective3d/library';
import {one,zero,type Scalar} from './scalar.ts';
import {removeContent,shortRelations,wideEntries} from './matrixWide.ts';

// Worksheet counterpart of math-kernel/src/matrix/integer.rs. Compute
// minors in Z[i], converting back to Q(i) only for observable results.
type Gaussian=readonly [bigint,bigint];
const z:Gaussian=[0n,0n],unit:Gaussian=[1n,0n];
const empty=(a:Gaussian)=>!a[0]&&!a[1];
// Match Gaussian::bits, including exactly 512 and 1024 bits. Ordinary
// worksheets still apply their lower cap when publishing each result.
const medium=1n<<511n,large=1n<<1023n,limit=1n<<BigInt(mathLimits.matrixCoefficientBits),intermediate=limit**4n;
class IntermediateLimit extends Error{}
function bounded(x:bigint){
  if(x<=-intermediate||x>=intermediate)throw new IntermediateLimit('矩阵中间系数超出精确计算预算');
  return x;
}
function value(x:bigint,d:bigint):Rational{
  if(!x)return zero[0];
  const q=fraction(x,d);
  if(q[0]<=-limit||q[0]>=limit||q[1]>=limit)throw new Error('矩阵结果超出精确计算上限');
  return q;
}
function clear(row:Scalar[]){
  let denominator=1n;
  for(const scalar of row)for(const [,d] of scalar){
    if(d!==1n&&d!==denominator)denominator=bounded(denominator*fraction(denominator,d)[1]);
  }
  const lift=([n,d]:Rational)=>!n||d===denominator?n:bounded(n*(denominator/d));
  const cells=row.map(([a,b]):Gaussian=>!a[0]&&!b[0]?z:[lift(a),lift(b)]);
  return {cells,denominator};
}

function weight(v:bigint){
  if(v<0n)v=-v;
  return v<medium?1:v<large?4:(1+Math.floor(v.toString(2).length/512))**2;
}
function multiplier(budget:number){
  const initial=budget;
  function mul(a:Gaussian,b:Gaussian):Gaussian{
    if(empty(a)||empty(b))return z;
    const real=!a[1]&&!b[1];
    budget-=(real?1:2)*Math.max(weight(a[0]),weight(a[1]),weight(b[0]),weight(b[1]));
    if(budget<0)throw new Error('矩阵消元超出精确计算预算');
    if(real)return [a[0]*b[0],0n];
    return [a[0]*b[0]-a[1]*b[1],a[0]*b[1]+a[1]*b[0]];
  }
  mul.used=()=>initial-budget;
  mul.charge=(cost:number)=>{
    if((budget-=cost)<0)throw new Error('矩阵消元超出精确计算预算');
  };
  return mul;
}
function subtract(a:Gaussian,b:Gaussian):Gaussian{return [a[0]-b[0],a[1]-b[1]];}
function quotient([a,b]:Gaussian,[c,d]:Gaussian){
  if(!c&&!d)throw new Error('矩阵主元为零');
  return d?[a*c+b*d,b*c-a*d,c*c+d*d]:[a,b,c];
}
function divide(x:Gaussian,by:Gaussian):Gaussian{
  if(empty(x))return z;
  const [re,im,d]=quotient(x,by);
  if(re%d||im%d)throw new Error('矩阵消元未通过整除校验');
  return [bounded(re/d),bounded(im/d)];
}

export function integerProduct(a:Scalar[][],b:Scalar[][],budget:number):Scalar[][]{
  const mul=multiplier(budget);
  let right,left;
  try{
    right=b[0].map((_,j)=>clear(b.map(row=>row[j])));
    left=a.map(clear);
  }catch(e){
    if(!(e instanceof IntermediateLimit))throw e;
    return a.map(row=>b[0].map((_,j)=>rationalDot(row,b,j,mul)));
  }
  const columns=b.map(row=>row.flatMap(([re,im],j)=>re[0]||im[0]?[j]:[]));
  return left.map(row=>{
    const re=Array<bigint>(right.length).fill(0n),im=re.slice();
    row.cells.forEach((x,k)=>{
      if(empty(x))return;
      for(const j of columns[k]){
        const p=mul(x,right[j].cells[k]);
        re[j]+=p[0];
        im[j]+=p[1];
      }
    });
    return right.map(({denominator},j):Scalar=>{
      const d=row.denominator*denominator;
      return [value(re[j],d),value(im[j],d)];
    });
  });
}

// A whole line can have an oversized LCM even though each term of its
// dot product cancels exactly with the corresponding input coefficient.
function rationalDot(row:Scalar[],b:Scalar[][],j:number,mul:ReturnType<typeof multiplier>):Scalar{
  const accumulate=([x,d]:Rational,y:bigint,q:bigint):Rational=>{
    const [n,e]=fraction(x*q+d*y,d*q);
    return [bounded(n),bounded(e)];
  };
  let x=zero[0],y=zero[1];
  row.forEach((z,k)=>{
    if(!z[0][0]&&!z[1][0]||!b[k][j][0][0]&&!b[k][j][1][0])return;
    const l=clear([z]),r=clear([b[k][j]]);
    const [re,im]=mul(l.cells[0],r.cells[0]);
    const q=l.denominator*r.denominator;
    x=accumulate(x,re,q);
    y=accumulate(y,im,q);
  });
  return [value(...x),value(...y)];
}

type SquarePart={n:number;rows:Gaussian[][]};
type Elimination={lu:Gaussian[][];order:number[];pivots:number[];negative:boolean;cost:number};
// Store the *lifted* coefficient block. A new RHS can change its row
// denominators. Every lifted coefficient must still agree before reuse.
const minors=new MatrixSnapshot<SquarePart,Elimination>((a,b)=>{
  if(a.n!==b.n||a.rows.length!==b.rows.length)return false;
  for(let i=0;i<a.rows.length;i++)for(let j=0;j<a.n;j++){
    const x=a.rows[i][j],y=b.rows[i][j];
    if(x[0]!==y[0]||x[1]!==y[1])return false;
  }
  return true;
});
function storage(rows:Gaussian[][],n:number){
  let bytes=512+rows.length*128;
  for(const r of rows){
    for(let j=0;j<n;j++){
      const x=r[j];
      bytes+=x===z?8:80+scalarStorage(x[0])+scalarStorage(x[1]);
    }
    if(bytes>matrixSlotBytes)break;
  }
  return bytes;
}
function update(row:Gaussian[],pivot:Gaussian[],col:number,start:number,end:number,previous:Gaussian,mul:ReturnType<typeof multiplier>){
  const factor=row[col],lead=pivot[col];
  if(empty(factor)&&lead[0]===previous[0]&&lead[1]===previous[1])return;
  for(let j=start;j<end;j++){
    if(empty(row[j])&&(empty(factor)||empty(pivot[j])))continue;
    row[j]=divide(subtract(mul(row[j],lead),mul(factor,pivot[j])),previous);
  }
}

export function integerReduce(rows:Scalar[][],n:number,rankOnly:boolean,budget:number,det?:{value:Scalar},extended=false){
  // Keep the legacy work ceiling for very large input components even
  // when a compact matrix would fit in the larger order-based budget.
  const legacy=1n<<1024n;
  if(!extended&&rows.some(row=>row.some(x=>x.some(([u,d])=>u>=legacy||u<=-legacy||d>=legacy))))budget=Math.min(budget,100000);
  const mul=multiplier(budget);
  let denominator=1n;
  let a=rows.map(row=>{
    const lifted=clear(row); // Include all RHS columns in the row scale.
    if(det)denominator=bounded(denominator*lifted.denominator);
    return lifted.cells;
  });
  const width=a[0].length,m=a.length;
  const scales=extended&&!det&&wideEntries(a)?removeContent(a,n):undefined;
  function restored(re:bigint,im:bigint,d:bigint,col:number,j:number):Scalar{
    if(scales){
      if(j<n){re*=scales[j];im*=scales[j];}
      else d*=scales[j];
      d*=scales[col];
    }
    return [value(re,d),value(im,d)];
  }
  if(scales&&wideEntries(a)&&2*m*n*width<budget){
    const witness=shortRelations(a,n,rankOnly,mul,clear);
    if(witness){
      if(!rankOnly)for(let i=0;i<m;i++)for(let j=0;j<width;j++){
        const [[x,u],[y,v]]=witness.result![i][j];
        rows[i][j]=!x&&!y?zero:restored(x*v,y*u,u*v,witness.pivots[i],j);
      }
      return witness.pivots;
    }
  }
  const reuse=m>=8&&n>=8&&m*n<=matrixSlotBytes/16;
  const known=reuse?minors.get({n,rows:a}):undefined;
  let negative=false;
  if(known){
    mul.charge(known.cost);
    negative=known.negative;
  }
  const pivots=known?.pivots.slice()??[];
  if(!known){
    const bytes=reuse?storage(a,n):matrixSlotBytes;
    const original=bytes<matrixSlotBytes?a.map(row=>row.slice(0,n)):undefined;
    const order=a.map((_,i)=>i);
    let previous=unit;
    for(let col=0;col<n&&pivots.length<m;col++){
      const i=pivots.length;
      let pivot=i;
      while(pivot<m&&empty(a[pivot][col]))pivot++;
      if(pivot===m)continue;
      if(i!==pivot){
        [a[i],a[pivot]]=[a[pivot],a[i]];
        [order[i],order[pivot]]=[order[pivot],order[i]];
        negative=!negative;
      }
      // The strict lower factors remain in their pivot columns. Future
      // swaps carry L with U, so one final permutation also works for B.
      for(let k=i+1;k<m;k++)update(a[k],a[i],col,col+1,n,previous,mul);
      pivots.push(col);
      previous=a[i][col];
    }
    if(original){
      const total=bytes+storage(a,n)+32*(m+n);
      if(total<=matrixSlotBytes)minors.save({n,rows:original},
        {lu:a.map(r=>r.slice(0,n)),order,pivots:pivots.slice(),negative,cost:mul.used()},total);
    }
  }
  if(negative)denominator=-denominator;
  const lu=known?.lu??a;
  const previous=pivots.length?lu[pivots.length-1][pivots.at(-1)!]:unit;
  const rank=pivots.length;
  if(det)det.value=rank===n?[value(previous[0],denominator),value(previous[1],denominator)]:zero;
  if(rankOnly)return pivots;
  if(known)a=lu.map((row,i)=>row.concat(a[known.order[i]].slice(n)));
  if(width>n){
    let last=unit;
    for(let i=0;i<rank;i++){
      const col=pivots[i];
      for(let k=i+1;k<m;k++)update(a[k],a[i],col,n,width,last,mul);
      last=a[i][col];
    }
  }
  // Do not mask inconsistent RHS entries during normalization. The caller
  // distinguishes a singular inverse from a system without a solution.
  for(let i=rank;i<a.length;i++)for(let j=n;j<width;j++){
    if(!empty(a[i][j]))throw new InconsistentSystem();
  }
  // The last nonzero minor is a common denominator of all free and RHS
  // columns. Back-substitution therefore needs only exact divisions.
  const targets=Array.from({length:width},(_,j)=>j).filter(j=>!pivots.includes(j));
  for(let i=rank-1;i>=0;i--){
    const col=pivots[i];
    for(const j of targets){
      if(j<col)continue;
      let x=mul(previous,a[i][j]);
      for(let k=i+1;k<rank;k++){
        const u=a[i][pivots[k]];
        if(!empty(u)&&!empty(a[k][j]))x=subtract(x,mul(u,a[k][j]));
      }
      a[i][j]=divide(x,a[i][col]);
    }
  }
  for(const row of rows)row.fill(zero);
  pivots.forEach((col,i)=>{
    rows[i][col]=one;
    for(const j of targets)if(!empty(a[i][j])){
      const [re,im,d]=quotient(a[i][j],previous);
      rows[i][j]=restored(re,im,d,col,j);
    }
  });
  return pivots;
}

export class InconsistentSystem extends Error{
  constructor(){super('矩阵奇异, 不可逆');}
}
