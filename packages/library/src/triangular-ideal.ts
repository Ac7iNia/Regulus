import {mathLimits} from '@projective3d/contracts';
import {validRingPolynomial} from './ag-basis.ts';
import {standardBoxes} from './ag-invariants.ts';
import {constant,type Ring} from './ideal.ts';
import {relationImages} from './ideal-relations.ts';
import {PolynomialBudgetError,type Polynomial as P} from './polynomial.ts';

type Layer={basis:string[];length:string};
type Split=Layer&{guard:string;closed:number;colon:number};
export type TriangularDecomposition=
  |{status:'finite';length:string;nodes:(Layer|Split)[]}
  |{status:'empty'|'component';nodes:[]}
  |{status:'unresolved';nodes:[];reason:string};

// For a finite lex basis, a pure power of every variable occurs as a
// head. If a mixed head also occurs, the initial h of its polynomial f
// (as a polynomial in the first active variable x) is a nonzero nonunit
// modulo I. Otherwise h^{-1} would be a polynomial in h, so multiplying
// f by that polynomial would give an element of I with a pure x head
// dividing the mixed head. Both children of the split are thus smaller.
function initial(r:Ring,basis:P[]){
  for(const p of basis){
    const a=r.leading(p).powers,i=a.findIndex(Boolean);
    if(!a.slice(i+1).some(Boolean))continue;
    const h:P=new Map();
    for(const {powers,value} of p.values())if(powers[i]===a[i]){
      const b=powers.slice();
      b[i]=0;
      h.set(b.join(),{powers:b,value});
    }
    r.spend(1+p.size);
    return h;
  }
}

function lengthOf(r:Ring,basis:P[]){
  const {rank,degree}=standardBoxes(r,basis);
  if(rank!==0||degree<=0n)throw new Error('分层未得到非空有限商');
  return degree;
}

// Compute I:h without an auxiliary variable, even with 32 input axes.
// If B=GB(I,h), write B_j = v_j h mod I. A relation on B yields a
// member of I:h by taking its dot product with v. Relations coming from
// the input rows often suffice. Otherwise include the lifted S-pairs
// (a generating set of the syzygy module for this Groebner basis).
function separate(r:Ring,basis:P[],h:P,length:bigint){
  const monomial=h.size===1&&basis.every(p=>p.size===1);
  const rel=monomial?undefined:relationImages(r,[...basis,h],[...basis.map(():P=>new Map()),r.scalar()]);
  const closed=rel?.basis??r.basis([...basis,h]);
  const left=lengthOf(r,closed),right=length-left;
  if(right<=0n)throw new Error('三角分层没有减小商长');
  function check(candidate:P[]){
    const colon=r.basis(candidate);
    if(colon.some(constant)||lengthOf(r,colon)!==right)return;
    // J <= I:h and equal colength imply equality, independently of how
    // the generators were found. Check the actual products before use.
    if(colon.some(p=>r.divide(r.mul(p,h),basis).r.size))
      throw new Error('三角分层的理想商未通过乘回校验');
    return {closed,colon,left,right};
  }
  if(!rel){
    const b=r.leading(h).powers;
    const result=check(basis.map(p=>r.term(r.leading(p).powers.map((k,i)=>Math.max(0,k-b[i])))));
    if(result)return result;
    throw new Error('单项式分层的商长校验失败');
  }
  const candidates=[...basis,...rel.input];
  const quick=check(candidates);
  if(quick)return quick;
  const result=check([...candidates,...rel.pairs()]);
  if(!result)throw new Error('三角分层的理想商长度未认证');
  return result;
}

// This is a multiplicity-preserving triangular decomposition, not an
// assertion that arbitrary fat points are complete intersections.
// 0 -> R/(I:h) --h--> R/I -> R/(I,h) -> 0 remains exact at each
// support. Leaves may overlap; add their local lengths. The root keeps
// the entire scheme. No primitive element, shape or rationality of the
// geometric points is assumed. Decimal strings retain large lengths.
export function triangularDecomposition(ring:Ring,system:P[]):TriangularDecomposition{
  const r=ring.fork(ring.names,'lex').sparseBasisRing();
  try{
    if(!Array.isArray(system))throw new Error('需要多项式生成元列表');
    r.spend(1+system.length);
    for(const p of system)if(!validRingPolynomial(r,p,Number.MAX_SAFE_INTEGER))throw new Error('生成元不符合当前多项式环');
    const print=(p:P)=>{
      const s=r.print(p);
      if(s.length>mathLimits.scalar)throw new Error('三角分层证书超出多项式长度上限');
      r.spend(1+s.length);
      return s;
    };
    const basis=r.basis(system);
    if(basis.some(constant))return {status:'empty',nodes:[]};
    const {rank,degree}=standardBoxes(r,basis);
    if(rank!==0)return {status:'component',nodes:[]};
    const nodes:(Layer|Split)[]=[];
    const queue=[{basis,length:degree}];
    for(let i=0;i<queue.length;i++){
      const {basis:b,length}=queue[i];
      const h=initial(r,b);
      const layer={basis:b.map(print),length:String(length)};
      if(!h){
        const powers=b.map((p,j)=>r.leading(p).powers[j]);
        if(powers.length!==r.names.length||powers.some(k=>!k)||
          powers.reduce((n,k)=>n*BigInt(k),1n)!==length||
          system.some(p=>r.divide(p,b).r.size))throw new Error('三角链未通过原式或商长校验');
        nodes.push(layer);
        continue;
      }
      const {closed,colon,left,right}=separate(r,b,h,length);
      nodes.push({...layer,guard:print(h),closed:queue.length,colon:queue.length+1});
      queue.push({basis:closed,length:left},{basis:colon,length:right});
    }
    return {status:'finite',nodes,length:String(degree)};
  }catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
    return {status:'unresolved',nodes:[],reason:error.message};
  }
}
