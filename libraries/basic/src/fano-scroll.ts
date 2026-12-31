import type {Equation} from '@projective3d/contracts';
import {coefficient,fraction,plus,times,univariate as poly,type Rational as Q} from '@projective3d/library';
import {axes,rational} from './singular-polynomial.ts';

type Term={powers:readonly number[];q:Q};
type Axis={x:number;z:number;y:number;w:number;u:Q[];v:Q[]};
const unit=(j:number)=>axes.map(i=>i===j?poly.one:poly.zero);
const bound=1n<<8192n;
const large=(n:bigint)=>n>=bound||n<=-bound;

// If the axis is s=t=0 and F=A(s,t)u+B(s,t)v+C(s,t), the lower
// Hessian block is zero. Thus det Hess(F)=(A_s B_t-A_t B_s)^2 in
// these coordinates. Its gradients lie in the pencil <s,t> even after
// a linear change of variables. Sample only to propose the pencil.
// Vanishing of the three second polars below is the global proof.
type Entry={a:number;b:number;n:bigint;p:readonly number[]};
function gradient(entries:Entry[],point:bigint[]){
  const h=axes.map(()=>[0n,0n,0n,0n]);
  const values=entries.map(({a,b,n,p})=>{
    let m=n;
    for(const j of axes)if(point[j]!==1n)m*=point[j]**BigInt(p[j]- +(a===j)- +(b===j));
    h[a][b]+=m;
    if(a!==b)h[b][a]+=m;
    return m;
  });
  const adj=h.map((_,a)=>h.map((_,b)=>{
    const [i,j,k]=axes.filter(v=>v!==a),[r,s,t]=axes.filter(v=>v!==b);
    const d=h[i][r]*(h[j][s]*h[k][t]-h[j][t]*h[k][s])-
      h[i][s]*(h[j][r]*h[k][t]-h[j][t]*h[k][r])+h[i][t]*(h[j][r]*h[k][s]-h[j][s]*h[k][r]);
    return ((a+b)%2?-d:d)*(a===b?1n:2n);
  }));
  const result=[0n,0n,0n,0n];
  entries.forEach(({a,b,p},i)=>{
    const factor=values[i]*adj[a][b];
    if(factor)for(const j of axes){
      const exponent=p[j]- +(a===j)- +(b===j);
      if(exponent)result[j]+=factor*BigInt(exponent)/point[j];
    }
  });
  return result;
}

function verify(entries:Entry[],degree:number,u:bigint[],v:bigint[]){
  // Homogeneity determines the omitted fourth exponent.
  const base=degree+1,step=[base*base,base,1,0];
  const rows=new Map<number,bigint[]>();
  for(const {a,b,n,p} of entries){
    const key=(p[0]*base+p[1])*base+p[2]-step[a]-step[b];
    let row=rows.get(key);
    if(!row)rows.set(key,row=[0n,0n,0n]);
    const m=a===b?n:2n*n;
    row[0]+=m*u[a]*u[b];
    row[1]+=n*(u[a]*v[b]+u[b]*v[a]);
    row[2]+=m*v[a]*v[b];
  }
  for(const row of rows.values())if(row.some(Boolean))return false;
  return true;
}

// When the Jacobian of A,B is a pure power, the Hessian supplies only
// one pencil plane. On it F can be a nonzero power of the other form.
// Recover that second covector by differentiating F on the plane.
function* planeNormals(r:bigint[],terms:Term[],d:bigint,degree:number){
  const i=r.findIndex(Boolean);
  for(const j of axes)if(j!==i){
    const [a,b]=fraction(-r[j],r[i]);
    if(degree*Math.max(a.toString(2).length,b.toString(2).length)>16384)continue;
    const point=axes.map(h=>h===i?a:h===j?b:0n);
    const s=[0n,0n,0n,0n];
    for(const {powers:p,q} of terms)for(const k of axes)if(p[k]){
      let m=q[0]*(d/q[1])*BigInt(p[k]);
      for(const l of axes)m*=point[l]**BigInt(p[l]- +(l===k));
      s[k]+=m;
    }
    yield s;
  }
}

