import type {CameraState,ViewOptions} from '@projective3d/contracts';
import type {WindowRect} from './workspaceLayout.ts';
import type {Viewport,ViewportInteraction} from '@projective3d/render';
import type {WorkspaceScene} from './workspaceScene';

export type CameraWindow={
  id:string;title:string;rect?:WindowRect;camera?:CameraState;projection:ViewOptions['projection'];
  closed?:boolean;hidden?:boolean;environment?:ViewOptions['environment'];
};
export function titleForCamera(others:readonly CameraWindow[],id:string){
  let n=Number(id.slice(7));
  while(others.some(c=>c.title==='摄像机 '+n))n++;
  return '摄像机 '+n;
}
export function closeCamera(cameras:readonly CameraWindow[],id:string,pose?:CameraState){
  return cameras.map(c=>c.id===id?{...c,closed:true,camera:pose??c.camera}:c);
}
export function cameraWindow(id:string,projection:ViewOptions['projection'],camera:CameraState|undefined,others:readonly CameraWindow[]):CameraWindow{
  return {id,title:titleForCamera(others,id),projection:projection??'perspective',camera,environment:{preview:'geometry'}};
}
export function newCamera(others:readonly CameraWindow[],projection:ViewOptions['projection'],camera?:CameraState):CameraWindow{
  const taken=new Set(others.map(o=>o.id));
  let n=2;
  while(taken.has('camera-'+n))n++;
  return cameraWindow('camera-'+n,projection,camera,others);
}

// Read the same persistent pose as file saving does, even when an off-box
// selection temporarily moved the main camera. Never copy the window rect.
export function cameraPose(id:string,scene:WorkspaceScene,cameras:readonly CameraWindow[],options:ViewOptions){
  const donor=cameras.find(c=>c.id===id);
  if(id!=='view'&&!donor)return;
  return {projection:(donor?donor.projection:options.projection)??'perspective',
    camera:scene.get(id)?.cameraState()??donor?.camera};
}
export function applyPose(target:Viewport|undefined,pose:ReturnType<typeof cameraPose>,options:ViewOptions){
  if(!target||!pose?.camera)return false;
  // Orthographic zoom uses a different frustum. Restore only after switching.
  target.setOptions(cameraOptions(options,pose.projection));
  target.restoreCamera(pose.camera);
  return true;
}

// Layer switches are shared, projection and lighting belong to each camera.
export function cameraOptions(main:ViewOptions,projection:ViewOptions['projection'],environment=main.environment){
  const {environment:_,...shared}=main;
  return {...shared,projection,...environment&&{environment}};
}
export function cameraInteraction(shared:ViewportInteraction,orientation:ViewportInteraction['orientation'],
  cameraChanged?:ViewportInteraction['cameraChanged']):ViewportInteraction{
  return {...shared,orientation,cameraChanged};
}
