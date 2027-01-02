import type {Equation,ExactComplexInput as Z,HomogeneousInput as H,IdealSolution,KernelPort} from '@projective3d/contracts';
import {coefficient,complexCoordinates,compute,Ring,solveIdeal,univariate as poly,withRingBudget} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';
import {certifiedLineFamily,independentFrame,pluckerFamily,rationalLineForm,type SurfaceLine} from './classic-lines.ts';
import {zero} from './projective/dynamics-linear.ts';
import {cyclicCubicLines,diagonalLines} from './fano-diagonal.ts';
import {separatedLines} from './fano-binary.ts';
import {chartSystem,fanoChartDimension,solveFanoChart} from './fano-chart.ts';
import {secantCubicLines} from './fano-secant.ts';
import {diagonalizedLines} from './fano-diagonalize.ts';
import {normCubicFamily} from './fano-norm.ts';
import {scroll} from './fano-scroll.ts';
import {coneVertex,correspondence} from './fano-correspondence.ts';
import {polarCubicFamily} from './fano-polar.ts';
import {specialLines} from './fano-special.ts';
import {factorDimension,fanoFactors,fanoParts,sparseFactors} from './fano-components.ts';

const ruled='曲面含正维直线族, 无法列举为有限直线集';
type Polynomial=ReturnType<Ring['scalar']>;
type Point={coordinates:readonly Z[];multiplicity:number};

function chartPoints(s:IdealSolution){
  if(s.status==='empty')return [];
  if(s.status==='component')throw new Error(ruled);
  if(s.status!=='finite'||s.nonRealReason)
    throw new Error(s.reason??s.nonRealReason??'直线坐标片的零维分解未完成');
  const points:Point[]=s.roots.map(({exact,multiplicity})=>{
    if(!exact)throw new Error('直线坐标的精确提升未完成');
    return {coordinates:exact,multiplicity};
  });
  const real=points.length;
  if(s.complexRoots)points.push(...s.complexRoots);
  else if(s.complex){
    const map=s.complex.map.map(p=>p.map(coefficient));
    for(const f of s.complex.factors)if(f.nonReal){
      let p=f.coefficients.map(coefficient);
      for(const {multiplicity,interval:[a,b]} of s.roots)if(multiplicity===f.multiplicity&&a===b)
        p=poly.quotient(p,[poly.negate(coefficient(a)),poly.one]);
      // Restrict the coordinate maps too. A small residual field must not
      // lift the high powers needed only for already removed rational roots.
      const lift=(p:poly.Poly,nonReal:number)=>{
        if(!nonReal)return;
        const reduced=map.map(q=>poly.divRem(q,p).r);
        // The zero sets of coordinate functions often separate conjugate
        // pairs before the much larger ordered-pair eliminant is built.
        if(p.length>3&&p.length<=7)for(const q of reduced){
          const a=poly.common(p,q);
          if(a.length<=1||a.length===p.length)continue;
          const n=a.length-1-poly.decompose(a).roots.length;
          lift(a,n);lift(poly.quotient(p,a),nonReal-n);
          return;
        }
        points.push(...complexCoordinates({...f,nonReal,coefficients:p.map(poly.encode)},reduced));
      };
      lift(p,f.nonReal);
    }
  }
  const weight=(a:Point[])=>a.reduce((v,p)=>v+p.multiplicity,0);
  if(points.some(p=>p.coordinates.length!==4||!Number.isSafeInteger(p.multiplicity)||p.multiplicity<1)
      ||s.supportDegree!==undefined&&points.length!==s.supportDegree
      ||weight(points)!==s.degree||weight(points.slice(real))!==s.nonReal)
    throw new Error('直线坐标片的复解或重数尚未全部核验');
  return points;
}

type Section=(r:Ring,i:number,j:number,k:number,l:number)=>Polynomial[];
export function chartLines(kernel:KernelPort,e:Equation,section?:Section){
  const lines:SurfaceLine[]=[],r=new Ring(['a','b','c','d']);
  const lengths:number[]=[],covered=Array<number>(6).fill(0);
  let pivot=0;
  for(const i of axes)for(const j of axes)if(i<j){
    const [k,l]=axes.filter(t=>t!==i&&t!==j);
    const system=chartSystem(e,r,j,k,l);
    if(section)system.unshift(...section(r,i,j,k,l));
    const solution=section?solveFanoChart(r,system,e.degree,false):solveChart(r,system,e.degree);
    if(section&&solution.status==='component')throw new Error('当前参数的纤维含正维直线族, 无法有限列举');
    lengths.push(solution.degree??0);
    // A previous chart has already lifted each of these distinct lines
    // and certified its local length. No second field lift is needed.
    if(solution.status==='finite'&&solution.degree===covered[pivot]){pivot++;continue;}
    for(const {coordinates:[a,b,c,d],multiplicity} of chartPoints(solution)){
      const vector=(x:Z,y:Z,z:Z,w:Z):H=>{
        const row:[Z,Z,Z,Z]=['0','0','0','0'];
        row[i]=x;row[j]=y;row[k]=z;row[l]=w;
        return row;
      };
      const u=vector('1','0',a,c),v=vector('0','1',b,d);
      // Solve open charts, never their closed Schubert slices. Those can
      // lower the local length of a multiple line. Use the first nonzero
      // minor only to assign ownership *after* computing the full length.
      const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:[u,v],normalize:true}) as {plucker:Z[]};
      if(plucker.findIndex(z=>!zero(z))!==pivot)continue;
      lines.push({u,v,multiplicity});
      plucker.forEach((z,h)=>{if(!zero(z))covered[h]+=multiplicity;});
    }
    pivot++;
  }
  if(lengths.some((length,i)=>length!==covered[i]))
    throw new Error('直线在不同坐标片的局部长度不一致');
  return lines;
}

