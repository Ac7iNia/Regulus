import {Matrix4,OrthographicCamera,PerspectiveCamera,Vector3} from 'three/webgpu';
import {clipSegment,type DisplaySegment} from '@projective3d/contracts';

type Camera=PerspectiveCamera|OrthographicCamera;
export const pointRadius=5.8,strokeRadius=1.35;
export function unitsPerPixel(camera:Camera,height:number,depth:number){
  return 2*(camera instanceof PerspectiveCamera?depth:1)/(height*camera.projectionMatrix.elements[5]);
}
const center=new Vector3(),right=new Vector3(),up=new Vector3(),normal=new Vector3();
export function screenPoint(target:Matrix4,camera:Camera,height:number,position:Vector3,radius:number){
  const depth=-center.copy(position).applyMatrix4(camera.matrixWorldInverse).z;
  const scale=unitsPerPixel(camera,height,depth)*radius;
  right.setFromMatrixColumn(camera.matrixWorld,0).multiplyScalar(scale);
  up.setFromMatrixColumn(camera.matrixWorld,1).multiplyScalar(scale);
  normal.setFromMatrixColumn(camera.matrixWorld,2);
  return target.makeBasis(right,up,normal).setPosition(position);
}

// The third coordinate of a corner is x*y. The cross term varies the
// half-width linearly with depth, so both ends project to exactly the same width.
export const corners=[-1,-1,1, 1,-1,-1, 1,1,1, -1,1,-1];
const a=new Vector3(),b=new Vector3(),direction=new Vector3(),delta=new Vector3();
export function screenLine(target:Matrix4,camera:Camera,height:number,edge:DisplaySegment){
  a.set(...edge.endpoints[0]).applyMatrix4(camera.matrixWorldInverse);
  b.set(...edge.endpoints[1]).applyMatrix4(camera.matrixWorldInverse);
  direction.copy(b).sub(a);
  const length=direction.length();direction.normalize();
  const nearest=-a.dot(direction);
  let start=edge.extent==='line'?nearest-camera.far*2:0;
  let end=edge.extent==='segment'||!edge.extent?length:nearest+camera.far*2;
  if(direction.z!==0){
    const near=(-camera.near-a.z)/direction.z,far=(-camera.far-a.z)/direction.z;
    start=Math.max(start,Math.min(near,far));end=Math.min(end,Math.max(near,far));
  }else if(a.z>-camera.near||a.z< -camera.far)end=start;
  if(end<=start||!length)return target.makeScale(0,0,0);
  b.copy(a).addScaledVector(direction,end);a.addScaledVector(direction,start);
  if(edge.clip?.length){
    const clipped=clipSegment(a.applyMatrix4(camera.matrixWorld).toArray(),b.applyMatrix4(camera.matrixWorld).toArray(),edge.clip);
    if(!clipped)return target.makeScale(0,0,0);
    a.set(...clipped[0]).applyMatrix4(camera.matrixWorldInverse);
    b.set(...clipped[1]).applyMatrix4(camera.matrixWorldInverse);
  }
  const perspective=camera instanceof PerspectiveCamera;
  const u=perspective?-a.z:1,v=perspective?-b.z:1;
  const dx=b.x*u-a.x*v,dy=b.y*u-a.y*v;
  normal.set(-dy,dx,0).normalize();
  const radius=strokeRadius*(edge.size??1);
  const ra=unitsPerPixel(camera,height,-a.z)*radius,rb=unitsPerPixel(camera,height,-b.z)*radius;
  right.copy(normal).multiplyScalar((ra+rb)/2);
  delta.copy(normal).multiplyScalar((rb-ra)/2);
  up.copy(b).sub(a).multiplyScalar(.5);center.copy(a).add(up);
  return target.makeBasis(right,up,delta).setPosition(center).premultiply(camera.matrixWorld);
}

// Face the viewer, but keep the tip at the exact projected endpoint. A
// foreshortened arrow must not extend backward beyond its tail.
export function screenArrow(target:Matrix4,camera:Camera,height:number,edge:DisplaySegment){
  a.set(...edge.endpoints[0]).applyMatrix4(camera.matrixWorldInverse);
  b.set(...edge.endpoints[1]).applyMatrix4(camera.matrixWorldInverse);
  if(-b.z<camera.near||-b.z>camera.far)return target.makeScale(0,0,0);
  const perspective=camera instanceof PerspectiveCamera;
  const u=perspective?-a.z:1,v=perspective?-b.z:1;
  direction.set(b.x*u-a.x*v,b.y*u-a.y*v,0);
  const length=direction.length();
  if(!length)return target.makeScale(0,0,0);
  const size=Math.min(15*Math.sqrt(edge.size??1)*unitsPerPixel(camera,height,-b.z),u>0 ? .8*length/u : Infinity);
  direction.multiplyScalar(size/length);
  normal.set(-direction.y,direction.x,0);
  return target.makeBasis(direction,normal,up.set(0,0,1)).setPosition(b).premultiply(camera.matrixWorld);
}
