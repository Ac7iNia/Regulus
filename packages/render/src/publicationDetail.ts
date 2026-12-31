import {Frustum,Matrix4,PerspectiveCamera,Vector3,type OrthographicCamera} from 'three/webgpu';
import type {DisplayCircle,DisplayMap} from '@projective3d/contracts';

type Camera=PerspectiveCamera|OrthographicCamera;
const tau=2*Math.PI;

// Use multiples of four so a projected disk keeps its full diameter.
export function diskSteps(radius:number,scale:number){
  return 4*Math.min(1024,Math.max(12,Math.ceil(Math.PI/Math.acos(1-Math.min(1,.08/(radius*scale)))/4)));
}

// A circular arc shorter than a quadrant is a positive-weight rational
// quadratic. Its tangent intersection is the middle control point. If
// all three weights remain positive after projection, the distance of
// this control point to the projected segment bounds the complete arc.
export function publicationCircle(circle:DisplayCircle,camera:Camera,width:number,height:number,scale:number,limit:number,padding=0):DisplayMap{
  const {center,normal,radius,...style}=circle;
  const c=new Vector3(...center),n=new Vector3(...normal).normalize();
  const u=new Vector3(0,0,1);
  if(Math.abs(n.z)>.9)u.set(1,0,0);
  u.cross(n).normalize();
  const v=new Vector3().crossVectors(n,u);
  // Use the very same projected vertex at the full-period seam. A distinct
  // sin(2*pi) would look like two nearly touching endpoints to the fitter.
  const at=(t:number,k=radius)=>c.clone().addScaledVector(u,k*Math.cos(t)).addScaledVector(v,t===tau?0:k*Math.sin(t));
  const matrix=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const expanded=padding?new Matrix4().makeScale(width/(width+2*padding),height/(height+2*padding),1).multiply(matrix):matrix;
  const frustum=new Frustum().setFromProjectionMatrix(expanded,camera.coordinateSystem);
  const bound=Math.min(limit,circle.bounds??Infinity);
  const cuts=[0,tau/4,tau/2,3*tau/4,tau];
  const tests:((t:number)=>number)[]=[];
  // Every box, frustum or spherical boundary on the circle is a linear
  // trigonometric equation. Split before projecting any near-plane pole.
  function boundary(a:number,b:number,d:number){
    tests.push(t=>a*Math.cos(t)+b*Math.sin(t)+d);
    const r=Math.hypot(a,b);
    if(!r||Math.abs(d)>r)return;
    const phase=Math.atan2(b,a),delta=Math.acos(-d/r);
    cuts.push((phase+delta+tau)%tau,(phase-delta+tau)%tau);
  }
  for(const plane of frustum.planes)
    boundary(radius*u.dot(plane.normal),radius*v.dot(plane.normal),plane.distanceToPoint(c));
  function box(p:Vector3,r:number){
    for(let k=0;k<3;k++)for(const sign of [-1,1])
      boundary(sign*radius*u.getComponent(k),sign*radius*v.getComponent(k),r+sign*p.getComponent(k));
  }
  if(Number.isFinite(bound))box(c,bound);
  for(const clip of circle.clip??[]){
    if(clip.shape==='plane'){
      const n=new Vector3(...clip.normal);
      boundary(radius*u.dot(n),radius*v.dot(n),c.dot(n)-clip.offset);
      continue;
    }
    const offset=c.clone().sub(new Vector3(...clip.center));
    const s=clip.outside?-1:1;
    if(clip.shape==='sphere')boundary(-2*s*radius*u.dot(offset),-2*s*radius*v.dot(offset),
      s*(clip.radius**2-offset.lengthSq()-radius**2));
    else box(offset,clip.radius);
  }
  const vertices:number[]=[],indices:number[]=[];
  const project=(p:Vector3)=>{
    const q=p.clone().applyMatrix4(matrix);
    return new Vector3(q.x*width/2,q.y*height/2,0);
  };
  function arc(a:number,b:number,p:Vector3,q:Vector3,depth:number){
    if(depth>30||indices.length>=131072)throw new Error('圆弧超出出版细分预算');
    const mid=(a+b)/2,control=at(mid,radius/Math.cos((b-a)/2));
    if(!(camera instanceof PerspectiveCamera)||control.clone().applyMatrix4(camera.matrixWorldInverse).z<0){
      const x=project(p),dir=project(q).sub(x),offset=project(control).sub(x);
      const t=Math.min(1,Math.max(0,offset.dot(dir)/(dir.lengthSq()||1)));
      if(offset.addScaledVector(dir,-t).length()*scale<=.08){
        const j=vertices.length/3;
        vertices.push(p.x,p.y,p.z,q.x,q.y,q.z);
        indices.push(j,j+1);
        return;
      }
    }
    const m=at(mid);
    arc(a,mid,p,m,depth+1);arc(mid,b,m,q,depth+1);
  }
  cuts.sort((a,b)=>a-b);
  for(let i=1;i<cuts.length;i++){
    const a=cuts[i-1],b=cuts[i];
    if(b>a&&tests.every(test=>test((a+b)/2)>=0))arc(a,b,at(a),at(b),0);
  }
  return {...style,kind:'curve',vertices,indices,normals:[]};
}

// The sampler has already separated poles and base factors. Differentiate
// its homogeneous chart first, then the perspective divide in clip space.
export function curveTangent(map:DisplayMap,index:number,circle:DisplayCircle|undefined,
  matrix:Matrix4,width:number,height:number):[number,number]|null{
  const p=new Vector3().fromArray(map.vertices,3*index);
  let speed:Vector3;
  if(circle){
    speed=new Vector3(...circle.normal).cross(p.clone().sub(new Vector3(...circle.center)));
  }else if(map.curveParameters){
    const {power,t}=map.curveParameters,u=t[index];
    const value=[0,0,0,0],derivative=[0,0,0,0];
    for(let i=power.length-4;i>=0;i-=4)for(let j=0;j<4;j++){
      derivative[j]=u*derivative[j]+value[j];
      value[j]=u*value[j]+power[i+j];
    }
    if(!value[3]||!Number.isFinite(value[3]))return null;
    speed=new Vector3().fromArray(derivative).addScaledVector(p,-derivative[3]).divideScalar(value[3]);
  }else return null;
  const m=matrix.elements;
  const component=(r:number,v:Vector3)=>m[r]*v.x+m[4+r]*v.y+m[8+r]*v.z;
  const w=component(3,p)+m[15],dw=component(3,speed);
  const x=width*(component(0,speed)*w-(component(0,p)+m[12])*dw);
  const y=-height*(component(1,speed)*w-(component(1,p)+m[13])*dw);
  const length=Math.hypot(x,y);
  return w>0&&length>0&&Number.isFinite(length)?[x/length,y/length]:null;
}
