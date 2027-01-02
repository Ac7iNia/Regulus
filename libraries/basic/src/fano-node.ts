import type {Equation,KernelPort} from '@projective3d/contracts';
import {coefficient,isolatedNonRealDisks,plus,Ring,standardBoxes,supportParameter,times,
  univariate as u,withRingBudget,type Polynomial as P,type Rational as Q} from '@projective3d/library';
import {independentFrame,LineFrameError,rationalLineForm} from './classic-lines.ts';
import {cuspBranches} from './fano-cusp.ts';
import {axes,pair,rational} from './singular-polynomial.ts';

const zero=u.zero,one=u.one;
const indices=[0,1,2];
const scalar=(p:P)=>p.get('0,0,0')?.value??zero;
const limit=1n<<8192n;
export type NodePair={nodes:Q[][];frame?:Q[][];square?:Q};
function checked(x:Q){
  if(x[0]<=-limit||x[0]>=limit||x[1]>=limit)throw new Error('二重点投影系数超过预算');
  return x;
}
function determinant(m:Q[][]){
  const [a,b,c]=m;
  return indices.reduce((s,i)=>{
    const j=(i+1)%3,k=(i+2)%3;
    const minor=u.difference(times(b[j],c[k]),times(b[k],c[j]));
    return plus(s,times(a[i],minor));
  },zero);
}
function vanishes(p:P,x:Q[]){
  let sum=zero;
  for(const {value,powers} of p.values()){
    let q=value;
    for(let j=0;j<x.length;j++)for(let k=0;k<powers[j];k++)q=times(q,x[j]);
    sum=plus(sum,q);
  }
  return !sum[0];
}

// In a chart containing a unique A1 or A2 the gradient quotient has
// length one or two respectively, with one rational support point.
// The subsequent projection must still certify the entire surface.
function project(e:Equation,r:Ring,kind?:'node'|'cusp',pair?:NodePair){
  const ambient=r.fork(['x','y','z','w']);
  const form:P=new Map();
  for(const t of e.terms)ambient.append(form,[...t.powers],coefficient(t.coefficient));
  const gradient=axes.map(i=>ambient.derivative(form,i));
  for(const h of [3,2,1,0]){
    const other=axes.filter(i=>i!==h);
    function restrict(p:P,atZero=false){
      const out:P=new Map();
      for(const {value,powers} of p.values())if(!atZero||!powers[h])
        r.append(out,other.map(i=>powers[i]),value);
      return out;
    }
    const basis=r.basis(gradient.map(p=>restrict(p)));
    const {rank,degree}=standardBoxes(r,basis);
    if(rank!==0||degree!==1n&&degree!==2n)continue;
    if(kind==='node'&&degree!==1n||kind==='cusp'&&degree!==2n)continue;
    let node:Q[];
    if(degree===1n)node=indices.map(i=>scalar(r.divide(r.variable(i),basis).r));
    else {
      const {f,coords}=supportParameter(r,basis,2);
      // A reduced pair in the same chart can never be the unique A1
      // or A2. Retain both candidates for a separate pencil proof.
      if(pair&&f.length===3){
        for(const t of u.rationalRoots(f)){
          const point=coords.map(q=>u.valueAt(q,t));
          point.splice(h,0,one);
          pair.nodes.push(point);
        }
        // In the nonsplit quadratic chart the two nodes have the form
        // Q +/- sqrt(d) P. Keep the invariant rational basis of PQ.
        if(!pair.nodes.length&&coords.every(q=>q.length<=2)){
          const mid=u.divide(u.negate(f[1]),plus(f[2],f[2]));
          const d=checked(u.difference(times(mid,mid),u.divide(f[0],f[2])));
          if(!d[0])return;
          const P=coords.map(q=>q[1]??zero),Q=coords.map(q=>checked(u.valueAt(q,mid)));
          P.splice(h,0,zero);
          Q.splice(h,0,one);
          pair.square=d;
          pair.nodes.push(P,Q);
        }
        return;
      }
      if(f.length!==2||coords.some(p=>p.length>1))continue;
      node=coords.map(p=>p[0]??zero);
    }
    node.splice(h,0,one);
    // Verify the point by substitution, independently of the chart basis.
    if(!gradient.every(p=>vanishes(p,node)))continue;
    // In X_h=0, Taylor gives F(X+wP)=C(X)+wQ(X) exactly.
    const cubic=restrict(form,true);
    const quadric=gradient.reduce<P>((sum,p,i)=>r.sum(sum,r.scale(restrict(p,true),node[i])),new Map());
    const hessian=indices.map(i=>indices.map(j=>scalar(r.derivative(r.derivative(quadric,i),j))));
    if(!quadric.size||!r.divide(cubic,[quadric]).r.size)return;
    if(determinant(hessian)[0]){
      if(degree===1n)return {node,cubic,quadric,other};
      return;
    }
    if(degree===2n)for(const i of indices)for(const j of indices)if(i<j){
      const a=hessian[i],b=hessian[j];
      if(indices.some(k=>u.difference(times(a[k],b[(k+1)%3]),times(b[k],a[(k+1)%3]))[0]))
        return {node,cubic,quadric,other,rows:[i,j]};
    }
    return;
  }
}

