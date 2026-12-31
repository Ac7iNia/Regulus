import type {SphereFamilyData} from '@projective3d/contracts';
import {svdSmall} from '../numeric-fit.ts';
import {uncertain} from '../numeric-vector.ts';

export type Row=readonly number[];
type Rows=readonly Row[];
const axes=[0,1,2,3,4,5];
const eps=Number.EPSILON;
const roundoff=64*eps;
const inner=(a:Row,b:Row)=>a.reduce((s,x,i)=>s+x*b[i],0);
const combine=(a:Row,b:Row,t:number)=>a.map((x,i)=>x+t*b[i]);
const dual=([x,y,z,w,q,r]:Row)=>[x,y,z,-q/2,-w/2,-r];

/** B in the order x,y,z,w,q,r. A plane is [n,0,2h,-1]. */
export function dot(a:Row,b:Row):number{
  const value=a[0]*b[0]+a[1]*b[1]+a[2]*b[2]-(a[3]*b[4]+a[4]*b[3])/2-a[5]*b[5];
  if(a.length!==6||b.length!==6||!Number.isFinite(value))return uncertain();
  return value;
}

export function normalize(row:Row):number[]{
  if(row.length!==6)return uncertain();
  const scale=Math.max(...row.map(Math.abs));
  if(!(scale>0&&Number.isFinite(scale)))return uncertain();
  const a=row.map(x=>x/scale),length=Math.hypot(...a);
  const u=a.map(x=>x/length);
  if(u.some((x,i)=>!Number.isFinite(x)||x===0&&row[i]!==0))return uncertain();
  return u;
}

// Track local amplification through polar/span composition without adding
// solver state to the serialized vectors. These values never identify a row.
type Quality={condition:number;residual:number};
const diagnostics=new WeakMap<Row,Quality>();
// A complete orthogonal frame has the same span as its original generators,
// but rounding independent frames can break a shared incidence. Retain the
// original span inside this evaluation only. A subset, a coordinate copy or
// a transformed row must be interpreted literally.
const frames=new WeakMap<Row,{basis:Rows;source:Rows}>();
function generators(rows:Rows){
  return rows.map(row=>{
    const frame=frames.get(row);
    if(!frame||!frame.basis.every(r=>rows.includes(r)))return row;
    return frame.source[frame.basis.indexOf(row)];
  });
}
function measured(rows:number[][],quality:Quality){
  if(!(quality.condition*(quality.residual+128*eps)<=1e-9))return uncertain();
  for(const row of rows)diagnostics.set(row,quality);
  return rows;
}

// Check a proposed rank drop against the actual binary inputs. A small
// singular value is not a reason to discard a nearly dependent row. Removing
// one power-of-two denominator per row makes the Bareiss divisions integral.
// This is a rejection guard on f64 data, not an exact source-geometry claim.
function binaryRank(rows:Rows){
  const a=rows.map(row=>{
    const e=row.map(x=>x?Math.max(-1074,Math.floor(Math.log2(Math.abs(x)))-53):0);
    const low=Math.min(...e);
    return row.map((x,j)=>BigInt(x/2**e[j])<<BigInt(e[j]-low));
  });
  let rank=0,previous=1n;
  for(const col of axes){
    const k=a.findIndex((v,i)=>i>=rank&&v[col]!==0n);
    if(k<0)continue;
    [a[k],a[rank]]=[a[rank],a[k]];
    const pivot=a[rank][col];
    for(let i=rank+1;i<a.length;i++)for(let j=col+1;j<6;j++)
      a[i][j]=(pivot*a[i][j]-a[i][col]*a[rank][j])/previous;
    previous=pivot;
    rank++;
  }
  return rank;
}

