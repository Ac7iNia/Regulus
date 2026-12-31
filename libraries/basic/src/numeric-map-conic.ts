import type {ConstructionDefinition,DisplayVector3 as Vec,GeometryValue,KernelPort} from '@projective3d/contracts';
import {exactConicForm,numericConicResult,surfaceResolution} from '@projective3d/library';
import {apply,normalize,product,quadraticForm,transpose} from './numeric-projective.ts';
import {matrixNorm} from './numeric-polarity.ts';
import {normalizedMatrix,pullback,realEntries,type Matrix} from './numeric-map-matrix.ts';
import {realBall} from './numeric-sphere-family.ts';
import {add,bounded,cross,dot,norm,NumericCheck,uncertain,unit} from './numeric-vector.ts';

const times=(p:Vec,t:number):Vec=>[p[0]*t,p[1]*t,p[2]*t];
const lift=(origin:Vec,x:Vec,y:Vec)=>transpose([[...x,0],[...y,0],[...origin,1]]);

function carrier(v:GeometryValue,kernel:KernelPort){
  if(v.kind==='circle'){
    const {center:o,radius:r,normal}=realBall(v,kernel);
    if(!normal)return uncertain();
    const n=unit(normal);
    return {plane:[...n,-dot(n,o)],form:quadraticForm([1,1,1,dot(o,o)-r*r,0,0,-2*o[0],0,-2*o[1],-2*o[2]])};
  }
  if(v.conic?.rank!==3)throw new Error('数值射影求像需要非退化圆锥曲线的解析表示');
  if(v.previewConic){
    const {origin:o,x,y,scale,a,c,e,f}=v.previewConic,n=unit(cross(x,y));
    const axis=(t:Vec)=>[...t,-dot(t,o)].map(s=>s/scale);
    const local=[axis(x),axis(y),[0,0,0,1]];
    return {plane:[...n,-dot(n,o)],form:pullback([[a,0,0],[0,c,e],[0,e,f]],local)};
  }
  if(v.approximate)return uncertain();
  const {plane,coefficients}=exactConicForm(v);
  const [p,q]=realEntries([plane,coefficients],kernel);
  return {plane:p,form:quadraticForm(q)};
}

// Restrict the pulled-back quadric to an orthonormal frame of the image
// plane. Only a resolved finite center is admitted. No sampled points,
// inferred parabolic limits or degenerate rank decisions enter the chart.
export function conicImage(d:ConstructionDefinition,v:GeometryValue,inverse:Matrix,kernel:KernelPort,check:NumericCheck){
  const source=carrier(v,kernel),plane=normalize(source.plane);
  const q=normalizedMatrix(source.form),world=pullback(q,inverse);
  const h=apply(transpose(inverse),plane),normal:Vec=[h[0],h[1],h[2]];
  const weight=norm(normal),gain=matrixNorm(inverse);
  const n=unit(normal,gain*check.resolution),o=times(n,-h[3]/weight);
  const u=unit(cross(n,Math.abs(n[0])<.8?[1,0,0]:[0,1,0])),w=cross(n,u);
  const [[a,b,r],[,c,s],[,,f]]=pullback(world,lift(o,u,w));
  const angle=.5*Math.atan2(2*b,a-c),co=Math.cos(angle),si=Math.sin(angle);
  const x=add(times(u,co),w,si),y=add(times(w,co),u,-si);
  const l=co*co*a+2*co*si*b+si*si*c,m=si*si*a-2*co*si*b+co*co*c;
  const dx=co*r+si*s,dy=co*s-si*r;
  const bound=matrixNorm(q)*gain**2;
  if(!(Math.min(Math.abs(l),Math.abs(m))>bound*check.resolution))return uncertain();
  const i=-dx/l,j=-dy/m,origin=add(add(o,x,i),y,j),constant=f+i*dx+j*dy;
  if(!bounded(origin)||!(constant*l<0||constant*m<0))return uncertain();
  const scale=Math.max(Math.abs(l),Math.abs(m),Math.abs(constant));
  const sensitivity=bound*Math.max(1,norm(origin)**2)/Math.min(Math.abs(l),Math.abs(m),Math.abs(constant));
  check.amplify(Math.max(gain/weight,sensitivity));
  const chart={origin,x,y,scale:1,a:l/scale,c:m/scale,e:0,f:constant/scale};
  // Reconstruct the restricted form directly against the original source
  // and check all three basis vectors of the homogeneous image plane.
  const back=transpose(lift(origin,x,y)).map(p=>apply(inverse,p));
  back.forEach(p=>check.measure(product(plane,p)/Math.hypot(...p)));
  const restriction=pullback(q,transpose(back));
  restriction.forEach((row,i)=>row.forEach((t,j)=>check.measure((t-(i===j?[l,m,constant][i]:0))/scale)));
  check.measure(dot(x,y),norm(x)-1,norm(y)-1);
  return check.finish(numericConicResult(chart,3,undefined,surfaceResolution(d,192),d.appearance?.bounds??10));
}
