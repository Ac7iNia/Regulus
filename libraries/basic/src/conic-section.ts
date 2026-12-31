import type {DisplayVector3 as V,ExactComplexInput,GeometryValue,KernelPort} from '@projective3d/contracts';
import {compute,geometryRequest,output} from '@projective3d/library';
import {pointPreview} from './numeric-construction.ts';
import {quadraticRoot} from './numeric-section.ts';
import {add,cross,direction,dot,error,normal,norm,NumericCheck,sub,uncertain,unit} from './numeric-vector.ts';
import {sectionOrientation} from './numeric-branch.ts';

const tol=1024*Number.EPSILON;
function sectionForm(value:GeometryValue,kernel:KernelPort){
  if(value.conic&&value.conic.rank<3)throw new Error('退化圆锥曲线的数值交点无法稳定区分分支');
  const chart=value.previewConic;
  if(chart){
    const {origin,x,y,scale,a,c,e,f}=chart;
    return {origin,n:cross(x,y),scale,coefficients:(p:V,d:V)=>{
      const delta=sub(p,origin),u=dot(delta,x)/scale,v=dot(delta,y)/scale,r=dot(d,x)/scale,s=dot(d,y)/scale;
      return {aa:[a*r*r,c*s*s],b:2*(a*u*r+(c*v+e)*s),cc:[a*u*u,c*v*v,2*e*v,f]};
    }};
  }
  // An approximate cutting line or plane can also meet an exact carrier,
  // including implicit plane sections expressed in a tetrahedral frame.
  const carrier=geometryRequest('PolarLine',[value]);
  const real=(x:ExactComplexInput)=>{
    if(typeof x!=='string'&&x[1]!=='0')return uncertain();
    const source=typeof x==='string'?x:x[0];
    const r=compute(kernel,{protocolVersion:1,op:'real',source}) as {approximation:number|null};
    return r.approximation??uncertain();
  };
  const [a,b,c,h]=carrier.planes![0].map(real),v:V=[a,b,c],n=unit(v);
  const origin=add([0,0,0],n,-h/norm(v)),q=carrier.coefficients!.map(real);
  const quadratic=([x,y,z]:V)=>[q[0]*x*x,q[1]*y*y,q[2]*z*z,q[4]*x*y,q[5]*x*z,q[7]*y*z];
  return {origin,n,scale:1,coefficients:(p:V,d:V)=>{
    const [x,y,z]=p;
    const gradient:V=[2*q[0]*x+q[4]*y+q[5]*z+q[6],2*q[1]*y+q[4]*x+q[7]*z+q[8],2*q[2]*z+q[5]*x+q[7]*y+q[9]];
    return {aa:quadratic(d),b:dot(gradient,d),cc:[...quadratic(p),q[3],q[6]*x,q[8]*y,q[9]*z]};
  }};
}

export function numericConicSection(inputs:readonly GeometryValue[],branch:number,kernel:KernelPort){
  const plane=inputs[1].kind==='plane',other=plane?inputs[1]:inputs[0];
  const r=output(kernel,other);
  if(r.status!=='valid'||!r.display?.length)return uncertain();
  const {origin,n,scale,coefficients}=sectionForm(plane?inputs[0]:inputs[1],kernel);
  let p=r.display[0],d:V,t:number|undefined;
  if(plane){
    const m=normal(r.display),line=cross(n,m);
    d=unit(line,tol);
    if(sectionOrientation(line,new NumericCheck(inputs).resolution,Number.EPSILON,inputs[0].previewConic,n,r.display)<0)
      d=add([0,0,0],d,-1);
    const v=cross(d,n);
    p=add(origin,v,dot(m,sub(p,origin))/dot(m,v));
  }else{
    d=direction(r.display);
    const slope=dot(d,n),gap=dot(sub(p,origin),n);
    if(Math.abs(slope)>tol){
      if(branch!==1)return uncertain();
      t=-gap/slope;
    }else if(Math.abs(gap)>error(p,origin)+tol*scale)return uncertain();
  }
  // Distinguish a transverse line (one plane piercing to test) from an
  // in-plane quadratic. Neither case uses projected or sampled crossings.
  const sum=(xs:number[])=>xs.reduce((s,x)=>s+x,0),size=(xs:number[])=>sum(xs.map(Math.abs));
  const {aa,b,cc}=coefficients(p,d),a=sum(aa);
  t??=quadraticRoot(a,b,sum(cc),branch,size(aa));
  if(other.extent==='segment'&&(t<0||t>norm(sub(r.display[1],p)))||other.extent==='ray'&&t<0)
    throw new Error('交点在线段或射线的范围外');
  const point=add(p,d,t),residual=coefficients(point,d).cc;
  if(Math.abs(sum(residual))>tol*(size(residual)+size(aa)*t*t+Math.abs(b*t)+size(cc))||
    Math.abs(dot(n,sub(point,origin)))>error(p,origin,point)+tol*scale)return uncertain();
  return pointPreview(point);
}
