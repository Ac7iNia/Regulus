import type {Equation} from '@projective3d/contracts';
import {hasFrameShape,inverseFrame} from './coordinate-frame.ts';
import {equationRevision,matchesRows,rowRevision} from './equation-revision.ts';
import {integerPullback} from './form-factors-integer.ts';
import {liftTerms,weightBasis} from './homogenize.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,negate,one,zero} from './roots.ts';

const xyz=[0,1,2],xyzw=[...xyz,3];

// Frame revisions are defined for valid real/imaginary pairs only.
// Reject malformed entries before trying any exact or preview snapshot.
export function checkOrderedFrame(e:Equation){
  if(e.frame!==undefined&&!hasFrameShape(e.frame))throw new Error('标架需要四个齐次顶点');
}

// Mesh, ray and exact queries often see the very same sparse layer.
// The cap and operation allowance are fixed for this attempt. Store
// only private rows and replay the charge for callers with a budget.
type Result={world:Equation;cost:number};
type Work={left:number;maxTerms:number};
const sparse=new WeakMap<ReturnType<typeof equationRevision>,Result|null>();
const copy=({world,cost}:Result)=>({cost,world:{degree:world.degree,
  terms:world.terms.map(({coefficient,powers})=>({coefficient,powers:powers.slice()}))}});
const small=(e:Equation)=>e.terms.length<=512&&e.terms.reduce((s,t)=>s+t.coefficient.length,0)<=131072;

// When the affine origin is fixed, W divides the lower layers and
// cannot occur in the image of the leading form. The two supports
// therefore stay disjoint. A slider often moves only the lower layers.
// Keep one detached leading form, rechecking the entire ordered input
// on every reuse, and debit exactly its original substitution cost.
let leading:{frame:string;rows:ReturnType<typeof rowRevision>;cap:number;result:Result}|undefined;
function byDegree(e:Equation,matrix:Q[][],frame:string,cap:number):Result|undefined{
  if(e.degree<16||e.degree>1024||e.terms.length<=e.degree||!small(e)||
    xyz.some(i=>matrix[i][3][0])||!e.terms.some(t=>t.powers[3])||!distinctRows(e))return;
  const work={left:8192,maxTerms:cap};
  const {degree,terms}=affineBasis(e,work);
  const head=terms.filter(t=>!t.powers[3]),tail=terms.filter(t=>t.powers[3]);
  if(head.length<16||!tail.length||tail.length>head.length)return;
  const m=[...matrix.slice(0,3),[zero,zero,zero,one]];
  let top:Equation;
  if(leading?.frame===frame&&leading.cap===cap&&leading.result.world.degree===degree&&
    matchesRows(head,leading.rows)){
    if((work.left-=leading.result.cost)<0)return;
    top=copy(leading.result).world;
  }else{
    const before=work.left;
    top=integerPullback({degree,terms:head},m,work);
    if(frame.length<=131072&&small({degree,terms:head})&&small(top))
      leading={frame,cap,rows:rowRevision(head),result:copy({world:top,cost:before-work.left})};
  }
  const lower=integerPullback({degree,terms:tail},m,work);
  const count=top.terms.length+lower.terms.length;
  if(count>cap||(work.left-=count)<0)return;
  return {world:{degree,terms:[...top.terms,...lower.terms].sort(({powers:a},{powers:b})=>
    b[0]-a[0]||b[1]-a[1]||b[2]-a[2])},cost:8192-work.left};
}

export function boundedFrame(e:Equation):Result|undefined{
  if(!hasFrameShape(e.frame)||liftTerms(e)||e.terms.length>2*e.degree)return;
  const key=equationRevision(e),prior=sparse.get(key);
  if(prior!==undefined)return prior?copy(prior):undefined;
  const work={left:8192,maxTerms:Math.max(64,2*e.terms.length)};
  try{
    const matrix=inverseFrame(e.frame);
    let result:Result|undefined;
    try{result=byDegree(e,matrix,key.frame,work.maxTerms);}
    catch{/* A direct substitution may fit even when separating W does not. */}
    result??={world:integerPullback(e,matrix,work),cost:8192-work.left};
    if(small(result.world))sparse.set(key,copy(result));
    return result;
  }catch{
    sparse.set(key,null);
  }
}

