import type {DisplayVector3 as Vec,GeometryValue} from '@projective3d/contracts';
import {cross,direction,dot,norm,normal,scaleOf,sub,unit,uncertain,type NumericCheck} from './numeric-vector.ts';

type Basis=readonly Vec[];
type Ball=NonNullable<GeometryValue['previewBall']>;
export type NumericSource={basis:Basis;ball?:Ball;quadric?:readonly number[]};

// A direction is compared on the unit sphere. Positions use world units,
// except that a point on a small circle must also resolve its own radius.
export function checkMeeting(check:NumericCheck,p:Vec,source:NumericSource[],inputs:readonly GeometryValue[],u?:Vec){
  let angle=1;
  const normals:Vec[]=[],lines:Vec[]=[],gains:number[]=[];
  const scale=scaleOf(p);
  for(const [i,{basis,ball,quadric:q}] of source.entries()){
    const delta=sub(p,ball?.center??basis[0]??p);
    if(ball){
      check.measure(norm(delta)/ball.radius-1);
      gains.push(Math.max(1,norm(ball.center),ball.radius)/Math.min(scale,ball.radius));
      if(ball.normal){
        const n=unit(ball.normal);
        check.measure(dot(n,delta)/ball.radius);
        normals.push(n);
      }
      normals.push(unit(delta));
    }else if(q){
      const [x,y,z]=p,terms=[x*x,y*y,z*z,1,x*y,x*z,x,y*z,y,z];
      const gradient:Vec=[2*q[0]*x+q[4]*y+q[5]*z+q[6],
        2*q[1]*y+q[4]*x+q[7]*z+q[8],2*q[2]*z+q[5]*x+q[7]*y+q[9]];
      const row=Math.hypot(...terms)*Math.hypot(...q);
      check.measure(terms.reduce((s,t,j)=>s+t*q[j],0)/row);
      gains.push(row/(scale*norm(gradient)));
      normals.push(unit(gradient));
    }else if(inputs[i].kind==='plane'){
      gains.push((scaleOf(basis[0])+norm(delta))/scale);
      const n=normal(basis);
      check.measure(dot(delta,n)/scale);
      if(u)check.measure(dot(u,n));
      normals.push(n);
    }else{
      gains.push((scaleOf(basis[0])+norm(delta))/scale);
      const d=direction(basis);
      check.measure(norm(cross(delta,d))/scale);
      lines.push(d);
    }
  }
  if(lines.length===2)angle=norm(cross(lines[0],lines[1]));
  else if(lines.length===1){
    // For a transverse line through a circle, the plane may isolate
    // the point even when the line is tangent to the supporting sphere.
    angle=Math.max(...normals.map(n=>Math.abs(dot(n,lines[0]))));
  }else if(normals.length===3)angle=Math.abs(dot(cross(normals[0],normals[1]),normals[2]));
  else angle=norm(cross(normals[0],normals[1]));
  if(!(angle>0))return uncertain();
  // The gradients and lever arms are multiplied by the reciprocal
  // crossing angle, even when the computed residual happens to be zero.
  for(const [i,gain] of gains.entries())check.amplify(Math.max(1,gain)/angle,i);
}

// The distance to a sphere is constant around the reported circle iff
// the two centers differ along its normal. Check that fact and Pythagoras
// on each side. No polygonal circle samples enter this calculation.
export function checkSection(check:NumericCheck,circle:Ball,source:NumericSource[]){
  const {center,radius:r}=circle,n=unit(circle.normal!);
  const distance=source[1].ball?norm(sub(source[0].ball!.center,source[1].ball.center)):undefined;
  const maxRadius=Math.max(...source.map(s=>s.ball?.radius??0));
  for(const [i,{ball,basis}] of source.entries()){
    if(ball){
      const delta=sub(center,ball.center),h=dot(delta,n);
      check.measure(norm(cross(delta,n))/ball.radius,Math.hypot(h,r)/ball.radius-1);
    }else{
      const m=normal(basis);
      check.measure(norm(cross(n,m)),dot(sub(center,basis[0]),m)/r);
    }
    // d(sqrt(R^2-h^2))/dh = -h/r. Also resolve both the
    // center separation of two spheres and the relative output radius.
    const size=ball?Math.max(1,norm(ball.center),ball.radius):
      scaleOf(basis[0])+norm(sub(center,basis[0]));
    check.amplify(size*Math.max(1,maxRadius/r)/Math.min(r,scaleOf(center))*
      (distance===undefined?1:Math.max(1,maxRadius/distance)),i);
  }
}
