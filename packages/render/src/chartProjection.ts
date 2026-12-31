import {OrthographicCamera,PerspectiveCamera} from 'three/webgpu';
import {chartAxes,chartDepth,verticalFov,type ChartTarget} from './cameraFraming.ts';

// Width, height, pan and projected scale are expressed in CSS pixels.
// The caller owns the orbit gesture and converts from any SVG viewBox.
export type ChartProjection={
  yaw:number;pitch:number;pixels:number;distance?:number;extent:number;
  width:number;height:number;x:number;y:number;target?:ChartTarget;
};
type Camera=PerspectiveCamera|OrthographicCamera;

export function chartProjection(previous:Camera,p:ChartProjection):Camera{
  const {width,height,x,y,yaw,pitch,pixels,distance,extent}=p;
  const axes=chartAxes(yaw,pitch),target=p.target??{x:0,y:0,z:0};
  const half=height/(2*pixels),eye=distance??256*extent;
  let camera:Camera;
  if(distance){
    camera=previous instanceof PerspectiveCamera?previous:new PerspectiveCamera();
    camera.fov=verticalFov(half/distance);
    camera.near=chartDepth.near*distance;
    camera.far=chartDepth.far*distance;
  }else{
    camera=previous instanceof OrthographicCamera?previous:new OrthographicCamera();
    camera.top=half;camera.bottom=-half;
    camera.right=half*width/height;camera.left=-camera.right;
    camera.near=0;camera.far=2*eye;
  }
  // Pan translates the eye and orbit target together. The optional view
  // offset only changes the principal point of the output viewport.
  camera.zoom=1;
  camera.position.set(...axes.eye).multiplyScalar(eye).add(target);
  camera.up.set(...axes.up);
  camera.lookAt(target.x,target.y,target.z);
  camera.setViewOffset(width,height,-x,-y,width,height);
  camera.updateMatrixWorld();
  return camera;
}
