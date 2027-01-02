import type {Equation} from '@projective3d/contracts';
import {changeVariables} from './ag-change.ts';
import {standardBoxes} from './ag-invariants.ts';
import {checkGenerators} from './ag-basis.ts';
import {intersectIdeals} from './ag-closure.ts';
import {oversizedCoefficient,Ring} from './ideal.ts';
import {principalSaturation,stripAxis} from './ideal-relations.ts';
import {coefficient,plus,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {fibre} from './primary-fibre.ts';
import {outside} from './residual-ideal.ts';
import {productQuotients} from './residual-support.ts';
import {linearFactors} from './linear-factors.ts';
import {minorChart,polarChart} from './curve-graph-frame.ts';
import {encode,negate,zero} from './roots.ts';

// A monomial quotient is finite free over the two (respectively one)
// remaining parameters exactly when its leading generators involve only
// the other two variables and include pure powers of both. The standard
// monomials then give a free basis for the original quotient as well.
function freeOverParameters(r:Ring,basis:P[]){
  const heads=basis.map(p=>r.leading(p).powers);
  const axes=r.names.map((_,i)=>i).filter(i=>heads.some(p=>p[i]));
  return axes.length===2&&axes.every(i=>heads.some(p=>p[i]&&p.every((d,j)=>i===j||!d)));
}

function pureCurve(r:Ring,basis:P[]){
  if(freeOverParameters(r,basis))return true;
  // The homogeneous ideal is already saturated by the last variable.
  // Thus it is the closure of this affine patch, including nilpotents.
  // Try the other affine parameters before giving up on freeness.
  for(const order of [[2,1,0],[0,2,1],[1,0,2]]){
    const a=r.fork(order.map(i=>r.names[i]),'lex').sparseBasisRing();
    const affine=basis.map(p=>{
      const row:P=new Map();
      for(const t of p.values())a.append(row,order.map(i=>t.powers[i]),t.value);
      return row;
    });
    if(freeOverParameters(a,a.basis(affine)))return true;
  }
  return false;
}

function reorder(rows:P[],order:number[]){
  return rows.map(p=>{
    const q:P=new Map();
    for(const t of p.values()){
      const powers=order.map(i=>t.powers[i]);
      q.set(powers.join(),{powers,value:t.value});
    }
    return q;
  });
}

function extract(r:Ring,forms:P[],order:number[]){
  const source=reorder(forms,order);
  const basis=r.basis(source);
  // A homogeneous grevlex head has the LEAST power of the last
  // variable X. Setting X=0 therefore preserves a basis of the fibre.
  // Require dim V(I,X) <= 1 on the cone, so no curve disappears there.
  const heads=basis.map(p=>r.leading(p).powers);
  for(let i=0;i<3;i++)if(!heads.some(p=>!p[3]&&!p[i]))return;
  // Divide each row by its entire X-content. These rows are a basis
  // of I:X^infinity: if X^n f belongs to I, an old head divides
  // X^n LM(f), so the corresponding stripped head divides LM(f).
  const saturated=stripAxis(r,basis,3);
  if(!saturated||saturated.length<2||!pureCurve(r,saturated))return;
  const generators=minimal(r,source,saturated);
  if(!generators)return;
  const inverse=order.map((_,i)=>order.indexOf(i));
  return reorder(generators,inverse);
}

function minimal(r:Ring,source:P[],saturated:P[]){
  const degree=(p:P)=>r.leading(p).powers.reduce((a,b)=>a+b,0);
  const generators:P[]=[];
  let reducers:P[]=[],previous=0;
  // A reduced homogeneous basis has distinct heads. At a fixed degree
  // its rows are independent modulo all lower-degree multiples except
  // for relations detected by reducing against the lower-degree ideal.
  const pivots=new Map<string,P>();
  for(const p of saturated.sort((a,b)=>degree(a)-degree(b))){
    if(degree(p)!==previous){
      if(generators.length)reducers=r.basis(generators);
      previous=degree(p);
      pivots.clear();
    }
    let v=r.divide(p,reducers).r;
    while(v.size){
      const head=r.leading(v),key=head.powers.join(),prior=pivots.get(key);
      if(!prior){
        pivots.set(key,r.monic(v));
        generators.push(p);
        break;
      }
      v=r.sub(v,r.scale(prior,head.value));
    }
  }
  if(generators.length<2)return;
  const check=generators.length===saturated.length?saturated:r.basis(generators);
  if(source.some(p=>r.divide(p,check).r.size)||
     check!==saturated&&saturated.some(p=>r.divide(p,check).r.size))return;
  return generators;
}

function patches(ring:Ring,forms:P[]){
  for(let pivot=0;pivot<4;pivot++){
    const order=[0,1,2,3].filter(i=>i!==pivot).concat(pivot);
    const r=ring.fork(order.map(i=>ring.names[i])).sparseBasisRing();
    try{
      const result=extract(r,forms,order);
      if(result)return result;
    }catch{/* Projection can still succeed on a different patch. */}
  }
}

// Try a triangular chart X=f(Y,Z), Y=g(Z) before taking a basis.
// Every leading variable occurs exactly once, with a pure power of
// the homogenizer. Only the choice of order uses this inexpensive
// support test. The graded basis and affine identities are checked below.
function graphOrder(r:Ring,rows:P[]){
  const axes=[0,1,2,3];
  for(const h of [3,0,1,2]){
    const variables=axes.filter(i=>i!==h);
    const linear=axes.map(()=>new Set<number>());
    for(const p of rows){
      if(p.size<2)continue;
      r.spend(1+p.size);
      const terms=[...p.values()].map(t=>t.powers);
      for(const x of variables){
        const distinguished=terms.filter(a=>a[x]);
        if(distinguished.length!==1||distinguished[0][x]!==1||
           variables.some(i=>i!==x&&distinguished[0][i]))continue;
        linear[x].add(variables.reduce((mask,i)=>i!==x&&terms.some(a=>a[i])?mask|1<<i:mask,0));
      }
    }
    for(const x of variables)if(linear[x].size)for(const y of variables)if(y!==x){
      const z=variables.find(i=>i!==x&&i!==y)!;
      if(linear[y].has(1<<z))return [x,y,z,h];
    }
  }
}

// A coordinate may divide some equations without defining a whole
// curve. Cancel such contents only after proving that each discarded
// coordinate hyperplane meets the ORIGINAL scheme in dimension <= 0
// projectively. On the complementary open all localized ideals agree.
// A pure candidate is thus precisely the closure, including nilpotents.
function primitiveCurve(r:Ring,source:P[],integral=false){
  const removed=new Set<number>();
  const rows=source.filter(p=>p.size).map(p=>{
    const powers=r.names.map((_,i)=>Math.min(...[...p.values()].map(t=>t.powers[i])));
    if(!powers.some(Boolean))return p;
    powers.forEach((n,i)=>{if(n)removed.add(i);});
    const {q:[part],r:rem}=r.divide(p,[r.term(powers)]);
    if(rem.size)throw new Error('坐标公因子未通过精确整除');
    return part;
  });
  if(!removed.size&&!integral)return;
  const degree=(p:P)=>r.leading(p).powers.reduce((a,b)=>a+b,0);
  rows.sort((a,b)=>degree(a)-degree(b));
  const order=graphOrder(r,rows);
  if(order)r=r.sparseBasisRing(order);
  const basis=r.basis(rows);
  if(integral||!freeOverParameters(r,basis)){
    const sorted=order?reorder(basis,order):basis;
    const chart=order?r.fork(order.map(i=>r.names[i])).sparseBasisRing():r;
    if(!nonplanarGraph(chart,sorted,sorted))return;
  }
  for(const axis of removed){
    const slice=r.basis([r.variable(axis),...source]);
    const heads=slice.map(p=>r.leading(p).powers);
    // If two coordinates were free, no leading monomial would be
    // supported on their pair. Check every pair not containing axis.
    for(let j=0;j<4;j++)if(j!==axis)
      if(!heads.some(h=>!h[axis]&&!h[j]))return;
  }
  return minimal(r,source,basis);
}

// For homogeneous I of cone dimension two, choose parameters U,V.
// Lex in the other two variables over Q(U,V) gives a finite generic
// fibre. Inverting the actual leading coefficients of its minimal
// reducers makes the standard monomials a free basis over the localized
// parameter ring. Its contraction therefore has no vertical associated
// primes: points and embedded layers are gone, generic thickness is not.
// Different projections can see disjoint curves (e.g. two skew lines).
// Every curve dominates at least one coordinate pair. Their contractions
// meet in the top-dimensional part of I. Equality of the graded degrees
// certifies that all components with their lengths have been recovered.
function projections(r:Ring,source:P[]){
  const input=r.basis(source),total=standardBoxes(r,input);
  if(total.rank!==2)return;
  const axes=[0,1,2,3];
  const subset=(a:P[],b:P[])=>a.every(p=>!r.divide(p,b).r.size);
  let union:P[]|undefined;
  for(const [i,j] of [[2,3],[0,1],[1,3],[0,2],[0,3],[1,2]]){
    const order=axes.filter(k=>k!==i&&k!==j).concat(i,j);
    const inverse=axes.map(k=>order.indexOf(k));
    const component=()=>{
      if(input.some(p=>[...p.values()].every(({powers:a})=>!a[order[0]]&&!a[order[1]])))return;
      const lex=r.fork(order.map(k=>r.names[k]),'lex').sparseBasisRing();
      const generic=fibre(lex,lex.basis(reorder(input,order)),2);
      if(!generic)return;
      let chart=input;
      for(const h of reorder(generic.denominators,inverse)){
        chart=principalSaturation(r,chart,h);
      }
      return chart;
    };
    // A different projection can have much smaller coefficients.
    let part:P[]|undefined;
    try{part=component();}catch{continue;}
    if(!part)continue;
    if(union){
      if(subset(union,part))continue;
      if(!subset(part,union))
        part=r.basis(intersectIdeals(r,union,part,undefined,'large'));
    }
    union=part;
    const current=standardBoxes(r,union);
    if(current.rank!==2||current.degree>total.degree)return;
    if(current.degree===total.degree)return minimal(r,source,union);
  }
}

// In a coefficient fibre a X^d + b X^(d-1) H + ..., X -> X + q H
// kills the second coefficient for q=-b/(d a). Collect small integer
// proposals sharing one unchanged H. Their scores choose a single cheap
// attempt, never a condition for a geometric or ideal-theoretic claim.
function shear(r:Ring,source:P[]){
  const votes=r.names.map(()=>r.names.map(()=>new Map<bigint,number>()));
  for(const p of source){
    r.spend(16*p.size+1);
    const degrees=r.names.map((_,i)=>Math.max(0,...[...p.values()].map(t=>t.powers[i])));
    for(const {powers,value:a} of p.values())for(let i=0;i<4;i++){
      const d=powers[i];
      if(!d||d!==degrees[i])continue;
      for(let h=0;h<4;h++)if(h!==i){
        const next=powers.slice();
        next[i]--;next[h]++;
        const b=p.get(next.join())?.value;
        const row=votes[h][i];
        if(!b){row.set(0n,(row.get(0n)??0)+d);continue;}
        const num=-b[0]*a[1],den=a[0]*b[1]*BigInt(d);
        if(num%den)continue;
        const q=num/den;
        if(q>16n||q< -16n)continue;
        row.set(q,(row.get(q)??0)+d);
      }
    }
  }
  const choices=votes.map((row,h)=>{
    let score=0;
    const shift=row.map(v=>{
      const best=[...v].sort((a,b)=>b[1]-a[1])[0];
      if(best?.[0])score+=best[1];
      return best?.[0]??0n;
    });
    return {h,score,shift};
  });
  const {h,score,shift}=choices.sort((a,b)=>b.score-a.score)[0];
  if(!score)return;
  // All changed coordinates use the same FIXED anchor. The inverse
  // shear is obtained by negating the shifts, even for simultaneous
  // changes of three coordinates. Work in the original exact ring.
  const anchor=r.variable(h);
  const map=(sign:bigint)=>shift.map((q,i)=>q?r.sum(r.variable(i),r.scale(anchor,[sign*q,1n])):r.variable(i));
  const forward=map(1n),inverse=map(-1n);
  const transformed=changeVariables(r,source,r,forward);
  return transportedBasis(r,source,{transformed,forward,inverse});
}

function transportedBasis(r:Ring,source:P[],{transformed,forward,inverse}:{transformed:P[];forward:P[];inverse:P[]}){
  const size=(rows:P[])=>rows.reduce((n,p)=>n+p.size,0);
  if(size(transformed)>=size(source))return;
  const generators=patches(r,transformed);
  if(!generators)return;
  const restored=changeVariables(r,generators,r,inverse);
  // Check both round trips termwise. This transports the entire
  // saturation certificate, including the excluded hyperplane test,
  // not just the support of a few sampled points.
  const equal=(a:P[],b:P[])=>a.every((p,i)=>!r.sub(p,b[i]).size);
  if(!equal(source,changeVariables(r,transformed,r,inverse))||
     !equal(generators,changeVariables(r,restored,r,forward)))return;
  // The two exact round trips transport the ideal inclusion. Verify it
  // on the compact rows, before undoing the change of variables.
  const basis=r.basis(generators);
  if(transformed.some(p=>r.divide(p,basis).r.size))return;
  return {transformed,generators,restored,basis,forward,inverse};
}

function read(ring:Ring,forms:readonly Equation[]){
  return forms.map(e=>{
    const p:P=new Map();
    if(!Number.isSafeInteger(e.degree)||e.degree<0)throw new Error('齐次次数超出安全整数范围');
    for(const {powers,coefficient:q} of e.terms){
      if(powers.length!==4||powers.some(k=>!Number.isSafeInteger(k)||k<0)||
        powers.reduce((a,b)=>a+b,0)!==e.degree)throw new Error('需要齐次方程');
      ring.append(p,[...powers],coefficient(q));
    }
    return p;
  });
}
function write(ring:Ring,rows:P[]){
  return rows.map(p=>({
    degree:ring.leading(p).powers.reduce((a,b)=>a+b,0),
    terms:[...p.values()].map(({powers,value})=>({powers,coefficient:encode(value)}))
  }));
}

// Only bypass planar-component discovery for a single nonplanar
// integral curve. No leading term uses w, so the ideal is saturated
// by w. The chart is a triangular polynomial graph over one free axis.
function nonplanarGraph(r:Ring,basis:P[],generators:P[],reduce=false){
  if(basis.some(p=>{
    const h=r.leading(p).powers;
    return h[3]||h.reduce((a,b)=>a+b,0)<=1;
  }))return false;
  const a=r.fork([...'xyz'],'lex').sparseBasisRing();
  const rows=generators.map(p=>{
    const q:P=new Map();
    for(const {powers,value} of p.values())a.append(q,powers.slice(0,3),value);
    return q;
  });
  // A shear can hide the two coordinate equations among linear
  // combinations. A reduced lex basis is equivalent on this patch.
  const choices=reduce?a.basis(rows):rows;
  const graph=[0,1].map(i=>choices.find(p=>p.size&&a.leading(p).powers.every((k,j)=>k===Number(i===j))));
  if(!graph[0]||!graph[1])return false;
  const pair=[graph[0],graph[1]];
  // Monomial graphs with unit signs require no repeated division by
  // x-M(y,z), y-N(z). Even the substituted exponents may exceed the
  // safe JS integer range; they are only keys for exact cancellation.
  const tails=pair.map((p,i)=>{
    if(p.size!==2)return;
    const other=[...a.monic(p).values()].find(t=>!t.powers[i]);
    if(!other||other.value[1]!==1n||other.value[0]**2n!==1n)return;
    return {sign:other.value[0]===1n,exponents:other.powers.map(BigInt)};
  });
  const [u,v]=tails;
  if(u&&v)return rows.every(p=>{
    const sums=new Map<bigint,Q>();
    for(const {powers,value} of p.values()){
      r.spend(4);
      const [x,y,z]=powers.map(BigInt),j=y+x*u.exponents[1];
      const k=z+x*u.exponents[2]+j*v.exponents[2];
      const negative=!!(u.sign&&x%2n)!==!!(v.sign&&j%2n);
      const q=plus(sums.get(k)??zero,negative?negate(value):value);
      if(oversizedCoefficient(q))return false;
      if(q[0])sums.set(k,q);else sums.delete(k);
    }
    return !sums.size;
  });
  return rows.every(p=>!a.divide(p,pair).r.size);
}

function graphInChart(r:Ring,generators:P[],basis?:P[]){
  if(basis&&nonplanarGraph(r,basis,generators))return true;
  const order=graphOrder(r,generators);
  if(!order)return false;
  const chart=r.fork(order.map(i=>r.names[i])).sparseBasisRing();
  const rows=reorder(generators,order);
  return nonplanarGraph(chart,chart.basis(rows),rows);
}

function integralGraph(r:Ring,rows:P[]){
  const first=graphOrder(r,rows);
  if(!first){
    const chart=polarChart(r,rows);
    if(chart){
      const {transformed,inverse,forward}=chart;
      const basis=r.basis(transformed);
      if(!nonplanarGraph(r,basis,transformed))return;
      const minimalRows=minimal(r,transformed,basis);
      if(!minimalRows||minimalRows.length<3)return;
      const restored=changeVariables(r,minimalRows,r,inverse);
      if(changeVariables(r,restored,r,forward).some((p,i)=>r.sub(p,minimalRows[i]).size))return;
      return restored;
    }
  }
  const orders=first?[first]:[];
  for(const h of [3,0,1,2])if(first?.[3]!==h)orders.push([0,1,2,3].filter(i=>i!==h).concat(h));
  for(const order of orders){
    const chart=r.fork(order.map(i=>r.names[i])).sparseBasisRing();
    const input=reorder(rows,order),basis=chart.basis(input);
    if(!nonplanarGraph(chart,basis,input)&&!nonplanarGraph(chart,basis,input,true))continue;
    const generators=minimal(chart,input,basis);
    if(generators&&generators.length>2)return reorder(generators,order.map((_,i)=>order.indexOf(i)));
  }
}

// For I=J K, a linear divisor of a lowest-degree cubic suggests the
// rows of J. Only an exact cover by ALL pairwise products proves I=J K.
// Verify J is the saturated closure of one polynomial graph. This rules
// out hidden planes, extra lines and isolated points in J. On the open
// complement of J the original ideal is K, including all local lengths.
export function productGraphCurve(forms:readonly Equation[]){
  if(forms.length<3||forms.length>80||forms.some(e=>e.frame||e.degree<3)||
     forms.reduce((s,e)=>s+e.terms.length,0)>1200)return;
  if(!forms.some(e=>e.degree===3))return;
  const r=new Ring([...'xyzw'],'grevlex').sparseBasisRing();
  try{return r.optional(320000,()=>{
    const source=read(r,forms);
    checkGenerators(r,source);
    if(source.some(p=>!p.size))return;
    // Several minimal rows can have the same degree. A cubic without
    // a plane does not rule out a usable pair in the other rows.
    let h:P|undefined,seed:P|undefined;
    for(const [i,e] of forms.entries())if(e.degree===3){
      r.spend(4096);
      const {factors}=linearFactors(source[i],4096);
      if(factors.length===1&&factors[0].multiplicity===1){
        h=factors[0].polynomial;
        seed=source[i];
        break;
      }
    }
    if(!h||!seed)return;
    const rows=new Map<string,P>();
    for(const p of source){
      const {q:[part],r:rem}=r.divide(p,[h]);
      if(rem.size)continue;
      const q=r.monic(part);
      rows.set(r.print(q),q);
    }
    let product=rows.size>=3?productQuotients(r,source,[...rows.values()]):undefined;
    if(!product){
      // I=(F,Q L) has V(I)=V(F,Q) union V(F,L). At a point outside
      // (F,Q), Q is a unit whenever F vanishes, so the full local
      // algebra is retained. Do not drop any row not divisible by Q.
      const {q:[q],r:rem}=r.divide(seed,[h]);
      if(rem.size)return;
      const common:P[]=[],other:P[]=[];
      for(const p of source){
        const {q:[g],r:rest}=r.divide(p,[q]);
        if(rest.size)common.push(p);else other.push(g);
      }
      if(common.length<2||other.length<2)return;
      product={guards:[q,...common],quotients:[...other,...common]};
    }
    const cofactor=r.basis(product.quotients);
    if(!cofactor.length)return;
    const linear=cofactor.length<=2&&cofactor.every(p=>r.leading(p).powers.reduce((a,b)=>a+b,0)===1);
    if(!linear&&standardBoxes(r,cofactor).rank>1)return;
    const graph=integralGraph(r,product.guards);
    if(!graph)return;
    return {generators:write(r,graph),planes:linear?write(r,cofactor):undefined,
      isolated:linear?write(r,[r.scalar()]):undefined,residual:linear?undefined:write(r,cofactor)};
  });}catch{return;}
}

export function transportedCurve(forms:readonly Equation[]){
  // Keep this speculative preflight cheap: rebuilding a row by append
  // alone costs quadratically in its term count. Larger systems retain
  // the ordinary chart and component order.
  if(forms.length!==3||forms.some(e=>e.degree>64||e.degree<2||e.frame)||forms.every(e=>e.degree<4))return;
  const terms=forms.reduce((s,e)=>s+e.terms.length,0);
  if(terms<12||terms>256)return;
  const r=new Ring([...'xyzw'],'grevlex');
  try{return r.optional(340000,()=>{
    const source=read(r,forms);
    const chart=minorChart(r,source);
    const proof=(chart&&transportedBasis(r,source,chart))??shear(r,source);
    if(!proof)return;
    const {transformed,generators,restored,basis,forward,inverse}=proof;
    if(generators.length<3||!graphInChart(r,generators,basis))return;
    // Contract away the entire curve before undoing the shear. A
    // projectively disjoint residual agrees locally with the original
    // ideal everywhere off the curve, including on the world slices.
    const isolated=r.basis(outside(r,transformed,...generators));
    if(!isolated.length||standardBoxes(r,isolated).rank>1||
       standardBoxes(r,r.basis([...isolated,...generators])).rank>0||
       transformed.some(p=>r.divide(p,isolated).r.size))return;
    const original=changeVariables(r,isolated,r,inverse);
    if(changeVariables(r,original,r,forward).some((p,i)=>r.sub(p,isolated[i]).size))return;
    return {generators:write(r,restored),isolated:write(r,original)};
  });}catch{return;}
}

// Suppose I=(F,h L) and the recovered curve is J=(F,h). Off J the
// original equations force h to be invertible, so the residual is
// (F,L) there, as an ideal and not only set-theoretically. Check that
// this ideal has no projective point on h=0 before using it globally.
function isolatedComplement(r:Ring,source:P[],generators:P[]){
  const given=new Map<string,P>(),common:P[]=[];
  for(const p of source)if(p.size){
    const q=r.monic(p);
    given.set(r.print(q),q);
  }
  let missing:P|undefined;
  for(const p of generators){
    const q=r.monic(p),key=r.print(q),match=given.get(key);
    if(match&&!r.sub(match,q).size){
      given.delete(key);
      common.push(q);
    }else if(missing)return;
    else missing=q;
  }
  if(!missing)return [r.scalar()];
  const other:P[]=[];
  for(const p of given.values()){
    const {q:[part],r:rem}=r.divide(p,[missing]);
    if(rem.size)return;
    other.push(part);
  }
  const residual=r.basis([...other,...common]);
  if(standardBoxes(r,residual).rank>1||standardBoxes(r,r.basis([...residual,missing])).rank>0)return;
  return residual;
}

// Direct sparse counterpart of the transported graph. A positive
// dimensional component is not enough to skip the planar search. The
// w-saturation and the affine graph test together certify a single
// integral, nonplanar curve. No residual chart is presumed empty.
export function sparseGraphCurve(forms:readonly Equation[]){
  if(forms.length<3||forms.length>80||forms.some(e=>e.frame||e.degree<2))return;
  const many=forms.length>=6;
  if(forms.every(e=>e.degree<=(many?3:8)))return;
  if(!many&&forms.length!==3||forms.reduce((n,e)=>n+e.terms.length,0)>=(many?256:40))return;
  const r=new Ring([...'xyzw'],'grevlex').sparseBasisRing();
  try{return r.optional(many?380000:480000,()=>{
    const rows=read(r,forms);
    checkGenerators(r,rows);
    const generators=many?primitiveCurve(r,rows,true):patches(r,rows);
    if(!generators||generators.length<3||!many&&!graphInChart(r,generators,r.basis(generators)))return;
    const isolated=many?isolatedComplement(r,rows,generators):undefined;
    return {generators:write(r,generators),isolated:isolated&&write(r,isolated)};
  });}catch{return;}
}

export function gradedCurveIdeal(forms:readonly Equation[],surface?:Equation,known:readonly (readonly Equation[])[]=[]){
  if(forms.length<3||forms.length>80||forms.some(e=>e.frame||e.terms.length>1200))return;
  const ring=new Ring([...'xyzw'],'grevlex').sparseBasisRing();
  try{return ring.optional(210000,()=>{
    let source=read(ring,forms);
    checkGenerators(ring,source);
    // Remove the whole known ideal before projecting. A known plane
    // curve may dominate the same parameter pair as a hidden one.
    if(surface)source=outside(ring,source,...read(ring,[surface]));
    for(const pair of known)source=outside(ring,source,...read(ring,pair));
    let generators:P[]|undefined;
    if(source.length>=6)try{generators=ring.optional(195000,()=>primitiveCurve(ring,source));}
    catch{/* An affine graph need not be accessible in this chart. */}
    // A hard cap on the optional change leaves fuel for direct patches.
    if(!generators&&forms.every(e=>e.degree<=64))try{generators=ring.optional(155000,()=>shear(ring,source)?.restored);}
    catch{/* A shift can make a sparse system denser. */}
    try{generators??=ring.optional(130000,()=>patches(ring,source));}
    catch{/* Reserve a final attempt for the generic fibres. */}
    generators??=projections(ring,source);
    return generators&&write(ring,generators);
  });}catch{return;}
}
