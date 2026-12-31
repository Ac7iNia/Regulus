import type {ConstructionDefinition,ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort} from '@projective3d/contracts';
import {output} from '@projective3d/library';
import {pointPreview} from './numeric-construction.ts';
import {equalRadii} from './numeric-map-horizon.ts';
import {finiteBasis,projectiveValue,wedge} from './numeric-projective.ts';
import {NumericCheck,add,cross,direction,dot,norm,scaleOf,shapeCondition,sub,trusted,uncertain,unit,validRadius} from './numeric-vector.ts';

type Ball=NonNullable<GeometryValue['previewBall']>;
export const sphereFamily=new Set(['SpherePower','RadicalPlane','RadicalAxis','RadicalCenter','HomothetyCenter',
  'SphereCircles','CommonPerpendicular','CommonPerpendicularFoot']);

export function realBall(v:GeometryValue,kernel:KernelPort):Ball{
  const r=output(kernel,v);
  if(r.status!=='valid')return uncertain();
  const ball=r.sphere??r.circle;
  if(!ball||!validRadius(ball.radius))return uncertain();
  return ball;
}
function branch(d:ConstructionDefinition){
  const b=d.parameters.scalars?.[0];
  if(b!=='1'&&b!=='2')return uncertain();
  return b;
}
function perpendicular(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort,check:NumericCheck){
  const [a,b]=inputs.map(v=>finiteBasis(v,kernel)),p=a[0],q=b[0],u=direction(a),v=direction(b);
  const delta=sub(q,p),n=cross(u,v),sin=norm(n),s=scaleOf(...a,...b);
  if(!(sin>check.resolution&&Math.abs(dot(n,delta))>sin*s*check.resolution))return uncertain();
  const x=add(p,u,dot(cross(delta,v),n)/(sin*sin)),y=add(q,v,dot(cross(delta,u),n)/(sin*sin));
  const w=sub(y,x),distance=norm(w),r=scaleOf(x,y);
  check.amplify(2*Math.max(1,shapeCondition(a),shapeCondition(b))*Math.max(s,r)/(sin*Math.min(r,distance)));
  check.measure(dot(w,u)/distance,dot(w,v)/distance,norm(cross(sub(x,p),u))/r,norm(cross(sub(y,q),v))/r);
  if(d.kind==='point')return check.finish(pointPreview(branch(d)==='1'?x:y));
  return check.finish(output(kernel,{kind:'line',points:[],extent:'line',approximate:true,previewBasis:[x,y]}));
}

function circumsphere([a,b]:Ball[],kernel:KernelPort,check:NumericCheck){
  if(!a.normal||!b.normal)return uncertain();
  // Write the center as a + t*u. Stack its distance to the second axis
  // and the difference of squared radii. This also handles parallel planes.
  const u=unit(a.normal),v=unit(b.normal),d=sub(b.center,a.center);
  const l=Math.max(a.radius,b.radius,norm(d)),x=cross(u,v),y=cross(d,v);
  const alpha=dot(u,d)/l,beta=(dot(d,d)+(b.radius-a.radius)*(b.radius+a.radius))/(2*l);
  const den=dot(x,x)+alpha*alpha;
  if(!(den>check.resolution**2))return uncertain();
  const t=(dot(x,y)+alpha*beta)/den,center=add(a.center,u,t),radius=Math.hypot(a.radius,t);
  if(!validRadius(radius))return uncertain();
  check.amplify(4*Math.max(l,scaleOf(a.center,b.center,center))/(Math.sqrt(den)*Math.min(scaleOf(center),radius)));
  for(const c of [a,b]){
    const offset=sub(center,c.center);
    check.measure(norm(cross(offset,unit(c.normal!)))/radius,Math.hypot(c.radius,norm(offset))/radius-1);
  }
  for(const z of center)check.measure(((z+radius)-z)/radius-1,((z-radius)-z)/radius+1);
  return check.finish(output(kernel,{kind:'sphere',points:[],approximate:true,previewBall:{center,radius}}));
}

