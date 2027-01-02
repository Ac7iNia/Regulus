import type {Equation} from '@projective3d/contracts';
import {certifiedBasis,changeVariables,coefficient,encode,factorForm,intersectIdeals,standardBoxes,
  Ring,saturateIdeal,withRingBudget,type Polynomial as P} from '@projective3d/library';
import {axes,rational} from './singular-polynomial.ts';
import {degree} from './singular-expansion.ts';
import {chartClosure,powerCandidates,sparseCorrection} from './singular-scheme-closure.ts';
import {smoothProjectiveGraph} from './singular-scheme-graph.ts';

// Each layer records an ideal, not a list of sampled points. "Embedded"
// means the entire layer lies on the Jacobian divisor. The other layers
// need not be geometrically irreducible, even over the coefficient field.
type Role='residual'|'embedded'|'mixed'|'correction';
export interface SingularLayer {
  role:Role;
  dimension:number;
  degree:number;
  equations:Equation[];
  support?:Equation[];
  supportDegree?:number;
  smoothSupport?:boolean;
  multiplicity?:number;
  excessLength?:number;
}
export interface SingularScheme {
  divisor?:Equation;
  divisors:{equation:Equation;multiplicity:number}[];
  quotient:Equation[];
  layers:SingularLayer[];
  warning?:string;
}

function polynomial(r:Ring,e:Equation){
  const p:P=new Map();
  for(const {powers,coefficient:c} of e.terms){
    if(powers.length!==4||powers.reduce((a,b)=>a+b,0)!==e.degree)
      throw new Error('奇异分量的生成元必须齐次');
    if(!rational.test(c))throw new Error('奇异分量分解需要有理系数');
    r.append(p,powers.slice(),coefficient(c));
  }
  return p;
}

function equation(p:P,frame?:Equation['frame']):Equation{
  const terms=[...p.values()].map(({powers,value})=>({powers,coefficient:encode(value)}));
  if(!terms.length)throw new Error('奇异分量的生成元不能为零');
  const d=degree(terms[0].powers);
  if(terms.some(t=>degree(t.powers)!==d))throw new Error('奇异分量的生成元必须齐次');
  return {degree:d,terms,...(frame&&{frame})};
}

const unit=(ideal:P[])=>ideal.some(f=>f.has('0,0,0,0'));
const basis=(r:Ring,forms:P[])=>certifiedBasis(r,forms).basis;
const subset=(r:Ring,a:P[],b:P[])=>a.every(p=>!r.divide(p,b).r.size);
const equal=(r:Ring,a:P[],b:P[])=>subset(r,a,b)&&subset(r,b,a);
const outside=(r:Ring,ideal:P[],guards:P[])=>basis(r,saturateIdeal(r,ideal,guards));
// A homogeneous ideal and its leading ideal have the same Hilbert
// function. The Hilbert polynomial transfers here, never smoothness.
function leadingInfo(r:Ring,certified:P[]){
  const boxes=standardBoxes(r,certified),dimension=Math.max(-1,boxes.rank-1);
  const degree=dimension<0?0:Number(boxes.degree);
  if(!Number.isSafeInteger(degree))throw new Error('奇异分量次数超出安全整数范围');
  return {dimension,degree,constant:boxes.constant};
}
const closure=(r:Ring,forms:P[],raw?:P[])=>chartClosure(r,forms,b=>leadingInfo(r,b),undefined,raw);

function minimal(r:Ring,ideal:P[]){
  if(ideal.length<=2)return ideal;
  let reducers:P[]=[];
  const result:P[]=[];
  const order=(p:P)=>degree(r.leading(p).powers);
  if(ideal.every(f=>order(f)===order(ideal[0])))return ideal;
  for(const p of ideal.slice().sort((x,y)=>order(x)-order(y))){
    if(reducers.length&&!r.divide(p,reducers).r.size)continue;
    result.push(p);
    reducers=basis(r,result);
  }
  return result;
}

export function singularLocus(r:Ring,forms:P[]){
  const rows=forms.map(f=>axes.map(i=>r.derivative(f,i)));
  const singular=forms.slice();
  for(const [k,a] of rows.entries())for(const b of rows.slice(0,k))
    for(const i of axes)for(const j of axes)if(i<j){
      const minor=r.sub(r.mul(a[i],b[j]),r.mul(a[j],b[i]));
      if(minor.size)singular.push(minor);
    }
  return singular;
}

