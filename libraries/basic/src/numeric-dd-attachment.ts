import type {ConstructionDefinition as Definition,ConstructionResult as Result,DisplayVector3,ExactComplexInput,
  GeometryValue as Value,NumericCertificate,ScalarValue} from '@projective3d/contracts';
import {checkedValue,dd,ddAdd as add,ddSub as sub,ddMul as mul,ddDiv as div,ddSqrt as sqrt,ddUnary,
  numericCertificate,propagateCertificate,ddAtan2,type DD} from '@projective3d/library';
import {certified as eligible,ddBall,ddBasis,pair as match} from './numeric-dd-basic-source.ts';
import {extendedConstant} from './quantities.ts';
import {bounded,trusted,validRadius} from './numeric-vector.ts';
import {implicitFoot} from './numeric-dd-attachment-foot.ts';

type Vec=readonly DD[];
const zero=dd(0),one=dd(1),two=dd(2);
const eps=Number.EPSILON**2;
const high=(a:Vec):DisplayVector3=>[a[0].hi,a[1].hi,a[2].hi];
const norm=(a:Vec)=>Math.hypot(...a.map(x=>x.hi));
const scale=(...a:Vec[])=>Math.max(1,...a.map(norm));
const diff=(a:Vec,b:Vec)=>a.map((x,i)=>sub(x,b[i]));
const shift=(a:Vec,b:Vec,t:DD)=>a.map((x,i)=>add(x,mul(t,b[i])));
const dot=(a:Vec,b:Vec)=>a.reduce((s,x,i)=>add(s,mul(x,b[i])),zero);
const length=(a:Vec)=>sqrt(dot(a,a));
const unit=(a:Vec)=>{const l=length(a);return a.map(x=>div(x,l));};
const cross=(a:Vec,b:Vec)=>a.map((_,i)=>{
  const j=(i+1)%3,k=(i+2)%3;
  return sub(mul(a[j],b[k]),mul(a[k],b[j]));
});

function real(x:ExactComplexInput):DD{
  if(typeof x!=='string'){
    if(x[1]!=='0')throw new RangeError('需要实分量');
    x=x[0];
  }
  if(x.length>256||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:\/\d+)?$/.test(x))throw new RangeError('无法恢复原始定位参数');
  const [a,b]=x.split('/');
  const v=b?div(dd(a),dd(b)):dd(a);
  if(Math.abs(v.hi)>1e100||v.hi&&Math.abs(v.hi)<1e-100||!v.hi&&dd(a).hi)throw new RangeError('分量超出可验证范围');
  return v;
}
function read(v:Value,display?:readonly number[]){
  const words=v.numericComponents;
  if(!display||!words||words.length!==display.length)throw new RangeError('缺少高精度载体');
  return words.map((p,i)=>match(p,display[i]));
}
// Leave upstream error in the evaluator. Here only add the excess sensitivity
// and the local error estimate, but check the eventual total before returning.
function attempt(inputs:Value[],calculate:(finish:(v:Value,residual:number,gain:number)=>Result|undefined)=>Result|undefined,
  local?:NumericCertificate,rounding=64*eps){
  if(inputs.some(v=>!trusted(v)||v.approximate&&!eligible(v.precision))||local&&!eligible(local))return;
  try{
    return calculate((v,residual,gain)=>{
      const scale=Math.max(1,gain);
      const upstream=inputs.reduce((s,v)=>s+(v.precision?.errorBound??0),0);
      const bound=scale*(residual+rounding+(local?.errorBound??0))+(scale-1)*upstream;
      const c=numericCertificate('dd',Math.max(residual,local?.residual??0),bound);
      if(!propagateCertificate(inputs.map(v=>v.precision),c).certified)return;
      const value=checkedValue(v,c),display=v.previewPoint?[v.previewPoint]:[];
      if(display.some(p=>!bounded(p)))return;
      if(v.kind==='circle'){
        const b=v.previewBall!;
        if(!bounded(b.center)||!validRadius(b.radius))return;
        return {status:'valid',value,display:[b.center],circle:{...b,normal:b.normal!}};
      }
      return {status:'valid',value,display};
    });
  }catch(error){
    if(!(error instanceof RangeError))throw error;
  }
}
const point=(d:Definition,p:Vec):Value=>({kind:'point',points:[],approximate:true,previewCarrierId:d.inputs[0],
  previewPoint:high(p),numericComponents:p});

export function ddSpherePoint(d:Definition,v:Value,args:ScalarValue[],refs:readonly Value[],local?:NumericCertificate){
  // piFactor is retained symbolically. Recover both arguments from the
  // originals only when no measured operand would lose its local error.
  if(local?.certified&&args.every(a=>a.piFactor||a.exact!==undefined))local=undefined;
  return attempt([v,...refs],finish=>{
    const [u,w]=args.map(a=>a.piFactor||a.exact!==undefined?extendedConstant(a).mid:local?match(a.numericPair,a.approximation):undefined);
    if(!u||!w)return;
    const gap=sub(dd('1.5707963267948966192313216916397514421'),ddUnary('abs',w));
    if(!args[1].piFactor&&gap.hi<0)return {status:'invalid',reason:'纬度范围为 -pi/2 至 pi/2'};
    const spread=refs.reduce((s,v)=>s+(v.precision?.errorBound??0),local?.errorBound??0);
    if(!args[1].piFactor&&gap.hi<=2*spread+32*eps)return {status:'unsupported',reason:'无法确认纬度范围'};
    const {center,radius:r}=ddBall(v);
    const a=ddUnary('cos',u),b=ddUnary('sin',u),c=ddUnary('cos',w),s=ddUnary('sin',w);
    const p=shift(center,[mul(a,c),mul(b,c),s],r),[x,y,z]=diff(p,center).map(t=>div(t,r));
    const residual=Math.max(Math.abs(sub(length([x,y,z]),one).hi),Math.abs(sub(z,s).hi),
      Math.abs(sub(mul(x,b),mul(y,a)).hi),Math.abs(sub(add(mul(x,a),mul(y,b)),c).hi));
    const gain=Math.max(scale(center,p)/r.hi,Math.max(1,Math.abs(u.hi*c.hi),Math.abs(w.hi))*r.hi/scale(p));
    return finish(point(d,p),residual,gain);
  // Two independent elementary function evaluations along each coordinate.
  // Use the same 16 eps estimate per evaluation as evaluateDynamicScalar.
  },local,32*eps);
}