// A term U*Z^(d-1) perturbs the apparent Z direction in the polar
// coefficients. Instead of subtracting its spurious full power, try
// changing just one independent axis. For a pivot equal to 1 the
// inverse subtracts the other entries of that row. Pull back *all*
// terms over Q, including every mixed term of top degree.
export function compressShear(e:Equation,work:Work,singleFirst=false){
  if(e.sourceChart||!e.terms.some(t=>!t.powers[3]&&!t.powers.includes(e.degree)))return;
  const identity=xyzw.map(i=>xyzw.map(j=>i===j?one:zero));
  const coefficients=new Map(e.terms.map(t=>[t.powers.join(),t.coefficient]));
  work.maxTerms=Math.min(work.maxTerms,2*e.terms.length);
  const proposals:{i:number;row:Q[];height:number}[]=[];
  for(const i of xyz){
    const p=xyzw.map(j=>i===j?e.degree:0);
    const c=coefficients.get(p.join());
    if(!c)continue;
    const den=times(coefficient(c),[BigInt(e.degree),1n]);
    if(!den[0])continue;
    const polar=xyzw.map(j=>{
      if(i===j)return one;
      const q=p.slice();q[i]--;q[j]++;
      return divide(coefficient(coefficients.get(q.join())??'0'),den);
    });
    const active=xyzw.filter(j=>i!==j&&polar[j][0]);
    if(!active.length)continue;
    // If a cross term perturbs one of the slopes, a single shear
    // along an unaffected axis may still compress the full equation.
    const single=active.length===1?[]:active.map(j=>polar.map((v,k)=>k===i||k===j?v:zero));
    const candidates=singleFirst?[...single,polar]:[polar,...single];
    for(const row of candidates){
      const height=Math.max(...row.flat().map(n=>(n<0n?-n:n).toString(2).length));
      proposals.push({i,row,height});
    }
  }
  // A small perturbation of the pure coefficient can give a candidate
  // with denominator b^d+1 on one axis and exactly 1 on another. Try
  // small slopes first so a permutation cannot exhaust the bit budget
  // on the contaminated pivot before the simple shear is tested.
  if(singleFirst)proposals.sort((a,b)=>a.height-b.height);
  for(const {i,row} of proposals){
    const inverse=identity.slice();
    inverse[i]=row.map((q,j)=>i===j?q:negate(q));
    const transformed=integerPullback(e,inverse,work);
    if(transformed.terms.length*2>e.terms.length)continue;
    const rows=identity.slice();
    rows[i]=row;
    return {equation:transformed,rows};
  }
}

// The affine Horner chart expects distinct homogeneous rows. Edited or
// repeated slots must stay with the general linear substitution.
export function distinctRows(e:Equation){
  const seen=new Set<string>();
  for(const {powers:p} of e.terms){
    if(p.length!==4||p.some(k=>!Number.isSafeInteger(k)||k<0)||p[0]+p[1]+p[2]+p[3]!==e.degree)return false;
    const key=p.join();
    if(seen.has(key))return false;
    seen.add(key);
  }
  return true;
}

function affineBasis(e:Equation,work:Work){
  return weightBasis(e,n=>{
    if((work.left-=n)<0)throw new Error('局部换基超出预算');
  });
}

