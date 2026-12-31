import {mathLimits,type Equation,type ExactComplexInput as Z,type KernelPort} from '@projective3d/contracts';
import {coefficient,plus,times,univariate as u,type Rational as Q} from '@projective3d/library';
import {certifiedLineFamily,frameMatrix,pluckerFamily,type SurfaceLine} from './classic-lines.ts';
import {axes,pair as components,rational} from './singular-polynomial.ts';
import {binaryFrameGraphs,invertResidue} from './fano-binary-frame.ts';
import {Linear,type Mat} from './projective/dynamics-linear.ts';

type P=u.Poly;
const {one,zero,divide,difference,negate,add,scale,product,encode}=u;
const two:Q=[2n,1n],three:Q=[3n,1n],half:Q=[1n,2n];
const sub=(x:P,y:P)=>add(x,scale(y,negate(one)));
const sq=(a:Q)=>times(a,a);
const constant=(x:Q)=>x[0]?[x]:[];

// A=P(x+p y)^3+Q(x+q y)^3. The four divided coefficients
// obey the recurrence with characteristic roots p and q.
function split(terms:Equation['terms'],j:number){
  const m=[zero,zero,zero,zero];
  for(const t of terms){
    const i=t.powers[j];
    m[i]=divide(coefficient(t.coefficient),i===1||i===2?three:one);
  }
  // A symmetric center can make h=0, or a Hessian direction may lie
  // at infinity. Use y=Y+kX only to obtain the two finite unequal
  // weights. Keep the original divided coefficients for verification.
  const [x,y,z,d]=m;
  for(const k of [0n,1n,-1n,2n,-2n,3n]){
    const shift:Q=[k,1n],translate=(p:Q,q:Q)=>plus(p,times(q,shift));
    const a=translate(x,translate(times(three,y),translate(times(three,z),d)));
    const b=translate(y,translate(times(two,z),d)),c=translate(z,d);
    const det=difference(times(a,c),sq(b));
    if(!det[0])continue;
    const s=divide(difference(times(a,d),times(b,c)),det);
    const t=divide(difference(times(b,d),sq(c)),det);
    const D=difference(sq(s),times([4n,1n],t));
    if(D[0]<=0n)return;
    const h=difference(times(two,b),times(a,s));
    if(h[0])return {a,s,D,h,pq:divide(det,D),m,shift};
  }
}
type Split=NonNullable<ReturnType<typeof split>>;

// Write the nonreal roots using the single real root r. The imaginary
// part is sqrt(-disc)/(2 f'(r)), avoiding a fresh degree-six generator
// each time two conjugate roots on opposite axes are joined.
function conjugates(terms:Equation['terms'],j:number){
  const coeff=[zero,zero,zero,zero];
  for(const t of terms)coeff[t.powers[j]]=coefficient(t.coefficient);
  if(!coeff[3][0])return;
  const f=scale(coeff,divide(one,coeff[3])),[c,b,a]=f;
  const {roots,factors}=u.decompose(f);
  if(roots.length!==1||factors[0].multiplicity!==1)return;
  const [lo,hi]=roots[0].interval.map(encode);
  const r=lo===hi?lo:u.isolatedCoordinates(factors,[[zero,one]])(1,lo,hi)?.[0];
  if(!r)return;
  const n=plus(times([27n,1n],sq(c)),times([4n,1n],plus(times(sq(b),b),times(times(sq(a),a),c))));
  const disc=difference(n,plus(times(sq(a),sq(b)),times([18n,1n],times(times(a,b),c))));
  if(disc[0]<=0n)return;
  const re='(-('+r+')-('+encode(a)+'))/2';
  const im='sqrt('+encode(disc)+')/(2*(3*('+r+')^2+2*('+encode(a)+')*('+r+')+('+encode(b)+')))';
  return [r,[re,im],[re,'-('+im+')']] as const;
}

