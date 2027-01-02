import type {IdealSolution} from '@projective3d/contracts';
import {fraction,plus,times,Ring,univariate as poly,type Rational as Q} from '@projective3d/library';

type Row=Map<number,Q>;
// Trial order also defines persisted MemberLine indices on a split chart.
export const chartTrials=[2,-3,4,7] as const;
const limit=1n<<8192n;
function checked(q:Q){
  if(q[0]>=limit||q[0]<=-limit||q[1]>=limit)throw new Error('直线商代数系数超出预算');
  return q;
}

// Clear row denominators once. Fraction-free elimination then operates on
// minors, avoiding a large rational gcd in every entry of a dense row.
export function eliminate(ring:Ring,rows:Q[][],solve:boolean|'scaled'=false){
  const a=rows.map(row=>{
    const d=row.reduce((d,q)=>d*fraction(q[1],d)[0],1n);
    return row.map(([n,m])=>n*(d/m));
  });
  const bound=1n<<32768n;
  let rank=0,previous=1n,negative=0,ordered=true;
  for(let j=0;j<rows.length;j++){
    const s=a.findIndex((row,i)=>i>=rank&&row[j]!==0n);
    if(s<0)continue;
    if(s!==rank)ordered=false;
    [a[rank],a[s]]=[a[s],a[rank]];
    const pivot=a[rank],factor=pivot[j];
    if((factor<0n)!==(previous<0n))negative++;
    for(let i=solve?0:rank+1;i<a.length;i++)if(i!==rank){
      const row=a[i],entry=row[j];
      ring.spend(pivot.length-j);
      for(let k=j+1;k<pivot.length;k++){
        const num=row[k]*factor-pivot[k]*entry;
        if(num%previous)throw new Error('直线商代数消元未能通过整除核验');
        row[k]=num/previous;
        if(row[k]>=bound||row[k]<=-bound)throw new Error('直线商代数行列式超出预算');
      }
      row[j]=0n;
    }
    previous=factor;rank++;
  }
  // In the full-rank case the trailing block is adj(A) X.
  if(solve===true&&rank===rows.length)rows.forEach((row,i)=>{
    for(let j=rank;j<row.length;j++)row[j]=checked(fraction(a[i][j],previous));
  });
  // For a nonsingular Hankel matrix without pivot exchanges, consecutive
  // leading minors have the LDL pivot signs (row scalings are positive).
  return {rank,negative:ordered?negative:undefined,numerators:a,denominator:previous};
}

// The generic nonreal lift works through ordered pairs up to degree six.
// Its larger reciprocal branch requires every nonreal root to lie on the
// unit circle. Over Q, this forces at least that many common roots of p
// and its reversal, even before any rational factors are stripped.
function reciprocalPossible(p:poly.Poly,count:number){
  let a=p,b=poly.trim(p.slice().reverse());
  while(b.length&&a.length>count&&b.length>count){
    const r=poly.divRem(a,b).r;
    if(!r.length)return true;
    a=b;b=r;
  }
  return false;
}

// In characteristic zero tr(f) = sum m_P f(P), including non-curvilinear
// fat points. The trace pairing has rank equal to the number of distinct
// geometric points. A candidate separating linear form is certified only
// if its power basis attains that full rank on the reduced support.
export function resolveQuotient(ring:Ring,monomials:number[],variables:number[],normal:(m:number)=>Row):IdealSolution{
  const n=monomials.length;
  const traces=monomials.map(m=>{
    let trace=poly.zero;
    for(const [i,k] of monomials.entries()){
      const a=normal(k+m).get(i);
      if(a)trace=checked(plus(trace,a));
    }
    return trace;
  });
  function trace(row:Row){
    let value=poly.zero;
    for(const [i,a] of row)if(traces[i][0])value=checked(plus(value,times(a,traces[i])));
    return value;
  }
  const support=eliminate(ring,monomials.map(m=>monomials.map(k=>trace(normal(k+m))))).rank;
  if(!support)throw new Error('直线商代数的迹配对退化');
  const matrices=variables.map(x=>monomials.map(m=>normal(m+x)));
  const moments=matrices.map(columns=>columns.map(trace));
  for(const trial of chartTrials){
    const weights=variables.map((_,i):Q=>[BigInt(trial)**BigInt(i),1n]);
    const columns=monomials.map((_,j)=>{
      const column:Row=new Map();
      matrices.forEach((matrix,h)=>{
        for(const [i,q] of matrix[j])column.set(i,checked(plus(column.get(i)??poly.zero,times(weights[h],q))));
      });
      return column;
    });
    let v:Row=new Map([[0,poly.one]]);
    const sums:Q[]=[],rhs:Q[][]=[];
    for(let k=0;k<=Math.max(2*support-2,n);k++){
      sums.push(trace(v));
      if(k<support)rhs.push(moments.map(row=>{
        let value=poly.zero;
        for(const [i,q] of v)if(row[i][0])value=checked(plus(value,times(row[i],q)));
        return value;
      }));
      const next:Row=new Map();
      for(const [j,q] of v){
        ring.spend(1+columns[j].size);
        for(const [i,a] of columns[j])if(a[0])next.set(i,checked(plus(next.get(i)??poly.zero,times(a,q))));
      }
      v=next;
    }
    const rows=rhs.map((row,i)=>[...sums.slice(i,i+support),...row]);
    const {rank,negative}=eliminate(ring,rows,true);
    if(rank!==support)continue;
    const maps=variables.map((_,j)=>poly.trim(rows.map(row=>row[support+j])));
    // Newton sums recover the characteristic polynomial with original
    // local lengths. Use its square-free layers only for isolation.
    const polynomial=[poly.one];
    for(let k=1;k<=n;k++){
      const a=polynomial.reduce((sum,q,j)=>plus(sum,times(q,sums[j+1])),poly.zero);
      polynomial.unshift(checked(poly.divide(a,[-BigInt(k),1n])));
    }
    // A conjugate pair contributes one negative square, a real point
    // none. Only use this guard for a single simple layer. Multiple
    // layers may split into several independently liftable small fields.
    if(n===support&&negative!==undefined&&negative>3&&!reciprocalPossible(polynomial,2*negative))
      throw new Error('直线坐标片含 '+2*negative+' 个非实单根, 超出当前复根分离预算');
    const {roots,factors}=poly.decompose(polynomial);
    if(factors.reduce((s,f)=>s+f.coefficients.length-1,0)!==support)
      throw new Error('坐标片分离元未能覆盖全部直线');
    const lift=poly.isolatedCoordinates(factors,maps);
    return {status:'finite',basis:[],degree:n,supportDegree:support,
      nonReal:factors.reduce((s,f)=>s+f.nonReal*f.multiplicity,0),
      complex:{factors,map:maps.map(p=>p.map(poly.encode))},
      roots:roots.map(({interval:[a,b],multiplicity})=>{
        const interval:[string,string]=[poly.encode(a),poly.encode(b)];
        const exact=poly.compare(a,b)?lift(multiplicity,...interval):maps.map(p=>poly.encode(poly.valueAt(p,a)));
        return {interval,multiplicity,exact,approximation:null};
      })};
  }
  throw new Error('尚未找到可认证的直线坐标片分离元');
}
