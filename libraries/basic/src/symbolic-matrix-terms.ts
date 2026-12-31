import type {SymbolicTerm as T} from '@projective3d/contracts';
import {mathLimits} from '@projective3d/contracts';
import {denseSymbolic,polynomialMatrix,sparseElimination} from '@projective3d/library';
import {matrixUnit,unit,unitlessCoefficient} from './symbolic-units.ts';
import {asFormula} from './symbolic.ts';
import {DomainError} from './quantities.ts';

type Rows<V>=readonly (readonly V[])[];
type Combine<V>=(op:string,x:V,y:V)=>V;
const over=()=>new Error('符号矩阵展开超出预算, 请先代入参数');
export const literalZero=(t:T)=>t.op==='number'&&t.value.exact==='0';

// Keep the compact expression path and the legacy dense expansion budget.
// Use exact polynomial elimination for larger coupled inputs. A triangular
// matrix is cheaper by direct substitution and needs no extra minors.
export function coupledSquare(rows:Rows<T>,paired:boolean,inverse:boolean,large=false){
  const stride=paired?2:1,n=rows.length/stride;
  if(n<=mathLimits.compactMatrixAxis||!large&&n>32&&n<=mathLimits.matrixAxis)return;
  let above=false,below=false;
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(i!==j&&(!literalZero(rows[i*stride][j*stride])||
    paired&&!literalZero(rows[i*stride+1][j*stride]))){
    if(i<j)above=true;else below=true;
  }
  if(!above||!below)return;
  const ids=[...new Set(rows.flatMap(row=>row.flatMap(t=>asFormula(t).ids)))];
  if(!ids.length)return;
  const scalar=(v:number):T=>({op:'number',value:{exact:String(v),dimension:0,approximation:v}});
  const zero=scalar(0),one=scalar(1);
  const identity=inverse?rows.map((row,i)=>row.map((_,j)=>i===j?one:zero)):undefined;
  const matrix=polynomialMatrix(ids,rows.map(row=>row.map(unitlessCoefficient)),identity,paired,'large');
  const dimension=matrixUnit(rows);
  const dense=large?denseSymbolic(matrix,dimension):undefined;
  if(dense?.singular)throw new DomainError('行列式恒为零');
  const solve=dense??sparseElimination(matrix,inverse?'MatrixSolve':'MatrixRank',-dimension);
  if(inverse&&'inconsistent' in solve&&(solve.inconsistent||solve.free.length))throw new DomainError('行列式恒为零');
  const symbols:T[][]=[ids.map(id=>({op:'symbol',id}))];
  const determinant=()=>{
    const [x,y]=solve.determinant(dimension*n);
    return [withDomain(x,symbols,true),withDomain(y,symbols,true)] as const;
  };
  return {determinant,answer:solve.answer};
}

// The same division-free expansion over real terms or pairs of terms.
// Column subsets key the cache; a vanishing pivot never excludes a value.
export function laplace<V>(a:Rows<V>,one:V,combine:Combine<V>,
    sparse?:{zero:V;isZero:(x:V)=>boolean},budget={left:262144}):V{
  const memo=new Map<bigint,V>();
  let branches=8192;
  const bits=a.map((_,i)=>1n<<BigInt(i));
  function det(cols:number[],key:bigint):V{
    if(!cols.length)return one;
    if(memo.has(key))return memo.get(key)!;
    if((budget.left-=cols.length)<0)throw over();
    const row=a[a.length-cols.length];
    if(cols.length===1)return row[cols[0]];
    let sum:V|undefined;
    for(const [i,c] of cols.entries()){
      if(sparse?.isZero(row[c]))continue;
      if(--branches<0)throw over();
      const term=combine('*',row[c],det(cols.filter(j=>j!==c),key^bits[c]));
      sum=sum===undefined&&!(i%2)?term:combine(i%2?'-':'+',sum??sparse!.zero,term);
    }
    const out=sum??sparse!.zero;
    memo.set(key,out);return out;
  }
  return det(a.map((_,i)=>i),(1n<<BigInt(a.length))-1n);
}

// A triangular determinant only needs the diagonal. Inverting by substitution
// shares solved rows and avoids constructing n^2 independent cofactor DAGs.
export function squareTerms<V>(a:Rows<V>,one:V,zero:V,combine:Combine<V>,isZero:(x:V)=>boolean){
  const n=a.length,large=n>mathLimits.compactMatrixAxis;
  const upper=large&&a.every((row,i)=>row.every((x,j)=>i<=j||isZero(x)));
  const triangular=upper||large&&a.every((row,i)=>row.every((x,j)=>i>=j||isZero(x)));
  const sparse=large?{zero,isZero}:undefined,budget={left:262144};
  const expand=(rows:Rows<V>)=>laplace(rows,one,combine,sparse,budget);
  function diagonal(lo:number,hi:number):V{
    if(hi-lo===1)return a[lo][lo];
    const mid=Math.floor((lo+hi)/2);
    return combine('*',diagonal(lo,mid),diagonal(mid,hi));
  }
  const det=triangular?diagonal(0,n):expand(a);
  function solve(invert:(x:V)=>V){
    const rows=a.map(row=>row.map(()=>zero));
    let work=16384;
    for(let h=0;h<n;h++){
      const i=upper?n-1-h:h;
      const rec=rows[i][i]=invert(a[i][i]);
      for(let k=0;k<n;k++){
        if(i===k||isZero(a[i][k]))continue;
        const scale=combine('*',rec,a[i][k]);
        for(let j=0;j<n;j++){
          if(isZero(rows[k][j]))continue;
          if(--work<0)throw over();
          rows[i][j]=combine('-',rows[i][j],combine('*',scale,rows[k][j]));
        }
      }
    }
    return rows;
  }
  return {det,large,triangular,solve,cofactor:(i:number,j:number)=>expand(minor(a,j,i))};
}
export function minor<V>(a:readonly (readonly V[])[],i:number,j:number){
  return a.filter((_,r)=>i!==r).map(row=>row.filter((_,c)=>j!==c));
}
// Even an entry that simplifies to a constant is only defined when the
// source matrix is defined. Keep rational holes as zero multiples.
export function withDomain(value:T,rows:readonly (readonly T[])[],retainSymbols=false){
  const binary=(operator:string,a:T,b:T):T=>({op:'binary',operator,a,b});
  const literal=(n:number,dimension:number):T=>({op:'number',value:{dimension,exact:String(n),approximation:n}});
  const seen=new Set<T>(),symbols=new Set<string>();
  let out=value;
  function visit(t:T,covered:boolean){
    if(seen.has(t))return;
    seen.add(t);
    if(t.op==='number')return;
    if(t.op==='symbol'){
      // Skipped off-diagonal entries may be the only occurrence of a
      // parameter. Keep substitution possible even for a constant determinant.
      if(retainSymbols&&!covered&&!symbols.has(t.id)){
        out=binary('+',out,binary('*',literal(0,unit(value)),t));
      }
      symbols.add(t.id);
      return;
    }
    if(!covered&&(t.op==='binary'&&t.operator==='/'||t.op==='power'&&t.exponent<=0)){
      out=binary('+',out,binary('*',literal(0,unit(value)-unit(t)),t));
      covered=true;
    }
    visit(t.a,covered);
    if(t.op==='binary')visit(t.b,covered);
  }
  // A shared subtree already evaluated by the result carries all its own
  // poles. Reattaching it would multiply the same denominator a second time.
  visit(value,true);
  rows.forEach(row=>row.forEach(t=>visit(t,false)));
  return out;
}