const power=(p:Vec,b:Ball)=>{const d=sub(p,b.center);return dot(d,d)-b.radius**2;};
function radical(balls:Ball[],kernel:KernelPort,check:NumericCheck){
  // Eliminate the common quadratic term in coordinates relative to a.
  // Build an orthonormal basis incrementally, checking each new pivot.
  const [a,...others]=balls,s=Math.max(...balls.map(b=>Math.max(b.radius,scaleOf(b.center))));
  const rows=others.map(b=>{
    const d=sub(b.center,a.center),l=norm(d);
    if(!(l>s*check.resolution))return uncertain();
    return {n:unit(d),t:(l*l+(a.radius-b.radius)*(a.radius+b.radius))/(2*l),l};
  });
  let p=add(a.center,rows[0].n,rows[0].t),gain=4*s/Math.min(...rows.map(r=>r.l));
  let axis:Vec|undefined;
  const u=rows[0].n;
  if(rows.length>1){
    const {n:v,t}=rows[1],r=cross(u,v),sin=norm(r);
    if(!(sin>check.resolution))return uncertain();
    axis=unit(r);
    p=add(p,cross(axis,u),(t-dot(v,sub(p,a.center)))/sin);
    gain/=sin;
    if(rows.length===3){
      const {n:w,t}=rows[2],z=dot(w,axis);
      if(!(Math.abs(z)>check.resolution))return uncertain();
      p=add(p,axis,(t-dot(w,sub(p,a.center)))/z);
      gain/=Math.abs(z);
    }
  }
  check.amplify(gain*Math.max(1,s/scaleOf(p)));
  const value=rows.length===1?projectiveValue('plane',[...u,-dot(u,p)],check,gain):
    rows.length===2?projectiveValue('line',wedge([...p,1],[...axis!,0]),check,gain):
    projectiveValue('point',[...p,1],check,gain);
  for(const q of value.previewBasis??[p]){
    for(const b of others)check.measure((power(q,b)-power(q,a))/Math.max(s,scaleOf(q))**2);
  }
  return check.finish(output(kernel,value));
}

export function numericalSphereFamily(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  if(!inputs.every(trusted))return uncertain();
  const check=new NumericCheck(inputs),name=d.tool.name;
  if(name.startsWith('CommonPerpendicular'))return perpendicular(d,inputs,kernel,check);
  if(name==='SpherePower'){
    const p=finiteBasis(inputs[0],kernel)[0],b=realBall(inputs[1],kernel);
    const approximation=power(p,b),l=norm(sub(p,b.center)),s=Math.max(1,Math.abs(approximation));
    check.amplify(2*(l*scaleOf(p,b.center)+b.radius**2)/s);
    check.measure((approximation-(l-b.radius)*(l+b.radius))/s);
    return check.finish({status:'valid',display:[],value:{kind:'scalar',points:[],approximate:true,scalar:{approximation,dimension:2}}});
  }
  const balls=inputs.map(v=>realBall(v,kernel));
  if(name==='SphereCircles')return circumsphere(balls,kernel,check);
  if(name==='HomothetyCenter'){
    const [a,b]=balls,t=branch(d)==='1'?-1:1;
    const u=a.radius,v=t*b.radius,delta=u+v;
    const h=[...add(add([0,0,0],a.center,v),b.center,u),delta];
    const gain=2*(u+Math.abs(v))*scaleOf(a.center,b.center);
    const value=projectiveValue('point',h,check,gain,undefined,delta===0&&equalRadii(inputs[0],inputs[1],kernel));
    const p=value.previewHomogeneous!;
    check.measure(...h.map((x,i)=>(x*p[3]-p[i]*delta)/gain));
    return check.finish(output(kernel,value));
  }
  return radical(balls,kernel,check);
}
