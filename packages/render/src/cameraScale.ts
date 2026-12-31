import {cameraLimits,type DisplayVector3} from '@projective3d/contracts';
import {Matrix4,OrthographicCamera,PerspectiveCamera,Vector3} from 'three/webgpu';
import {verticalFov} from './cameraFraming.ts';

type Camera=OrthographicCamera|PerspectiveCamera;
export const limitZoom=(zoom:number)=>Math.max(cameraLimits.min,Math.min(cameraLimits.max,zoom));
// Leave space for subtracting a translated target from a rounded eye position.
export const orbitLimits={minDistance:cameraLimits.min*1.25,maxDistance:cameraLimits.max-.001,
  minZoom:cameraLimits.min,maxZoom:cameraLimits.max};

// At very wide zoom levels one pan can cover the whole coordinate range.
// Translate both ends together so the stored distance and direction survive.
export function limitPan(eye:Vector3,target:Vector3){
  const max=cameraLimits.coordinate;
  for(const axis of ['x','y','z'] as const){
    const upper=Math.max(eye[axis],target[axis]),lower=Math.min(eye[axis],target[axis]);
    const delta=upper>max?max-upper:lower< -max?-max-lower:0;
    if(delta){eye[axis]+=delta;target[axis]+=delta;}
  }
}

// Preserve the view at the orbit target. Use a fixed reference frustum so a
// projection switch cannot change the meaning of a saved orthographic zoom.
export function switchProjection(from:Camera,target:Vector3,aspect:number,halfSpan:number,homeDistance:number){
  const offset=from.position.clone().sub(target),distance=offset.length(),half=homeDistance*halfSpan;
  let next:Camera;
  if(from instanceof PerspectiveCamera){
    next=new OrthographicCamera(-half*aspect,half*aspect,half,-half,-150,150);
    next.zoom=limitZoom(homeDistance*from.zoom/distance);
  }else{
    next=new PerspectiveCamera(verticalFov(halfSpan),aspect,.05,150);
    const span=(from.top-from.bottom)/from.zoom;
    const zoom=2*halfSpan*distance/span;
    // Near a zoom limit a perspective camera needs to dolly too.
    if(zoom<cameraLimits.min||zoom>cameraLimits.max)
      offset.setLength(Math.max(orbitLimits.minDistance,Math.min(orbitLimits.maxDistance,span/(2*halfSpan))));
    next.zoom=limitZoom(2*halfSpan*offset.length()/span);
  }
  // The contact pass reads projected depth before renderer.render() can
  // install its coordinate system on the replacement camera.
  next.coordinateSystem=from.coordinateSystem;
  next.up.copy(from.up);
  next.position.copy(target).add(offset);
  next.quaternion.copy(from.quaternion);
  next.updateProjectionMatrix();
  return next;
}

// Include all corners of the focal plane plus a margin for tilted curves.
// CSS scale here describes the target plane, not the perspective near plane.
export function samplingProjection(camera:Camera,target:Vector3,width:number,height:number){
  const m=camera.projectionMatrix.elements;
  const depth=camera instanceof PerspectiveCamera?camera.position.distanceTo(target):1;
  const radius=Math.max(Math.abs(target.x),Math.abs(target.y),Math.abs(target.z))+2*depth*Math.hypot(1/m[0],1/m[5]);
  const scale=Math.max(width*Math.abs(m[0]),height*Math.abs(m[5]))/(2*depth);
  camera.updateMatrixWorld();
  const clip=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).toArray();
  return {radius,scale,center:target.toArray(),clip};
}

// A fixed near plane cuts off close orbit targets; a fixed far plane loses
// the entire drawing after dollying out. Keep depth precision near the focus.
export function fitDepth(camera:Camera,target:Vector3){
  const distance=camera.position.distanceTo(target);
  const ortho=camera instanceof OrthographicCamera;
  const m=camera.projectionMatrix.elements;
  const span=(ortho?1:distance)/Math.min(m[0],m[5]);
  const far=Math.max(150,distance*8,span*4);
  const near=ortho?-far:Math.max(1e-9,distance/256);
  if(camera.far===far&&camera.near===near)return;
  camera.near=near;camera.far=far;
  camera.updateProjectionMatrix();
}

// Reuse the viewport's overlay projection on an arbitrary planar chart.
export function sheetProjection(center:DisplayVector3,u:DisplayVector3,v:DisplayVector3,width:number,height:number,pixelsPerUnit:number){
  const x=width/(2*pixelsPerUnit),y=height/(2*pixelsPerUnit);
  const camera=new OrthographicCamera(-x,x,y,-y,-1,1);
  const right=new Vector3(...u),up=new Vector3(...v),normal=new Vector3().crossVectors(right,up);
  camera.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right,up,normal));
  camera.position.set(...center);
  camera.updateMatrixWorld();
  return camera;
}
