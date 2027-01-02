import {mathLimits,type GeometryValue,type HomogeneousInput,type Section} from '@projective3d/contracts';
import {fraction,gcd,times,type Rational as Q} from './polynomial.ts';
import {add,compare,difference,divide,encode,extendedPrefix,midpoint,negate,one,scale,trim,zero,type Interval,type Poly} from './roots.ts';
import {positiveRoot,type RadicalField} from './selected-field.ts';
import type {CoefficientField} from './equations.ts';
import type {Pair} from './quadratic-values.ts';

type Field=CoefficientField|RadicalField;

// Recover a proposed square root from the upper half of the
// coefficients. Callers must check the entire square and selected sign.
export function polynomialSquareCandidate(d:Poly){
  if(d.length%2!==1||d.at(-1)![0]<=0n)return;
  const n=(d.length-1)/2,top=positiveRoot(fraction(...d[2*n]));
  if(!top)return;
  const p=Array<Q>(n+1).fill(zero);
  p[n]=top;
  for(let k=n-1;k>=0;k--){
    let value=d[k+n];
    for(let j=k+1;j<n;j++)value=difference(value,times(p[j],p[k+n-j]));
    p[k]=divide(value,times([2n,1n],top));
    if(p[k].some(x=>x.toString(2).length>8192))return;
  }
  return p;
}

function representedRoot(field:CoefficientField,d:Poly){
  const p=polynomialSquareCandidate(d);
  if(p&&field.zero(add(field.mul(p,p),d.map(negate))))return field.sign(p)<0n?p.map(negate):p;
}

// If f and every required residue are polynomials in α^k, this is a
// smaller simultaneous representation. The monotone image of the
// isolator on the selected half-axis isolates the corresponding root.
function compressedEncoder(field:CoefficientField,values:Poly[]){
  let step=BigInt(field.dimension);
  for(const p of [field.f,...values])for(let i=1;i<p.length;i++)if(p[i][0]){
    step=gcd(step,BigInt(i));
    if(step===1n)return;
  }
  const reduce=(p:Poly)=>p.filter((_,i)=>i%Number(step)===0).map(encode).join();
  let [l,h]=field.interval;
  if(step%2n===0n&&l[0]<0n&&h[0]>0n){
    if(field.sign([zero,one])<0n)h=zero;else l=zero;
  }
  const power=([x,y]:Q):Q=>[x**step,y**step];
  const a=power(l),b=power(h),bounds=compare(a,b)<0n?[a,b]:[b,a];
  const prefix='alg('+(field.extended?extendedPrefix:'')+reduce(field.f)+';'+bounds.map(encode).join(';')+';';
  return (p:Poly)=>p.length<2?encode(p[0]??zero):prefix+reduce(p)+')';
}

export function selectedCoordinates(field:Field,d:Poly,point:Pair[]):string[]|undefined{
  let write=(p:Poly)=>field.encode(p);
  // Only one additional square root is needed. Do not claim an
  // extractable coordinate above the mixed tower limit (Rust MAX_DEGREE).
  if('f' in field&&field.dimension*2>(field.extended?mathLimits.extendedMixedTowerDegreeLimit:48)&&compare(...field.interval)!==0n&&
    (d.length>1||point.some(([u,v])=>u.length>1||v.length>1))&&point.some(([,v])=>!field.zero(v))){
    const root=representedRoot(field,d);
    if(root)point=point.map(([u,v])=>[add(u,field.mul(v,root)),[]]);
    else{
      const compressed=compressedEncoder(field,[d,...point.flat()]);
      if(!compressed)return;
      write=compressed;
    }
  }
  const result=point.map(([u,v])=>{
    if(field.zero(v))return write(u);
    const multiplier=write(v);
    const radical=(multiplier==='1'?'':multiplier==='-1'?'-':'('+multiplier+')*')+'sqrt('+write(d)+')';
    return field.zero(u)?radical:'('+write(u)+')+('+radical+')';
  });
  if(result.every(x=>x.length<=mathLimits.scalar))return result;
}

