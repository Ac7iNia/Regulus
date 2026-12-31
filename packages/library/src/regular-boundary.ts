import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {CoefficientField,substitute} from './equations.ts';
import {Ring} from './ideal.ts';
import {coefficient,numeric,times,type Polynomial,type Rational as Q} from './polynomial.ts';
import {signAtRoot} from './research-finite.ts';
import {add,compare,decompose,difference,divide,encode,midpoint,negate,one,rootTest,valueAt,zero,type Poly} from './roots.ts';
import {solveIdeal} from './solutions.ts';

type Point=[number,number,number];
type Hit={point:Point;count:number;low?:Point;high?:Point};
const axes=[0,1,2];
const det=(a:Q,b:Q,c:Q,d:Q)=>difference(times(a,d),times(b,c));
const cross=(a:Q[],b:Q[])=>axes.map(k=>{
  const i=(k+1)%3,j=(k+2)%3;
  return det(a[i],a[j],b[i],b[j]);
});
const sign=([n]:Q)=>n<0n?-1:n>0n?1:0;

// All roots from this optional path have singleton binary64 boxes.
// An irrational, nonrepresentable or coincident face root requires
// the general face isolator, never a rounded edge comparison.
function binary([n,d]:Q){
  if(d&(d-1n)||!Number.isSafeInteger(Number(n))||!Number.isSafeInteger(Number(d)))
    throw new Error('边界根需要区间隔离');
  return Number(n)/Number(d);
}

// Fix one regular coordinate p[axis]+v[axis]*t, v = ∇F × ∇G.
// At every further order the correction has the same transverse
// Jacobian. Use the first nonzero normal coefficient on each active
// face, reversing only odd orders on the other side of the contact.
function incidence(fields:Equation[],p:Q[],r:Q){
  const along=(f:Equation,v:Q[])=>substitute(f,[...p.map((x,i)=>[x,v[i]]),[one]]);
  const [f,g]=fields.map(e=>axes.map(k=>along(e,axes.map(i=>i===k?one:zero))[1]??zero));
  const v=cross(f,g),axis=v.findIndex(x=>x[0]);
  if(axis<0)throw new Error('边界秩退化');
  const i=(axis+1)%3,j=(axis+2)%3;
  const series=p.map((x,k)=>[x,v[k]]);
  const limit=Math.min(18,fields[0].degree*fields[1].degree);
  const active=axes.filter(k=>!compare(p[k],r)||!compare(p[k],negate(r)));
  let forward=true,backward=true;
  for(let d=1;d<=limit;d++){
    if(d>1){
      const [u,w]=fields.map(e=>negate(substitute(e,[...series,[one]])[d]??zero));
      series[axis].push(zero);
      series[i].push(divide(det(u,f[j],w,g[j]),v[axis]));
      series[j].push(divide(det(f[i],u,g[i],w),v[axis]));
      if(series.some(s=>s[d].some(n=>n.toString(2).length>1024)))throw new Error('边界展开超出预算');
    }
    for(let l=active.length-1;l>=0;l--){
      const k=active[l],value=sign(series[k][d])*sign(p[k]);
      if(!value)continue;
      forward&&=value<0;
      backward&&=(d%2?-value:value)<0;
      active.splice(l,1);
    }
    if(!active.length)return Number(forward)+Number(backward);
  }
  throw new Error('边界接触尚未分离');
}

// Non-rational points on the interior of a face. Use one common real
// embedding for both coordinates. A local face multiplicity m gives the
// order of normal contact on a regular spatial arc. Recompute its jet
// and verify the first nonzero term occurs at precisely that order.
function algebraicHit(fields:Equation[],axis:number,p:Q[],r:Q,exact:string[],m:number):Hit|undefined{
  const field=new CoefficientField(exact);
  const [i,j]=axes.filter(k=>k!==axis);
  const point=p.map(x=>[x]);
  [point[i],point[j]]=exact.map(x=>field.read(x));
  const signOf=(q:Poly)=>signAtRoot(field.f,field.interval,q);
  const low=p.map(binary) as Point,high=p.map(binary) as Point,display=p.map(binary) as Point;
  let [lo,hi]=field.interval;
  const contains=rootTest(field.f);
  for(let k=0;k<32;k++){
    const mid=midpoint(lo,hi);
    if(contains([lo,mid]))hi=mid;else lo=mid;
  }
  for(const k of [i,j]){
    const q=point[k],a=signOf(add(q,[r])),b=signOf(add(q,[negate(r)]));
    if(a<0n||b>0n)return;
    if(!a||!b)throw new Error('代数棱根需要跨面隔离');
    const x=numeric(encode(valueAt(q,midpoint(lo,hi))));
    const den=2**Math.min(49,49-Math.ceil(Math.log2(Math.abs(x))));
    const center=Math.round(x*den);
    if(!Number.isSafeInteger(center)||!(den>=1))throw new Error('代数边界坐标超出精度');
    low[k]=(center-2)/den;high[k]=(center+2)/den;display[k]=x;
    if(low[k]<=-binary(r)||high[k]>=binary(r))throw new Error('代数根盒跨越棱边');
    const at=(y:number)=>signOf(add(q,[[BigInt(-y),BigInt(den)]]));
    if(at(center-2)<=0n||at(center+2)>=0n||x<low[k]||x>high[k])throw new Error('代数边界根未隔离');
  }
  const mul=(x:Poly,y:Poly)=>field.mul(x,y);
  const det=(a:Poly,b:Poly,c:Poly,d:Poly)=>add(mul(a,d),mul(b,c).map(negate));
  let fuel=50000;
  function term(f:Equation,series:Poly[][],order:number){
    let sum:Poly=[];
    for(const t of f.terms){
      let q:Poly[]=[[coefficient(t.coefficient)]];
      for(const k of axes)for(let l=0;l<t.powers[k];l++){
        const next:Poly[]=Array.from({length:Math.min(order+1,q.length+series[k].length-1)},()=>[]);
        for(let a=0;a<q.length;a++)for(let b=0;b<series[k].length&&a+b<=order;b++){
          if(--fuel<0)throw new Error('代数边界展开超出预算');
          next[a+b]=add(next[a+b],mul(q[a],series[k][b]));
        }
        q=next;
      }
      sum=add(sum,q[order]??[]);
    }
    return sum;
  }
  const [f,g]=fields.map(e=>axes.map(k=>term(e,point.map((x,i)=>[x,i===k?[one]:[]]),1)));
  const v=axes.map(k=>det(f[(k+1)%3],f[(k+2)%3],g[(k+1)%3],g[(k+2)%3]));
  const t=v.findIndex(q=>!field.zero(q));
  if(t<0)throw new Error('代数边界秩退化');
  const u=(t+1)%3,w=(t+2)%3,jet=point.map((x,k)=>[x,v[k]]);
  for(let d=1;d<=m;d++){
    if(d>1){
      const [a,b]=fields.map(e=>term(e,jet,d).map(negate));
      jet[t].push([]);
      jet[u].push(field.div(det(a,f[w],b,g[w]),v[t]));
      jet[w].push(field.div(det(f[u],a,g[u],b),v[t]));
    }
    const normal=signOf(jet[axis][d])*p[axis][0];
    if(!normal)continue;
    if(d!==m)break;
    return {point:display,low,high,count:d%2?1:normal<0n?2:0};
  }
  throw new Error('代数边界展开与截面重数不符');
}

