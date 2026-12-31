import {constant,oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,difference,divide,negate,one,scale,trim,zero,type Poly} from './roots.ts';

const integer=(n:number):Q=>[BigInt(n),1n];
function checked(q:Q){
  if(oversizedCoefficient(q))throw new Error('共轭因子范数系数超出预算');
  return q;
}

// Arithmetic in Q[X][a]/(f). The modulus is monic, so reduction
// never requires division by a nonconstant polynomial.
export function orbitProduct(r:Ring,a:P[],b:P[],f:Poly){
  const n=f.length-1,rows:P[]=Array.from({length:2*n-1},()=>new Map());
  for(const [i,p] of a.entries())if(p.size)for(const [j,q] of b.entries())if(q.size)
    rows[i+j]=r.sum(rows[i+j],r.mul(p,q));
  for(let k=rows.length-1;k>=n;k--)if(rows[k].size)
    for(let j=0;j<n;j++)if(f[j][0])rows[k-n+j]=r.sub(rows[k-n+j],r.scale(rows[k],f[j]));
  return rows.slice(0,n);
}

// Reduce the coefficient polynomials H_i(X) to a rational basis. In
// rank two, H(X,a) = A(X) u(a) + B(X) v(a). The coordinates u and v
// are the original coefficients of the two reduced pivot monomials.
function pencil(r:Ring,h:P[]){
  const rows:{key:string;p:P}[]=[];
  for(let p of h){
    for(const row of rows){
      const c=p.get(row.key);
      if(c)p=r.sub(p,r.scale(row.p,c.value));
    }
    if(!p.size)continue;
    if(rows.length===2)return;
    const key=r.leading(p).powers.join();
    p=r.monic(p);
    for(const row of rows){
      const c=row.p.get(key);
      if(c)row.p=r.sub(row.p,r.scale(p,c.value));
    }
    rows.push({key,p});
  }
  return rows.map(({key,p})=>({p,q:trim(h.map(t=>t.get(key)?.value??zero))}));
}

// In characteristic zero, any rational relation among the partial
// derivatives gives a translation direction preserving F. Reduce the
// gradient and then its coefficient vectors to get one or two linear
// coordinates whose pivot columns form an identity matrix. Extending
// them by the remaining original coordinates is an automorphism.
export function gradientPencil(r:Ring,p:P){
  if(r.names.length<3)return;
  r.spend(p.size*r.names.length);
  const derivatives=r.names.map((_,i)=>r.derivative(p,i));
  if(derivatives.filter(t=>t.size).length<3)return;
  const spans=pencil(r,derivatives);
  if(!spans?.length)return;
  const basis=pencil(r,spans.map(({q})=>q.reduce<P>((row,c,i)=>
    c[0]?r.sum(row,r.scale(r.variable(i),c)):row,new Map())));
  if(!basis||basis.length!==spans.length)return;
  const axes=basis.map(({p})=>r.leading(p).powers.indexOf(1));
  if(new Set(axes).size!==basis.length)return;
  const source:P=new Map();
  for(const [key,t] of p)if(t.powers.every((k,i)=>!k||axes.includes(i)))source.set(key,t);
  if(constant(source))return;
  const tables=basis.map(({p})=>[r.scalar(),p]);
  function lift(q:P){
    let out:P=new Map();
    for(const {powers,value} of q.values()){
      if(powers.some((k,i)=>k&&!axes.includes(i)))throw new Error('降维因子包含多余坐标');
      let term=r.scalar(value);
      for(const [j,axis] of axes.entries())if(powers[axis]){
        const table=tables[j];
        while(table.length<=powers[axis])table.push(r.mul(table.at(-1)!,table[1]));
        term=r.mul(term,table[powers[axis]]);
      }
      out=r.sum(out,term);
    }
    return out;
  }
  if(r.sub(lift(source),p).size)throw new Error('梯度降维的有理回代失败');
  return {source,lift};
}

