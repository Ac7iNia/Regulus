import type {Equation,ExactComplexInput as Z,HomogeneousInput as H,KernelPort} from '@projective3d/contracts';
import {coefficient,Ring,times,univariate as poly,type Rational as Q} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';
import {add,baseAlgebra,embeddings,extend,inverse,neg,one,scale,sub,zero,type Algebra,type P} from './fano-resolvent.ts';
import {frameMatrix,pluckerFamily} from './classic-lines.ts';
import type {Box,ComplexBox} from './fano-interval.ts';
import {Linear} from './projective/dynamics-linear.ts';

type C=[P,P];
const real=(p:P):C=>[p,[]];
const unit=real([one]),empty=real([]);
const sum=([a,b]:C,[c,d]:C):C=>[add(a,c),add(b,d)];
const timesQ=([a,b]:C,q:Q):C=>[scale(a,q),scale(b,q)];
const integer=(x:number):Q=>[BigInt(x),1n];
const half:Q=[1n,2n];
const twice=(a:P)=>scale(a,integer(2));
const four=(a:P)=>scale(a,integer(4));
const squareRoot=(k:Algebra,p:P)=>extend(k,[p,[]]);
const product=({mul}:Algebra)=>([a,b]:C,[c,d]:C):C=>[sub(mul(a,c),mul(b,d)),add(mul(a,d),mul(b,c))];
type Sample=ReturnType<typeof embeddings>[number];
type Push=(k:Algebra,s:Sample,radicals:P[],u:C[],v:C[])=>void;

// In a pencil through the coordinate line x=z=0, put r=z/x. A whole
// family of cubic bundles has residual conic
//     r y²+w²+D(r)y+E(r)w+G(r)=0.
// Its discriminant f=D²+rE²-4rG has five simple finite roots. In addition
// to the ten factors over these roots, all sections disjoint from the
// distinguished line are graphs y=a+b r, w=c+d r. With r=-t² the graph
// condition is precisely Q(t)Q(-t)=f(-t²) for
//     Q(t)=D(r)+2r(a+b r)+t(E(r)+2(c+d r)).
// Select one sign above each root of f, with prescribed product. Thus
// there are 16 distinct sections, and a full set needs no Galois closure.
function pencil(e:Equation){
  if(e.degree!==3)return;
  for(const x of axes)for(const z of axes)if(x!==z)for(const y of axes)if(y!==x&&y!==z){
    const w=axes.find(i=>i!==x&&i!==y&&i!==z)!;
    const D:P=[zero,zero,zero],E:P=[zero,zero,zero],G:P=[zero,zero,zero,zero];
    let a=zero,b=zero,ok=true;
    for(const {powers:p,coefficient:c} of e.terms){
      const q=coefficient(c);
      if(p[y]===2&&p[z]===1)a=q;
      else if(p[w]===2&&p[x]===1)b=q;
      else if(p[y]+p[w]>1){ok=false;break;}
      else (p[y]?D:p[w]?E:G)[p[z]]=q;
    }
    if(!ok||!a[0]||!b[0]||!D[0][0]||!E[2][0])continue;
    // Reparametrize z=(b/a)r to equalize the two conic coefficients.
    const slope=poly.divide(b,a);
    for(const row of [D,E,G]){
      let q=poly.divide(one,b);
      for(let i=0;i<row.length;i++){row[i]=times(row[i],q);q=times(q,slope);}
    }
    const f=scale(add(poly.product(D,D),[zero,...sub(poly.product(E,E),four(G))]),poly.divide(one,times(E[2],E[2])));
    if(f.length!==6||poly.common(f,f.slice(1).map((q,i)=>times(q,integer(i+1)))).length!==1)continue;
    if(f.some(([n,d])=>n.toString(2).length+d.toString(2).length>48))continue;
    return {axes:[x,y,z,w],slope,D,E,f,k:poly.divide(D[0],E[2])};
  }
}

type Pencil=NonNullable<ReturnType<typeof pencil>>;