export function f64ImplicitAttachment(d:Definition,v:Value,raw:readonly string[]):Result|undefined{
  if(!v.equations||v.kind!=='curve'&&v.kind!=='surface'||v.approximate||!trusted(v)||
    d.parameters.pathDomain||v.parameterMap)return;
  try{
    const hit=implicitFoot(v,raw.map(real),undefined,real,'f64');
    if(!hit)return;
    const p=high(hit.p);
    if(!bounded(p))return;
    const c=numericCertificate('f64',hit.residual,Math.max(1,hit.gain)*(hit.residual+128*Number.EPSILON));
    if(!c.certified)return;
    const value=checkedValue({kind:'point',points:[],approximate:true,previewCarrierId:d.inputs[0],previewPoint:p},c);
    return {status:'valid',value,display:[p]};
  }catch(error){
    if(!(error instanceof RangeError))throw error;
  }
}

export function ddAttachment(d:Definition,v:Value,raw:readonly string[],chart:boolean){
  return attempt([v],finish=>{
    const seed=raw.map(real);
    if(v.kind!=='circle'&&v.kind!=='sphere'){
      if(d.parameters.pathDomain)return;
      const q=v.previewQuadric,c=v.previewConic;
      const words=v.approximate?read(v,q??(c&&[...c.origin,...c.x,...c.y,c.scale,c.a,c.c,c.e,c.f])):undefined;
      const hit=implicitFoot(v,seed,words,real);
      if(hit)return finish(point(d,hit.p),hit.residual,hit.gain);
      return;
    }
    if(!v.approximate)return; // Exact radial and chart constructions have priority.
    const {center,radius:r,n}=ddBall(v);
    let direction:Vec,gain=1,residual=0;
    if(chart){
      if(n)return;
      const [u,w,sign]=seed,t=add(mul(u,u),mul(w,w)),k=add(one,t);
      direction=[mul(two,u),mul(two,w),mul(sign,sub(one,t))].map(x=>div(x,k));
    }else{
      let radial=diff(seed,center);
      if(n){
        residual=Math.abs(sub(length(n),one).hi);
        const height=div(dot(radial,n),dot(n,n));
        radial=diff(radial,n.map(x=>mul(height,x)));
      }
      gain=(scale(seed,center)+norm(diff(seed,center)))/norm(radial);
      direction=unit(radial);
    }
    const p=shift(center,direction,r),delta=diff(p,center).map(x=>div(x,r));
    residual=Math.max(residual,Math.abs(sub(length(delta),one).hi),norm(diff(delta,direction)),n?Math.abs(dot(delta,n).hi):0);
    gain=Math.max(scale(center,p)/r.hi,gain*Math.max(1,r.hi/scale(p)));
    return finish(point(d,p),residual,gain);
  });
}

// The caller verifies carrier identity and exact incidence. Recheck both
// points against the DD sphere before using them to construct a new carrier.
export function ddSpherePair(d:Definition,s:Value,a:Value,b:Value){
  return attempt([s,a,b],finish=>{
    const {center,radius:r}=ddBall(s);
    const [p,q]=[a,b].map(x=>ddBasis(x)[0]);
    const u=diff(p,center),v=diff(q,center),axis=cross(u,v);
    const factor=Math.max(1,scale(p,q,center)/r.hi);
    let residual=Math.max(...[u,v].map(x=>Math.abs(sub(div(length(x),r),one).hi)));
    if(d.kind==='scalar'){
      const theta=ddAtan2(length(axis),dot(u,v)),distance=mul(r,theta);
      residual=Math.max(residual,Math.abs(sub(ddUnary('cos',theta),div(dot(u,v),mul(r,r))).hi),
        Math.abs(sub(ddUnary('sin',theta),div(length(axis),mul(r,r))).hi));
      return finish({kind:'scalar',points:[],approximate:true,
        scalar:{dimension:1,numericPair:distance,approximation:distance.hi}},residual,2*factor*Math.max(1,r.hi/Math.max(distance.hi,1)));
    }
    const polar=d.tool.name==='SphereCircle',normal=unit(polar?u:axis);
    const origin=polar?shift(center,normal,dot(normal,v)):center,radius=length(diff(q,origin));
    const h=diff(origin,center);
    residual=Math.max(residual,Math.abs(sub(length(normal),one).hi),norm(cross(normal,h))/r.hi,
      Math.abs(sub(div(add(dot(h,h),mul(radius,radius)),mul(r,r)),one).hi));
    for(const point of polar?[q]:[p,q]){
      const delta=diff(point,origin);
      residual=Math.max(residual,Math.abs(div(dot(delta,normal),radius).hi),Math.abs(sub(div(length(delta),radius),one).hi));
    }
    return finish({kind:'circle',points:[],approximate:true,numericComponents:[...origin,radius,...normal],
      previewBall:{center:high(origin),radius:radius.hi,normal:high(normal)}},residual,2*factor*r.hi*r.hi/norm(axis));
  });
}