// A finite slice by two linear forms makes the homogeneous coordinate
// ring a finite graded module over their polynomial ring. Its rank is
// the degree. If that is already the length modulo the two parameters,
// graded Nakayama gives a surjection from a free module of the same
// rank, hence an isomorphism. This also certifies connectedness over C.
export function freeProjection(r:Ring,forms:P[],degree:number,modulus?:P){
  const plane=r.fork(modulus?['u','v','t']:['u','v'],r.monomialOrder);
  const u=plane.variable(0),v=plane.variable(1),z=plane.scalar([0n,1n]);
  for(const map of [[z,u,v,z],[u,z,z,v],[u,v,plane.sum(u,v),plane.sub(u,v)],
    [u,v,plane.sum(u,plane.scale(v,[2n,1n])),plane.sub(plane.scale(u,[3n,1n]),v)]]){
    const slice=modulus?changeVariables(r,[modulus,...forms],plane,[...map,plane.variable(2)]):
      changeVariables(r,forms,plane,map);
    const all=basis(plane,slice).map(f=>plane.leading(f).powers);
    if(modulus&&all.some(([x,y,t])=>t&&(x||y||t!==r.leading(modulus).powers[4])))continue;
    const heads=all.filter(p=>!p[2]).sort(([a],[b])=>a-b);
    let last=0,height=Infinity,length=0;
    for(const [x,y] of heads){
      if(x>last)length+=(x-last)*height;
      height=Math.min(height,y);
      last=x;
    }
    if(!height&&length===degree)return true;
  }
  return false;
}

// A graded module free over two linear parameters with generator
// degrees a_i >= 0 has Hilbert polynomial d*n + d - sum(a_i).
// Higher constant term rules out every such projection at once.
export function admitsProjection(r:Ring,forms:P[],data:{degree:number;constant:bigint},modulus?:P){
  return data.constant<=BigInt(data.degree)&&freeProjection(r,forms,data.degree,modulus);
}

// Replacing a generator by its square-free product preserves its zero
// locus. The layer itself always keeps the original nonreduced equations.
function support(r:Ring,layer:SingularLayer,frame:Equation['frame']){
  if(layer.dimension!==1||layer.equations.length<2)return;
  const original=layer.equations.map(e=>polynomial(r,e));
  let originalBasis:P[]|undefined;
  function sameSupport(candidate:P[]){
    if(!subset(r,original,candidate))return false;
    originalBasis??=basis(r,original);
    // A successful power-membership test is itself a radical inclusion
    // certificate. Use saturation when the chosen powers do not decide.
    const contained=candidate.every(p=>{
      let q=r.divide(p,originalBasis!).r;
      for(let n=1;q.size&&n<layer.degree&&degree(r.leading(q).powers)<=32;n*=2)
        q=r.divide(r.mul(q,q),originalBasis!).r;
      return !q.size;
    });
    return contained||unit(outside(r,original,candidate));
  }
  let reduced=original.length>2?original:layer.equations.map(e=>{
    const parts=factorForm(e).factors;
    return parts.reduce((v,q)=>r.mul(v,polynomial(r,q.equation)),r.scalar());
  });
  // A generator may become a pure power only modulo its companion.
  // Deflate by rank-drop ideals without losing any reduced component.
  for(let i=0;;i++){
    const data=leadingInfo(r,basis(r,reduced));
    if(data.dimension!==1)return;
    const singular=basis(r,singularLocus(r,reduced));
    const next=leadingInfo(r,singular);
    if(next.dimension<1){
      // Generic smoothness plus unmixedness implies reducedness.
      // A smooth connected projective curve is geometrically irreducible.
      // Otherwise the degree ratio need not measure a common length.
      if(reduced.length!==2&&!admitsProjection(r,reduced,data))return;
      if(i&&!sameSupport(basis(r,reduced)))return;
      layer.support=reduced.map(p=>equation(p,frame));
      layer.supportDegree=data.degree;
      layer.smoothSupport=next.dimension===-1;
      if(layer.smoothSupport||layer.degree===data.degree){
        if(layer.degree%data.degree)throw new Error('局部长度与支撑次数不一致');
        layer.multiplicity=layer.degree/data.degree;
      }
      return;
    }
    if(next.dimension!==1||next.degree>=data.degree)return;
    // One chart often recovers the whole reduced support. It may have
    // discarded a component at infinity, so require equality against
    // the untouched input before accepting it.
    const candidate=outside(r,singular,[r.variable(3)]);
    reduced=minimal(r,!unit(candidate)&&sameSupport(candidate)?candidate:closure(r,singular,singular));
    if(reduced.length<2)return;
  }
}