// Exact triangular restrictions on an outer face can retain tangencies
// and corner roots that strict interior Krawczyk inclusion cannot accept.
export function boundaryRoots(fields:Equation[],axis:number,at:number):Hit[]|undefined{
  if(fields.some(f=>f.degree>12||f.terms.length>24))return;
  try{
    const r=boxRadius(Math.abs(at));
    if(binary(r)!==Math.abs(at))return;
    const p=[zero,zero,zero];
    p[axis]=at<0?negate(r):r;
    const restrict=(f:Equation,k:number)=>substitute(f,[...p.map((x,i)=>i===k?[zero,one]:[x]),[one]]);
    const roots=(q:Poly)=>{
      if(!q.length)throw new Error('边界含整条纤维');
      return decompose(q).roots.flatMap(({interval:[l,h]})=>{
        if(compare(l,r)>0n||compare(h,negate(r))<0n)return [];
        if(compare(l,h))throw new Error('边界含代数根');
        return [l];
      });
    };
    for(const j of axes)if(j!==axis)try{
      const a=fields.findIndex(f=>f.terms.every(t=>!t.powers[j]));
      if(a<0)continue;
      const i=3-axis-j,points:{point:Point;count:number}[]=[];
      for(const x of roots(restrict(fields[a],i))){
        p[i]=x;
        for(const y of roots(restrict(fields[1-a],j))){
          p[j]=y;
          points.push({point:p.map(binary) as Point,count:incidence(fields,p,r)});
        }
      }
      return points;
    }catch{
      for(const k of axes)if(k!==axis)p[k]=zero;
      break;
    }
    // A mixed face need not be triangular. A finite Groebner basis
    // accounts for all common roots, including multiple intersections.
    if(fields[0].degree*fields[1].degree>18)return;
    const [i,j]=axes.filter(k=>k!==axis),ring=new Ring(['u','v']);
    const system=fields.map(f=>{
      const row:Polynomial=new Map();
      for(const {powers,coefficient:c} of f.terms){
        let q=coefficient(c);
        for(let k=0;k<powers[axis];k++)q=times(q,p[axis]);
        ring.append(row,[powers[i],powers[j]],q);
      }
      return row;
    });
    const solution=solveIdeal(ring,system);
    if(solution.status==='empty')return [];
    if(solution.status!=='finite')return;
    const hits=solution.roots.flatMap(({exact,multiplicity}):Hit[]=>{
      if(!exact)throw new Error('边界缺少精确坐标');
      if(exact.some(s=>s.startsWith('alg('))){
        const hit=algebraicHit(fields,axis,p.map((v,k)=>k===axis?v:zero),r,exact,multiplicity);
        return hit?[hit]:[];
      }
      [p[i],p[j]]=exact.map(coefficient);
      if(p.some(x=>compare(x,r)>0n||compare(x,negate(r))<0n))return [];
      return [{point:p.map(binary) as Point,count:incidence(fields,p,r)}];
    });
    for(let k=0;k<hits.length;k++)for(const b of hits.slice(0,k)){
      const a=hits[k];
      if(!axes.some(i=>(a.high??a.point)[i]<(b.low??b.point)[i]||(b.high??b.point)[i]<(a.low??a.point)[i]))
        throw new Error('边界根盒重叠');
    }
    return hits;
  }catch{/* Keep the interval search for unclassified boundary contacts. */}
}
