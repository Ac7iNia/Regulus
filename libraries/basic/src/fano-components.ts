import type {ConstructionResult,Equation,FamilyMember,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {coefficient,compute,factorForm,geometryRequest,Ring,times,univariate as poly,withRingBudget,
  type FormFactors,type Rational} from '@projective3d/library';
import {certifiedLineFamily,pluckerFamily} from './classic-lines.ts';
import {ruledSupport,type RuledSupport} from './fano-correspondence.ts';
import {fanoLocalLength} from './fano-local.ts';
import {axes,FormArithmetic,localCoordinates,pair,polynomial,rational} from './singular-polynomial.ts';
import {Linear,zero} from './projective/dynamics-linear.ts';

type Factor=FormFactors['factors'][number];
type Solver=(equation:Equation)=>ConstructionResult;

// Rows aggregate geometric support over C, not embedded components.
// The degree and power refer to the rational surface factor. The last
// column is the length transverse to a *generic* member, not its degree
// in Plücker space or the intersection length at an exceptional fibre.
// A line belonging to several factors has no single source: both the
// degree and power columns are zero in that case.
type Row=[dimension:number,degree:number,power:number,components:number,length:number];

export function fanoFactors(e:Equation){
  if(!e.terms.length||e.terms.length>1200||e.degree<1||e.degree>36||
      e.terms.some(t=>!rational.test(t.coefficient)))return;
  // Use a private object: factorForm verifies its product and caches
  // on that object. No certificate supplied by the caller is trusted.
  const parts=factorForm({...e});
  if(!parts.complete||!parts.factors.length||
      parts.factors.some(f=>f.equation.terms.some(t=>!rational.test(t.coefficient))))return;
  return parts.factors;
}

// A positive-dimensional or non-reduced fibre cannot pass the simple
// reduction test. Probe sparse forms first, reserving the ordinary
// elimination budget in case the optional split is inconclusive.
export function sparseFactors(e:Equation){
  if(e.degree<4||e.terms.length>e.degree*(e.degree+1)/2)return;
  return new Ring(['t']).optional(400000,()=>fanoFactors(e));
}

function quadricRank(e:Equation){
  const rows=axes.map(()=>Array<Rational>(4).fill(poly.zero));
  for(const {coefficient:c,powers} of e.terms){
    const [i,j]=powers.flatMap((n,k)=>Array(n).fill(k)),q=coefficient(c);
    rows[i][j]=rows[j][i]=i===j?times([2n,1n],q):q;
  }
  let rank=0;
  for(const j of axes){
    const h=rows.findIndex((row,i)=>i>=rank&&row[j][0]!==0n);
    if(h<0)continue;
    [rows[h],rows[rank]]=[rows[rank],rows[h]];
    for(let i=rank+1;i<4;i++){
      const m=poly.divide(rows[i][j],rows[rank][j]);
      for(let k=j;k<4;k++)rows[i][k]=poly.difference(rows[i][k],times(m,rows[rank][k]));
    }
    rank++;
  }
  return rank;
}

export function factorDimension(factors:Factor[],solve:(e:Equation)=>number){
  const rank=(f:Factor)=>f.equation.degree===1?1:f.equation.degree===2?quadricRank(f.equation):4;
  if(factors.some(f=>rank(f)<=2))return 2;
  return Math.max(...factors.map(f=>f.equation.degree===2?1:solve(f.equation)));
}

// At an isolated cubic line the four coefficients of the restricted
// binary cubic form a system of parameters in the regular local ring of
// G(2,4). It is finite free over the completed parameter ring (regular
// sequence), of rank the original local length. The same argument works
// transverse to a plane (two parameters) or a quadric (three). For the
// m-th power multiply that rank by the colength of the coefficients of
// (T_0 + T_1 z + ... + T_d z^d)^m. A factor not vanishing identically
// along this line acts by a split injection on binary forms locally.
function powerLength(d:number,m:number){
  if(m===1)return 1;
  if(d===1)return m*(m+1)/2;
  if(d!==2&&d!==3)throw new Error('高次重复因子的直线局部长未决');
  const r=new Ring([...'abcd'].slice(0,d+1),'grevlex');
  const vars=r.names.map((_,j)=>r.variable(j));
  let rows=[r.scalar()];
  for(let i=0;i<m;i++){
    const out=Array.from({length:rows.length+d},()=>r.scalar(poly.zero));
    for(const [j,a] of rows.entries())for(const [k,b] of vars.entries())
      out[j+k]=r.sum(out[j+k],r.mul(a,b));
    rows=out;
  }
  const heads=r.basis(rows).map(p=>r.leading(p).powers);
  const bounds=vars.map((_,i)=>heads.find(h=>h[i]&&h.every((v,k)=>!v||k===i))?.[i]);
  if(bounds.some(n=>!n))throw new Error('幂理想未通过有限长度核验');
  const candidate:number[]=[];
  function count():number{
    r.spend(1+heads.length);
    if(heads.some(h=>h.every((n,j)=>n<=(candidate[j]??0))))return 0;
    if(candidate.length===bounds.length)return 1;
    let sum=0;
    for(let i=0;i<bounds[candidate.length]!;i++){
      candidate.push(i);sum+=count();candidate.pop();
    }
    return sum;
  }
  return count();
}

function positive({equation:e,multiplicity:m}:Factor):Row{
  if(e.degree===1)return [2,1,m,1,powerLength(1,m)];
  const rank=quadricRank(e);
  if(rank===1)return [2,2,m,1,powerLength(1,2*m)];
  if(rank===2)return [2,2,m,2,powerLength(1,m)];
  // A rank-three cone has one family, generically doubled. In a chart
  // of xz-y², set y=ax+bw and z=cx+dw: c-a²=d-2ab=b²=0.
  if(rank===3)return [1,2,m,1,2*powerLength(2,m)];
  if(rank===4)return [1,2,m,2,powerLength(2,m)];
  throw new Error('零二次型没有确定的直线分量');
}

// A homogeneous binary form of degree d vanishes identically iff it
// vanishes at d+1 distinct projective arguments. Check in the original
// factor frame, including nonreal and infinite points, with no tolerance.
function memberships(kernel:KernelPort,member:FamilyMember,factors:Factor[]){
  const line=compute(kernel,geometryRequest('PluckerLine',[],member.plucker)) as GeometryValue;
  const [u,v]=line.points.map(p=>localCoordinates(kernel,p,factors[0].equation.frame));
  const a=new FormArithmetic(kernel),samples=[a.at(u),a.at(v)];
  const contained=({equation:e}:Factor)=>{
    const f=polynomial(e);
    for(let j=0;j<=e.degree;j++){
      if(!samples[j]){
        const point=axes.map(i=>{
          const [x,y]=pair(u[i]),[z,w]=pair(v[i]),t=String(j-1);
          return [a.add(x,a.mul(t,z)),a.add(y,a.mul(t,w))] as const;
        });
        samples.push(a.at(point as unknown as HomogeneousInput));
      }
      if(!zero(samples[j](f)))return false;
    }
    return true;
  };
  return {contained,points:[u,v]};
}

export function fanoParts(kernel:KernelPort,source:Equation,factors:Factor[],solve:Solver,includeRuled=false){
  const rows:Row[]=[],members:FamilyMember[]=[];
  function add(row:Row){
    const [a,b,c,n,l]=row;
    if(!Number.isSafeInteger(l)||l<=0)throw new Error('直线分量长度超出预算');
    const existing=rows.find(([x,y,z,,t])=>a===x&&b===y&&c===z&&l===t);
    if(existing)existing[3]+=n;
    else rows.push(row);
  }
  const families=factors.filter(f=>f.equation.degree<3);
  const finite=factors.filter(f=>f.equation.degree>=3);
  for(const f of families)add(positive(f));
  const moving=new Map<Factor,RuledSupport>();
  if(includeRuled)for(const f of finite){
    const h=ruledSupport(f.equation);
    if(!h)continue;
    const {multiplicity:m,equation:e}=f;
    // In the associated graded ring of the transverse ideal I, a
    // general restriction has three independent linear coefficients
    // times a fixed binary form. On a cone I=(a,b,c²), with c the
    // tangent velocity. Mod I² the extra cubic term is u*c*c²*t³.
    // Multiplication by 1-u*c*t over R/I (c²=0) removes it and gives
    // an invertible triangular change of the other three coefficients.
    // For a square, the five quadratic coefficients span degree two
    // except one direction and generate all cubics. No higher jets can
    // alter the length 1+3+1, times the original transverse length.
    if(m>2)throw new Error('重复直纹因子的泛点局部长未决');
    moving.set(f,h);
    add([1,e.degree,m,1,h.generic*powerLength(2,m)]);
  }
  // Establish finiteness of every residual factor before computing
  // local rings. This also keeps the chart solver's downstream reserve
  // available for the remaining factors.
  const supports=finite.map(f=>{
    const h=moving.get(f);
    const result=h?certifiedLineFamily(kernel,f.equation,h.isolated,'local'):solve(f.equation);
    if(result.status!=='valid')throw new Error(result.reason);
    const lines=result.value.lineFamily;
    if(!lines?.enumerated||lines.dimension>0||result.value.fanoSupport)
      throw new Error('因子上的有限直线尚未全部核验');
    return {f,lines};
  });
  for(const {f,lines} of supports){
    const {equation:e,multiplicity:m}=f;
    const generalPower=e.degree>3&&m>1;
    const scale=lines.members.length&&!generalPower&&!moving.has(f)?powerLength(e.degree,m):1;
    for(const member of lines.members){
      let mixed=false,multiplicity=member.multiplicity*scale;
      if(factors.length>1||generalPower||moving.has(f)){
        const {contained,points}=memberships(kernel,member,factors);
        if(families.some(contained))continue;
        const owners=finite.filter(g=>g===f||contained(g));
        // A line on a ruled factor can itself be isolated. Compare
        // against *all* exceptional lines of each owner before dropping
        // the member. A transverse intersection with a ruling is harmless.
        if(owners.some(g=>{
          const h=moving.get(g);
          return g!==f&&h&&!h.isolated.some(({u,v})=>new Linear(kernel).rank([u,v,...points])===2);
        }))continue;
        if(owners[0]!==f)continue;
        mixed=owners.length>1;
        if(mixed||generalPower||moving.get(f)?.isolated.some(l=>!l.multiplicity))
          multiplicity=fanoLocalLength(kernel,source,points);
      }
      add([0,mixed?0:e.degree,mixed?0:m,1,multiplicity]);
      members.push({...member,multiplicity});
    }
  }
  rows.sort(([a,b,c,,l],[x,y,z,,t])=>x-a||b-y||c-z||l-t);
  return {rows,members};
}

export function componentResult(kernel:KernelPort,e:Equation,table:boolean,solve:Solver):ConstructionResult{
  return withRingBudget(()=>{
    const factors=fanoFactors(e);
    if(!factors)throw new Error('曲面因子尚未完整分解, 不能认证直线分量');
    const {rows,members}=fanoParts(kernel,e,factors,solve,true);
    if(!table)return pluckerFamily(kernel,members);
    if(!rows.length)throw new Error('曲面的直线支撑为空, 没有可列出的分量');
    const entries=rows.map(row=>row.map(String));
    return {status:'valid',display:[],value:{kind:'matrix',points:[],matrix:{dimension:0,entries}}};
  });
}
