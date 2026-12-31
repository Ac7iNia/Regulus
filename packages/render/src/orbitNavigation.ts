import {MOUSE,OrthographicCamera,PerspectiveCamera} from 'three/webgpu';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {fineDragScale,orbitZoomSpeed} from '@projective3d/interaction';
import {orbitLimits,limitPan} from './cameraScale.ts';
import {chartProjection,type ChartProjection} from './chartProjection.ts';
import {unitsPerPixel} from './screen-size.ts';

type Camera=PerspectiveCamera|OrthographicCamera;
type OrbitActions={
  start?():void;end?():void;change(active:boolean):void;
  fine?():void;block?(e:PointerEvent):boolean;
};

// The drawing canvas and the transparent parameter-chart input surface
// share all native gestures, including wheel units, touch and modifier keys.
export function bindOrbit(camera:Camera,element:HTMLElement|SVGSVGElement,actions:OrbitActions){
  const controls=new OrbitControls(camera,element as HTMLElement);
  Object.assign(controls,orbitLimits,{zoomSpeed:orbitZoomSpeed,enableDamping:false,enablePan:true});
  let active=false;
  let blocked=false;
  const resume=()=>{if(blocked){blocked=false;controls.enabled=true;}};
  const down=(e:PointerEvent)=>{
    if(actions.block?.(e)){
      controls.enabled=false;
      blocked=true;
      return;
    }
    if(e.button===1)e.preventDefault();
    const swap=e.shiftKey&&!e.ctrlKey&&!e.metaKey;
    controls.mouseButtons.LEFT=swap?MOUSE.PAN:MOUSE.ROTATE;
    controls.mouseButtons.MIDDLE=controls.mouseButtons.RIGHT=swap?MOUSE.ROTATE:MOUSE.PAN;
  };
  function speed(s:number){
    controls.rotateSpeed=s;
    controls.panSpeed=s/(controls.object instanceof PerspectiveCamera?controls.object.zoom:1);
  }
  const move=(e:PointerEvent)=>{
    if(!active)return;
    speed(e.shiftKey?fineDragScale:1);
    const eye=controls.object;
    if(unitsPerPixel(eye as Camera,element.clientHeight,eye.position.distanceTo(controls.target))<.001)actions.fine?.();
  };
  const start=()=>{active=true;actions.start?.();};
  const end=()=>{active=false;speed(1);actions.end?.();};
  const change=()=>{
    limitPan(controls.object.position,controls.target);
    actions.change(active);
  };
  controls.addEventListener('start',start);
  controls.addEventListener('end',end);
  controls.addEventListener('change',change);
  element.addEventListener('pointerdown',down as EventListener,true);
  element.addEventListener('pointerdown',resume);
  element.addEventListener('pointermove',move as EventListener);
  return {controls,dispose(){
    element.removeEventListener('pointerdown',down as EventListener,true);
    element.removeEventListener('pointerdown',resume);
    element.removeEventListener('pointermove',move as EventListener);
    controls.removeEventListener('start',start);
    controls.removeEventListener('end',end);
    controls.removeEventListener('change',change);
    controls.dispose();
  }};
}

// Only the conversion between camera pose and chart coordinates belongs here.
// Keep the Z-up convention fixed even as the chart changes projection.
export function chartNavigation(element:SVGSVGElement,block:(e:PointerEvent)=>boolean,
  publish:(yaw:number,pitch:number,scale:number,target:{x:number;y:number;z:number})=>void){
  let camera:Camera=new PerspectiveCamera(),home=1,frame=0;
  camera.up.set(0,0,1);
  camera.position.set(0,-1,0);
  function read(){
    const {target}=binding.controls;
    const eye=camera.position.clone().sub(target);
    const scale=camera instanceof PerspectiveCamera?home/eye.length():camera.zoom*home/(camera.top-camera.bottom);
    if(!Number.isFinite(scale)||scale<=0)return;
    publish(Math.atan2(eye.x,-eye.y),Math.atan2(eye.z,Math.hypot(eye.x,eye.y)),scale,
      {x:target.x,y:target.y,z:target.z});
  }
  const binding=bindOrbit(camera,element,{block,change:read,fine(){
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;read();});
  }});
  return {set(p:ChartProjection,scale:number){
    camera=chartProjection(camera,p);
    camera.up.set(0,0,1);
    home=scale*(p.distance??(p.height/p.pixels));
    binding.controls.object=camera;
    binding.controls.target.copy(p.target??{x:0,y:0,z:0});
  },dispose(){cancelAnimationFrame(frame);binding.dispose();}};
}
