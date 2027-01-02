import {mathLimits,type Equation,type IdealSolution} from '@projective3d/contracts';
import {verifyPointIsolation} from './complex-isolation.ts';
import {diskImageSign,rootImageSign,selectedMixedNorm,selectedNorm} from './selected-norm-isolation.ts';
import {projectedDisks} from './isolated-disks.ts';
import type {PairLift} from './complex-quadratic.ts';
import {radialFits,radialPairs} from './complex-roots.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {numeric,times,type Rational as Q} from './polynomial.ts';
import type {Row} from './quadratic-values.ts';
import {add,compare,decompose,divRem,encode,extensionProduct,isolatedCoordinates,
  midpoint,negate,one,scale,trim,valueAt,zero,type Interval,type Poly} from './roots.ts';
import type {SelectedField} from './selected-field.ts';
import {echelon} from './trace-quotient.ts';

// Compute a monic relation K(c)=0 and a verified map from the input
// coefficient space back into Q[c]. A selected real embedding can be
// narrower than the ambient quotient, so replay each identity in it.
function coefficientBasis(ring:Ring,field:SelectedField,c:Poly,d:number,positive:boolean,extended:boolean){
  const sparse=(p:Poly)=>new Map(p.flatMap((q,i)=>q[0]?[[i,q] as const]:[]));
  const reduce=echelon(ring),basis:Poly[]=[];
  function checked(value:Poly,row:Poly){
    let rest=value;
    for(const [i,k] of row.entries())if(k[0])rest=add(rest,scale(basis[i],negate(k)));
    return !row.some(oversizedCoefficient)&&field.zero(rest);
  }
  function convert(value:Poly){
    const row=reduce(sparse(value));
    if(!row||!checked(value,row))return;
    return expand(row);
  }
  function expand(row:Poly){
    const out=Array<Q>(row.length*d).fill(zero);
    row.forEach((q,i)=>out[i*d]=q);
    return trim(out);
  }
  let power=[one];
  for(let i=0;i*d<=mathLimits.extendedJoinedDegreeLimit&&i<=field.dimension;i++){
    const row=reduce(sparse(power),true);
    if(row){
      if(i<2||!checked(power,row)||!row[0]?.[0])return;
      const k=Array<Q>(i+1).fill(zero);
      row.forEach((q,j)=>k[j]=negate(q));
      k[i]=one;
      const defining=expand(k);
      if(i===2&&!k[1][0])return {convert,defining,radius:defining};
      if(!extended||!radialFits(d,positive,i*d,{ring,mode:'extended'}))return;
      const levels=k.map((q,j)=>!positive&&(i-j)%2?negate(q):q);
      const mag=positive?c:c.map(negate);
      // Test R^d against the original field, including rational roots
      // and the open endpoints of non-degenerate isolation intervals.
      function side(x:Q){
        ring.spend(d+mag.length);
        let a=one;
        for(let j=0;j<d;j++){
          a=times(a,x);
          if(oversizedCoefficient(a))throw new Error('径向区间回代超出位长预算');
        }
        return field.sign(add(mag,[negate(a)]));
      }
      const level=([a,b]:Interval)=>compare(a,b)?side(a)>0n&&side(b)<0n:!side(a);
      return {convert,defining,radius:expand(levels),level};
    }
    if(!extended&&i>=2)return;
    basis.push(power);
    ring.spend(1+c.length*power.length);
    power=field.mul(power,c);
    if(power.some(oversizedCoefficient))return;
  }
}

