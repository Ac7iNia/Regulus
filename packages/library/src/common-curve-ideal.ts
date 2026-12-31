import type {Equation} from '@projective3d/contracts';
import {changeVariables} from './ag-change.ts';
import {standardBoxes} from './ag-invariants.ts';
import {Ring} from './ideal.ts';
import {coefficient,type Polynomial as P} from './polynomial.ts';
import {outside} from './residual-ideal.ts';
import {encode} from './roots.ts';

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
    const a=r.fork(order.map(i=>r.names[i]),'lex');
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
  const saturated=r.basis(basis.map((p,j)=>{
    const d=heads[j][3];
    if(!d)return p;
    const q:P=new Map();
    for(const {powers,value} of p.values()){
      const row=powers.slice();
      row[3]-=d;
      r.append(q,row,value);
    }
    return q;
  }));
  if(saturated.length<2||!pureCurve(r,saturated))return;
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
  if(generators.length<2||generators.length>32)return;
  const check=generators.length===saturated.length?saturated:r.basis(generators);
  if(source.some(p=>r.divide(p,check).r.size)||
     check!==saturated&&saturated.some(p=>r.divide(p,check).r.size))return;
  const inverse=order.map((_,i)=>order.indexOf(i));
  return reorder(generators,inverse);
}

function patches(ring:Ring,forms:P[]){
  for(let pivot=0;pivot<4;pivot++){
    const order=[0,1,2,3].filter(i=>i!==pivot).concat(pivot);
    const r=ring.fork(order.map(i=>ring.names[i]));
    try{
      const result=extract(r,forms,order);
      if(result)return result;
    }catch{/* Projection can still succeed on a different patch. */}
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
    for(const {powers,coefficient:q} of e.terms){
      if(powers.length!==4||powers.reduce((a,b)=>a+b,0)!==e.degree)throw new Error('需要齐次方程');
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
function nonplanarGraph(r:Ring,basis:P[],generators:P[]){
  if(basis.some(p=>{
    const h=r.leading(p).powers;
    return h[3]||h.reduce((a,b)=>a+b,0)<=1;
  }))return false;
  const a=r.fork([...'xyz'],'lex');
  const rows=generators.map(p=>{
    const q:P=new Map();
    for(const {powers,value} of p.values())a.append(q,powers.slice(0,3),value);
    return q;
  });
  const graph=[0,1].map(i=>rows.find(p=>p.size&&a.leading(p).powers.every((k,j)=>k===Number(i===j))));
  if(!graph[0]||!graph[1])return false;
  const pair=[graph[0],graph[1]];
  return rows.every(p=>!a.divide(p,pair).r.size);
}

export function transportedCurve(forms:readonly Equation[]){
  // Keep this speculative preflight cheap: rebuilding a row by append
  // alone costs quadratically in its term count. Larger systems retain
  // the ordinary chart and component order.
  if(forms.length!==3||forms.some(e=>e.degree>64||e.frame)||forms.every(e=>e.degree<9))return;
  const terms=forms.reduce((s,e)=>s+e.terms.length,0);
  if(terms<40||terms>256)return;
  const r=new Ring([...'xyzw'],'grevlex');
  try{return r.optional(340000,()=>{
    const proof=shear(r,read(r,forms));
    if(!proof)return;
    const {transformed,generators,restored,basis,forward,inverse}=proof;
    if(generators.length<3||!nonplanarGraph(r,basis,generators))return;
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

export function gradedCurveIdeal(forms:readonly Equation[]){
  if(forms.length<3||forms.length>80||forms.some(e=>e.degree>64||e.terms.length>1200))return;
  const ring=new Ring([...'xyzw'],'grevlex');
  try{return ring.optional(260000,()=>{
    const source=read(ring,forms);
    let generators:P[]|undefined;
    // A hard cap on the optional change leaves fuel for direct patches.
    try{generators=ring.optional(155000,()=>shear(ring,source)?.restored);}
    catch{/* A shift can make a sparse system denser. */}
    generators??=patches(ring,source);
    return generators&&write(ring,generators);
  });}catch{return;}
}