type Piece={ideal:P[];role:Role;excessLength?:number};

// For A = I:g^infinity and B = I:A^infinity the intersection D=A cap B
// may lose embedded points along V(g,A). A thickening E of that locus
// is used only if D cap E recovers I exactly. The length of D/I is
// deg(E)-deg(E+D) by the intersection exact sequence, not deg(E).
function split(r:Ring,ideal:P[],g:P,a:P[],b:P[],left:Role,right:Role,source=ideal):Piece[]|undefined{
  const d=unit(b)?a:basis(r,intersectIdeals(r,a,b));
  const pieces:Piece[]=[{ideal:a,role:left}];
  if(!unit(b))pieces.push({ideal:b,role:right});
  if(equal(r,ideal,d))return pieces;
  // Nilpotent guards cut no additional points of V(I). Drop only
  // guards with a verified power in I; preserve all other exponents.
  let guards=[g,...minimal(r,a)].filter(p=>degree(r.leading(p).powers)>32||r.divide(r.mul(p,p),ideal).r.size);
  const thickened=(rows:P[])=>rows.some(p=>degree(r.leading(p).powers)>32)?[]:
    rows.map(p=>r.divide(r.mul(p,p),ideal).r).filter(p=>p.size);
  const original=leadingInfo(r,ideal),retained=leadingInfo(r,d);
  if(original.dimension!==1||retained.dimension!==1||original.degree!==retained.degree)return;
  const excess=original.constant-retained.constant;
  if(excess<=0n)return;
  // Work in R/I. Each nonzero homogeneous guard doubles its degree,
  // so the ambient ring bound also terminates a failed separation.
  for(;guards.length;guards=thickened(guards)){
    const e=closure(r,[...source,...guards]);
    const data=leadingInfo(r,e);
    if(data.dimension!==0)return;
    const overlap=leadingInfo(r,basis(r,[...d,...e]));
    if(overlap.dimension!==0)return;
    const excessLength=data.degree-overlap.degree;
    if(BigInt(excessLength)!==excess)continue;
    if(!subset(r,ideal,d)||!subset(r,ideal,e)||!subset(r,intersectIdeals(r,d,e),ideal))return;
    return [...pieces,{ideal:e,role:'correction',excessLength}];
  }
}

// Remove the whole open complement of V(H), then remove that closure
// by its ideal, not by a product of its generators. Require scheme
// equality in both directions before accepting an intersection.
function separateDivisor(r:Ring,ideal:P[],h?:P):Piece[]{
  if(unit(ideal))return [];
  if(!h)return [{ideal,role:'residual'}];
  const a=outside(r,ideal,[h]);
  if(unit(a))return [{ideal,role:'embedded'}];
  if(equal(r,a,ideal))return [{ideal,role:'residual'}];
  const b=outside(r,ideal,a);
  if(unit(b)||unit(outside(r,b,[h]))){
    const pieces=split(r,ideal,h,a,b,'residual','embedded');
    if(pieces)return pieces;
  }
  return [{ideal,role:'mixed'}];
}

// If A=(I,v)^sat is unmixed and V(A,x_i) finite, x_i is regular on
// A and A=I:x_i^infinity. Still verify the full intersection in split.
function powerSeparator(r:Ring,piece:Piece,source:P[]){
  const {ideal,role}=piece;
  for(const {h,v,others} of powerCandidates(r,source,ideal)){
    const a=closure(r,[...others,v]),data=leadingInfo(r,a);
    if(data.dimension!==1||minimal(r,a).length!==2&&!admitsProjection(r,a,data))continue;
    const parts=split(r,ideal,h,a,[r.scalar()],role,role,others);
    if(parts)return parts;
  }
}

