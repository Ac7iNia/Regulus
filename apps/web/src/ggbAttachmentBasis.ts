import type {GeometryValue,KernelPort} from '@projective3d/contracts';
import {coefficient,parsePolynomial,plus,times,univariate as q,type Rational as Q} from '@projective3d/library';
import {decimal} from './ggbSlider.ts';

const abs=(n:Q)=>n[0]<0n?q.negate(n):n;
const max=(row:Q[])=>row.reduce((a,b)=>q.compare(a,abs(b))<0n?abs(b):a,q.zero);
const subtract=(a:Q[],b:Q[])=>a.map((x,i)=>q.difference(x,b[i]));

// Dehomogenize the original decimal literals before rounding to f64. In
// particular a point just outside a concave corner must not land on it.
export function rationalPosition(hint:readonly string[]):Q[]{
  const h=hint.map(x=>coefficient(parsePolynomial(decimal(x),[])[0]?.coefficient??'0'));
  if(h.length===3)h.splice(2,0,q.zero);
  return h.slice(0,3).map(x=>q.divide(x,h[3]));
}

// This compares the import initialization only. Domain checks on the curve,
// segment and closed polygon still use the unrounded rational parameters.
export function withinResidual(desired:Q[],actual:Q[],scale=max(desired)){
  const error=max(subtract(desired,actual));
  return q.compare(times(error,[1000000000n,1n]),scale)<=0n;
}

export function rationalAttachment(carrier:GeometryValue,hint:readonly string[],kernel:KernelPort):string[]|undefined{
  const sheet=carrier.kind==='plane',count=sheet?3:2;
  if(carrier.approximate||carrier.points.length<count)return;
  const basis:Q[][]=[];
  for(const point of carrier.points.slice(0,count)){
    const result=kernel.evaluate({protocolVersion:1,op:'affine-real',point});
    if(result.status!=='exact')return;
    const row=result.value as string[];
    if(row.length!==3||!row.every(x=>x.length<=256&&/^-?\d+(?:\/[1-9]\d*)?$/.test(x)))return;
    basis.push(row.map(coefficient));
  }
  const [a,b,c]=basis,u=subtract(b,a),w=subtract(rationalPosition(hint),a);
  const v=sheet?subtract(c,a):[q.zero,q.zero,q.zero];
  const largest=(row:Q[])=>row.reduce((best,x,i)=>q.compare(abs(x),abs(row[best]))>0n?i:best,0);
  const args:Q[]=[];
  if(sheet){
    const det=(x:Q[],y:Q[],i:number,j:number)=>q.difference(times(x[i],y[j]),times(x[j],y[i]));
    const d=[det(u,v,0,1),det(u,v,1,2),det(u,v,2,0)],i=largest(d),j=(i+1)%3;
    if(!d[i][0])throw new Error('平面基底退化');
    args.push(q.divide(det(w,v,i,j),d[i]),q.divide(det(u,w,i,j),d[i]));
  }else{
    const i=largest(u);
    if(!u[i][0])throw new Error('路径基底退化');
    const t=q.divide(w[i],u[i]);
    if((carrier.extent==='segment'||carrier.extent==='ray')&&t[0]<0n||
      carrier.extent==='segment'&&q.compare(t,q.one)>0n)throw new Error('附着点超出路径范围');
    args.push(t);
  }
  const actual=u.map((x,i)=>plus(times(x,args[0]),times(v[i],args[1]??q.zero)));
  if(!withinResidual(w,actual,max([...u,...v,...w])))throw new Error('附着点初始位置与载体不符');
  if(args.some(x=>q.compare(abs(x),[100000000n,1n])>0n||q.encode(x).length>512))
    throw new Error('附着点参数超出范围');
  return args.map(q.encode);
}
