import {Ring,oversizedCoefficient} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';

export type BasisCertificate={basis:P[];combinations:P[][]};

// Reject malformed sparse maps before relying on their keys for arithmetic.
// In particular a bad denominator cannot act as an apparent zero.
function valid(r:Ring,p:P,limit=64){
  if(!(p instanceof Map)||p.size>1200)return false;
  r.spend(1+p.size);
  for(const [key,t] of p){
    if(!t||!Array.isArray(t.powers)||t.powers.length!==r.names.length||
      !Array.isArray(t.value)||t.value.length!==2||typeof t.value[0]!=='bigint'||typeof t.value[1]!=='bigint'||
      !t.value[0]||t.value[1]<=0n||oversizedCoefficient(t.value))return false;
    let degree=0;
    for(const k of t.powers){
      if(!Number.isSafeInteger(k)||k<0)return false;
      degree+=k;
    }
    if(degree>limit||t.powers.join()!==key)return false;
  }
  return true;
}

export {valid as validRingPolynomial};

// Validate before normalizing. A bad denominator can otherwise disappear
// when the leading term is inverted, even on a one-term generator.
export function checkGenerators(r:Ring,rows:readonly P[]){
  if(!Array.isArray(rows))throw new Error('理想生成元列表无效');
  for(const p of rows)if(!valid(r,p,Number.MAX_SAFE_INTEGER))
    throw new Error('生成元不符合当前多项式环');
}

function rebuild(r:Ring,inputs:P[],row:P[]){
  let p:P=new Map();
  for(const [j,c] of row.entries())if(c.size)p=r.sum(p,r.mul(c,inputs[j]));
  return p;
}

// Independent replay. No calls to the basis builder or reliance on the
// critical pairs it chose to skip. Budget errors propagate as undecided.
export function verifyBasis(r:Ring,generators:P[],certificate:BasisCertificate,options:{sparse?:boolean}={}):boolean{
  const limit=options.sparse?Number.MAX_SAFE_INTEGER:64;
  if(options.sparse)r=r.sparseBasisRing();
  const {basis,combinations}=certificate;
  if(!Array.isArray(basis)||!Array.isArray(combinations)||basis.length>80||
    combinations.length!==basis.length)return false;
  for(const f of generators)if(!valid(r,f,limit))return false;
  for(const [i,g] of basis.entries()){
    const row=combinations[i];
    if(!valid(r,g,limit)||!g.size||!Array.isArray(row)||row.length!==generators.length)return false;
    for(const c of row)if(!valid(r,c,limit))return false;
    const [n,d]=r.leading(g).value;
    if(n!==d||r.sub(g,rebuild(r,generators,row)).size)return false;
  }
  for(const f of generators)if(r.divide(f,basis).r.size)return false;
  const heads=basis.map(g=>r.leading(g).powers);
  for(const [i,g] of basis.entries()){
    r.spend(g.size*heads.length);
    for(const t of g.values()){
      if(heads.some((head,j)=>i!==j&&head.every((k,a)=>k<=t.powers[a])))return false;
    }
    for(let j=0;j<i;j++){
      const a=heads[i],b=heads[j];
      const u=r.term(a.map((k,h)=>Math.max(0,b[h]-k)));
      const v=r.term(b.map((k,h)=>Math.max(0,a[h]-k)));
      const s=r.sub(r.mul(u,g),r.mul(v,basis[j]));
      if(r.divide(s,basis).r.size)return false;
    }
  }
  return true;
}

export function certifiedBasis(r:Ring,generators:P[],options:{sparse?:boolean}={}):BasisCertificate{
  const limit=options.sparse?Number.MAX_SAFE_INTEGER:64;
  if(options.sparse)r=r.sparseBasisRing();
  for(const f of generators)if(!valid(r,f,limit))throw new Error('生成元不符合当前多项式环');
  const combinations:P[][]=[];
  const certificate={basis:r.basis(generators,combinations),combinations};
  if(!verifyBasis(r,generators,certificate,options))throw new Error('Gröbner 基证据校验失败');
  return certificate;
}

// The identity f = remainder + sum(factors[i]*generators[i]) holds for
// nonmembers as well. Only a verified Gröbner basis can certify a negative.
export function certifiedNormalForm(r:Ring,generators:P[],certificate:BasisCertificate,f:P){
  if(!valid(r,f))throw new Error('待约化多项式不符合当前环');
  if(!verifyBasis(r,generators,certificate))throw new Error('Gröbner 基证据校验失败');
  const {q,r:remainder}=r.divide(f,certificate.basis);
  const factors=generators.map((_,i)=>{
    let value:P=new Map();
    q.forEach((p,j)=>{
      const c=certificate.combinations[j][i];
      if(c.size&&p.size)value=r.sum(value,r.mul(p,c));
    });
    return value;
  });
  if(r.sub(f,r.sum(remainder,rebuild(r,generators,factors))).size)throw new Error('正规形乘回校验失败');
  return {remainder,factors};
}

export function discriminant(r:Ring,f:P,index:number,options:{extended?:boolean;record?:(s:P[])=>void}={}):P{
  if(!Number.isInteger(index)||index<0||index>=r.names.length)throw new Error('判别式变量不在当前环中');
  if(!valid(r,f))throw new Error('多项式不符合当前环');
  let n=0;
  for(const t of f.values())n=Math.max(n,t.powers[index]);
  if(!n)throw new Error('判别式需要关于指定变量的正次数多项式');
  if(!options.extended&&2*n-1>18)throw new Error('结式矩阵阶数超过兼容上限 18');
  // The coefficient of t^n may itself be a polynomial. It need not
  // coincide with the leading coefficient in the ambient monomial order.
  const lc:P=new Map();
  for(const t of f.values())if(t.powers[index]===n){
    const powers=t.powers.slice();
    powers[index]=0;
    lc.set(powers.join(),{powers,value:t.value});
  }
  const sequence=r.subresultants(f,r.derivative(f,index),index);
  const work=r.eliminationRing();
  const {q:[quotient],r:rem}=work.divide(sequence[0],[lc]);
  if(rem.size)throw new Error('判别式首项系数整除校验失败');
  options.record?.(sequence);
  return (n*(n-1)/2)%2?work.scale(quotient,[-1n,1n]):quotient;
}
