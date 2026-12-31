import type {DisplayVector3 as Vec,ExactComplexInput,GeometryValue,HomogeneousInput,NumericCertificate} from '@projective3d/contracts';
import {dd,ddAdd,ddSub,ddMul,ddDiv,ddSqrt,type DD,validPrecision} from '@projective3d/library';
import {bounded,validRadius} from './numeric-vector.ts';

export type Triple=readonly [DD,DD,DD];
export const zero=dd(0),one=dd(1),origin:Triple=[zero,zero,zero];
export const words=(a:readonly DD[]):Triple=>[a[0],a[1],a[2]];
export const high=(a:Triple):Vec=>[a[0].hi,a[1].hi,a[2].hi];
export const add=(a:Triple,b:Triple):Triple=>words(a.map((x,i)=>ddAdd(x,b[i])));
export const sub=(a:Triple,b:Triple):Triple=>words(a.map((x,i)=>ddSub(x,b[i])));
export const mul=(a:Triple,b:DD):Triple=>words(a.map(x=>ddMul(x,b)));
export const dot=(a:Triple,b:Triple)=>a.reduce((s,x,i)=>ddAdd(s,ddMul(x,b[i])),zero);
export const cross=(a:Triple,b:Triple):Triple=>words(a.map((_,i)=>{
  const j=(i+1)%3,k=(i+2)%3;
  return ddSub(ddMul(a[j],b[k]),ddMul(a[k],b[j]));
}));
export const length=(p:Triple)=>Math.hypot(...high(p));
export const scale=(p:Triple)=>Math.max(1,length(p));
export const unitRound=Number.EPSILON**2;

// Only reload original rational coordinates or matching, normalized DD
// words. A display patch and a DD precision request alone are insufficient.
export function pair(x:DD|undefined,hi:number|null){
  if(!x||x.hi!==hi||!Number.isFinite(x.hi)||!Number.isFinite(x.lo)||Math.abs(x.lo)>Math.abs(x.hi)*Number.EPSILON)
    throw new RangeError('缺少双倍精度分量');
  const normalized=dd(x.hi,x.lo);
  if(normalized.hi!==x.hi||normalized.lo!==x.lo)throw new RangeError('双倍精度分量未规范化');
  return normalized;
}
export function rational(z:ExactComplexInput):DD{
  if(z===undefined||typeof z!=='string'&&z[1]!=='0')throw new RangeError('需要实坐标');
  const s=typeof z==='string'?z:z[0];
  if(s.length>256||!/^[-+]?\d+(?:\/\d+)?$/.test(s))throw new RangeError('无法恢复原始有理坐标');
  const [a,b]=s.split('/');
  return b?ddDiv(dd(a),dd(b)):dd(a);
}
export const certified=(p:NumericCertificate|undefined)=>p?.mode==='dd'&&p.tier==='certified-numeric'&&p.certified&&
  p.errorBound>=0&&p.errorBound<=1e-28&&p.residual>=0&&p.residual<=1e-28;
export const norm=(p:Triple)=>ddSqrt(dot(p,p));
export const unit=(p:Triple)=>mul(p,ddDiv(one,norm(p)));
export const normal=([a,b,c]:readonly Triple[])=>unit(cross(sub(b,a),sub(c,a)));
export const direction=([a,b]:readonly Triple[])=>unit(sub(b,a));

function validate(v:GeometryValue){
  if(!validPrecision(v)||v.approximate&&!certified(v.precision)||!v.approximate&&v.precision&&v.precision.tier!=='exact')
    throw new RangeError('来源精度不足');
}
function affine(h:HomogeneousInput):Triple{
  const w=rational(h[3]);
  return words(h.slice(0,3).map(z=>ddDiv(rational(z),w)));
}
export function ddBasis(v:GeometryValue):readonly Triple[]{
  validate(v);
  const count=v.kind==='point'||v.kind==='vector'?1:v.kind==='line'||v.kind==='segment'?2:
    v.kind==='triangle'||v.kind==='plane'?3:v.kind==='tetrahedron'?4:0;
  if(!count)throw new RangeError('需要有限的点或仿射基');
  let basis:Triple[];
  if(v.approximate){
    const h=v.numericComponents,p=v.kind==='point'?v.previewPoint:v.kind==='vector'?v.previewVector:undefined;
    const display=p?[p]:count>1?v.previewBasis:undefined;
    if(!display||display.length!==count||h?.length!==3*count)throw new RangeError('缺少双倍精度坐标');
    basis=display.map((x,i)=>words(x.map((t,j)=>pair(h[3*i+j],t))));
  }else if(v.kind==='vector'&&v.vector){
    basis=[words(v.vector.components.map(rational))];
  }else{
    const rows=v.kind==='point'&&v.coordinates?[v.coordinates]:v.realPatch??v.points;
    if(rows.length!==count)throw new RangeError('缺少原始坐标');
    basis=rows.map(affine);
  }
  if(!basis.every(p=>bounded(high(p))))throw new RangeError('坐标超出范围');
  return basis;
}
export function ddBall(v:GeometryValue){
  validate(v);
  const circle=v.kind==='circle';
  let center:Triple,radius:DD,n:Triple|undefined;
  if(v.approximate){
    const h=v.numericComponents,b=v.previewBall;
    if(!b||h?.length!==(circle?7:4)||!!b.normal!==circle)throw new RangeError('缺少圆或球的双倍精度分量');
    center=words(b.center.map((x,i)=>pair(h[i],x)));
    radius=pair(h[3],b.radius);
    if(b.normal){
      n=words(b.normal.map((x,i)=>pair(h[i+4],x)));
      if(Math.abs(ddSub(dot(n,n),one).hi)>1e-28)throw new RangeError('圆的法向未规范化');
    }
  }else{
    if(!v.center||!v.radiusSquared||circle&&!v.plane)throw new RangeError('缺少原始圆或球数据');
    center=affine(v.center);
    radius=ddSqrt(rational(v.radiusSquared));
    if(circle)n=unit(words(v.plane!.slice(0,3).map(rational)));
  }
  if(!validRadius(radius.hi)||!bounded(high(center)))throw new RangeError('圆或球超出范围');
  return {center,radius,n};
}