// Use only the directions U^d=sign(c) around the selected positive
// radius. A discarded conjugate fibre must never enter either list.
export function selectedPower(ring:Ring,field:SelectedField,f:Poly[],axis:number,
  graphs:{axis:number;row:Row}[],original:Row[],mode:PairLift['mode'],equations?:readonly Equation[]):IdealSolution|undefined{
  function norm(build:()=>IdealSolution|undefined){
    if(!equations||mode!=='extended')return;
    try{
      return ring.optional(mathLimits.requestBytes/64,()=>{
        const value=build();
        if(value&&verifyPointIsolation(ring,equations,value))return value;
      });
    }catch(error){
      if(!(error instanceof Error)||error.constructor!==Error)throw error;
      return;
    }
  }
  if(f.slice(1,-1).some(x=>x.length>1)){
    if(field.dimension*(f.length-1)<=18)return;
    return norm(()=>selectedMixedNorm(ring,field,f,axis,graphs));
  }
  if(f[0].length<=1)return;
  const d=f.length-1,c=f[0].map(negate),sign=field.sign(c);
  if(!sign)return;
  const positive=sign>0n,realCount=d%2?1:positive?2:0,nonReal=d-realCount;
  // Prefer fully constructible radial coordinates. An ordinary mixed
  // polynomial, or a power outside even the reduced radial budget, can
  // instead isolate the selected fibre of a square-free rational norm.
  const normOnly=f.slice(1,-1).some(x=>!field.zero(x))||!radialFits(d,positive,2*d,{ring,mode});
  if(normOnly&&(!equations||mode!=='extended'||d<=9&&field.dimension*d<=18))return;
  const basis=coefficientBasis(ring,field,c,d,positive,mode==='extended');
  const polynomial=f.map((x,k)=>k?x[0]??zero:zero);
  if(!basis||(normOnly?basis.level||basis.radius.length!==2*d+1:
      !radialFits(d,positive,basis.radius.length-1,{ring,mode}))){
    return norm(()=>selectedNorm(ring,field,c,polynomial,axis,graphs));
  }
  const {radius,level,convert}=basis;
  const defining=normOnly?add(extensionProduct(polynomial,polynomial),[basis.defining[0]]):basis.defining;
  if(defining.some(oversizedCoefficient))return;
  const map:Poly[]=ring.names.map(()=>[]);map[axis]=[zero,one];
  // The signed equation uses c=T^d, even if the positive radius uses -c.
  function evaluate(row:Row){
    let out:Poly=[];
    for(const {powers,value} of row.values()){
      ring.spend(value.length+c.length);
      let term=value.length>1?convert(value):value;
      if(!term)return;
      if(normOnly&&term.length>1)term=add([term[0]],scale(polynomial,term[d]));
      for(const [i,k] of powers.entries())for(let n=0;n<k&&term.length;n++){
        ring.spend(1+term.length*map[i].length);
        term=divRem(extensionProduct(term,map[i]),defining).r;
        if(term.some(oversizedCoefficient))return;
      }
      out=add(out,term);
      if(out.some(oversizedCoefficient))return;
    }
    return out;
  }
  for(const g of graphs.slice().reverse()){
    const p=evaluate(g.row);
    if(!p)return;
    map[g.axis]=p;
  }
  if(original.some(row=>evaluate(row)?.length!==0))return;
  if(normOnly&&equations){
    ring.spend(4*d*d);
    const norm=decompose(defining);
    if(norm.factors.length!==1||norm.factors[0].multiplicity!==1)return;
    const roots:IdealSolution['roots']=[];
    const extract=isolatedCoordinates(norm.factors,map);
    for(const {interval} of norm.roots){
      const side=rootImageSign(defining,polynomial,interval);
      if(!side)return;
      if((side>0)!==positive)continue;
      const [lo,hi]=interval;
      const values=compare(lo,hi)?extract(1,encode(lo),encode(hi)):map.map(p=>encode(valueAt(p,lo)));
      if(!values)return;
      const exact=values.map(s=>s.replace(/^alg\((?!extended;)/,'alg(extended;'));
      if(exact.some(s=>s.length>mathLimits.scalar))return;
      let approximation:number[]|null=null;
      try{approximation=map.map(p=>numeric(encode(valueAt(p,midpoint(lo,hi)))));}catch{/* exact only */}
      roots.push({interval:[encode(lo),encode(hi)],multiplicity:1,exact,approximation});
    }
    if(roots.length>d||(d-roots.length)%2)return;
    const result:IdealSolution={status:'finite',basis:[],degree:d,supportDegree:d,roots,nonReal:d-roots.length};
    if(!result.nonReal)return result;
    result.nonRealReason='所选代数系数的非实点坐标超出当前构造预算';
    try{
      return ring.optional(mathLimits.requestBytes/64,()=>{
        const all=projectedDisks(defining,norm.factors[0].nonReal,ring);
        if(!all)return result;
        // The two certified conjugate disks have the same real image
        // interval under a polynomial with rational coefficients.
        const disks=all.flatMap((disk,i)=>i%2===0&&diskImageSign(ring,polynomial,disk)===(positive?1:-1)?
          [disk,all[i+1]]:[]);
        if(disks.length!==result.nonReal)return result;
        const lifted:IdealSolution={...result,nonRealIsolation:[{
          coefficients:defining.map(encode),map:map.map(p=>p.map(encode)),multiplicity:1,disks,
          selection:{map:polynomial.map(encode),square:encode(negate(defining[0])),sign:positive?1:-1}
        }]};
        return JSON.stringify(lifted).length<=mathLimits.requestBytes&&verifyPointIsolation(ring,equations,lifted)?lifted:result;
      });
    }catch(error){
      if(!(error instanceof Error)||error.constructor!==Error)throw error;
      return result;
    }
  }
  const data=radialPairs(d,positive,radius,map,1,{ring,mode},level);
  if(!data||data.pairs.length!==nonReal)return;
  const roots:IdealSolution['roots']=[];
  const [a,b]=data.root.interval;
  const intervals=realCount===2?[[negate(b),negate(a)],[a,b]]:realCount?[positive?[a,b]:[negate(b),negate(a)]]:[];
  const extract=isolatedCoordinates([{coefficients:defining.map(encode),multiplicity:1,nonReal}],map);
  for(const [lo,hi] of intervals){
    const values=compare(lo,hi)?extract(1,encode(lo),encode(hi)):map.map(p=>encode(valueAt(p,lo)));
    if(!values)return;
    const exact=values.map(s=>s.replace(/^alg\((?!extended;)/,'alg(extended;'));
    if(exact.some(s=>s.length>mathLimits.scalar))return;
    let approximation:number[]|null=null;
    try{approximation=map.map(p=>numeric(encode(valueAt(p,midpoint(lo,hi)))));}
    catch{/* Approximation is optional for an exact root. */}
    roots.push({interval:[encode(lo),encode(hi)],multiplicity:1,exact,approximation});
  }
  if(roots.length!==realCount)return;
  const complexRoots=data.pairs.map(({coordinates,multiplicity})=>({coordinates,multiplicity}));
  if(JSON.stringify([roots,complexRoots]).length>mathLimits.requestBytes)return;
  return {status:'finite',basis:[],degree:d,supportDegree:d,roots,nonReal,complexRoots};
}
