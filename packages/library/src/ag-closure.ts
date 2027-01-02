import {certifiedBasis,checkGenerators,type BasisCertificate} from './ag-basis.ts';
import {affineWeight} from './coordinate-frame.ts';
import {Ring,independent} from './ideal.ts';
import {needsSparseContraction,principalSaturation,relationIntersection} from './ideal-relations.ts';
import type {Polynomial as P} from './polynomial.ts';
import {divide,one} from './roots.ts';

// Optional transient evidence. Replay each certificate against its ordered
// inputs, then retain exactly the elements free of the first "drop" axes.
export type EliminationStep={
  names:string[];drop:number;generators:P[];certificate:BasisCertificate;
};

function degree(powers:number[],n:number){
  if(powers.length!==n)throw new Error('多项式变量数不匹配');
  let d=0;
  for(const k of powers){
    if(!Number.isInteger(k)||k<0)throw new Error('多项式指数无效');
    d+=k;
  }
  if(d>64)throw new Error('当前多项式总次数上限为 64');
  return d;
}

// A permutation, an inclusion or projection of a known subring. Coefficients
// need no arithmetic, and the image monomials are pairwise distinct.
function reindex(p:P,n:number,map:(powers:number[])=>number[],r:Ring):P{
  const q:P=new Map();
  r.spend(1+p.size);
  for(const t of p.values()){
    degree(t.powers,n);
    const powers=map(t.powers);
    q.set(powers.join(),{powers,value:t.value});
  }
  return q;
}

function contract(lex:Ring,generators:P[],r:Ring,steps?:EliminationStep[]){
  const certificate=certifiedBasis(lex,generators),n=lex.names.length,drop=n-r.names.length;
  steps?.push({names:lex.names.slice(),drop,generators,certificate});
  return certificate.basis.filter(p=>independent(p,drop)).map(p=>reindex(p,n,a=>a.slice(drop),r));
}

export function eliminateIdeal(r:Ring,forms:P[],indices:number[],steps?:EliminationStep[]){
  const n=r.names.length,removed=new Set(indices);
  if(removed.size!==indices.length||indices.some(i=>!Number.isInteger(i)||i<0||i>=n))
    throw new Error('消元变量必须属于当前环且互不重复');
  if(removed.size===n)throw new Error('至少保留一个变量');
  if(!removed.size)return {ring:r,forms:forms.slice()};
  const keep=r.names.map((_,i)=>i).filter(i=>!removed.has(i)),order=[...indices,...keep];
  const ring=r.fork(keep.map(i=>r.names[i])),lex=r.fork(order.map(i=>r.names[i]),'lex');
  const input=forms.map(p=>reindex(p,n,a=>order.map(i=>a[i]),lex));
  return {ring,forms:contract(lex,input,ring,steps)};
}

function auxiliary(r:Ring,mode?:'large'){
  const limit=mode==='large'?32:10;
  if(r.names.length>=limit)throw new Error('辅助变量超出预算, 含辅助量至多 '+limit+' 个变量');
  let name='_s';
  while(r.names.includes(name))name+='_';
  const lex=r.fork([name,...r.names],'lex');
  const lift=(p:P)=>reindex(p,r.names.length,a=>[0,...a],lex);
  return {lex,lift,s:lex.variable(0)};
}

export function intersectIdeals(r:Ring,left:P[],right:P[],steps?:EliminationStep[],mode?:'large'):P[]{
  if(!left.length||!right.length)return [];
  // With an available auxiliary axis, elimination of s from s*I and
  // (1-s)*J gives all of I intersect J. For thick components the full
  // coefficient matrix of Schreyer lifts can dwarf the ideal itself.
  // Build it only when an elimination transcript was requested.
  if(!steps&&mode==='large'&&r.names.length<32&&left.length+right.length>=6&&
      !needsSparseContraction(left)&&!needsSparseContraction(right)){
    checkGenerators(r,left);checkGenerators(r,right);
    const {lex,lift,s}=auxiliary(r,mode),work=lex.sparseBasisRing(),t=work.sub(work.scalar(),s);
    const basis=work.basis([...left.map(p=>work.mul(s,lift(p))),...right.map(p=>work.mul(t,lift(p)))]);
    const original=r.sparseBasisRing();
    const rows=basis.filter(p=>independent(p,1)).map(p=>{
      const q:P=new Map();
      original.spend(1+p.size);
      for(const term of p.values()){
        const powers=term.powers.slice(1);
        q.set(powers.join(),{powers,value:term.value});
      }
      return q;
    });
    return original.basis(rows);
  }
  if(!steps&&(mode==='large'||r.names.length<10)&&(r.names.length===32||left.length+right.length>=6||
    needsSparseContraction(left)||needsSparseContraction(right)))
    return relationIntersection(r.sparseBasisRing(),left,right);
  const {lex,lift,s}=auxiliary(r,mode),t=lex.sub(lex.scalar(),s);
  // Specialising s to 1 or 0 gives the two inclusions into the factors.
  return contract(lex,[...left.map(p=>lex.mul(s,lift(p))),...right.map(p=>lex.mul(t,lift(p)))],r,steps);
}