// A factor of an equation is a separator candidate, never a proof of
// a component. Projection, saturation and intersection all take place
// in the source chart and retain nilpotents at the generic points.
function separateFactors(r:Ring,piece:Piece,budget:{remaining:number},source?:P[]):Piece[]{
  const {ideal,role}=piece;
  if(role==='correction')return [piece];
  if(source){
    const parts=powerSeparator(r,piece,source);
    if(parts)return parts.flatMap(p=>separateFactors(r,p,budget));
  }
  for(const f of minimal(r,ideal)){
    const e=equation(f);
    if(e.degree<2||e.terms.length>48||e.degree>12&&f.size>1)continue;
    const factors=f.size===1?axes.filter(i=>e.terms[0].powers[i]).map(i=>({equation:equation(r.variable(i))})):
      factorForm(e).factors;
    if(factors.length<2)continue;
    for(const {equation:g} of factors){
      if(--budget.remaining<0)return [piece];
      const guard=polynomial(r,g),a=outside(r,ideal,[guard]);
      if(unit(a)||equal(r,a,ideal))continue;
      const b=outside(r,ideal,a);
      if(equal(r,b,ideal))continue;
      const pieces=split(r,ideal,guard,a,b,role,role);
      if(pieces)return pieces.flatMap(p=>separateFactors(r,p,budget));
    }
  }
  return [piece];
}

// If J=H U, multiplication by H embeds R/U(-deg H) in R/J with
// cokernel R/(H). This filtration, unlike removal of V(H), retains
// components of U supported *inside* the repeated hypersurface.
export function singularScheme(system:Equation[],common:Equation|undefined,frame:Equation['frame']):SingularScheme{
  return withRingBudget(()=>{
    const r=new Ring(['x','y','z','w'],'grevlex');
    const h=common&&polynomial(r,common);
    const forms=system.map(e=>{
      const p=polynomial(r,e);
      if(!h)return p;
      const {q,r:rem}=r.divide(p,[h]);
      if(rem.size||r.sub(p,r.mul(q[0],h)).size)throw new Error('奇异除数整除核验失败');
      return q[0];
    });
    const divisor=h&&equation(h,frame);
    const factors=divisor?factorForm(divisor):undefined;
    const result:SingularScheme={divisor,divisors:factors?.factors??[],quotient:forms.map(p=>equation(p,frame)),layers:[]};
    if(factors&&!factors.complete)result.warning=factors.warning??'奇异除数分解未完成';
    if(!h){
      const sparse=sparseCorrection(r,forms,p=>equation(p,frame),rows=>singularScheme(rows,undefined,frame));
      if(sparse)return sparse;
    }
    // Finite free projection proves depth two, in particular saturation.
    // Avoid rebuilding four chart intersections for such a curve.
    let ideal:P[]|undefined,raw:P[]|undefined;
    if(forms.length>2&&forms.some(f=>f.size>1)){
      raw=basis(r,forms);
      const info=leadingInfo(r,raw);
      if(info.dimension===1&&admitsProjection(r,forms,info))ideal=raw;
    }
    ideal??=closure(r,forms,raw);
    if(!h&&forms.length>2){
      const data=leadingInfo(r,ideal);
      const graph=data.dimension===1&&smoothProjectiveGraph(r,forms,data);
      if(graph){
        const equations=ideal.map(f=>equation(f,frame));
        result.layers.push({role:'residual',dimension:1,degree:data.degree,equations,
          support:graph.support?.map(f=>equation(f,frame))??equations,supportDegree:graph.degree,
          multiplicity:graph.multiplicity,smoothSupport:true});
        return result;
      }
    }
    const budget={remaining:12};
    const pieces=separateDivisor(r,ideal,h).flatMap(p=>separateFactors(r,p,budget,h?undefined:forms));
    for(const {ideal,role,excessLength} of pieces){
      const generators=minimal(r,ideal);
      const info=leadingInfo(r,ideal);
      if(info.dimension<0)continue;
      if(info.dimension>1)throw new Error('奇异除数尚未完全分离');
      result.layers.push({role,dimension:info.dimension,degree:info.degree,...(excessLength&&{excessLength}),
        equations:generators.map(p=>equation(p,frame))});
      if(role==='mixed')result.warning??='内嵌结构尚未完全分离';
    }
    if(budget.remaining<0)result.warning??='奇异分量分解超出预算';
    try{for(const layer of result.layers){
      support(r,layer,frame);
      if(layer.dimension===1&&!layer.support)result.warning??='部分奇异分量的支撑尚未认证';
    }}
    catch{result.warning??='部分奇异分量的支撑尚未认证';}
    return result;
  });
}