// Complete pivoting preserves structural zero columns. Propagate the absolute
// sums of the elimination terms: a small isolated component is not a zero
// merely because another component of its row is large.
function reduce(rows:Rows,complement=false,expectedRank?:number){
  const values=rows.map(row=>complement?dual(normalize(row)):normalize(row));
  const work=values.map(row=>row.slice()),scale=values.map(row=>row.map(Math.abs));
  const indices=values.map((_,i)=>i),pivots:number[]=[];
  const free=new Set(axes);
  const quality:Quality={condition:1,residual:0};
  for(const row of rows){
    const previous=diagnostics.get(row);
    if(previous){
      quality.residual=Math.max(quality.residual,previous.residual);
      quality.condition=Math.max(quality.condition,previous.condition);
    }
  }
  for(let k=0;k<Math.min(6,work.length);k++){
    let pivot=-1,col=-1,best=0;
    for(let i=k;i<work.length;i++)for(const j of free){
      const x=Math.abs(work[i][j]);
      if(x>best){best=x;pivot=i;col=j;}
    }
    if(best<=roundoff){
      for(let i=k;i<work.length;i++)for(const j of free)
        if(Math.abs(work[i][j])>roundoff*scale[i][j])return uncertain();
      break;
    }
    if(best<Math.sqrt(eps))return uncertain();
    [work[pivot],work[k]]=[work[k],work[pivot]];
    [scale[pivot],scale[k]]=[scale[k],scale[pivot]];
    [indices[pivot],indices[k]]=[indices[k],indices[pivot]];
    const d=work[k][col];
    work[k]=work[k].map(x=>x/d);
    scale[k]=scale[k].map(x=>x/best);
    for(let i=0;i<work.length;i++)if(i!==k){
      const t=work[i][col];
      work[i]=combine(work[i],work[k],-t);
      scale[i]=combine(scale[i],scale[k],Math.abs(t));
    }
    pivots.push(col);free.delete(col);
  }
  const rank=pivots.length;
  if(expectedRank!==undefined?rank!==expectedRank:
    rank<Math.min(6,rows.length)&&binaryRank(rows)!==rank)return uncertain();
  if(rank){
    const svd=svdSmall(indices.slice(0,rank).map(i=>values[i]));
    if(!svd?.converged)return uncertain();
    const s=svd.singularValues;
    quality.condition*=s[0]/(s[rank-1]-(s[rank]??0));
    if(!(quality.condition>=1))return uncertain();
  }
  const basis=work.slice(0,rank);
  const kernel=[...free].map(j=>{
    const row=axes.map(i=>Number(i===j));
    pivots.forEach((col,i)=>{row[col]=-basis[i][j];});
    return row;
  });
  for(const row of values)for(const v of kernel)
    quality.residual=Math.max(quality.residual,Math.abs(inner(row,v)));
  return {basis,kernel,quality,indices:indices.slice(0,rank)};
}

export function span(rows:Rows):number[][]{
  rows=generators(rows);
  const {indices,quality}=reduce(rows);
  return measured(indices.map(i=>rows[i].slice()),quality);
}
export function polar(rows:Rows):number[][]{
  rows=generators(rows);
  const {kernel,quality}=reduce(rows,true);
  return measured(kernel,quality);
}
export function intersection(a:Rows,b:Rows):number[][]{
  // The complements have already been rounded. Verify the dimension against
  // the join of the original inputs, before those two changes of basis.
  const left=polar(a),right=polar(b),join=span([...a,...b]);
  const {kernel,quality}=reduce([...left,...right],true,left.length+right.length+join.length-6);
  return measured(kernel,quality);
}

// Two-pass Euclidean orthogonalization, followed by symmetric Jacobi
// rotations for the signed restriction. An SVD alone loses the signs and
// does not separate opposite eigenvalues of equal magnitude.
function diagonalize(rows:Rows){
  const v:number[][]=[];
  for(const row of rows){
    let a=row;
    for(let pass=0;pass<2;pass++)for(const b of v)a=combine(a,b,-inner(a,b));
    v.push(normalize(a));
  }
  for(let sweep=0;sweep<32;sweep++){
    let done=true;
    for(let i=0;i<v.length;i++)for(let j=i+1;j<v.length;j++){
      const a=v[i],b=v[j],d=dot(a,b);
      if(Math.abs(d)<=4*eps)continue;
      done=false;
      const tau=(dot(b,b)-dot(a,a))/(2*d);
      const t=(tau<0?-1:1)/(Math.abs(tau)+Math.hypot(1,tau));
      const c=1/Math.hypot(1,t);
      v[i]=combine(a,b,-t).map(x=>c*x);
      v[j]=combine(b,a,t).map(x=>c*x);
    }
    if(done)return v;
  }
  return uncertain();
}

export function dimension(f:SphereFamilyData){
  if(f.type==='empty')return -1;
  if(f.type==='finite')return 0;
  if(f.type==='pencil')return 1;
  return f.basis.length-2;
}

