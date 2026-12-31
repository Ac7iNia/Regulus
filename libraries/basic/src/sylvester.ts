import type {Equation,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {coefficient,complexSectionPoint,compute,difference,divide,encode,plus,times,
  univariate as u,type Rational as Q} from '@projective3d/library';
import {axes,exactSurface} from './singular-polynomial.ts';

const {zero,one,negate}=u;
const pairs=axes.flatMap(i=>axes.slice(i).map(j=>[i,j]));
const triples=pairs.flatMap(([i,j])=>axes.slice(j).map(k=>[i,j,k]));
const powerKey=(indices:number[])=>axes.map(i=>indices.filter(j=>j===i).length).join();
const cubicKeys=triples.map(powerKey);
const raise=axes.map(i=>pairs.map(p=>cubicKeys.indexOf(powerKey([...p,i]))));
const pairIndex=axes.map(i=>axes.map(j=>pairs.findIndex(([a,b])=>a===i&&b===j||a===j&&b===i)));
const degenerate='该三次曲面不能唯一确定一般位置的 Sylvester 五面体';
const limit=1n<<8192n;
function checked(q:Q){
  if(q[0]>=limit||q[0]<=-limit||q[1]>=limit)throw new Error('五面体精确系数超出预算');
  return q;
}
const transpose=(m:Q[][])=>m[0].map((_,j)=>m.map(row=>row[j]));
const dot=(a:Q[],b:Q[])=>a.reduce<Q>((s,x,i)=>x[0]&&b[i][0]?checked(plus(s,times(x,b[i]))):s,zero);
function combine(coefficients:Q[],rows:Q[][]){
  return transpose(rows).map(column=>dot(coefficients,column));
}

// All matrices are at most 20 by 24. Each free column gives both one
// null vector and one standard monomial in the quotient by the rows.
function reduce(input:Q[][]){
  const rows=input.map(row=>row.slice()),pivots:number[]=[],free:number[]=[];
  for(let j=0;j<rows[0].length;j++){
    const i=pivots.length;
    const k=rows.findIndex((row,r)=>r>=i&&row[j][0]!==0n);
    if(k<0){free.push(j);continue;}
    pivots.push(j);
    [rows[i],rows[k]]=[rows[k],rows[i]];
    const pivot=rows[i][j];
    for(let c=j;c<rows[i].length;c++)if(rows[i][c][0])rows[i][c]=checked(divide(rows[i][c],pivot));
    for(const row of rows)if(row!==rows[i]&&row[j][0]){
      const factor=row[j];
      for(let c=j;c<row.length;c++)if(rows[i][c][0])
        row[c]=checked(difference(row[c],times(factor,rows[i][c])));
    }
  }
  const kernel=free.map(j=>{
    const vector=rows[0].map((_,k)=>j===k?one:zero);
    pivots.forEach((p,i)=>vector[p]=negate(rows[i][j]));
    return vector;
  });
  return {rows:rows.slice(0,pivots.length),kernel,free};
}
function inverse(m:Q[][]){
  const {rows,free}=reduce(m.map((row,i)=>[...row,...row.map((_,j)=>i===j?one:zero)]));
  return free[0]===m.length?rows.map(row=>row.slice(m.length)):undefined;
}

// T_ijk = (partial_i partial_j partial_k F)/6. Thus for F=sum a L^3,
// T_ijk=sum a L_i L_j L_k, including the repeated-index cases.
function tensor(e:Equation,kernel:KernelPort){
  const result=triples.map(()=>zero);
  const rational=/^[+-]?\d+(?:\/[1-9]\d*)?$/;
  // The equation itself is projective. An algebraic common multiplier
  // may cancel exactly even when the given representative is not over Q.
  const scale=e.terms.find(t=>!rational.test(t.coefficient))?.coefficient;
  for(const term of e.terms){
    const index=cubicKeys.indexOf(term.powers.join());
    if(index<0)throw new RangeError('需要四元齐次三次方程');
    const c=scale?(compute(kernel,{protocolVersion:1,op:'real',source:'('+term.coefficient+')/('+scale+')'}) as {exact:string}).exact:term.coefficient;
    if(!rational.test(c))throw new Error('Sylvester 五面体当前需要有理系数三次方程');
    const [i,j,k]=triples[index];
    const divisor:Q=[i===k?1n:i===j||j===k?3n:6n,1n];
    result[index]=checked(plus(result[index],divide(checked(coefficient(c)),divisor)));
  }
  return result;
}

function multiples(quadrics:Q[][]){
  return raise.flatMap(indices=>quadrics.map(q=>{
    const row=triples.map(()=>zero);
    indices.forEach((j,k)=>row[j]=q[k]);
    return row;
  }));
}

// The six apolar quadrics contain the five quadrics of the dual points.
// The sixth cannot occur in a linear syzygy: its value is nonzero at
// every point, so its linear multiplier would vanish at all five.
function dualIdeal(t:Q[]){
  const apolar=reduce(raise.map(indices=>indices.map(k=>t[k]))).kernel;
  if(apolar.length!==6)throw new RangeError(degenerate);
  const relations=reduce(transpose(multiples(apolar))).kernel;
  if(relations.length!==5)throw new RangeError(degenerate);
  const coefficients=reduce(relations.flatMap(v=>axes.map(i=>v.slice(6*i,6*i+6)))).rows;
  if(coefficients.length!==5)throw new RangeError(degenerate);
  const quadratic=reduce(coefficients.map(a=>combine(a,apolar)));
  const cubic=reduce(multiples(quadratic.rows));
  if(quadratic.free.length!==5||cubic.free.length!==5)throw new RangeError(degenerate);
  return {quadratic,cubic};
}

// A chart H=(1,s,s^2,s^3) misses at most three choices of s per point.
// A separator M has at most three bad choices per pair after H=1.
function trials(n:number){
  return Array.from({length:n},(_,i)=>{
    const s=BigInt(i%2?(i+1)/2:-i/2);
    return axes.map((j):Q=>[s**BigInt(j),1n]);
  });
}
function representation(t:Q[]){
  const {quadratic,cubic}=dualIdeal(t);
  // D_i: A_2 -> A_3, multiplication by y_i in the two quotient bases.
  const multiply=(h:Q[])=>quadratic.free.map(j=>cubic.kernel.map(row=>dot(h,axes.map(i=>row[raise[i][j]]))));
  for(const h of trials(16)){
    const back=inverse(multiply(h));
    if(!back)continue;
    const coordinates=axes.map(i=>quadratic.kernel.map(row=>dot(h,pairIndex[i].map(j=>row[j]))));
    const unit=combine(h,coordinates); // H^2
    const components=axes.slice(1).map(j=>axes.map(i=>i===j?one:zero));
    for(const m of [...components,...trials(31)]){
      // Successive powers of M/H in A_2. Invertibility proves that this
      // single parameter generates the entire five-dimensional algebra.
      const action=multiply(m).map(row=>combine(row,back));
      const powers=[unit];
      for(let k=0;k<5;k++)powers.push(combine(powers[k],action));
      const toPolynomial=inverse(powers.slice(0,5));
      if(!toPolynomial)continue;
      const f=[...combine(powers[5],toPolynomial).map(negate),one];
      const map=coordinates.map(row=>u.trim(combine(row,toPolynomial)));
      return {f,map};
    }
    break;
  }
  throw new RangeError(degenerate);
}

// For square-free f of degree 5, [t^4](a mod f) = sum a(r)/f'(r).
// This pairing checks all five embeddings in Q[t]/f without asking the
// kernel to form a compositum of unrelated isolated roots.
function certify(t:Q[],f:Q[],map:Q[][]){
  const derivative=f.slice(1).map((c,j)=>times(c,[BigInt(j+1),1n]));
  const unit=(a:Q[])=>u.common(f,u.trim(a.slice())).length===1;
  if(!unit(derivative))throw new RangeError('五面体的对偶点含重根');
  const mul=(a:Q[],b:Q[])=>u.divRem(u.product(a,b),f).r.map(checked);
  const pairing=(p:Q[])=>f.slice(1).map((_,i)=>{
    const q=mul(p,[...Array<Q>(i).fill(zero),one]);
    return q[4]??zero;
  });
  // The unique dependence of the five covectors has no zero coefficient
  // iff any four of them are independent.
  const relation=reduce(map.map(pairing)).kernel;
  if(relation.length!==1||!unit(relation[0]))throw new RangeError(degenerate);
  const rows=triples.map(([i,j,k])=>pairing(mul(mul(map[i],map[j]),map[k])));
  const solution=reduce(rows.map((row,i)=>[...row,t[i]]));
  if(solution.free.length!==1||solution.free[0]!==5)throw new RangeError(degenerate);
  const weights=solution.rows.map(row=>row[5]);
  if(!unit(weights)||rows.some((row,i)=>u.compare(dot(row,weights),t[i])!==0n))
    throw new RangeError('五面体回代原三次方程失败');
}

function extract(f:Q[],map:Q[][]){
  const {roots,factors}=u.decompose(f);
  const lift=u.isolatedCoordinates(factors,map);
  const rational=roots.filter(({interval})=>u.compare(...interval)===0n);
  // Continued fractions in display-width isolators can miss a rational
  // root with a long denominator. A remaining linear factor is exact.
  const last=rational.length===4?negate(rational.reduce((s,r)=>plus(s,r.interval[0]),f[4])):undefined;
  const result=roots.map(({interval:[lo,hi]}):HomogeneousInput=>{
    const root=u.compare(lo,hi)===0n?lo:last;
    const row=root?map.map(p=>encode(u.valueAt(p,root))):lift(1,encode(lo),encode(hi));
    if(!row)throw new Error('五面体坐标超出精确编码预算');
    return [row[0],row[1],row[2],row[3]];
  });
  if(result.length<5){
    // The conjugate-pair eliminant has degree d(d-1) after rational
    // factors are removed. Bound this separate extraction at degree 6.
    if(rational.length<2)throw new Error('五面体非实根分离超出预算, 去除有理根后至多支持三次');
    const value:GeometryValue={kind:'pointSet',points:[],section:{
      domain:'parameter',coefficients:f.map(encode),complexMap:map.map(p=>p.map(encode)),factors,
      infinityMultiplicity:0,excludedBaseDegree:0,contained:false,roots:[]
    }};
    for(let i=1;i<=5-roots.length;i++){
      const point=complexSectionPoint(value,i);
      if(!point)throw new Error('五面体非实平面超出精确数域');
      result.push(point.coordinates);
    }
  }
  return result;
}

export function sylvesterPlanes(value:GeometryValue,kernel:KernelPort):readonly HomogeneousInput[]{
  const equation=exactSurface(value);
  if(equation.degree!==3)throw new RangeError('请选择三次曲面');
  const t=tensor(equation,kernel);
  const {f,map}=representation(t);
  certify(t,f,map);
  const planes=extract(f,map);
  // Work in the defining basis and only transform the five covectors.
  // This also handles irrational frame vertices without expanding F.
  if(!equation.frame)return planes;
  return planes.map(scalars=>(compute(kernel,{protocolVersion:1,op:'construct',
    tool:'BaryPlane',points:equation.frame,scalars}) as GeometryValue).coordinates!);
}