// Match the two real Hessian directions in either order. Write
// E=(p-q)(r-s), alpha^3=-P/R, beta^3=-Q/S. Then gamma=alpha*beta
// has rational cube c, and delta=alpha^3+beta^3=a+b E.
// h=alpha+beta satisfies (h^3-delta)^3=27 c h^3. Both bijections
// live on the same degree-18 eliminant, with E recovered from h.
function graphs(A:Split,B:Split){
  const D=times(A.D,B.D),c=divide(A.pq,B.pq),den=times(two,B.pq);
  const a=negate(divide(times(A.a,B.a),den));
  const b=divide(times(A.h,B.h),times(D,den));
  const h=[zero,one],cube=[zero,zero,zero,one],p=sub(cube,constant(a));
  const bb=times(sq(b),D),pp=product(p,p);
  const X=sub(product(p,add(pp,constant(times(three,bb)))),scale(cube,times([27n,1n],c)));
  const Y=scale(add(scale(pp,three),constant(bb)),negate(b));
  const f=sub(product(X,X),scale(product(Y,Y),D));
  const {roots,factors}=u.decompose(f);
  if(roots.length!==2||factors.length!==1||factors[0].multiplicity!==1)return;
  const mul=(x:P,y:P)=>u.divRem(product(x,y),f).r;
  const iy=invertResidue(Y,f),ih=invertResidue(h,f);
  if(!iy||!ih)return;
  const E=scale(mul(X,iy),negate(one));
  const gamma=scale(mul(sub(p,scale(E,b)),ih),divide(one,three));
  const it=invertResidue(sub(product(h,h),gamma),f);
  if(!it)return;
  // z=(alpha-beta)/(p-q). Recover both rational expressions in h
  // without constructing a compositum for the two square roots.
  const z=mul(it,scale(sub(scale(E,divide(times(A.a,B.h),D)),
    constant(divide(times(A.h,B.a),A.D))),divide(one,den)));
  const det=scale(mul(gamma,E),divide(one,B.D));
  function matrix(H:P,Z:P){
    const wx=scale(mul(E,Z),divide(one,B.D));
    const wy=scale(mul(E,add(H,scale(Z,A.s))),divide(half,B.D));
    const zx=scale(sub(H,scale(wx,B.s)),half);
    const zy=scale(sub(scale(add(scale(H,A.s),scale(Z,A.D)),half),scale(wy,B.s)),half);
    if(!A.shift[0]&&!B.shift[0])return [zx,zy,wx,wy];
    // Return S_B M S_A^{-1} in the input axes, before the determinant
    // and the four independent binary coefficients are checked.
    const x=sub(zx,scale(zy,A.shift));
    return [x,zy,add(sub(wx,scale(wy,A.shift)),scale(x,B.shift)),add(wy,scale(zy,B.shift))];
  }
  const M=matrix(h,z),N=matrix(z,scale(h,divide(one,A.D)));
  // The matching is certified in the entire reduced algebra. Independent
  // phase rotations of alpha,beta preserve these identities.
  const eq=(x:P,y:P)=>!sub(x,y).length;
  if(!eq(mul(E,E),constant(D))||!eq(mul(mul(gamma,gamma),gamma),constant(c))||
    !eq(sub(mul(h,h),scale(mul(z,z),A.D)),scale(gamma,[4n,1n]))||
    !eq(sub(mul(M[0],M[3]),mul(M[1],M[2])),det))return;
  // Independently evaluate A(x,y)+B(z,w) at four distinct points of
  // P^1. This tests the complete binary restriction over Q[h]/f, both
  // for M and for (-M + i sqrt(3D_A) N)/2. Conjugation and a common
  // cube root of unity preserve the identity.
  type C=[P,P];
  const plusC=([a,b]:C,[c,d]:C):C=>[add(a,c),add(b,d)];
  const timesC=([a,b]:C,[c,d]:C):C=>[sub(mul(a,c),scale(mul(b,d),times(three,A.D))),add(mul(a,d),mul(b,c))];
  const scalar=(q:Q):C=>[constant(q),[]];
  function evaluate({m}:Split,x:C,y:C){
    const a=plusC(timesC(scalar(m[0]),x),timesC(scalar(times(three,m[1])),y));
    const b=plusC(timesC(scalar(times(three,m[2])),x),timesC(scalar(m[3]),y));
    return plusC(timesC(a,timesC(x,x)),timesC(b,timesC(y,y)));
  }
  for(const rotate of [false,true]){
    const [a,b,c,d]=M.map((q,i):C=>rotate?[scale(q,negate(half)),scale(N[i],half)]:[q,[]]);
    const [r,j]=plusC(timesC(a,d),timesC(timesC(b,c),scalar(negate(one))));
    if(!eq(r,det)||j.length)return;
    for(const [x,y] of [[one,zero],[zero,one],[one,one],[one,negate(one)]].map(row=>row.map(scalar))){
      const z=plusC(timesC(a,x),timesC(b,y)),w=plusC(timesC(c,x),timesC(d,y));
      if(plusC(evaluate(A,x,y),evaluate(B,z,w)).some(q=>q.length))return;
    }
  }
  const vals=[...M,...N,det];
  const lift=u.isolatedCoordinates(factors,vals);
  return roots.map(({interval:[lo,hi]})=>{
    const row=u.compare(lo,hi)?lift(1,encode(lo),encode(hi)):vals.map(q=>encode(u.valueAt(q,lo)));
    if(!row)throw new Error('二元三次直线坐标超过编码预算');
    return row.map(s=>s.replace(/^alg\(/,'alg(extended;'));
  });
}

function timesExpr(q:string,x:string){
  return x==='0'||q==='0'?'0':q==='1'?x:'('+q+')*('+x+')';
}
function sum(x:string,y:string){return x==='0'?y:y==='0'?x:'('+x+')+('+y+')';}

function frameMap(kernel:KernelPort,e:Equation,blocks?:Mat){
  const base=e.frame?frameMatrix(kernel,e.frame).entries:undefined;
  const rows=base&&blocks?new Linear(kernel).mul(base,blocks):base??blocks;
  if(!rows)return {image:(p:Z[])=>p};
  if(blocks&&new Linear(kernel).rank(rows)!==4)return;
  if(rows.flat().some(z=>components(z)[1]!=='0'||!rational.test(components(z)[0])))return;
  const mat=rows.map(row=>row.map(z=>coefficient(components(z)[0])));
  const indices=axes.flatMap(i=>axes.slice(i+1).map(j=>[i,j]));
  const transform=(order:readonly number[])=>indices.map(([i,j])=>indices.map(([k,l])=>
    difference(times(mat[i][order[k]],mat[j][order[l]]),times(mat[i][order[l]],mat[j][order[k]]))));
  const minors=transform(axes).map(row=>row.map(encode));
  const image=(p:Z[])=>minors.map((row):Z=>{
    const part=(k:number)=>row.reduce((s,c,j)=>sum(s,timesExpr(c,components(p[j])[k])),'0');
    const x=part(0),y=part(1);
    return y==='0'?x:[x,y];
  });
  return {image,transform};
}

// The relative phase multiplies M by -1/2 and adds i sqrt(3 D_A) N/2.
// A common phase multiplies the whole graph, and its determinant by
// the square of that phase. No square roots enter the eliminant.
function realHessianGraphs(A:Split,B:Split,order:number[]){
  const pair=graphs(A,B);
  if(!pair)return;
  const lines:Z[][]=[],root='sqrt('+encode(A.D)+')';
  for(const row of pair)for(const t of [0,1,-1])for(const k of [0,1,-1]){
    function entry(i:number):Z{
      const m=row[i],n=row[i+4];
      if(!t&&!k)return m;
      if(!t)return [timesExpr('-1/2',m),timesExpr(k+'/2*sqrt(3)',m)];
      if(!k)return [timesExpr('-1/2',m),timesExpr(t+'/2*sqrt(3)*'+root,n)];
      return [sum(timesExpr('1/4',m),timesExpr((-3*t*k)+'/4*'+root,n)),
        sum(timesExpr((-k)+'/4*sqrt(3)',m),timesExpr((-t)+'/4*sqrt(3)*'+root,n))];
    }
    const d:Z=k?[timesExpr('-1/2',row[8]),timesExpr((-k)+'/2*sqrt(3)',row[8])]:row[8];
    lines.push(['1',entry(1),entry(3),neg(entry(0)),neg(entry(2)),d]);
  }
  return {order,lines,shared:undefined};
}

const neg=(z:Z):Z=>typeof z==='string'?timesExpr('-1',z):[timesExpr('-1',z[0]),timesExpr('-1',z[1])];
export function pairedCubics(kernel:KernelPort,e:Equation,a:Equation['terms'],b:Equation['terms'],
    order:number[],joins:SurfaceLine[],blocks?:Mat){
  if(joins.length!==9||a.length+b.length!==e.terms.length||
     e.terms.some(t=>t.coefficient.length>40))return;
  const A=split(a,order[1]),B=split(b,order[3]);
  const frame=frameMap(kernel,e,blocks);
  if(!frame)return;
  const family=A&&B?realHessianGraphs(A,B,order):binaryFrameGraphs(a,b,order,frame.transform);
  if(!family||family.lines.length!==18)return;
  const [i,j,k,l]=order;
  const shared=family.shared;
  const left=shared?.left??conjugates(a,j),right=shared?.right??conjugates(b,l);
  if(left||right){
    // Each block has its own cubic. Reuse its one real generator
    // independently even if the other block has three real roots.
    const point=(x:number,y:number,p:Z)=>{
      const h:[Z,Z,Z,Z]=['0','0','0','0'];
      h[x]='1';h[y]=p;
      return h;
    };
    const us=left?.map(p=>point(i,j,p))??[joins[0].u,joins[3].u,joins[6].u];
    const vs=right?.map(p=>point(k,l,p))??joins.slice(0,3).map(row=>row.v);
    joins=us.flatMap(u=>vs.map(v=>({u,v})));
  }
  // In the recovered coordinates both the original frame and the split
  // basis are applied together by the same exterior-square map.
  const verified=certifiedLineFamily(kernel,blocks?{...e,frame:undefined}:e,joins,'local');
  if(verified.status!=='valid'||verified.value.lineFamily?.members.length!==9)return;
  const members=verified.value.lineFamily.members.map(({plucker,multiplicity})=>({
    plucker:blocks?frame.image([...plucker]):plucker,multiplicity}));
  const pos=axes.map(i=>family.order.indexOf(i));
  function transport(row:Z[]){
    const local=[row.slice(0,3),row.slice(3,5),row.slice(5)];
    return frame!.image(pos.flatMap((i,m)=>pos.slice(m+1).map(j=>i<j?local[i][j-i-1]:neg(local[j][i-j-1]))));
  }
  for(const row of family.lines){
    const plucker=Array.isArray(row)?transport(row):row.world;
    if(plucker.flat().some(s=>s.length>mathLimits.scalar))return;
    members.push({plucker,multiplicity:1});
  }
  return pluckerFamily(kernel,members);
}
