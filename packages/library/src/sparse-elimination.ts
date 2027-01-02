import type {GeometryValue,SymbolicTerm as T} from '@projective3d/contracts';
import {constant,leading} from './ideal.ts';
import {isZero,meanSplit,type Pair,type PolynomialMatrix} from './polynomial-matrix.ts';
import type {Polynomial as P} from './polynomial.ts';
import {divide,encode,one} from './roots.ts';
import {reduceStack} from './rank-reduction.ts';

type Operation=NonNullable<GeometryValue['linearProblem']>['operation'];
type Entry=readonly [T,T];
const literal=(exact:string,dimension=0):T=>({op:'number',value:{exact,approximation:null,dimension}});
const binary=(operator:string,a:T,b:T):T=>({op:'binary',operator,a,b});
// Matrix elimination can produce powers above the scalar parser's input
// limit. Keep every node substitutable through the ordinary scalar path.
function power(a:T,exponent:number):T{
  if(exponent<=12)return exponent===1?a:{op:'power',a,exponent};
  const half=power(a,Math.floor(exponent/2)),square=binary('*',half,half);
  return exponent%2?binary('*',a,square):square;
}
function combine(op:'+'|'*',terms:T[]):T{
  if(!terms.length)return literal(op==='+'?'0':'1');
  while(terms.length>1){
    const next:T[]=[];
    for(let i=0;i<terms.length;i+=2)next.push(terms[i+1]?binary(op,terms[i],terms[i+1]):terms[i]);
    terms=next;
  }
  return terms[0];
}

// Rows joined through a coefficient column must be reduced together. An
// augmented column may be shared without coupling the unknowns. This keeps
// independent diagonal blocks from acquiring each other's denominators.
function components({rows,m,n}:PolynomialMatrix){
  const links=Array.from({length:n},()=>[] as number[]);
  rows.forEach((row,i)=>{for(const c of row.keys())if(c<n)links[c].push(i);});
  const used=new Set<number>(),blocks:{indices:number[];columns:number[]}[]=[];
  for(let i=0;i<m;i++){
    if(used.has(i))continue;
    const indices=[i],columns=new Set<number>();
    used.add(i);
    for(const r of indices)for(const c of rows[r].keys()){
      if(c>=n||columns.has(c))continue;
      columns.add(c);
      for(const j of links[c])if(!used.has(j)){used.add(j);indices.push(j);}
    }
    blocks.push({indices:indices.sort((a,b)=>a-b),columns:[...columns].sort((a,b)=>a-b)});
  }
  return blocks;
}