// A two-element subset has sum U and product V. The remainder of f by
// r²-Ur+V has coefficients V²-MV+N and (2U+a)V²-(U³+aU²+bU+c)V+e.
// Eliminate V linearly, then keep its value in the degree-ten algebra.
function pairs(ring:Ring,[e,d,c,b,a]:P){
  const mul=poly.product;
  const M=[b,times(integer(2),a),integer(3)],N=[d,c,b,a,one],T=[a,integer(2)];
  const C=sub(mul(T,M),[c,b,a,one]),D=sub(mul(T,N),[e]);
  const p=add(mul(D,D),mul(C,sub(mul(N,C),mul(M,D))));
  const base=baseAlgebra(p),U=base.x,V=base.mul(D,inverse(ring,base,C));
  if(base.size!==10||add(sub(base.mul(V,V),base.mul(M,V)),N).length)throw new Error('判别式的根对未能完整分离');
  return {base,U,V};
}

// Split the singular conic at r into the two lines
// D(r)+2r y+t(E(r)+2w)=0, t²=-r. The two conjugate roots in a
// nonreal pair have 4V-U²>0. Use real radicals above that pair.
function factors(ring:Ring,p:Pencil,pair:ReturnType<typeof pairs>,push:Push){
  function emit(K:Algebra,s:Sample,radicals:P[],t:C){
    const mul=product(K),r=timesQ(mul(t,t),integer(-1));
    const at=(q:P)=>q.reduceRight<C>((h,x)=>sum(mul(r,h),real([x])),empty);
    const reciprocal=timesQ(at(p.f.slice(1)),poly.divide(integer(-1),p.f[0]));
    const shift=timesQ(sum(mul(t,mul(at(p.D),reciprocal)),timesQ(at(p.E),integer(-1))),half);
    push(K,s,radicals,[empty,unit,empty,t],[unit,empty,r,shift]);
  }
  const field=baseAlgebra(p.f);
  for(const s of embeddings(ring,field)){
    const sign=s.sign(field.x),radical=scale(field.x,integer(sign)),K=squareRoot(field,radical);
    for(const t of [K.x,neg(K.x)])emit(K,s,[radical],sign<0?real(t):[[],t]);
  }
  const {base,U,V}=pair,disc=sub(four(V),base.mul(U,U));
  for(const s of embeddings(ring,base))if(s.sign(disc)>0){
    const n=squareRoot(base,V),a=sub(twice(n.x),U),b=add(twice(n.x),U);
    const A=squareRoot(n,a),B=squareRoot(A,b);
    for(const x of [A.x,neg(A.x)])for(const y of [B.x,neg(B.x)])
      emit(B,s,[V,a,b],[scale(x,half),scale(y,half)]);
  }
}

// Select one sign over each root. Conjugation flips either two or four
// selected signs, or none. Write Q/E2 = H J with H real and
// conjugate(J(t))=J(-t) for the factor whose signs flip. A real Q can
// also arise from the four-sign resolvent with imaginary sigma.
type Graph=(K:Algebra,s:Sample,radicals:P[],q:C[])=>void;
function twoSigns(ring:Ring,p:Pencil,pair:ReturnType<typeof pairs>,emit:Graph){
  // H=t³+h2 t²+h1 t+h0, J=t²+i sigma t+j. j²=V, h0*j=k.
  // For f/(r²-Ur+V)=r³+A r²+B r+C, lambda=h2*h0 solves
  // (lambda²-CA)²=4C²(2 lambda+B).
  const {base,U,V}=pair,{mul}=base;
  const [,,c,b,a]=p.f;
  const A=add([a],U),B=sub(add([b],mul(A,U)),V),C=sub(add([c],mul(B,U)),mul(A,V));
  const CA=mul(C,A),C2=mul(C,C);
  const R=extend(base,[sub(four(mul(C2,B)),mul(CA,CA)),twice(four(C2)),twice(CA),[]]);
  const L=R.x,h1=scale(sub(R.mul(R.mul(L,L),inverse(ring,base,C)),A),half);
  const delta=sub(R.mul(U,U),four(V));
  for(const s of embeddings(ring,R)){
    if(s.sign(V)<=0)continue;
    const J=squareRoot(R,V);
    for(const sign of [-1,1]){
      // sigma²=U-2j. Squaring the inequality is safe after checking U.
      if(sign>0?s.sign(U)<=0||s.sign(delta)<=0:s.sign(U)<0&&s.sign(delta)>=0)continue;
      const j=scale(J.x,integer(sign)),h0=scale(J.mul(j,inverse(ring,base,V)),p.k);
      const h2=scale(J.mul(L,j),poly.divide(one,p.k));
      const radicand=sub(U,twice(j)),K=squareRoot(J,radicand);
      for(const sigma of [K.x,neg(K.x)])emit(K,s,[V,radicand],[
        [K.mul(h1,j),K.mul(sigma,h0)],[add(K.mul(h2,j),h0),K.mul(sigma,h1)],
        [add(j,h1),K.mul(sigma,h2)],[h2,sigma]]);
    }
  }
}