// If a translation would fill the entire world layer, eliminate the
// ill-conditioned columns of the affine weight matrix M one by one.
// Write M = A R with A equal to the identity except for column j.
// R retains translations and small offsets. World W stays unchanged.
export function conditionedWeights(e:Equation,work:Work,rows?:Q[][]){
  if(!e.frame)return;
  const lifted=liftTerms(e);
  if(!lifted&&!e.terms.some(t=>t.powers[3]))return;
  // The sum of *any* ordered set of four weights is W. Eliminate
  // a low-degree coordinate and permute the matrix by the same order.
  // Never expand a deferred lift to find a different pivot.
  const matrix=rows??inverseFrame(e.frame);
  let order=xyzw,source=e;
  if(!lifted&&e.terms.length<=2*e.degree&&e.degree<=1024){
    const high=xyzw.map(i=>Math.max(...e.terms.map(t=>t.powers[i])));
    const pivot=high.lastIndexOf(Math.min(...high));
    if(pivot>=0&&pivot!==3){
      order=[...xyzw.filter(i=>i!==pivot),pivot];
      source={degree:e.degree,terms:e.terms.map(t=>({coefficient:t.coefficient,powers:order.map(i=>t.powers[i])}))};
    }
  }
  let m=[...xyz.map(i=>matrix[order[i]]),[zero,zero,zero,one]];
  const abs=([n,d]:Q):Q=>[n<0n?-n:n,d];
  // Selection heuristic only. Every chosen shear and its remainder
  // are exact, including when two large axes are nearly proportional.
  const large=([n,d]:Q)=>Math.max(n.toString(2).length-1,0)-d.toString(2).length>53/e.degree;
  const active=()=>xyz.filter(k=>xyz.filter(i=>large(abs(m[i][k]))).length>1);
  const ill=active().length>0;
  if(!ill&&(e.degree<=12||e.degree>1024||e.sourceChart||lifted||
    e.terms.length<=e.degree||e.terms.length>2*e.degree))return;
  if(!lifted&&!distinctRows(e))return;
  // Binomial cancellation is also severe on a unit-scale frame.
  // Compress in the affine chart first, then compose the entire row
  // with the frame over Q, before taking any display approximation.
  if(!ill){
    try{
      const local=affineBasis(source,work);
      const basis=compressShear(local,work,true);
      if(!basis)return;
      const rows=basis.rows.map(row=>xyzw.map(j=>row.reduce((s,x,i)=>plus(s,times(x,m[i][j])),zero)));
      if(rows.some(row=>row.some(oversizedCoefficient)))return;
      return {equation:basis.equation,rows};
    }catch{return;}
  }
  let local=affineBasis(source,work);
  work.maxTerms=Math.min(work.maxTerms,Math.max(64,2*local.terms.length));
  for(let step=0;step<3;step++){
    const columns=active();
    if(!columns.length)break;
    let j=0,k=columns[0];
    for(const i of xyz)for(const axis of columns){
      const order=compare(abs(m[i][axis]),abs(m[j][k]));
      if(order>0n||!order&&m[i].filter(x=>x[0]).length<m[j].filter(x=>x[0]).length){
        j=i;k=axis;
      }
    }
    const scale=m[j][k],pivot=m[j].map(x=>divide(x,scale));
    const col=m.map(row=>{
      const x=row[k];
      // Prefer an integer shear such as x+y if the true coefficient
      // is -B+5/4. The 5/4 then belongs in R, never in a rounding loss.
      for(const q of [zero,scale,negate(scale)])if(compare(abs(difference(x,q)),[2n,1n])<=0n)return q;
      return x;
    });
    const a=xyzw.map(i=>xyzw.map(h=>h===j?col[i]:i===h?one:zero));
    m=m.map((row,i)=>i===j?pivot:row.map((x,h)=>difference(x,times(col[i],pivot[h]))));
    if(m.some(row=>row.some(oversizedCoefficient)))throw new Error('局部换基超出位长预算');
    local=integerPullback(local,a,work);
  }
  if(active().length)throw new Error('局部换基超出显示精度');
  return {equation:local,rows:m};
}
