import type {Equation,GeometryValue,HomogeneousInput} from '@projective3d/contracts';
import {checkGenerators} from './ag-basis.ts';
import {intersectIdeals,saturateIdeal} from './ag-closure.ts';
import {standardBoxes} from './ag-invariants.ts';
import {frameMatrix,hasFrameShape,inverseFrame,rationalScalar} from './coordinate-frame.ts';
import {Ring,oversizedCoefficient} from './ideal.ts';
import {colon,principalSaturation} from './ideal-relations.ts';
import {PolynomialBudgetError,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {primarySystem} from './primary-ideal.ts';

type Layer={
  role:'irrelevant'|'base'|'retained';embedded:boolean;dimension:number;
  basis:string[];radicalBasis:string[];supportDegree:number;
  // The witness can vary at an embedded prime. Only intrinsicLength
  // counts the excess contributed by that support to the source.
  primaryLength:number;intrinsicLength:number;
};
export type IntersectionScheme={complete:false;reason:string}|{
  complete:true;field:'Q';projective:boolean;variables:string[];
  generators:string[];base?:string[];layers:Layer[];
  // saturatedBasis removes irrelevant torsion only. The actual domain
  // after removing base points is V(closureBasis) minus V(holesBasis).
  saturatedBasis:string[];closureBasis:string[];holesBasis?:string[];
  dimension:number;degree:number;reduced:boolean;
};
type Options={projective?:boolean;base?:P[]};
type ParameterMap=NonNullable<GeometryValue['parameterMap']>;

function safe(n:bigint){
  if(n<0n||n>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('分量次数或长度超出安全整数范围');
  return Number(n);
}
const contains=(r:Ring,a:P[],b:P[])=>b.every(p=>!r.divide(p,a).r.size);
function equal(r:Ring,a:P[],b:P[]){
  if(!contains(r,a,b)||!contains(r,b,a))throw new Error('原理想和准素层的双向归属核验失败');
}
function intersection(r:Ring,ideals:P[][]){
  return ideals.length?ideals.reduce((a,b)=>{
    if(!a.length||!b.length)return [];
    if(b.length<a.length)[a,b]=[b,a];
    // (h) intersect B = h (B:h). A nonlinear divisor need not enter
    // an elimination order together with a thick embedded component.
    if(a.length===1)return r.basis(colon(r,b,a[0]).map(q=>r.mul(a[0],q)));
    return r.basis(intersectIdeals(r,a,b,undefined,'large'));
  }):[r.scalar()];
}

// D(B) is a union of principal opens. A generator avoiding ALL retained
// associated primes (including embedded ones) contracts to the same ideal
// as this union. It need not define the same open set: keep B for holes.
// Otherwise contract each chart and intersect, with no inverse-variable
// expansion for axis guards.
function contract(r:Ring,rows:P[],guards:P[],retained?:P[][]){
  const separator=retained&&guards.filter(p=>p.size).sort((a,b)=>a.size-b.size)
    .find(g=>retained.every(prime=>r.divide(g,prime).r.size));
  const open:P[][]=[];
  for(const g of separator?[separator]:r.basis(guards)){
    const chart=g.size===1?principalSaturation(r,rows,g):r.basis(saturateIdeal(r,rows,[g],undefined,'large'));
    if(contains(r,rows,chart))return rows;
    open.push(chart);
  }
  return intersection(r,open);
}

// At P, every component with prime not contained in P becomes a unit.
// For the strictly smaller primes let A be the intersection of their
// primary ideals. Then H^0_P((R/I)_P) = (A/(A intersect E))_P, since the
// quotient by A has no P-torsion. This is (A+E)/E localized at P.
// Both E and E+A have radical P, so their same-dimensional leading
// degrees differ by the intrinsic length times deg(P). A graded order
// gives the filtered affine degree too, without homogenizing each row.
export function embeddedLength(r:Ring,prime:P[],witness:P[],lower:P[]){
  const p=standardBoxes(r,prime),e=standardBoxes(r,witness);
  const sum=standardBoxes(r,r.basis([...witness,...lower]));
  if(r.monomialOrder!=='grevlex'||!contains(r,prime,witness)||!contains(r,prime,lower)||
    !p.degree||p.rank!==e.rank||p.rank!==sum.rank||sum.degree>=e.degree||
    e.degree%p.degree||sum.degree%p.degree)throw new Error('嵌入层次数核验失败');
  return safe((e.degree-sum.degree)/p.degree);
}

// A polynomial translation preserves local lengths, but it need not
// preserve degree in the original embedding. After interreducing a
// coordinate prime the remaining graph equations have independent
// outputs. Remove their affine parts by an invertible linear translation.
// A single graph equation gives a hypersurface. Several graphs over the
// same one parameter meet a generic hyperplane in max(deg h_i) points,
// since the parameter itself is still a coordinate. Degrees of products
// on disjoint axes multiply. For coupled parameters use a graded basis.
function graphDegree(r:Ring,prime:P[]){
  const curves=new Map<number,number>(),surfaces=new Set<number>();
  let degree=1n;
  for(const row of prime){
    r.spend(1+r.names.length*row.size);
    const axes=new Set<number>();
    let d=1;
    for(const {powers} of row.values()){
      const n=powers.reduce((s,k)=>s+k,0);
      if(n<2)continue;
      d=Math.max(d,n);
      powers.forEach((k,i)=>{if(k)axes.add(i);});
    }
    if(!axes.size)continue;
    const indices=[...axes];
    if(indices.some(i=>surfaces.has(i)||(axes.size>1&&curves.has(i))))
      return safe(standardBoxes(r,r.basis(prime)).degree);
    if(axes.size>1){
      for(const i of indices)surfaces.add(i);
      degree*=BigInt(d);
    }else curves.set(indices[0],Math.max(curves.get(indices[0])??1,d));
  }
  for(const d of curves.values())degree*=BigInt(d);
  return safe(degree);
}

function analyze(r:Ring,forms:P[],{base,projective=false}:Options):IntersectionScheme{
  if(typeof projective!=='boolean')throw new Error('射影标识无效');
  checkGenerators(r,forms);
  if(base!==undefined)checkGenerators(r,base);
  if(projective)for(const p of [...forms,...base??[]]){
    const degrees=new Set([...p.values()].map(t=>t.powers.reduce((a,b)=>a+b,0)));
    if(degrees.size>1)throw new Error('射影交及基点理想需要齐次生成元');
  }
  const primary=primarySystem(r,forms,{extended:true}),data=primary.decomposition;
  if(!data.complete)return {complete:false,reason:data.reason??'原理想准素分解未完成'};
  let graph=projective?undefined:primary.graph,guards=base,compact=base;
  if(graph&&base){
    const chart=graph;
    try{({guards,compact}=r.optional(300000,()=>chart.model.pull(base)));}
    catch(error){
      // A normal form may exceed the sparse exponent limit while the
      // original graded presentation (e.g. x^m, x-z^2) still fits.
      if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
      graph=undefined;
    }
  }
  const model=graph?.model;
  const source=model?.initial??r.basis(forms);
  const read=(rows:string[])=>r.basis(rows.map(s=>r.parse(s)));
  const write=(rows:P[])=>rows.map(p=>r.print(p));
  const parts=data.components.map((c,i)=>({c,ideal:model?.parts[i].basis??read(c.basis),
    prime:model?.parts[i].radical??read(c.radicalBasis)}));
  equal(r,source,intersection(r,parts.map(p=>p.ideal)));
  const irrelevant=projective?r.names.map((_,i)=>r.variable(i)):undefined;
  const layers=parts.map(({c,ideal,prime},i):Layer=>{
    const support=standardBoxes(r,prime),witness=standardBoxes(r,ideal);
    if(support.rank!==c.dimension||support.rank!==witness.rank||!support.degree||
      !contains(r,prime,ideal)||!Number.isSafeInteger(c.genericLength)||c.genericLength<1||
      witness.degree!==support.degree*BigInt(c.genericLength))throw new Error('准素支撑或泛长核验失败');
    const lower=parts.filter(q=>q.c!==c&&contains(r,prime,q.prime));
    if(lower.some(q=>q.c.dimension<=c.dimension)||c.embedded!==!!lower.length)
      throw new Error('嵌入素理想包含关系核验失败');
    const intrinsicLength=lower.length?embeddedLength(r,prime,ideal,intersection(r,lower.map(p=>p.ideal))):c.genericLength;
    const role=irrelevant&&contains(r,prime,irrelevant)?'irrelevant':guards&&contains(r,prime,guards)?'base':'retained';
    if(graph&&compact&&contains(graph.r,graph.parts[i].radical,compact)!==(role==='base'))
      throw new Error('换元前后的基点包含关系不一致');
    const supportDegree=graph?graphDegree(r,graph.parts[i].radical):safe(support.degree);
    return {role,intrinsicLength,primaryLength:c.genericLength,embedded:c.embedded,
      dimension:c.dimension-Number(projective),basis:c.basis,radicalBasis:c.radicalBasis,supportDegree};
  });
  // Saturation of a primary component by an ideal removes it exactly
  // when ALL generators vanish modulo its prime. Check both contractions
  // independently. The auxiliary closed complements need not be primary.
  const relevant=parts.filter((_,i)=>layers[i].role!=='irrelevant');
  const retained=parts.filter((_,i)=>layers[i].role==='retained');
  const saturated=irrelevant?contract(r,source,irrelevant,relevant.map(p=>p.prime)):source;
  if(irrelevant)equal(r,saturated,relevant.length===parts.length?source:intersection(r,relevant.map(p=>p.ideal)));
  const closure=guards?contract(r,saturated,guards,retained.map(p=>p.prime)):saturated;
  if(base)equal(r,closure,retained.length===relevant.length?saturated:intersection(r,retained.map(p=>p.ideal)));
  const {rank,degree}=standardBoxes(r,closure);
  // Only top-dimensional retained primes enter the leading degree. Lift
  // the closure before adding the possibly nonmonomial hole equations.
  const actual=graph?layers.reduce((s,p)=>p.role==='retained'&&p.dimension===rank?
    s+BigInt(p.supportDegree)*BigInt(p.primaryLength):s,0n):degree;
  const lifted=model?model.lift(closure):closure;
  const holes=compact&&(graph?.r??r).basis([...lifted,...compact]);
  return {complete:true,field:'Q',variables:r.names.slice(),projective,generators:write(forms),layers,
    saturatedBasis:write(graph?.initial??saturated),closureBasis:write(lifted),
    ...(base&&holes&&{base:write(base),holesBasis:write(irrelevant?contract(r,holes,irrelevant):holes)}),
    dimension:Math.max(-1,rank-Number(projective)),degree:safe(actual),
    reduced:layers.every(l=>l.role!=='retained'||!l.embedded&&l.primaryLength===1)};
}

function failed(error:unknown):IntersectionScheme{
  if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
  return {complete:false,reason:error.message};
}
export function intersectionScheme(ring:Ring,forms:P[],options:Options={}):IntersectionScheme{
  try{return analyze(ring.fork(ring.names,'grevlex').sparseBasisRing(),forms,options);}
  catch(error){return failed(error);}
}

function scalar(s:string){
  // Two 4096-bit integers, with an optional sign and a fraction bar.
  if(typeof s!=='string'||s.length>2470)throw new Error('参数式系数无效');
  const q=rationalScalar(s);
  if(oversizedCoefficient(q))throw new Error('参数式系数超出预算');
  return q;
}
function inverse(r:Ring,frame:readonly HomogeneousInput[]){
  if(!hasFrameShape(frame))throw new Error('参数映射标架无效');
  r.spend(4*4*8);
  for(const point of frame)for(const z of point)scalar(typeof z==='string'?z:z[0]);
  return inverseFrame(frame);
}
function degree(h:readonly number[],n:number){
  if(!Array.isArray(h)||h.length!==n)throw new Error('单项式维数无效');
  let d=0;
  for(const k of h){
    if(!Number.isSafeInteger(k)||k<0)throw new Error('单项式指数无效');
    d+=k;
  }
  if(!Number.isSafeInteger(d))throw new Error('单项式总次数无效');
  return d;
}
function apply(r:Ring,matrix:Q[][],vector:P[]){
  return matrix.map(row=>row.reduce<P>((p,q,i)=>q[0]?r.sum(p,r.scale(vector[i],q)):p,new Map()));
}

// Parameter variables are affine, even for a homogeneous world map.
// Retain all four ORIGINAL coordinates as a single base ideal. A shared
// divisor, isolated common zeros and their intersections are all excluded.
export function parameterIntersectionScheme(map:ParameterMap,equations:readonly Equation[]):IntersectionScheme{
  try{
    if(!map||!Array.isArray(map.variables)||!Array.isArray(map.polynomials)||!Array.isArray(equations))
      throw new Error('参数映射或方程组无效');
    const n=map.variables.length;
    if(map.field!=='C'||n<1||n>2||map.variables.some(x=>typeof x!=='string')||
      map.polynomials.length!==(map.homogeneous?4:3)||
      (map.frame!==undefined)!==(map.homogeneous==='tetrahedron')||map.homogeneous!==undefined&&
        map.homogeneous!=='world'&&map.homogeneous!=='tetrahedron')throw new Error('参数映射维数或标架无效');
    const r=new Ring([...map.variables],'grevlex').sparseBasisRing();
    const vector=Array.from(map.polynomials,terms=>{
      if(!Array.isArray(terms))throw new Error('参数多项式无效');
      const p:P=new Map();
      for(const t of terms){
        if(!t)throw new Error('参数单项式无效');
        const {powers,coefficient}=t;
        degree(powers,2);
        if(n===1&&powers[1]!==0)throw new Error('参数式指数维数无效');
        const h=powers.slice(0,n);
        if(p.has(h.join()))throw new Error('参数式含重复单项式');
        r.append(p,h,scalar(coefficient));
      }
      return p;
    });
    checkGenerators(r,vector);
    if(!map.homogeneous)vector.push(r.scalar());
    if(!vector.some(p=>p.size))throw new Error('齐次参数映射不能恒为零');
    if(map.frame!==undefined)inverse(r,map.frame);
    const world=map.frame?apply(r,frameMatrix(map.frame),vector):vector;
    const forms=Array.from(equations,e=>{
      if(!e||!Array.isArray(e.terms)||!Number.isSafeInteger(e.degree)||e.degree<0)throw new Error('齐次方程无效');
      const local=e.frame!==undefined?apply(r,inverse(r,e.frame),world):world;
      const cache=local.map(p=>new Map([[1,p]]));
      function power(i:number,k:number):P{
        const known=cache[i].get(k);
        if(known)return known;
        const h=power(i,Math.floor(k/2)),square=r.mul(h,h);
        const result=k%2?r.mul(square,local[i]):square;
        cache[i].set(k,result);
        return result;
      }
      let sum:P=new Map();
      for(const t of e.terms){
        if(!t||degree(t.powers,4)!==e.degree)throw new Error('要求有效的齐次原方程');
        const {powers,coefficient}=t;
        let term=r.scalar(scalar(coefficient));
        for(let i=0;i<4&&term.size;i++)if(powers[i])term=r.mul(term,power(i,powers[i]));
        sum=r.sum(sum,term);
      }
      return sum;
    });
    return analyze(r,forms,{base:world});
  }catch(error){return failed(error);}
}