// Fraction-free Gauss-Jordan over Q(i)[parameters]. Each pivot is a minor
// of the row-cleared source. The preceding minor divides every update
// exactly, including RHS updates and rows reduced above the current pivot.
// Operations touch only existing entries or possible fill-in positions.
export function sparseElimination(matrix:PolynomialMatrix,operation:Operation,solutionUnit:number){
  const {ids,m,n,rhs,ring,zero,unit,sub,mul,norm,conjugate,poles}=matrix;
  const counting=operation==='MatrixRank'||operation==='MatrixNullity';
  const score=([x,y]:Pair)=>Number(!constant(x)||!constant(y))*10000+x.size+y.size;
  function exact(p:P,d:P){
    if(!p.size)return p;
    if(constant(d))return ring.scale(p,divide(one,leading(d).value));
    const {q,r}=ring.divide(p,[d]);
    if(r.size)throw new Error('符号消元的整除校验失败');
    return q[0];
  }
  function divisor(h:Pair){
    if(!h[1].size)return {d:h[0],numerator:(z:Pair)=>z};
    const c=conjugate(h);
    return {d:norm(h),numerator:(z:Pair)=>mul(z,c)};
  }
  function eliminate(rows:Map<number,Pair>[],columns:number[]){
    const pivotColumns:number[]=[];
    let last=unit,sign=1;
    for(const j of columns){
      if(pivotColumns.length===rows.length)break;
      const r=pivotColumns.length;
      let found=-1,best=Infinity;
      for(let i=r;i<rows.length;i++){
        const z=rows[i].get(j);if(!z)continue;
        const cost=score(z)*32+rows[i].size;
        if(cost<best){found=i;best=cost;}
      }
      if(found<0)continue;
      if(r!==found)sign=-sign;
      [rows[r],rows[found]]=[rows[found],rows[r]];
      const pivot=rows[r].get(j)!,previous=divisor(last);
      for(let i=counting?r+1:0;i<rows.length;i++){
        if(i===r)continue;
        const row=rows[i],f=row.get(j);
        const columns=new Set(row.keys());
        if(f)for(const c of rows[r].keys())columns.add(c);
        row.delete(j);
        for(const c of columns){
          if(c===j)continue;
          const a=row.get(c),b=f&&rows[r].get(c);
          let z=sub(a?mul(pivot,a):zero,b?mul(f!,b):zero);
          if(isZero(z)){row.delete(c);continue;}
          if(last!==unit){
            const [x,y]=previous.numerator(z);
            z=[exact(x,previous.d),exact(y,previous.d)];
          }
          row.set(c,z);
        }
      }
      pivotColumns.push(j);last=pivot;
    }
    const denominator=divisor(last);
    const pivots=pivotColumns.map((column,i)=>({column,row:rows[i],denominator}));
    const remaining=rows.slice(pivots.length).flatMap(row=>[...row.values()]);
    return {pivots,remaining,denominator,sign,last};
  }
  // Remove only parameter-independent row relations. Preserve the original
  // height for Rref padding and the complete pole set for substitutions.
  const reduced=reduceStack(matrix),rows=reduced??matrix.rows;
  const groups=components(reduced?{...matrix,m:rows.length,rows}:matrix);
  const split=matrix.large&&(counting||rhs)?meanSplit(matrix):undefined;
  function meanBlock({mean,difference,off,transformed}:NonNullable<typeof split>){
    const last=mul(mean,difference),denominator=divisor(last);
    // The rank-one correction depends on the RHS column sum, never the
    // output row. Share it even for an identity with hundreds of columns.
    const correction=Array.from({length:rhs},(_,j)=>sub(zero,mul(off,transformed[0].get(n+j)??zero)));
    const pivots=matrix.rows.map((source,column)=>{
      const row=new Map<number,Pair>();
      for(let j=n;j<n+rhs;j++){
        const value=source.get(j),delta=correction[j-n];
        const z=value?matrix.add(mul(mean,value),delta):delta;
        if(!isZero(z))row.set(j,z);
      }
      return {column,row,denominator};
    });
    return {pivots,remaining:[] as Pair[],denominator,sign:1,last};
  }
  const blocks=split&&!isZero(split.mean)&&!isZero(split.difference)?[meanBlock(split)]:
    groups.map(({indices,columns})=>eliminate(indices.map(i=>new Map(rows[i])),columns));
  const pivots=blocks.flatMap(b=>b.pivots).sort((a,b)=>a.column-b.column);
  const rank=pivots.length;
  const contradiction=blocks.flatMap(b=>b.remaining).sort((a,b)=>score(a)-score(b))[0];
  const pivotFor=Array.from({length:n},(_,j)=>pivots.find(p=>p.column===j));
  const free=pivotFor.flatMap((p,c)=>p?[]:[c+1]);
  const symbols:T[]=ids.map(id=>({op:'symbol',id})),cache=new Map<P,T>();
  function term(p:P):T{
    const seen=cache.get(p);if(seen)return seen;
    const t=combine('+',[...p.values()].map(({powers,value})=>{
      const factors=powers.flatMap((e,i)=>e?[power(symbols[i],e)]:[]);
      if(!factors.length||value[0]!==value[1])factors.unshift(literal(encode(value)));
      return combine('*',factors);
    }));
    cache.set(p,t);return t;
  }
  // Each final nonzero minor suffices. Intermediate pivot zeros need not
  // be excluded. The original poles are independent of all pivot choices.
  // p^0 evaluates to 1 on p != 0 and retains the exclusion at p = 0.
  const witnesses=[...poles,...blocks.map(b=>b.denominator.d)];
  if(contradiction)witnesses.push(divisor(contradiction).d);
  const tests=witnesses.filter(p=>!constant(p)).map(p=>power(term(p),0));
  const guard=combine('*',tests);
  const conditional=(t:T)=>tests.length?binary('*',guard,t):t;
  // Bareiss' final pivot is the determinant up to the parity of all
  // permutations. Undo the row clearing, keeping source holes only:
  // singular specializations are valid inputs for a determinant.
  function determinant(dimension:number):Entry{
    if(m!==n)throw new Error('行列式需要方阵');
    let det=zero;
    if(rank===n){
      if(split){
        det=split.mean;
        for(let i=1;i<n;i++)det=mul(det,split.difference);
      }else{
        let sign=1;
        for(const order of [groups.flatMap(b=>b.indices),groups.flatMap(b=>b.columns)])
          for(let i=0;i<n;i++)for(let j=0;j<i;j++)if(order[j]>order[i])sign=-sign;
        det=unit;
        for(const block of blocks){sign*=block.sign;det=mul(det,block.last);}
        if(sign<0)det=sub(zero,det);
      }
    }
    const factors=matrix.rowFactors.flat().map(term);
    const source=poles.map(p=>power(term(p),0));
    function component(p:P){
      let t=term(p);
      if(factors.length)t=binary('/',t,combine('*',factors.slice()));
      if(source.length)t=binary('*',combine('*',source.slice()),t);
      return dimension?binary('*',literal('1',dimension),t):t;
    }
    return [component(det[0]),component(det[1])];
  }
  const count=conditional(literal(String(operation==='MatrixNullity'?n-rank:rank)));
  function fixed(one:boolean,dimension=0):Entry{
    return [conditional(literal(one?'1':'0',dimension)),conditional(literal('0',dimension))];
  }
  const shared=split&&blocks.length===1&&rhs?new Map<Pair,Entry>():undefined;
  function entry(p:typeof pivots[number]|undefined,c:number,dimension=0,negative=false):Entry{
    const z=p?.row.get(c);
    if(!z||!p)return fixed(false,dimension);
    const old=!negative&&c>=n&&shared?.get(z);
    if(old)return old;
    const {denominator}=p,[x,y]=denominator.numerator(z);
    function part(p:P){
      if(!p.size)return conditional(literal('0',dimension));
      const t=binary('/',term(p),term(denominator.d));
      return conditional(dimension||negative?binary('*',literal(negative?'-1':'1',dimension),t):t);
    }
    const out:Entry=[part(x),part(y)];
    if(!negative&&c>=n)shared?.set(z,out);
    return out;
  }
  const basis=!contradiction&&free.length&&(rhs||operation==='MatrixKernel')?
    pivotFor.map((p,j)=>free.map(k=>!p?fixed(j===k-1):entry(p,k-1,0,true))):undefined;
  let answer:Entry[][]=[];
  if(!counting&&!contradiction){
    if(rhs)answer=pivotFor.map(p=>Array.from({length:rhs},(_,i)=>entry(p,n+i,solutionUnit)));
    else if(operation==='MatrixKernel')answer=basis??pivotFor.map(()=>[]);
    else answer=Array.from({length:m},(_,i)=>pivotFor.map((p,j)=>p?fixed(pivots[i]===p):entry(pivots[i],j)));
  }
  return {answer,basis:rhs?basis:undefined,inconsistent:!!contradiction,count,free,guard,determinant};
}