// A line X+tY+t²Z=0 can contain a given projective direction for at
// most two t. Thirteen distinct t thus include a chart covering all six
// base points. A square-free length-six quotient certifies transversality
// by Bézout. In rank two use a pencil through the conic vertex, with
// just two forbidden members (the two components). The vertex is always
// excluded, so six simple points certify C(vertex)!=0. A shared component
// would give an infinite intersection or at most three visible points.
function directions(r:Ring,Q:P,C:P,rows?:number[],boundary?:(point:Q[])=>void){
  for(let i=0;i<(rows?3:13);i++){
    const t=BigInt(i%2?(i+1)/2:-i/2);
    const chart=rows?r.sum(r.derivative(Q,rows[0]),r.scale(r.derivative(Q,rows[1]),[t,1n])):
      r.sum(r.variable(0),r.sum(r.scale(r.variable(1),[t,1n]),r.scale(r.variable(2),[t*t,1n])));
    const basis=r.basis([Q,C,r.sub(chart,r.scalar())]);
    const {rank,degree}=standardBoxes(r,basis);
    if(rank!==0||degree!==6n)continue;
    const {f,coords}=supportParameter(r,basis,6);
    // Only one singular point was visible in the original affine
    // chart. A second node lies in its plane at infinity, where it
    // is a singular point of C on Q. Its direction is the double
    // base point among five distinct directions.
    if(boundary&&f.length===6){
      const gradient=indices.map(j=>r.derivative(C,j));
      for(const t of u.rationalRoots(f)){
        const x=coords.map(p=>u.valueAt(p,t));
        if(gradient.every(p=>vanishes(p,x)))boundary(x);
      }
    }
    if(f.length!==7)return;
    const data=u.decompose(f);
    if(data.factors.length!==1||data.factors[0].multiplicity!==1)return;
    const real=data.roots.length,disks=isolatedNonRealDisks(f,6-real,r);
    if(!disks)return;
    const roots=[...data.roots.map(({interval})=>({interval:interval.map(u.encode)})),
      ...disks.map(disk=>({disk}))];
    const conjugate=roots.map((_,i)=>i<real?i:real+((i-real)^1));
    return {f,coords,roots,conjugate};
  }
}