// Exact comparisons determine the endpoints. A narrow display interval
// alone is not enough: each bracket must exclude the other root as well.
function isolate(signAt:(q:Q)=>bigint,separated:(lo:Q,hi:Q)=>boolean):Interval{
  for(let k=0n;k<=128n;k++){
    let hi:Q=[1n<<k,1n],lo=negate(hi);
    const l=signAt(lo),h=signAt(hi);
    if(!l)return [lo,lo];
    if(!h)return [hi,hi];
    if(l<0n||h>0n)continue;
    for(let i=0;i<1280;i++){
      const t=midpoint(lo,hi),s=signAt(t);
      if(!s)return [t,t];
      if(s<0n)hi=t;else lo=t;
      const left=lo[0]*hi[1],right=hi[0]*lo[1];
      if(((right-left)<<52n)<=(left>0n?left:-right)&&separated(lo,hi))return [lo,hi];
    }
    break;
  }
  throw new Error('所选嵌入实根隔离超出预算');
}

export function selectedQuadratic(field:Field,f:Poly[]){
  const [c,b,a]=f;
  const center=a?field.div(b.map(negate),scale(a,[2n,1n])):field.div(c.map(negate),b);
  const d=a?add(field.mul(center,center),field.div(c,a).map(negate)):[];
  const discriminant=field.sign(d),multiplicity=a&&!discriminant?2:1;
  return {center,d,discriminant,multiplicity};
}

// The two components need not be independent, so a zero test must check
// the selected sign. Isolate an arbitrary image, not just the parameter.
export function quadraticOrder(field:Field,d:Poly,discriminant:bigint){
  const square=(p:Poly)=>field.mul(p,p);
  const sign=([u,v]:Pair)=>{
    const left=field.sign(u),right=field.sign(v);
    if(!right||!discriminant)return left;
    if(!left||left*right>0n)return right;
    const norm=field.sign(add(square(u),field.mul(square(v),d).map(negate)));
    return norm<0n?right:norm>0n?left:0n;
  };
  const interval=([u,v]:Pair)=>{
    const side=field.sign(v),offset=(q:Q)=>add(u,[negate(q)]);
    return isolate(q=>sign([offset(q),v]),(l,h)=>!side||side*field.sign(offset(side<0n?h:l))<0n);
  };
  return {sign,interval};
}

// Solve at the chosen real embedding before a norm could introduce conjugates.
export function selectedRestriction(field:Field,f:Poly[],original:Poly[],map:Poly[],section:Section,extent?:GeometryValue['extent']){
  const mul=(a:Poly,b:Poly)=>field.mul(a,b);
  const square=(p:Poly)=>mul(p,p);
  const {center,d,discriminant,multiplicity}=selectedQuadratic(field,f);
  const factor=multiplicity===2?[center.map(negate),[one]]:f;
  section.factors.push({coefficients:factor.map(p=>field.encode(p)),multiplicity,nonReal:discriminant<0n?2:0});
  const parameters:Q[]=[];
  if(discriminant<0n)return parameters;
  const {sign}=quadraticOrder(field,d,discriminant);
  let symmetric:Interval|undefined;
  const minusD=d.map(negate);
  for(const side of discriminant?[-1n,1n]:[0n]){
    const v=trim([[side,1n]]);
    const vd=mul(v,d);
    const evaluate=(p:Poly[])=>p.reduceRight<Pair>(([x,y],q)=>[
      add(add(mul(x,center),mul(y,vd)),q),add(mul(y,center),mul(x,v))
    ],[[],[]]);
    if(sign(evaluate(original)))throw new Error('所选嵌入原方程回代失败');
    const point=map.map(p=>evaluate(p.map(q=>trim([q]))));
    if(!point.some(sign))throw new Error('参数基点不能作为交点');
    const offset=(q:Q)=>add(center,[negate(q)]);
    const at=(q:Q)=>{
      const u=offset(q),s=field.sign(u);
      if(!side)return s;
      if(s*side>=0n)return side;
      const norm=field.sign(add(square(u),minusD));
      return !norm?0n:norm>0n?s:side;
    };
    const [lo,hi]=symmetric??isolate(at,(l,h)=>!side||side*field.sign(offset(side<0n?h:l))<0n);
    if(side<0n&&!center.length)symmetric=[negate(hi),negate(lo)];
    const admissible=extent!=='segment'&&extent!=='ray'||at(zero)>=0n&&(extent!=='segment'||at(one)<=0n);
    section.roots.push({interval:[encode(lo),encode(hi)],multiplicity,ideal:!sign(point[3]),admissible,
      coordinates:selectedCoordinates(field,d,point) as unknown as HomogeneousInput|undefined});
    parameters.push(midpoint(lo,hi));
  }
  return parameters;
}
