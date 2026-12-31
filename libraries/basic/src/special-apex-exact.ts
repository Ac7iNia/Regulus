import type {ConstructionResult,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {coefficient,fraction,output,type Rational} from '@projective3d/library';
import type {SpecialKind} from './special-apex.ts';

// Read the stored decimal directly, including scientific notation after a drag.
// Bound the digits and exponent before allocating powers of ten.
export function apexParameter(text:string):Rational|undefined{
  if(text.length>96)return;
  const m=/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d{1,3}))?$/.exec(text);
  if(!m)return;
  const decimals=m[3]??m[4]??'';
  const exponent=BigInt(m[5]??'0')-BigInt(decimals.length);
  if(exponent>128n||exponent< -128n)return;
  const p=BigInt(m[1]+(m[2]??'0')+decimals);
  return exponent>=0n?fraction(p*10n**exponent):fraction(p,10n**(-exponent));
}

// The kernel verifies reality projectively (including common complex factors)
// and divides by w exactly. Reject non-rational affine entries before BigInt.
function integerBase(inputs:readonly GeometryValue[],kernel:KernelPort){
  if(inputs.length!==3)return;
  const rows:Rational[][]=[];
  let scale=1n;
  const limit=1n<<256n;
  for(const value of inputs){
    const point=value.coordinates;
    if(value.kind!=='point'||value.approximate||value.precision&&value.precision.tier!=='exact'||
      !point||point.flat().some(z=>z.length>256))return;
    const r=kernel.evaluate({protocolVersion:1,op:'affine-real',point});
    if(r.status!=='exact')return;
    const xyz=r.value as string[];
    if(xyz.some(s=>s.length>160||!/^-?\d+(?:\/[1-9]\d*)?$/.test(s)))return;
    const row=xyz.map(coefficient);
    for(const [,d] of row){
      scale*=fraction(scale,d)[1]; // lcm(scale,d)
      if(scale>=limit)return;
    }
    rows.push(row);
  }
  const points=rows.map(row=>row.map(([num,den])=>num*(scale/den)));
  // The highest degree in the grid coordinates is six (the radicand).
  if(points.some(p=>p.some(x=>x<=-limit||x>=limit)))return;
  return {points,scale};
}

const dot=(a:bigint[],b:bigint[])=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

export function exactApex(kind:SpecialKind,inputs:readonly GeometryValue[],parameter:string,kernel:KernelPort):ConstructionResult|undefined{
  if(kind!=='orthocentric'&&kind!=='trirectangular'&&kind!=='equifacial')return;
  const t=apexParameter(parameter);
  if(!t)return;
  const [num,den]=t,abs=num<0n?-num:num;
  if(!abs||(kind==='orthocentric'?abs>=den:abs!==den))return;
  const base=integerBase(inputs,kernel);
  if(!base)return;
  const {points:[A,B,C],scale}=base;
  const u=B.map((b,i)=>b-A[i]),v=C.map((c,i)=>c-A[i]);
  const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  const g=dot(n,n),x=dot(u,v),y=dot(u,u)-x,z=dot(v,v)-x;
  if(!g||kind!=='orthocentric'&&(x<=0n||y<=0n||z<=0n))return;
  // g(H-A)=x(zu+yv). The trirectangular height squared is xyz/g.
  // Equifacial: reflect H in O and double the height. Orthocentric:
  // use t/(1-|t|) times the longest side, comparing squared lengths in Z.
  const longest=[x+y,x+z,y+z].reduce((a,b)=>a>b?a:b);
  const root=kind==='orthocentric'?g*longest:x*y*z;
  const weight=kind==='orthocentric'?den-abs:den;
  const multiplier=kind==='equifacial'?2n*num:num;
  function entry(i:number){
    const h=x*(z*u[i]+y*v[i]);
    const foot=g*A[i]+(kind==='equifacial'?g*(u[i]+v[i])-2n*h:h);
    const radical=n[i]*multiplier;
    return String(foot*weight)+(radical?'+('+radical+')*sqrt('+root+')':'');
  }
  const point:HomogeneousInput=[entry(0),entry(1),entry(2),String(scale*g*weight)];
  const result=kernel.evaluate({protocolVersion:1,op:'point',point});
  if(result.status!=='exact')return;
  const {coordinates}=result.value as {coordinates:HomogeneousInput};
  const projected=output(kernel,{kind:'point',coordinates,points:[coordinates]});
  if(projected.status==='valid'&&projected.display?.length)return projected;
}
