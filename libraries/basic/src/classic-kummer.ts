import type {Equation,ExactComplexInput as Z,HomogeneousInput as H} from '@projective3d/contracts';
import {Ring,coefficient,encode,plus,times,univariate as q,type Rational as Q} from '@projective3d/library';

const axes=[0,1,2,3];
const dot=(a:Q[],b:Q[])=>a.reduce((sum,c,i)=>plus(sum,times(c,b[i])),q.zero);
const point=(a:Q[]):H=>[encode(a[0]),encode(a[1]),encode(a[2]),encode(a[3])];
function read(x:Z){
  const [re,im]=typeof x==='string'?[x,'0']:x;
  if(im!=='0'||!/^[-+]?\d+(?:\/[1-9]\d*)?$/.test(re)||re.length>1024)
    throw new Error('Kummer 构型需要预算内的有理实系数');
  return coefficient(re);
}
function determinant(rows:Q[][]):Q{
  if(rows.length===1)return rows[0][0];
  return rows[0].reduce((s,a,i)=>{
    if(!a[0])return s;
    const minor=rows.slice(1).map(row=>row.filter((_,j)=>i!==j));
    return plus(s,times(i%2?q.negate(a):a,determinant(minor)));
  },q.zero);
}

// Two independent double transpositions and even sign changes modulo -I.
// This projective group has order 16. Its orbit on dual coordinates gives
// the tropes, since exactly six representatives are skew-symmetric.
function orbit(p:Q[]){
  return axes.flatMap(i=>axes.map(j=>axes.map(k=>{
    const a=p[k^i];
    return (k&j)===1||(k&j)===2?q.negate(a):a;
  })));
}
function distinct(rows:Q[][]){
  return new Set(rows.map(row=>{
    const pivot=row.find(x=>x[0])!;
    return row.map(x=>encode(q.divide(x,pivot))).join();
  })).size===rows.length;
}
const monomials=[
  ['4000','0400','0040','0004'],['2200','0022'],['2020','0202'],['2002','0220'],['1111']
].map(group=>group.map(term=>[...term].map(Number)));
function derivative(p:Q[],powers:number[],indices:number[]){
  const remaining=powers.slice();
  let result=q.one;
  for(const i of indices){
    if(!remaining[i])return q.zero;
    result=times(result,[BigInt(remaining[i]--),1n]);
  }
  remaining.forEach((power,i)=>{for(let j=0;j<power;j++)result=times(result,p[i]);});
  return result;
}

export function kummerModel(parameters:readonly string[]){
  const seed=[q.one,...parameters.map(read)];
  const nodes=orbit(seed);
  const failure='参数退化, 无法确定具有 16 个普通二重点的 Kummer 曲面';
  if(!distinct(nodes)||nodes.filter(x=>!dot(seed,x)[0]).length!==6)throw new RangeError(failure);
  // Invariant quartics span five dimensions. Requiring the gradient at
  // (1:p:q:r) to vanish determines their coefficients up to common scale.
  const row=(...indices:number[])=>monomials.map(group=>group.reduce((s,p)=>plus(s,derivative(seed,p,indices)),q.zero));
  const gradient=axes.map(i=>row(i));
  const coefficients=monomials.map((_,i)=>{
    const minor=determinant(gradient.map(r=>r.filter((_,j)=>j!==i)));
    return i%2?q.negate(minor):minor;
  });
  const pivot=coefficients.find(x=>x[0]);
  if(!pivot)throw new RangeError(failure);
  const normal=coefficients.map(x=>q.divide(x,pivot));
  // x_1=1 is a chart at the seed. The other fifteen tangent cones are
  // carried by projective symmetries, so this certifies all sixteen ranks.
  const free=[1,2,3];
  if(gradient.some(r=>dot(r,normal)[0])||!determinant(free.map(i=>free.map(j=>dot(row(i,j),normal))))[0])
    throw new RangeError(failure);
  const terms=monomials.flatMap((group,i)=>normal[i][0]?group.map(powers=>({powers,coefficient:encode(normal[i])})):[]);
  if(terms.some(t=>t.coefficient.length>1024))throw new Error('Kummer 方程系数超出预算');
  return {equation:{degree:4,terms},tropeSeed:point(seed),singularCandidates:nodes.map(point)};
}

function doubledConic(e:Equation,plane:Q[]){
  const ring=new Ring([...'xyzw']);
  const f=e.terms.reduce((p,t)=>ring.sum(p,ring.term([...t.powers],read(t.coefficient))),new Map());
  const h=plane.reduce((p,c,i)=>ring.sum(p,ring.scale(ring.variable(i),c)),new Map());
  const section=ring.monic(ring.divide(f,[h]).r);
  if(!section.size)return false;
  // Reconstruct the monic root in lex order. If Q=A+B has a known
  // leading part A, the next term is LT(section-A^2)/(2 LT(A)).
  const lead=ring.leading(section).powers.map(n=>n/2);
  if(!lead.every(Number.isInteger))return false;
  let root=ring.term(lead);
  for(let i=0;i<6;i++){
    const residual=ring.sub(section,ring.mul(root,root));
    if(!residual.size){
      const eliminated=plane.findIndex(c=>c[0]!==0n),free=axes.filter(j=>j!==eliminated);
      const hessian=free.map(j=>free.map(k=>ring.derivative(ring.derivative(root,j),k).values().next().value?.value??q.zero));
      return !!determinant(hessian)[0];
    }
    const term=ring.leading(residual),powers=term.powers.map((n,j)=>n-lead[j]);
    if(powers.some(n=>n<0))return false;
    root=ring.sum(root,ring.term(powers,times(term.value,[1n,2n])));
  }
  return false;
}

export function kummerPlanes(e:Equation,seed:H,points:readonly H[],image:(p:H)=>H){
  const planes=orbit(seed.map(read)).map(p=>image(point(p)));
  const nodes=points.map(p=>p.map(read)),rows=planes.map(h=>h.map(read));
  if(e.degree!==4||nodes.length!==16||!distinct(rows)||!distinct(nodes))throw new Error('Kummer 构型不完整');
  const counts=nodes.map(()=>0);
  for(const h of rows){
    let count=0;
    nodes.forEach((p,i)=>{if(!dot(h,p)[0]){counts[i]++;count++;}});
    if(count!==6||!doubledConic(e,h))throw new Error('Kummer 双切平面未通过关联或完全平方核验');
  }
  if(counts.some(n=>n!==6))throw new Error('Kummer 结点关联矩阵不满足每列六次');
  return planes;
}