// For monic f, Res(f,g) equals the product of g at all its roots.
// In the Euclidean step, Res(a,b) = (-1)^(mn) lc(b)^(m-deg r)
// Res(b,r). Account for actual degree drops, including at sample nodes.
function resultant(r:Ring,a:Poly,b:Poly){
  let value=one;
  while(b.length>1){
    const m=a.length-1,n=b.length-1,lead=b[n],rem=a.slice();
    if((m*n)%2)value=negate(value);
    while(rem.length>=b.length){
      r.spend(b.length);
      const offset=rem.length-b.length,x=checked(divide(rem.pop()!,lead));
      for(let i=0;i<n;i++)rem[offset+i]=checked(difference(rem[offset+i],times(x,b[i])));
      trim(rem);
    }
    if(!rem.length)return zero;
    r.spend(a.length-rem.length);
    for(let i=rem.length;i<a.length;i++)value=checked(times(value,lead));
    a=b;b=rem;
  }
  if(!b.length)return zero;
  r.spend(a.length);
  for(let i=1;i<a.length;i++)value=checked(times(value,b[0]));
  return value;
}

function power(r:Ring,p:P,k:number){
  let y=r.scalar();
  for(;k;k>>=1){
    if(k&1)y=r.mul(y,p);
    if(k>1)p=r.mul(p,p);
  }
  return y;
}

// Res(f,u+T v) has degree at most n, so evaluation at the n+1
// distinct integers 0..n and exact divided differences determine it.
// Homogenize at (A,B) without ever taking a polynomial quotient.
function pencilNorm(r:Ring,f:Poly,rows:{p:P;q:Poly}[]){
  const n=f.length-1,[a,b]=rows;
  if(!a)throw new Error('绝对因子范数退化');
  if(!b)return r.scale(power(r,a.p,n),resultant(r,f,a.q));
  r.spend(5*(n+1)**2);
  const samples=Array.from({length:n+1},(_,i)=>resultant(r,f,add(a.q,scale(b.q,integer(i))).map(checked)));
  for(let k=1;k<=n;k++)for(let j=n;j>=k;j--)
    samples[j]=checked(divide(difference(samples[j],samples[j-1]),integer(k)));
  let coefficients:Poly=[];
  for(let k=n;k>=0;k--){
    const lower=add([samples[k]],scale(coefficients,integer(-k)));
    coefficients=add(lower,[zero,...coefficients]).map(checked);
  }
  let row:P=new Map();
  for(const [i,c] of coefficients.entries())if(c[0]){
    const term=r.mul(power(r,a.p,n-i),power(r,b.p,i));
    row=r.sum(row,r.scale(term,c));
  }
  return row;
}

// Newton sums of the roots of f give the trace of the power basis.
// For arbitrary coefficient rank, a second application to the traces
// of H^k yields the elementary symmetric functions, ending in N(H).
function traceNorm(r:Ring,h:P[],f:Poly){
  const n=f.length-1,t=[integer(n)];
  r.spend(n*n);
  for(let k=1;k<n;k++){
    let sum=times(integer(k),f[n-k]);
    for(let i=1;i<k;i++)sum=checked(plus(sum,times(t[i],f[n-k+i])));
    t.push(checked(negate(sum)));
  }
  let powers=h;
  const traces:P[]=[],elementary=[r.scalar()];
  for(let k=1;k<=n;k++){
    let trace:P=new Map(),sum:P=new Map();
    for(let i=0;i<n;i++)if(t[i][0]&&powers[i].size)trace=r.sum(trace,r.scale(powers[i],t[i]));
    traces.push(trace);
    for(let i=1;i<=k;i++){
      const term=r.mul(elementary[k-i],traces[i-1]);
      sum=i%2?r.sum(sum,term):r.sub(sum,term);
    }
    elementary.push(r.scale(sum,[1n,BigInt(k)]));
    if(k<n)powers=orbitProduct(r,powers,h,f);
  }
  return elementary[n];
}

export function orbitNorm(r:Ring,h:P[],f:Poly){
  const n=f.length-1;
  if(!n||h.length!==n||f[n][0]!==f[n][1])throw new Error('共轭因子轨道与首一模多项式不一致');
  const rows=n>3?pencil(r,h):undefined;
  const result=n===1?h[0]:rows?pencilNorm(r,f,rows):traceNorm(r,h,f);
  if(constant(result))throw new Error('绝对因子范数退化');
  return result;
}