function solveChart(r:Ring,system:Polynomial[],degree:number){
  if(degree===3)return solveFanoChart(r,system,degree);
  try{
    const result=solveIdeal(r,system,{deep:true});
    if(result.status!=='unresolved'||degree>63)return result;
  }catch(error){
    if(degree>63||!(error instanceof Error)||!error.message.includes('预算'))throw error;
  }
  // A lex basis can grow large before producing a unit. The graded
  // quotient uses the same work meter and still has to cover all charts.
  return solveFanoChart(r,system,degree);
}

export function fanoDimension(e:Equation){
  return withRingBudget(()=>{
    if(!rationalLineForm(e))
      throw new Error('直线簇维数未决, 需要非零的有理齐次曲面');
    if(e.degree===1||axes.some(i=>e.terms.every(t=>t.powers[i])))return 2;
    // A diagonal form in three variables is a cone over a smooth
    // plane curve. Four powers of degree >=3 give exactly 3d² lines
    // by the same Vandermonde argument as in diagonalLines.
    if(e.terms.every(t=>t.powers.includes(e.degree))){
      if(e.terms.length<=2)return 2;
      return e.terms.length===3||e.degree===2?1:0;
    }
    const ruling=scroll(e);
    if(ruling)return ruling.plane?2:1;
    if(correspondence(e)||coneVertex(e))return 1;
    const sparse=sparseFactors(e);
    if(sparse?.every(f=>f.equation.degree<e.degree))return factorDimension(sparse,fanoDimension);
    const finite=specialLines(e,chartSystem);
    if(finite)return finite.length?0:-1;
    const pieces=sparse??(e.degree>=4?fanoFactors(e):undefined);
    if(pieces?.every(f=>f.equation.degree<e.degree))return factorDimension(pieces,fanoDimension);
    // Each packed exponent has six value bits and one division guard.
    if(e.degree>63)throw new Error('直线簇维数未决, 超出坐标片消元预算');
    const ring=new Ring(['a','b','c','d']);
    let dimension=-1;
    for(const i of axes)for(const j of axes)if(i<j){
      const [k,l]=axes.filter(t=>t!==i&&t!==j);
      dimension=Math.max(dimension,fanoChartDimension(ring,chartSystem(e,ring,j,k,l)));
    }
    return dimension;
  });
}

export function verifiedFanoFamily(kernel:KernelPort,e:Equation,lines:readonly SurfaceLine[],space:'local'|'world'){
  // Any finite zero scheme of Sym³(S*) on G(2,4) has top Chern number
  // 27, including singular cubics. Count local lengths, not support points.
  if(e.degree===3&&lines.reduce((n,l)=>n+(l.multiplicity??1),0)!==27)
    throw new Error('三次曲面的有限直线局部长度之和未通过 27 核验');
  return certifiedLineFamily(kernel,e,lines,space);
}

function solveLines(kernel:KernelPort,e:Equation,realSubset:boolean){
  return withRingBudget(()=>{
    if(!rationalLineForm(e))throw new Error('一般直线坐标片需要有理系数的非零齐次曲面');
    independentFrame(kernel,e);
    if(e.degree<=2||axes.some(i=>e.terms.every(t=>!t.powers[i])||e.terms.every(t=>t.powers[i]>0)))
      throw new Error(ruled);
    if(scroll(e))throw new Error(ruled);
    if(correspondence(e)||coneVertex(e))throw new Error(ruled);
    const direct=diagonalLines(kernel,e)??cyclicCubicLines(kernel,e);
    if(direct)return verifiedFanoFamily(kernel,e,direct,'local');
    // A specialised complex enumeration may fail even when the real
    // subset admits a single rational univariate representation.
    if(realSubset){
      const support=polarCubicFamily(kernel,e,true);
      if(support)return support;
    }
    const lines=separatedLines(kernel,e)
      ??secantCubicLines(kernel,e)??diagonalizedLines(kernel,e);
    if(lines&&!Array.isArray(lines))return lines;
    if(lines)return verifiedFanoFamily(kernel,e,lines,'local');
    const sparse=sparseFactors(e);
    if(!sparse?.every(f=>f.equation.degree<e.degree)){
      const finite=specialLines(e,chartSystem);
      if(finite)return verifiedFanoFamily(kernel,e,finite,'local');
    }
    const pieces=sparse??(e.degree>=4?fanoFactors(e):undefined);
    if(pieces?.some(f=>f.equation.degree<3))throw new Error(ruled);
    if(pieces?.every(f=>f.equation.degree<e.degree)){
      const {members}=fanoParts(kernel,e,pieces,f=>solveLines(kernel,f,false));
      return pluckerFamily(kernel,members);
    }
    return normCubicFamily(kernel,e)??(realSubset?undefined:polarCubicFamily(kernel,e))
      ??verifiedFanoFamily(kernel,e,chartLines(kernel,e),'local');
  });
}

export function fanoLines(kernel:KernelPort,e:Equation){
  return solveLines(kernel,e,false);
}

// The caller either keeps just the real members or reports the certified
// number of distinct nonreal lines. Never use this path for FanoLines.
export function fanoSupport(kernel:KernelPort,e:Equation){
  return solveLines(kernel,e,true);
}