/** Intersect the projectivized span of rows (not their kernel) with Q=0. */
export function section(rows:Rows):SphereFamilyData{
  rows=generators(rows);
  const {basis:space,kernel,quality,indices}=reduce(rows);
  const positive:number[][]=[],negative:number[][]=[],radical:number[][]=[];
  let gain=1;
  for(const v of diagonalize(space)){
    const lambda=dot(v,v),size=Math.abs(lambda);
    if(size<=roundoff){
      if(size>8*eps*inner(v.map(Math.abs),dual(v).map(Math.abs)))return uncertain();
      radical.push(v);
    }else{
      if(size<Math.sqrt(eps))return uncertain();
      gain=Math.max(gain,1/size);
      (lambda>0?positive:negative).push(v.map(x=>x/Math.sqrt(size)));
    }
  }
  const p=positive.length,n=negative.length,z=radical.length;
  if(p+z>4||n+z>2)return uncertain();
  const basis=[...positive,...negative,...radical];
  quality.condition*=gain;
  for(const [i,a] of basis.entries()){
    for(const b of kernel)quality.residual=Math.max(quality.residual,Math.abs(inner(a,b)));
    for(const [j,b] of basis.entries()){
      const target=i===j?(i<p?1:i<p+n?-1:0):0;
      quality.residual=Math.max(quality.residual,Math.abs(dot(a,b)-target));
    }
  }
  let type:SphereFamilyData['type'],solutions:number[][]|undefined;
  if(!p||!n){
    type=z===0?'empty':z===1?'finite':'pencil';
    if(z===1)solutions=[normalize(radical[0])];
  }else if(basis.length===2){
    type='finite';
    solutions=[1,-1].map(sign=>normalize(combine(positive[0],negative[0],sign)));
  }else{
    type=basis.length===3?'series':basis.length===4?'congruence':basis.length===5?'complex':'all';
  }
  // The eigensystem may cancel a known zero into a tiny nonzero radius or
  // weight. Preserve an actual null generator on that ray, never round an
  // arbitrary solution to a point or plane merely because a chart is ill posed.
  if(solutions){
    for(const source of [...space,...rows]){
      if(source[3]!==0&&source[5]!==0)continue;
      const scale=2**Math.min(1023,Math.floor(Math.log2(Math.max(...source.map(Math.abs)))));
      const scaled=source.map(x=>x/scale);
      if(dot(scaled,scaled)!==0)continue;
      const u=normalize(source);
      for(const [i,v] of solutions.entries()){
        const sign=inner(u,v)<0?-1:1;
        if(Math.hypot(...combine(v,u,-sign))<=roundoff*quality.condition)
          solutions[i]=u.map(x=>sign*x);
      }
    }
    for(const v of solutions){
      quality.residual=Math.max(quality.residual,Math.abs(dot(v,v)));
      for(const b of kernel)quality.residual=Math.max(quality.residual,Math.abs(inner(v,b)));
    }
  }
  // A completed construction carries these diagnostics in its certificate.
  // Only intermediate linear operations propagate them via the WeakMap.
  if(!(quality.condition*(quality.residual+128*eps)<=1e-9))return uncertain();
  const frame={basis:basis.slice(),source:indices.map(i=>rows[i].slice())};
  for(const row of basis)frames.set(Object.freeze(row),frame);
  return {type,basis,signature:[p,n,z],...solutions&&{solutions},...quality};
}

// S^(p-1) x S^(n-1) modulo simultaneous sign, joined to the radical.
// The remaining angles reach the radical itself without a division by zero.
function unit(angles:Row){
  let v=[1];
  for(const t of angles){
    // Evaluate the four chart axes directly, including the cone vertex.
    // Do not snap nearby angles to an axis.
    const q=t/(Math.PI/2);
    const axis=Number.isInteger(q)&&Math.abs(q)<=4&&q*(Math.PI/2)===t;
    const c=axis&&q%2!==0?0:Math.cos(t),s=axis&&q%2===0?0:Math.sin(t);
    v=[...v.map(x=>x*c),s];
  }
  return v;
}
export function member(f:SphereFamilyData,params:Row):number[]{
  const [p,n,z]=f.signature,d=dimension(f);
  if(d<0)throw new Error('球族没有可选的实成员');
  if(!params.every(Number.isFinite))return uncertain();
  if(!d){
    const values=f.solutions;
    const index=!params.length&&values?.length===1?1:params[0];
    if(params.length>1||!Number.isInteger(index)||!values?.[index-1])throw new Error('请选择有效的球序号');
    return [...values[index-1]];
  }
  const split=p===1&&n===1;
  if(params.length!==d&&!(split&&params.length===d+1&&(params[d]===1||params[d]===2)))
    throw new Error('球族成员参数不匹配');
  let weights:number[];
  if(!p||!n)weights=[...Array<number>(p+n).fill(0),...unit(params)];
  else{
    const a=unit(params.slice(0,p-1)),b=unit(params.slice(p-1,p+n-2));
    if(split&&params[d]===2)b[0]=-1;
    const [c,...nullPart]=unit(params.slice(d-z,d));
    weights=[...[...a,...b].map(x=>x*c),...nullPart];
  }
  const u=normalize(axes.map(i=>weights.reduce((s,x,j)=>s+x*f.basis[j][i],0)));
  if(!(Math.abs(dot(u,u))<=f.residual*6+roundoff))return uncertain();
  return u;
}