function fourSigns(ring:Ring,p:Pencil,emit:Graph){
  // H=t+h, J=t⁴+i sigma t³+lambda t²+i tau t+j, hj=k.
  // For f/(r+h²)=r⁴+A r³+B r²+C r+j², compare even coefficients:
  // sigma²=-A-2 lambda, tau²=-C-2 lambda j, 2 sigma tau=B-2j-lambda².
  const [e,d,c,b,a]=p.f;
  const base=baseAlgebra([poly.negate(e),zero,d,zero,poly.negate(c),zero,b,zero,poly.negate(a),zero,one]);
  const {mul,x:h}=base,H=mul(h,h),j=scale(inverse(ring,base,h),p.k);
  const A=sub([a],H),B=sub([b],mul(A,H)),C=sub([c],mul(B,H)),M=sub(B,twice(j));
  const R=extend(base,[sub(four(mul(A,C)),mul(M,M)),twice(four(add(C,mul(A,j)))),twice(add(M,four(twice(j)))),[]]);
  const L=R.x,S=neg(add(A,twice(L)));
  const factor=scale(R.mul(sub(M,R.mul(L,L)),inverse(ring,R,S)),half);
  for(const s of embeddings(ring,R)){
    const sign=s.sign(S);
    if(!sign)throw new Error('母线图像的共轭分解退化');
    const radicand=scale(S,integer(sign)),K=squareRoot(R,radicand);
    for(const x of [K.x,neg(K.x)]){
      const y=K.mul(x,factor);
      const part=(u:P,v:P):C=>sign>0?[u,v]:real(add(u,v));
      emit(K,s,[radicand],[part(j,K.mul(h,y)),part(K.mul(h,L),y),part(L,K.mul(h,x)),part(h,x)]);
    }
  }
}

// Check every binary coefficient before lifting, without materializing a
// product field between unrelated roots of the same quintic.
function certify(e:Equation,K:Algebra,u:C[],v:C[]){
  const mul=product(K),result=[empty,empty,empty,empty];
  for(const {powers,coefficient:c} of e.terms){
    let terms=[real([coefficient(c)])];
    for(const i of axes)for(let j=0;j<powers[i];j++){
      const next:C[]=Array(terms.length+1).fill(empty);
      terms.forEach((z,h)=>{
        next[h]=sum(next[h],mul(z,u[i]));
        next[h+1]=sum(next[h+1],mul(z,v[i]));
      });
      terms=next;
    }
    terms.forEach((z,i)=>{result[i]=sum(result[i],z);});
  }
  if(result.flat().some(p=>p.length))throw new Error('母线图像代回原曲面有非零系数');
}

type Projection<T>=(K:Algebra,encode:(p:P)=>string,preview:()=>((p:P)=>number),u:C[],v:C[],p:Pencil,
  enclose?:()=>((q:P)=>Box))=>T;
function normBundle<T>(e:Equation,project:Projection<T>){
  const p=pencil(e);
  if(!p)return;
  const ring=new Ring(['r']),pair=pairs(ring,p.f);
  const rows:T[]=[];
  const local=(w:C[])=>axes.map(i=>{const j=p.axes.indexOf(i);return j===2?timesQ(w[j],p.slope):w[j];});
  const base=baseAlgebra([zero,one]),l=local([empty,unit,empty,empty]),m=local([empty,empty,empty,unit]);
  certify(e,base,l,m);
  rows.push(project(base,q=>poly.encode(q[0]??zero),()=>q=>q.length?Number(q[0][0])/Number(q[0][1]):0,l,m,p));
  const push:Push=(K,s,radicals,u,v)=>{
    const a=local(u),b=local(v);
    certify(e,K,a,b);
    rows.push(project(K,s.encode(radicals),()=>s.preview(radicals),a,b,p,()=>s.enclose(radicals)));
  };
  factors(ring,p,pair,push);
  if(rows.length!==11)throw new Error('判别式的退化纤维计数不符');
  const graph:Graph=(K,s,radicals,q)=>{
    const [c,a,d,b]=q.map((z,i)=>timesQ(sum(timesQ(z,p.E[2]),real([
      i===0?poly.negate(p.E[0]):i===1?p.D[1]:i===2?p.E[1]:poly.negate(p.D[2])])),i===1||i===2?poly.negate(half):half));
    push(K,s,radicals,[unit,a,empty,c],[empty,b,unit,d]);
  };
  twoSigns(ring,p,pair,graph);
  fourSigns(ring,p,graph);
  if(Number(rows.length)!==27)throw new Error('判别式的母线图像计数不符');
  return rows;
}