function axis(terms:Term[],degree:number):Axis|undefined{
  for(const y of axes)for(const w of axes)if(y<w&&terms.every(({powers:p})=>p[y]+p[w]<=1)){
    const [x,z]=axes.filter(j=>j!==y&&j!==w);
    return {x,z,y,w,u:unit(y),v:unit(w)};
  }
  if(degree*terms.length>524288||degree>4096)return;
  let d=1n;
  for(const {q} of terms){
    d*=fraction(q[1],d)[0];
    if(large(d))return;
  }
  const entries:Entry[]=[];
  for(const {powers:p,q} of terms){
    const c=q[0]*(d/q[1]);
    for(const a of axes)if(p[a])for(const b of axes)if(a<=b&&p[b]> +(a===b))
      entries.push({a,b,n:c*BigInt(p[a]*(p[b]- +(a===b))),p});
  }
  function* candidates(){
    let r:bigint[]|undefined;
    for(const point of [[1n,1n,1n,1n],[1n,2n,1n,1n],[1n,1n,2n,1n],[2n,1n,1n,1n],
        [1n,1n,1n,2n],[-1n,2n,3n,1n],[1n,-2n,1n,3n],[3n,1n,-2n,2n]]){
      const s=gradient(entries,point);
      if(!s.some(Boolean))continue;
      if(r)yield [r,s];
      else r=s;
    }
    if(r)for(const s of planeNormals(r,terms,d,degree))yield [r,s];
  }
  for(const [r,s] of candidates()){
    const minor=(i:number,j:number)=>r[i]*s[j]-r[j]*s[i];
    for(const x of axes)for(const z of axes)if(x<z){
      const det=minor(x,z);
      if(!det)continue;
      const [y,w]=axes.filter(j=>j!==x&&j!==z);
      const vector=(j:number)=>axes.map(i=>i===x?minor(z,j):i===z?minor(j,x):i===j?det:0n);
      const a=vector(y),b=vector(w);
      if(!verify(entries,degree,a,b))return;
      const u=a.map(n=>fraction(n,det)),v=b.map(n=>fraction(n,det));
      if([...u,...v].some(([m,n])=>large(m)||large(n)))return;
      return {x,z,y,w,u,v};
    }
  }
}

// The axis test proves F(s e_x+t e_z+a u+b v)=a A+b B+C. Every
// pencil plane cuts the axis with multiplicity d-1 and one residual
// line. If A,B,C vanish together the entire plane is a component.
// Otherwise Gauss' lemma gives an irreducible surface. Every point off
// the axis belongs to exactly one pencil fibre, so its lines sweep the
// surface. A line disjoint from the axis must be the graph of two linear
// forms in s,t. Such a graph forces gcd(A,B)=1, then is unique since
// deg A=deg B>=2. The Fano dimension is therefore exactly one.
export function scroll(e:Equation){
  const d=e.degree;
  if(!Number.isSafeInteger(d)||d<3||!e.terms.length||e.terms.length*12+d>65536||
    e.terms.some(t=>t.powers.length!==4||t.powers.some(n=>n<0||!Number.isInteger(n))||
      t.powers.reduce((a,b)=>a+b,0)!==d||!rational.test(t.coefficient)))return;
  const terms=e.terms.map(t=>({powers:t.powers,q:coefficient(t.coefficient)}));
  if(terms.some(({q})=>large(q[0])||large(q[1])))return;
  const chart=axis(terms,d);
  if(!chart)return;
  const {y,w,z,u,v}=chart;
  const A:Q[]=Array(d).fill(poly.zero),B:Q[]=Array(d).fill(poly.zero),C:Q[]=Array(d+1).fill(poly.zero);
  for(const {powers:p,q} of terms){
    const height=p[y]+p[w];
    if(height>1)continue;
    if(!height)C[p[z]]=plus(C[p[z]],q);
    for(const i of axes)if(p[i]&&(!height||i===y||i===w)){
      const j=p[z]- +(i===z),c=times(q,[BigInt(p[i]),1n]);
      if(u[i][0])A[j]=plus(A[j],times(c,u[i]));
      if(v[i][0])B[j]=plus(B[j],times(c,v[i]));
    }
  }
  poly.trim(A);poly.trim(B);poly.trim(C);
  if(!A.length&&!B.length&&!C.length)return;
  const infinity=A.length<d&&B.length<d;
  // The pseudo-remainder chain can be quadratic in the binary degree.
  // A constant unit avoids that work even for very high sparse forms.
  if(d*d>550000&&A.length!==1&&B.length!==1)return;
  const common=A.length===1||B.length===1?[poly.one]:poly.common(A,B);
  const plane=infinity&&C.length<=d||common.length!==1&&poly.common(common,C).length>1;
  return {...chart,A,B,C,common,infinity,d,plane};
}
export type Scroll=NonNullable<ReturnType<typeof scroll>>;

// For a line avoiding the axis, projection onto (s,t) is an isomorphism.
// The four graph coefficients satisfy d+1 scalar linear identities.
export function transversal({A,B,C,d,common,infinity}:Scroll){
  if(infinity||common.length>1)return;
  if(!C.length)return [poly.zero,poly.zero,poly.zero,poly.zero];
  const pivot:Q[][]=[];
  for(let i=0;i<=d;i++){
    const row=[A[i]??poly.zero,A[i-1]??poly.zero,B[i]??poly.zero,B[i-1]??poly.zero,poly.negate(C[i]??poly.zero)];
    for(let j=0;j<4;j++){
      if(!row[j][0])continue;
      const scale=row[j];
      if(!pivot[j]){
        pivot[j]=row.map(q=>poly.divide(q,scale));
        break;
      }
      for(let k=j;k<=4;k++)row[k]=poly.difference(row[k],times(scale,pivot[j][k]));
    }
    if(row[4][0]&&row.slice(0,4).every(q=>!q[0]))return;
  }
  const result:Q[]=[];
  for(let i=3;i>=0;i--){
    if(!pivot[i])throw new Error('横截线的线性方程组秩不足');
    let h=pivot[i][4];
    for(let j=i+1;j<4;j++)h=poly.difference(h,times(pivot[i][j],result[j]));
    result[i]=h;
  }
  return result;
}
