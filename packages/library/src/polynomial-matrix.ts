import {mathLimits,type SymbolicTerm} from '@projective3d/contracts';
import {constant,leading,Ring} from './ideal.ts';
import {rationalParts} from './rational-form.ts';
import {captureRankForms} from './rank-forms.ts';
import {divide,one} from './roots.ts';
import type {Polynomial as P} from './polynomial.ts';

export type Entries=readonly (readonly SymbolicTerm[])[];
export type Pair=readonly [P,P];
export const isZero=([x,y]:Pair)=>!x.size&&!y.size;
export type PolynomialMatrix=ReturnType<typeof polynomialMatrix>;

// A=(a-b)I+b11^T. Sum and difference coordinates diagonalise A by
// parameter-independent operations. The corresponding RHS rows must
// undergo the same left transformation.
export function meanSplit(matrix:PolynomialMatrix){
  const {large,m,n,rows,zero,ring,sub,add}=matrix;
  if(!large||m!==n||m<3)return;
  const diagonal=rows[0].get(0)??zero,off=rows[0].get(1);
  if(!off)return;
  const key=([x,y]:Pair)=>ring.print(x)+'|'+ring.print(y);
  const a=key(diagonal),b=key(off);
  for(const [i,row] of rows.entries())for(let j=0;j<n;j++){
    const value=row.get(j)??zero;
    ring.spend(1+value[0].size+value[1].size);
    if(key(value)!==(i===j?a:b))return;
  }
  const factor=[BigInt(n-1),1n] as const;
  const mean=add(diagonal,[ring.scale(off[0],factor),ring.scale(off[1],factor)]);
  const difference=sub(diagonal,off);
  const transformed=rows.map((_,i)=>{
    const row=new Map<number,Pair>(),v=i?difference:mean;
    if(!isZero(v))row.set(i,v);
    return row;
  });
  for(let j=n;j<n+matrix.rhs;j++){
    const first=rows[0].get(j)??zero;
    let total=first;
    for(let i=1;i<n;i++){
      const v=rows[i].get(j)??zero,d=sub(v,first);
      total=add(total,v);
      if(!isZero(d))transformed[i].set(j,d);
    }
    if(!isZero(total))transformed[0].set(j,total);
  }
  return {mean,difference,off,transformed};
}

// Real parameters, possibly complex coefficients. Reconstruct each complex
// entry from the first column of its interleaved two-by-two real block. This
// keeps an n by n determinant of complex polynomials at order n, not 2n.
export function polynomialMatrix(ids:readonly string[],a:Entries,b:Entries|undefined,paired:boolean,mode?:'matrix'|'large'){
  const large=mode==='large';
  const stride=paired?2:1,m=a.length/stride,limit=large?mathLimits.matrixDenseAxisLimit:mathLimits.matrixAxis;
  function width(rows:Entries){
    const size=rows[0]?.length??0;
    if(!size||!rows.length||rows.length!==a.length||rows.length%stride||size%stride||
      rows.some(row=>row.length!==size))throw new Error('符号消元要求同样行数的非空矩形矩阵和完整复数块');
    if(m>limit||size/stride>limit)throw new Error('符号消元支持每个输入至多 '+limit+' 行和 '+limit+' 列');
    return size/stride;
  }
  const n=width(a),rhs=b?width(b):0;
  if(!mode&&ids.length>10)throw new Error('多参数秩分层支持至多 10 个自由符号');
  if(new Set(ids).size!==ids.length)throw new Error('矩阵参数名须互异');
  const ring=new Ring(ids.map((_,i)=>'s'+i),mode?'matrix':undefined);
  const empty:P=new Map(),zero:Pair=[empty,empty],unit:Pair=[ring.scalar(),empty];
  const poles=new Map<string,P>();
  const rowFactors:P[][]=[];
  // Terms can be shared between rows. Cache their original denominators
  // as well as their numerators, and clear denominators per row below.
  type Part={p:P;key:string;d?:P};
  const cache=new Map<SymbolicTerm,Part>();
  const literals=new Map<string,Part>();
  function read(t:SymbolicTerm):Part{
    // A parsed matrix normally has a fresh syntax node per cell. Share
    // literals only; a compound zero may own distinct original poles.
    const key=t.op==='symbol'?'s'+t.id:t.op==='number'&&!t.value.dimension&&t.value.exact?'n'+t.value.exact:undefined;
    const known=key?literals.get(key):cache.get(t);
    if(known)return known;
    const out=expand(t);
    if(key)literals.set(key,out);else cache.set(t,out);
    return out;
  }
  function expand(t:SymbolicTerm):Part{
    const f=rationalParts(t,ids);
    ring.spend(1+f.n.size+f.d.size);
    for(const q of f.poles)poles.set(ring.print(q),q);
    if(!f.n.size)return {p:empty,key:''};
    const factor=divide(one,leading(f.d).value);
    const d=ring.scale(f.d,factor),p=ring.scale(f.n,factor);
    const key=constant(d)?'':ring.print(d);
    return {p,key,d};
  }
  const rows=Array.from({length:m},(_,i)=>{
    // Clear each distinct denominator once, including real and imaginary
    // parts and every RHS. Keep every original pole, even in a zero entry.
    const scale=new Map<string,P>();
    function part(t:SymbolicTerm){
      const entry=read(t);
      if(entry.key)scale.set(entry.key,entry.d!);
      return entry;
    }
    const parts=(b?[a,b]:[a]).flatMap(values=>Array.from({length:values[0].length/stride},(_,j)=>[
      part(values[i*stride][j*stride]),paired?part(values[i*stride+1][j*stride]):undefined
    ] as const));
    function clear(entry?:ReturnType<typeof part>){
      if(!entry?.p.size)return empty;
      let p=entry.p;
      for(const [key,d] of scale)if(key!==entry.key)p=ring.mul(p,d);
      return p;
    }
    const row=new Map<number,Pair>();
    rowFactors.push([...scale.values()]);
    parts.forEach(([r,s],j)=>{
      const z:Pair=[clear(r),clear(s)];
      if(!isZero(z))row.set(j,z);
    });
    return row;
  });
  if(large&&ids.length>1)captureRankForms(rows,ids,b?[...a,...b]:a,stride);
  const plus=(a:P,b:P)=>!a.size?b:!b.size?a:ring.sum(a,b);
  const minus=(a:P,b:P)=>!b.size?a:ring.sub(a,b);
  const times=(a:P,b:P)=>!a.size||!b.size?empty:ring.mul(a,b);
  const add=(a:Pair,b:Pair):Pair=>[plus(a[0],b[0]),plus(a[1],b[1])];
  const sub=(a:Pair,b:Pair):Pair=>[minus(a[0],b[0]),minus(a[1],b[1])];
  const mul=([a,b]:Pair,[c,d]:Pair):Pair=>[
    minus(times(a,c),times(b,d)),plus(times(a,d),times(b,c))
  ];
  const norm=([x,y]:Pair)=>plus(times(x,x),times(y,y));
  const conjugate=([x,y]:Pair):Pair=>[x,minus(empty,y)];
  return {ids,ring,m,n,rhs,paired,large,rows,rowFactors,zero,unit,add,sub,mul,norm,conjugate,poles:[...poles.values()]};
}