export function saturateIdeal(r:Ring,forms:P[],guards:P[],steps?:EliminationStep[],mode?:'large'):P[]{
  // D((g1,...,gk)) is a union. A product would require every gi nonzero.
  // No nonempty chart means the closure of the empty set, i.e. (1).
  let result:P[]|undefined;
  for(const g of guards){
    r.spend(1);
    if(!g.size)continue;
    if(!steps&&(mode==='large'||r.names.length<10)&&
       (r.names.length===32||needsSparseContraction(forms)||needsSparseContraction([g]))){
      const chart=principalSaturation(r.sparseBasisRing(),forms,g);
      result=result?intersectIdeals(r,result,chart,steps,mode):chart;
      if(!result.length)break;
      continue;
    }
    const {lex,lift,s}=auxiliary(r,mode);
    const chart=contract(lex,[...forms.map(lift),lex.sub(lex.scalar(),lex.mul(s,lift(g)))],r,steps);
    result=result?intersectIdeals(r,result,chart,steps,mode):chart;
    if(!result.length)break;
  }
  return result??[r.scalar()];
}

export function homogeneousIdeal(r:Ring,forms:P[],steps?:EliminationStep[],mode?:'large'):P[]{
  for(const p of forms){
    let d:number|undefined;
    for(const {powers} of p.values()){
      const k=degree(powers,r.names.length);
      if(d!==undefined&&k!==d)throw new Error('射影理想的生成元必须齐次');
      d=k;
    }
  }
  return saturateIdeal(r,forms,r.names.map((_,i)=>r.variable(i)),steps,mode);
}

// Evaluate a polynomial in one linear form by Horner's rule. This handles
// both chart substitution and homogenisation, including exact cancellation.
function horner(r:Ring,p:P,n:number,linear:P,split:(a:number[])=>[number,number[]]):P{
  const groups:P[]=[];
  for(const {powers,value} of p.values()){
    degree(powers,n);
    const [k,rest]=split(powers);
    r.append(groups[k]??=new Map(),rest,value);
  }
  let q=groups.pop()??new Map();
  for(let k=groups.length-1;k>=0;k--){
    q=r.mul(q,linear);
    if(groups[k])q=r.sum(q,groups[k]);
  }
  return q;
}

export function affineChart(r:Ring,forms:P[],linear:P){
  const n=r.names.length;
  if(n<2)throw new Error('坐标图至少需要两个齐次坐标');
  if(!linear.size||[...linear.values()].some(t=>degree(t.powers,n)!==1))
    throw new Error('仿射片需要非零齐次线性式');
  // Prefer the last axis so the standard finite chart keeps x,y,z.
  const terms=[...linear.values()],pivot=Math.max(...terms.map(t=>t.powers.indexOf(1)));
  const coefficient=terms.find(t=>t.powers[pivot])!.value;
  const ring=r.fork(r.names.filter((_,i)=>i!==pivot));
  const drop=(a:number[])=>a.filter((_,i)=>i!==pivot);
  const rest:P=new Map();
  for(const t of terms)if(!t.powers[pivot])ring.append(rest,drop(t.powers),t.value);
  const value=ring.scale(ring.sub(ring.scalar(),rest),divide(one,coefficient));
  return {ring,pivot,forms:forms.map(p=>horner(ring,p,n,value,a=>[a[pivot],drop(a)]))};
}

function weight(r:Ring,bary:boolean){
  const axes=r.names.map((_,i)=>r.variable(i));
  if(axes.length===4)return affineWeight(bary?'tetrahedron':'world',axes,values=>values.reduce((a,b)=>r.sum(a,b)));
  return bary?axes.reduce((a,b)=>r.sum(a,b)):axes[axes.length-1];
}

export function projectiveClosure(r:Ring,forms:P[],names:string[],bary:boolean,steps?:EliminationStep[]){
  const n=r.names.length;
  if(names.length!==n+1&&names.length!==n)throw new Error('射影坐标数与当前环不匹配');
  if(names.length>10)throw new Error('射影闭包变量数超出预算');
  const ring=r.fork(names.slice()),h=weight(ring,bary);
  // A full coordinate list may contain mixed degrees. Restrict to h=1
  // before measuring degree, even when every term contains the last axis.
  const affine=names.length===n?affineChart(r,forms,weight(r,bary)):{ring:r,forms};
  const count=affine.ring.names.length;
  const lifted=affine.forms.map(p=>{
    let d=0;
    for(const {powers} of p.values())d=Math.max(d,degree(powers,count));
    return horner(ring,p,count,h,a=>[d-degree(a,count),[...a,0]]);
  });
  return {ring,forms:saturateIdeal(ring,lifted,[h],steps)};
}