function lines(r:Ring,m:Q[][],projection:NonNullable<ReturnType<typeof project>>,pair?:NodePair){
  const {node,other,cubic,quadric,rows}=projection;
  const support=directions(r,quadric,cubic,rows,pair&&!rows?point=>{
    pair.nodes.push(node,axes.map(i=>point[other.indexOf(i)]??zero));
  }:undefined);
  if(!support)return;
  const {f,coords,roots,conjugate}=support;
  const mul=(a:u.Poly,b:u.Poly)=>{
    r.spend(2*a.length*b.length+1);
    return u.divRem(u.product(a,b),f).r.map(checked);
  };
  function at(p:P){
    let sum:u.Poly=[];
    for(const {value,powers} of p.values()){
      let q=[value];
      for(const j of indices)for(let k=0;k<powers[j];k++)q=mul(q,coords[j]);
      sum=u.add(sum,q);
    }
    return sum.map(checked);
  }
  if(at(quadric).length||at(cubic).length)return;
  const vertex=m.map(row=>checked(row.reduce((s,x,i)=>plus(s,times(x,node[i])),zero)));
  const rays=m.map(row=>other.reduce<u.Poly>((sum,j,i)=>u.add(sum,u.scale(coords[i],row[j])),[]).map(checked));
  const dQ=indices.map(i=>at(r.derivative(quadric,i)));
  const dC=indices.map(i=>at(r.derivative(cubic,i)));
  const branches=rows?cuspBranches(r,f,roots,dQ[rows[1]],mul):undefined;
  if(rows&&!branches)return;

  // For distinct base points A,B, not on a common component line of
  // Q, Q(sA+tB)=q st with q nonzero. Also C(sA+tB)=st(us+vt).
  // Hence the two points qA-uP and qB-vP span the unique lift of AB.
  // Keep the two conjugate parameters independent in the tensor basis.
  // No pointwise division or join of algebraic number fields is needed.
  const secant=rays.map((row,h)=>{
    const result=Array.from({length:6},()=>Array<Q>(6).fill(zero));
    for(const i of indices){
      const left=u.add(mul(row,dQ[i]),u.scale(dC[i],u.negate(vertex[h])));
      r.spend(left.length*coords[i].length);
      left.forEach((x,j)=>coords[i].forEach((y,k)=>{
        result[j][k]=checked(plus(result[j][k],times(x,y)));
      }));
    }
    return result.map(q=>q.map(u.encode));
  });

  // Every line missing P projects to a line on which Q divides C.
  // Tangency to Q would force a common tangent at a base point, excluded
  // above. In rank two no projected line can meet the conic vertex
  // where C is nonzero, leaving exactly the nine cross-component pairs.
  //
  // A ray deforms as s(P+U)+t(A+V), U,V in a complement of A in the
  // projection plane. Three restriction equations have independent
  // linear parts dQ.U, dQ.V+dC.U, dC.V by transversality at A. After
  // eliminating them the s^3 equation Q(U)+C(U) has order >=2 in the
  // remaining parameter. In rank two the tangent plane dQ.U=0 is a
  // component of Q, so its order is >=3. The resulting lower bounds
  // 6*2+15 or 6*3+9 attain c4(Sym^3 S*)=27 on the Grassmannian.
  const slots=roots.map((_,i)=>({indices:[i],multiplicity:branches?3:2,real:i===conjugate[i]}));
  for(let i=0;i<6;i++)for(let j=i+1;j<6;j++)if(!branches||branches[i]!==branches[j])
    slots.push({indices:[i,j],multiplicity:1,real:conjugate[i]===j||conjugate[i]===i&&conjugate[j]===j});
  return {polynomial:f.map(u.encode),roots,conjugate,node:vertex.map(u.encode),
    directions:rays.map(p=>p.map(u.encode)),secant,lines:slots};
}

export function projectedCubicConfiguration(kernel:KernelPort,e:Equation,kind?:'node'|'cusp',candidates?:NodePair){
  if(e?.degree!==3||!Array.isArray(e.terms)||e.terms.length>20||!rationalLineForm(e))return;
  return withRingBudget(()=>{
    let frame;
    try{frame=independentFrame(kernel,e);}
    catch(error){
      if(error instanceof LineFrameError)return;
      throw error;
    }
    if(frame?.some(row=>row.some(z=>!rational.test(pair(z)[0])||pair(z)[1]!=='0')))return;
    const m=frame?.map(row=>row.map(z=>checked(coefficient(pair(z)[0]))))??
      axes.map(i=>axes.map(j=>i===j?one:zero));
    if(candidates)candidates.frame=m;
    const r=new Ring(['x','y','z'],'grevlex'),data=project(e,r,kind,candidates);
    if(data)return lines(r,m,data,candidates);
  });
}

/** A cubic with a unique ordinary double point and six transverse
 * base directions. Indices start at zero. A singleton i denotes the
 * world line through node and directions(root_i). A pair i,j denotes
 * the span of secant(root_i,root_j) and secant(root_j,root_i).
 * For each world coordinate the coefficient [a][b] multiplies S^a T^b. */
export function nodalCubicConfiguration(kernel:KernelPort,e:Equation){
  return projectedCubicConfiguration(kernel,e,'node');
}

/** A cubic with a single A2 singularity. The same zero-based indices,
 * world coordinates and tensor convention as nodalCubicConfiguration
 * apply. The field node holds the cusp. Only pairs listed in lines
 * have independent endpoints. */
export function cuspidalCubicConfiguration(kernel:KernelPort,e:Equation){
  return projectedCubicConfiguration(kernel,e,'cusp');
}
