import {limitZoom,switchProjection} from './cameraScale.ts';
import {cameraHalfSpan,dollyDistance,verticalFov} from './cameraFraming.ts';
import {type CameraState} from '@projective3d/contracts';
import {PerspectiveCamera,OrthographicCamera,Vector3,WebGPURenderer} from 'three/webgpu';
import {bindOrbit} from './orbitNavigation.ts';
import type {DisplayVector3,ViewOptions} from '@projective3d/contracts';
import type {ViewportState,Viewport} from './viewport.ts';

export function viewportCamera(view:ViewportState,publishSize:()=>void){
  const {inside,host,interaction,invalidate}=view;
  let revealId:string|null=null;
  // Revealing an off-box point is temporary. Never persist that excursion
  // in a draft or copy it into a second camera with the point clipped.
  let beforeReveal:CameraState|undefined;
  let binding:ReturnType<typeof bindOrbit>|undefined;
  let smallPan=false;
  function revealSelection(){
    if(!revealId||!view.controls)return;
    const p=view.currentSnapshot.points.find(p=>p.id===revealId);
    if(!p)return; // A newly created point may arrive one revision later.
    revealId=null;
    if(inside(p.position))return;
    view.camera.updateMatrixWorld();
    const target=new Vector3(...p.position),q=target.clone().project(view.camera);
    if(Math.abs(q.x)<.93&&Math.abs(q.y)<.9&&Math.abs(q.z)<1)return;
    beforeReveal=cameraState();
    // Keep both the point and the origin in view when the zoom allows it.
    const offset=view.camera.position.clone().sub(view.controls.target);
    const radius=target.length()/2,span=.8*Math.min(1,view.width/view.height);
    if(view.camera instanceof PerspectiveCamera){
      const distance=radius*Math.hypot(1,view.camera.zoom/(span*halfSpan()));
      if(distance<view.controls.maxDistance)navigate(offset.setLength(Math.max(distance,offset.length())),target.multiplyScalar(.5),view.camera.zoom);
      else navigate(offset,target,view.camera.zoom);
    }else{
      const zoom=(view.camera.top-view.camera.bottom)*span/(2*radius);
      const fits=zoom>=view.controls.minZoom;
      navigate(offset,fits?target.multiplyScalar(.5):target,fits?Math.min(view.camera.zoom,zoom):view.camera.zoom);
    }
  }
  const halfSpan=()=>cameraHalfSpan(view.width,view.height);
  function resize() {
    view.width = Math.max(host.clientWidth, 1);
    view.height = Math.max(host.clientHeight, 1);
    if(view.camera instanceof PerspectiveCamera){
      view.camera.aspect=view.width/view.height;view.camera.fov=verticalFov(halfSpan());
    }else{
      const half=halfSpan()*home.length();
      view.camera.top=half;view.camera.bottom=-half;view.camera.left=-half*view.width/view.height;view.camera.right=half*view.width/view.height;
    }
    view.camera.updateProjectionMatrix();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    if (view.initialized && view.renderer) {
      view.renderer.setPixelRatio(pixelRatio);
      view.renderer.setSize(view.width, view.height, false);
    }
    publishSize();
    invalidate();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  window.addEventListener('resize', resize);
  const home=new Vector3(6.4,-8.5,5.4);
  let transition:number|undefined;
  function cancelNavigation(){
    if(transition!==undefined)cancelAnimationFrame(transition);
    transition=undefined;
  }
  // Interpolate azimuth and elevation around the orbit target. Interpolating
  // world positions directly would pass through the target for opposite views.
  function navigate(offset:Vector3,target:Vector3,zoom:number,duration=270){
    cancelNavigation();
    if(!view.controls)return;
    const fromTarget=view.controls.target.clone(),from=view.camera.position.clone().sub(fromTarget);
    const az=Math.atan2(from.y,from.x),angle=Math.atan2(offset.y,offset.x)-az;
    const turn=Math.atan2(Math.sin(angle),Math.cos(angle));
    const elevation=(p:Vector3)=>Math.atan2(p.z,Math.hypot(p.x,p.y));
    const start=performance.now(),fromZoom=view.camera.zoom;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function step(now:number){
      if(view.disposed||!view.controls)return;
      const t=reduced?1:Math.min(1,Math.max(0,(now-start)/duration)),u=t*t*(3-2*t);
      const theta=az+turn*u,phi=elevation(from)*(1-u)+elevation(offset)*u;
      const r=from.length()*(1-u)+offset.length()*u;
      view.controls.target.lerpVectors(fromTarget,target,u);
      view.camera.position.set(Math.cos(theta)*Math.cos(phi),Math.sin(theta)*Math.cos(phi),Math.sin(phi)).multiplyScalar(r).add(view.controls.target);
      view.camera.zoom=fromZoom*(1-u)+zoom*u;
      view.camera.updateProjectionMatrix();view.controls.update();invalidate();
      // A button-driven orthographic zoom changes the projection without
      // changing the orbit, so OrbitControls may not emit a change event.
      if(view.camera instanceof OrthographicCamera&&fromZoom!==zoom)interaction?.cameraChanged?.();
      transition=t<1?requestAnimationFrame(step):undefined;
    }
    step(start);
  }
  let pendingCamera:CameraState|undefined;
  function cameraState():CameraState|undefined{
    if(beforeReveal)return beforeReveal;
    if(!view.controls)return pendingCamera;
    return {position:view.camera.position.toArray(),target:view.controls.target.toArray(),zoom:limitZoom(view.camera.zoom)};
  }
  function restoreCamera(state:CameraState){
    beforeReveal=undefined;
    cancelNavigation();
    if(!view.controls){pendingCamera=state;return;}
    pendingCamera=undefined;
    view.camera.position.set(...state.position);
    view.controls.target.set(...state.target);
    if(view.camera instanceof OrthographicCamera){
      const half=halfSpan()*home.length();
      view.camera.top=half;view.camera.bottom=-half;
      view.camera.right=half*view.width/view.height;view.camera.left=-view.camera.right;
    }
    view.camera.zoom=limitZoom(state.zoom);
    view.camera.updateProjectionMatrix();view.controls.update();invalidate();
  }
  function resetCamera(){
    beforeReveal=undefined;
    navigate(home,new Vector3(),1);
  }
  function alignAxis(axis:number){
    if(!view.controls||![0,1,2].includes(axis))return;
    beforeReveal=undefined;
    const target=view.controls.target.clone(),offset=view.camera.position.clone().sub(target);
    const sign=offset.getComponent(axis)/offset.length()>.99999?-1:1;
    const direction=new Vector3().setComponent(axis,sign);
    // OrbitControls uses a polar limit. Keep a stable azimuth at both poles.
    if(axis===2)direction.y=-1e-6;
    navigate(direction.setLength(offset.length()),target,view.camera.zoom);
  }
  function orbitAt(target:DisplayVector3,direction?:DisplayVector3){
    if(!view.controls||!target.every(Number.isFinite))return;
    const offset=view.camera.position.clone().sub(view.controls.target);
    if(direction){
      const dir=new Vector3(...direction).normalize();
      if(!dir.lengthSq())return;
      if(dir.dot(offset)/offset.length()>.99999)dir.negate();
      if(Math.abs(dir.z)>.999999999999)dir.y=-1e-6;
      offset.copy(dir.setLength(offset.length()));
    }
    beforeReveal=undefined;
    navigate(offset,new Vector3(...target),view.camera.zoom);
  }
  function focusObject(id:string){
    beforeReveal=undefined;
    if(!view.controls)return;
    const target=new Vector3(),offset=view.camera.position.clone().sub(view.controls.target);
    const round=view.currentSnapshot.circles?.find(c=>c.id===id)??view.currentSnapshot.spheres?.find(s=>s.id===id);
    let radius=0;
    if(round){
      target.set(...round.center);
      radius=round.radius;
    }else{
      // Only referenced vertices count. A selected component shares its
      // position buffer with the other (currently hidden) components.
      const maps=view.currentSnapshot.maps?.filter(m=>(m.ownerId??m.id)===id&&(m.kind==='curve'||view.options.faces))??[];
      const lo=new Vector3(Infinity,Infinity,Infinity),hi=lo.clone().negate(),p=new Vector3();
      const each=(use:()=>void)=>{
        for(const m of maps)for(let i=0;i<(m.indices.length||m.vertices.length/3);i++){
          p.fromArray(m.vertices,3*(m.indices[i]??i));
          use();
        }
      };
      each(()=>{lo.min(p);hi.max(p);});
      target.lerpVectors(lo,hi,.5);
      each(()=>{radius=Math.max(radius,p.distanceToSquared(target));});
      radius=Math.sqrt(radius);
    }
    if(!(radius>0&&Number.isFinite(radius)))return;
    const fraction=.72*Math.min(1,view.width/view.height);
    if(view.camera instanceof PerspectiveCamera){
      const distance=radius*Math.hypot(1,1/(fraction*halfSpan()));
      navigate(offset.setLength(Math.max(view.controls.minDistance,Math.min(view.controls.maxDistance,distance))),target,1);
    }else{
      const zoom=(view.camera.top-view.camera.bottom)*fraction/(2*radius);
      navigate(offset,target,limitZoom(zoom));
    }
  }
  function zoomBy(factor:number){
    if(!view.controls||!Number.isFinite(factor)||factor<=0)return;
    beforeReveal=undefined;
    const target=view.controls.target.clone(),offset=view.camera.position.clone().sub(target);
    if(view.camera instanceof PerspectiveCamera){
      offset.setLength(Math.max(view.controls.minDistance,Math.min(view.controls.maxDistance,dollyDistance(offset.length(),factor))));
      navigate(offset,target,view.camera.zoom,145);
    }else navigate(offset,target,limitZoom(view.camera.zoom*factor),145);
  }
  view.camera.position.copy(home);view.camera.lookAt(0,0,0);
  function attach(renderer:WebGPURenderer){
    binding=bindOrbit(view.camera,renderer.domElement,{
      start:cancelNavigation,
      change(active){
        if(active)beforeReveal=undefined;
        invalidate();interaction?.cameraChanged?.();
      },
      fine(){smallPan=true;beforeReveal=undefined;invalidate();},
      end(){if(smallPan){smallPan=false;interaction?.cameraChanged?.();}}
    });
    view.controls=binding.controls;
    return view.controls;
  }
  function prepareReveal(id:string|null){
    if(beforeReveal)restoreCamera(beforeReveal);
    revealId=id;
  }
  function projection(next:ViewOptions){
    cancelNavigation();
    const ortho=next.projection==='orthographic';
    if(ortho!==(view.camera instanceof OrthographicCamera)){
      beforeReveal=undefined;
      view.camera=switchProjection(view.camera,view.controls?.target??new Vector3(),view.width/view.height,halfSpan(),home.length());
      if(view.controls){view.controls.object=view.camera;view.controls.update();}
      resize();
    }
  }
  function dispose(){
    cancelNavigation();
    binding?.dispose();binding=undefined;
    observer.disconnect();
    window.removeEventListener('resize', resize);
    view.controls=undefined;
  }
  return {attach,prepareReveal,projection,revealSelection,resize,dispose,
    restorePending(){if(pendingCamera)restoreCamera(pendingCamera);},
    api:{orbitAt,lookAlong:(direction,target)=>orbitAt(target,direction),
      resetCamera,cameraState,restoreCamera,alignAxis,focusObject,zoomBy} satisfies Pick<Viewport,'orbitAt'|'lookAlong'|'resetCamera'|'cameraState'|'restoreCamera'|'alignAxis'|'focusObject'|'zoomBy'>};
}
