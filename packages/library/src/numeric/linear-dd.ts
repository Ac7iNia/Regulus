import {dd,ddAdd as add,ddSub as sub,ddMul as mul,ddDiv as div,ddHypot as hypot,type DD} from './dd.ts';

const zero=dd(0),one=dd(1),two=dd(2);
function identity(rows:number,columns:number):DD[] {
  return Array.from({length:rows*columns},(_,i)=>Math.floor(i/columns)===i%columns?one:zero);
}
function swap(x:DD[],i:number,j:number) {
  const t=x[i];x[i]=x[j];x[j]=t;
}

/** Row-major Gauss-Jordan elimination with complete pivoting. */
export function solveDD(matrix:readonly DD[],rhs:readonly DD[]):DD[] {
  const n=rhs.length;
  if (!n||matrix.length!==n*n) throw new RangeError('方程矩阵形状不匹配');
  const a=matrix.slice(),b=rhs.slice(),columns=Array.from({length:n},(_,i)=>i);
  for (let k=0;k<n;++k) {
    let row=k,col=k,max=0;
    for (let i=k;i<n;++i) for (let j=k;j<n;++j) {
      const mag=Math.abs(a[i*n+j].hi);
      if (mag>max) { max=mag;row=i;col=j; }
    }
    if (!max) throw new RangeError('奇异矩阵');
    for (let j=0;j<n;++j) swap(a,row*n+j,k*n+j);
    swap(b,row,k);
    for (let i=0;i<n;++i) swap(a,i*n+col,i*n+k);
    const index=columns[k];columns[k]=columns[col];columns[col]=index;
    const pivot=a[k*n+k];
    for (let j=k;j<n;++j) a[k*n+j]=div(a[k*n+j],pivot);
    b[k]=div(b[k],pivot);
    for (let i=0;i<n;++i) {
      if (i===k) continue;
      const factor=a[i*n+k];
      for (let j=k;j<n;++j) a[i*n+j]=sub(a[i*n+j],mul(factor,a[k*n+j]));
      b[i]=sub(b[i],mul(factor,b[k]));
    }
  }
  const result=Array<DD>(n);
  for (let i=0;i<n;++i) result[columns[i]]=b[i];
  return result;
}

function dot(a:readonly DD[],i:number,di:number,b:readonly DD[],j:number,dj:number,n:number) {
  let sum=zero;
  for (let k=0;k<n;++k) sum=add(sum,mul(a[i+k*di],b[j+k*dj]));
  return sum;
}

/** Thin QR via twice-reorthogonalized modified Gram-Schmidt. */
export function qrDD(a:readonly DD[],rows:number,columns:number) {
  if (!Number.isInteger(columns)||!Number.isInteger(rows)||rows<columns||columns<1||rows*columns!==a.length)
    throw new RangeError('QR 矩阵形状不匹配');
  const q=a.slice(),r=Array<DD>(columns*columns).fill(zero);
  let scale=0,residual=0;
  for (let j=0;j<columns;++j) {
    for (let pass=0;pass<2;++pass) for (let i=0;i<j;++i) {
      const x=dot(q,i,columns,q,j,columns,rows);
      r[i*columns+j]=add(r[i*columns+j],x);
      for (let k=0;k<rows;++k) q[k*columns+j]=sub(q[k*columns+j],mul(x,q[k*columns+i]));
    }
    let length=zero;
    for (let i=0;i<rows;++i) length=hypot(length,q[i*columns+j]);
    if (!length.hi) throw new RangeError('QR 矩阵列相关');
    r[j*columns+j]=length;
    for (let i=0;i<rows;++i) q[i*columns+j]=div(q[i*columns+j],length);
  }
  for (let i=0;i<rows;++i) for (let j=0;j<columns;++j) {
    const x=a[i*columns+j];
    scale=Math.max(scale,Math.abs(x.hi));
    residual=Math.max(residual,Math.abs(sub(x,dot(q,i*columns,1,r,j,columns,columns)).hi));
  }
  return {q,r,residual:residual/scale};
}

function rotate(m:DD[],p:number,q:number,c:DD,s:DD) {
  const x=m[p],y=m[q];
  m[p]=sub(mul(c,x),mul(s,y));
  m[q]=add(mul(s,x),mul(c,y));
}

/** Jacobi planes for a real symmetric 3x3. Eigenvectors are columns. */
export function symmetricEigen3DD(matrix:readonly DD[]) {
  if (matrix.length!==9) throw new RangeError('需要 3x3 对称矩阵');
  const a=matrix.slice(),v=identity(3,3);
  let scale=0;
  for (let i=0;i<9;++i) {
    if (sub(a[i],a[3*(i%3)+Math.floor(i/3)]).hi) throw new RangeError('矩阵不对称');
    scale=Math.max(scale,Math.abs(a[i].hi));
  }
  for (let iteration=0;iteration<60;++iteration) {
    let p=0,q=1;
    if (Math.abs(a[2].hi)>Math.abs(a[1].hi)) q=2;
    if (Math.abs(a[5].hi)>Math.abs(a[q].hi)) { p=1;q=2; }
    if (Math.abs(a[3*p+q].hi)<=scale*1e-32) break;
    const d=sub(a[4*q],a[4*p]),b=mul(two,a[3*p+q]),h=hypot(d,b);
    const t=div(b,d.hi<0?sub(d,h):add(d,h)),c=div(one,hypot(one,t)),s=mul(t,c);
    for (let k=0;k<3;++k) {
      rotate(a,3*k+p,3*k+q,c,s);
      rotate(v,3*k+p,3*k+q,c,s);
    }
    for (let k=0;k<3;++k) rotate(a,3*p+k,3*q+k,c,s);
    a[3*p+q]=a[3*q+p]=zero;
  }
  const order=[0,1,2].sort((i,j)=>sub(a[4*i],a[4*j]).hi);
  const values=order.map(i=>a[4*i]),vectors=v.map((_,i)=>v[3*Math.floor(i/3)+order[i%3]]);
  let residual=0;
  for (let i=0;i<3;++i) for (let j=0;j<3;++j) {
    const x=sub(dot(matrix,3*i,1,vectors,j,3,3),mul(values[j],vectors[3*i+j]));
    residual=Math.max(residual,Math.abs(x.hi));
  }
  if (residual>scale*1e-28) throw new RangeError('对称特征分解未收敛');
  return {values,vectors,residual:scale?residual/scale:0};
}