function encodeValue(encode:(p:P)=>string,[x,y]:C):Z{
  return y.length?[encode(x),encode(y)]:encode(x);
}

// The graph and conic charts already have rational, nonzero pivot minors.
// Compute all six exterior coordinates before the dense change of basis.
// A real frame preserves conjugation and the independence of u and v.
export type NormWitness={boxes:ComplexBox[];world:[H,H];preview:number[][];
  fibre?:{axisPlane:H;t:Z};graph?:[H,H]};
export function normCubicFamily(kernel:KernelPort,e:Equation,witnesses?:NormWitness[]){
  if(e.degree!==3)return;
  const frame=e.frame?frameMatrix(kernel,e.frame).entries:undefined;
  const matrix=frame?.map(row=>row.map(z=>{
    const s=typeof z==='string'?z:z[0];
    if(!/^-?\d+(?:\/\d+)?$/.test(s))throw new Error('判别式母线图像需要有理标架');
    return coefficient(s);
  }));
  const inverse=witnesses&&frame?new Linear(kernel).inv(frame).map(row=>row.map(z=>coefficient(typeof z==='string'?z:z[0]))):undefined;
  const image=(p:C[])=>matrix?matrix.map(row=>row.reduce<C>((y,q,i)=>sum(y,timesQ(p[i],q)),empty)):p;
  const members=normBundle(e,(K,encode,preview,u,v,p,enclose)=>{
    const a=image(u),b=image(v),mul=product(K),values:C[]=[];
    for(const i of axes)for(const j of axes)if(i<j){
      const [x,y]=mul(a[i],b[j]),[z,w]=mul(a[j],b[i]);
      values.push([sub(x,z),sub(y,w)]);
    }
    const plucker=values.map(z=>encodeValue(encode,z));
    if(witnesses){
      const bound=enclose?.()??((q:P):Box=>{
        const [n,d]=q[0]??zero,x=(n<<64n)/d;
        return [x-1n,x+1n];
      });
      const boxes:ComplexBox[]=[];
      for(const i of axes)for(const j of axes)if(i<j){
        const [x,y]=mul(u[i],v[j]),[z,w]=mul(u[j],v[i]);
        boxes.push([bound(sub(x,z)),bound(sub(y,w))]);
      }
      const point=(c:C[])=>c.map(z=>encodeValue(encode,z)) as unknown as H;
      const patch=[a,b].map(row=>row.map(([q])=>{
        const [l,r]=bound(q);
        return Number(l+r)*2**-65;
      }));
      const witness:NormWitness={boxes,world:[point(a),point(b)],preview:patch};
      const [x,y,z,w]=p.axes;
      // Collapse the inverse-frame linear combinations in each section's
      // own field before multiplying by a direction from another field.
      function dual(X:C,Y:C,Z:C,W:C){
        const row:C[]=[];
        row[x]=X;row[y]=Y;row[z]=Z;row[w]=W;
        return point(inverse?axes.map(i=>row.reduce<C>((s,q,j)=>sum(s,timesQ(q,inverse[j][i])),empty)):row);
      }
      const minus=integer(-1);
      if(witnesses.length>0&&witnesses.length<=10)
        witness.fibre={t:encodeValue(encode,u[w]),axisPlane:dual(timesQ(v[z],minus),empty,unit,empty)};
      if(witnesses.length>10)witness.graph=[
        dual(u[y],real([minus]),timesQ(v[y],poly.divide(one,p.slope)),empty),
        dual(timesQ(u[w],minus),empty,timesQ(v[w],poly.divide(minus,p.slope)),unit)
      ];
      witnesses.push(witness);
    }
    const estimate=values.every(z=>!z[1].length)?preview():undefined;
    return {plucker,multiplicity:1,preview:estimate?values.map(([q])=>estimate(q)):undefined};
  });
  const result=members&&pluckerFamily(kernel,members);
  return result?.status==='valid'?{...result,value:{...result.value,fanoSource:structuredClone(e)}}:result;
}
