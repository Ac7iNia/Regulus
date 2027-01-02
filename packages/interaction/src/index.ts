import { OrthographicCamera, Plane, Raycaster, Vector2, Vector3, WebGLCoordinateSystem } from 'three/webgpu';
import type { Camera, Ray } from 'three/webgpu';
import type { DisplayPoint, DisplayVector3, DragMode } from '@projective3d/contracts';

// The visible near depth is -1 in WebGL but 0 in WebGPU. Keep pointer
// capture and the viewport's depth picking on the same convention.
export function visibleDepth(z:number,camera:Camera){
  return z>=(camera.coordinateSystem===WebGLCoordinateSystem?-1:0)&&z<=1;
}

// Three starts an orthographic ray in the camera plane. The visible slab can
// extend behind it, so picking and construction start at the actual near face.
export function setPointerRay(raycaster:Raycaster,ndc:Vector2,camera:Camera){
  raycaster.setFromCamera(ndc,camera);
  if(camera instanceof OrthographicCamera)
    raycaster.ray.origin.addScaledVector(raycaster.ray.direction,camera.near);
}

/** Interaction tolerances only. They never enter the mathematical kernel. */
export function constraintPlane(position: Vector3, mode: DragMode, viewDirection: Vector3): Plane | null {
  const normal = mode === 'horizontal' ? new Vector3(0,0,1) : new Vector3(viewDirection.x, viewDirection.y, 0);
  if (normal.lengthSq() < 1e-10) return null;
  return new Plane().setFromNormalAndCoplanarPoint(normal.normalize(), position);
}
export function constrainedPosition(start: Vector3, anchor: Vector3, hit: Vector3, mode: DragMode): DisplayVector3 {
  return mode === 'horizontal'
    ? [start.x + hit.x - anchor.x, start.y + hit.y - anchor.y, start.z]
    : [start.x, start.y, start.z + hit.z - anchor.z];
}

type ScreenPoint=Pick<PointerEvent,'clientX'|'clientY'>;
// Screen distances in CSS pixels, independent of device pixel ratio.
export const dragThresholdPx=4;
export const pointPickRadiusPx=12;
export const strokePickRadiusPx=8;
export const orbitZoomSpeed=1;
// Match OrbitControls' wheel units and exponential dolly scale. The charts
// handle ordinary wheel input and leave Ctrl/Meta gestures to the browser.
export function wheelZoomFactor({deltaMode,deltaY}:Pick<WheelEvent,'deltaMode'|'deltaY'>){
  const pixels=deltaY*(deltaMode===1?16:deltaMode===2?100:1);
  return Math.pow(.95,orbitZoomSpeed*pixels*.01);
}
export const fineDragScale=.1;
export function dragMotion({clientX:sx,clientY:sy}:ScreenPoint){
  // Integrate pointer deltas, so changing speed mid-gesture never moves the
  // object back towards the press. Keep click thresholds in CSS pixels.
  let prevX=sx,prevY=sy,dx=0,dy=0;
  return ({clientX,clientY,shiftKey}:ScreenPoint&{shiftKey:boolean})=>{
    const scale=shiftKey?fineDragScale:1;
    dx+=(clientX-prevX)*scale;dy+=(clientY-prevY)*scale;
    prevX=clientX;prevY=clientY;
    return {x:sx+dx,y:sy+dy,dx,dy,distance:Math.hypot(clientX-sx,clientY-sy)};
  };
}

export interface PointInteractionOptions {
  canvas: HTMLCanvasElement;
  camera: Camera|(()=>Camera);
  controls: { enabled: boolean };
  points(): readonly DisplayPoint[];
  mode(id: string): DragMode;
  preserveSelectionOnDrag?(id:string):boolean;
  select(id: string): void;
  toggle(id: string): void;
  begin(id: string,point:DisplayPoint): void;
  /** Display-only observations before coalescing solver work. */
  traceInput?(position:DisplayVector3,mode:DragMode):void;
  tracing?():boolean;
  selected?():string|null;
  move(id: string, position: DisplayVector3, mode: DragMode): void;
  end(cancel: boolean): void;
  error(message: string): void;
  choosePoints?(event:PointerEvent,ids:readonly string[]):void;
  /** Keep the picked surface branch for this gesture. Rays are reused by the caller. */
  surfaceDrag?(point:DisplayPoint,initial:Ray):((ray:Ray,pixels:number)=>DisplayVector3|undefined)|undefined;
  apexDrag?(point:DisplayPoint,project:(p:DisplayVector3)=>[number,number]|undefined,radius:number):
    ((x:number,y:number)=>DisplayVector3|undefined)|undefined;
  curveDrag?(point:DisplayPoint):((ray:Ray,pixels:number)=>DisplayVector3|undefined)|undefined;
  snapGrid?(p:DisplayVector3,mode:DragMode):DisplayVector3|undefined;
  toolActive?():boolean;
}

export function attachPointInteraction(options: PointInteractionOptions): () => void {
  const { canvas, controls } = options;
  const camera=()=>typeof options.camera==='function'?options.camera():options.camera;
  const raycaster = new Raycaster();
  const projected = new Vector3();
  const ndc = new Vector2();
  let active: { preserve:boolean;alternatives?:string[];point:DisplayPoint; pointer: number; id: string; motion:ReturnType<typeof dragMotion>; start: Vector3; mode: DragMode; draggable: boolean; dragging: boolean; moved: boolean; controlsEnabled: boolean; plane: Plane | null; anchor: Vector3 | null;constraint?:DisplayPoint['constraint'] } | null = null;
  let frame: number | null = null;
  let pending: DisplayVector3 | null = null;
  let projection:{project:(ray:Ray,pixels:number)=>DisplayVector3|undefined;dx:number;dy:number;x:number;y:number;lastX:number;lastY:number}|undefined;
  function ray(x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    ndc.set((x - rect.left) / rect.width * 2 - 1, -(y - rect.top) / rect.height * 2 + 1);
    camera().updateMatrixWorld();
    setPointerRay(raycaster,ndc,camera());
    return raycaster.ray;
  }
  function pick(event: PointerEvent,near:string[]): DisplayPoint | undefined {
    const rect = canvas.getBoundingClientRect();
    const eye=camera();
    eye.updateMatrixWorld();
    let best: DisplayPoint | undefined;
    let distance = pointPickRadiusPx ** 2;
    for (const point of options.points()) {
      projected.set(...point.position).project(eye);
      if (!visibleDepth(projected.z,eye)) continue;
      const dx = event.clientX - rect.left - (projected.x + 1) * rect.width / 2;
      const dy = event.clientY - rect.top - (1 - projected.y) * rect.height / 2;
      if(dx*dx+dy*dy < 144)near.push(point.id);
      if (dx*dx + dy*dy < distance || best && dx*dx + dy*dy <= distance+1 && options.selected?.()===point.id) { distance = dx*dx + dy*dy; best = point; }
    }
    return best;
  }
  function block(event: Event) { event.preventDefault(); event.stopImmediatePropagation(); }
  function flush() {
    frame = null;
    if(active&&projection){
      const {x,y,dx,dy,lastX,lastY}=projection;
      if(x===lastX&&y===lastY)return;
      const hit=projection.project(ray(x+dx,y+dy),Math.hypot(x-lastX,y-lastY));
      projection.lastX=x;projection.lastY=y;
      if(hit){options.traceInput?.(hit,active.mode);options.move(active.id,hit,active.mode);}
      return;
    }
    if (active && pending) { const position = pending; pending = null; options.move(active.id, position, active.mode); }
  }
  function down(event: PointerEvent) {
    if (active || event.button !== 0||options.toolActive?.()) return;
    const near:string[]=[];
    const point = pick(event,near);
    const alternatives=near.length>1&&options.choosePoints?near:undefined;
    if (!point) return;
    block(event);
    const start = new Vector3(...point.position);
    if(point.draggable&&point.attached&&(point.surfaceId||point.curveId||point.specialApex)){
      // Move the ray through the marker centre by the pointer displacement.
      // A world-space offset on a fixed plane would drift under perspective.
      const rect=canvas.getBoundingClientRect();
      projected.copy(start).project(camera());
      const x=event.clientX,y=event.clientY;
      const dx=rect.left+(projected.x+1)*rect.width/2-x,dy=rect.top+(1-projected.y)*rect.height/2-y;
      if(point.specialApex){
        const eye=camera(),scale=eye.projectionMatrix.elements[5]*rect.height/2;
        const pointInView=start.clone().applyMatrix4(eye.matrixWorldInverse);
        const radius=Math.max(rect.width,rect.height)*(eye instanceof OrthographicCamera?1:-pointInView.z)/scale;
        const pick=options.apexDrag?.(point,p=>{
          projected.set(...p).project(eye);
          if(!Number.isFinite(projected.x+projected.y)||!visibleDepth(projected.z,eye))return;
          return [projected.x*rect.width/2,projected.y*rect.height/2];
        },radius);
        // ray() updates ndc with the offset-corrected pointer before each pick.
        projection={project:()=>pick?.(ndc.x*rect.width/2,ndc.y*rect.height/2),dx,dy,x,y,lastX:x,lastY:y};
      }else{
        const project=point.curveId?options.curveDrag?.(point):options.surfaceDrag?.(point,ray(x+dx,y+dy));
        if(project)projection={project,dx,dy,x,y,lastX:x,lastY:y};
      }
    }
    const mode = options.mode(point.id);
    const constraint=point.bary?baryBasis(point,mode):point.constraint;
    const direction=camera().getWorldDirection(new Vector3());
    const plane=point.attached?new Plane().setFromNormalAndCoplanarPoint(direction,start):constraint?.kind==='plane'
      ?new Plane().setFromCoplanarPoints(...constraint.basis.map(p=>new Vector3(...p)) as [Vector3,Vector3,Vector3])
      :constraint?.kind==='line'?lineDragPlane(constraint.basis,direction):constraintPlane(start,mode,direction);
    const initialRay = ray(event.clientX, event.clientY);
    const anchor = plane && Math.abs(initialRay.direction.dot(plane.normal)) > 1e-6 ? initialRay.intersectPlane(plane, new Vector3()) : null;
    active = { preserve:!!point.draggable&&!!options.preserveSelectionOnDrag?.(point.id),alternatives,point,pointer: event.pointerId, id: point.id, motion:dragMotion(event), start, mode, draggable: point.draggable === true, dragging: false, moved: false, controlsEnabled: controls.enabled, plane, anchor,constraint };
    controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    if(!alternatives&&!active.preserve)options.select(point.id);
  }
  function move(event: PointerEvent) {
    if (!active || active.pointer !== event.pointerId) return;
    block(event);
    if(!projection&&options.tracing?.()){
      const path=event.getCoalescedEvents?.();
      if(path)for(let i=0;i+1<path.length;i++)sample(path[i]);
    }
    sample(event);
  }
  function sample(event:PointerEvent){
    if(!active)return;
    const {x,y,distance}=active.motion(event);
    if (distance >= dragThresholdPx) active.moved = true;
    if (!active.draggable || !active.moved && !active.dragging) return;
    if(projection){
      if(!active.dragging){
        if(active.alternatives&&!active.preserve)options.select(active.id);
        options.begin(active.id,active.point);active.dragging=true;
      }
      projection.x=x;projection.y=y;
      if(frame===null)frame=requestAnimationFrame(flush);
      return;
    }
    if (!active.plane || !active.anchor) { options.error('当前方向接近视线方向, 请旋转视角后拖动'); return; }
    const currentRay = ray(x,y);
    if (Math.abs(currentRay.direction.dot(active.plane.normal)) < 1e-6) return;
    const hit = currentRay.intersectPlane(active.plane, new Vector3());
    if (!hit) return;
    if (!active.dragging) {
      if(active.alternatives&&!active.preserve)options.select(active.id);
      // A hidden carrier can be absent from this camera's snapshot. Its
      // fallback seed must wait for the worker before displaying a preview.
      options.begin(active.id,active.point.attached?{...active.point,surfaceId:undefined,curveId:undefined}:active.point);active.dragging=true;
    }
    const moved=active.start.clone().add(hit).sub(active.anchor);
    pending = active.point.attached?moved.toArray():active.constraint?constrainToBasis(moved,active.constraint):constrainedPosition(active.start, active.anchor, hit, active.mode);
    if(!event.altKey&&!active.point.attached&&!active.constraint&&pending)
      pending=options.snapGrid?.(pending,active.mode)??pending;
    if(pending)options.traceInput?.(pending,active.mode);
    if (frame === null) frame = requestAnimationFrame(flush);
  }
  function finish(cancel: boolean, event?: Event) {
    if (!active) return;
    if (event) block(event);
    if (frame !== null) { cancelAnimationFrame(frame); frame = null; }
    if (!cancel) flush(); else pending = null;
    const previous = active;
    active = null;
    projection=undefined;
    controls.enabled = previous.controlsEnabled;
    if (canvas.hasPointerCapture(previous.pointer)) canvas.releasePointerCapture(previous.pointer);
    if (previous.dragging) options.end(cancel);
    else if(!cancel&&!previous.moved&&previous.alternatives&&event)options.choosePoints?.(event as PointerEvent,previous.alternatives);
    else if (!cancel && previous.draggable && !previous.moved){
      if(previous.preserve)options.select(previous.id);
      if(!previous.point.attached&&!previous.point.constraint)options.toggle(previous.id);
    }
  }
  function up(event: PointerEvent) {
    if (active?.pointer !== event.pointerId)return;
    if(active.dragging)move(event);
    finish(false,event);
  }
  function cancel(event: PointerEvent) { if (active?.pointer === event.pointerId) finish(true, event); }
  function key(event: KeyboardEvent) { if (event.key === 'Escape') finish(true, event); }
  function blur() { finish(true); }
  canvas.addEventListener('pointerdown', down, true);
  canvas.addEventListener('pointermove', move, true);
  canvas.addEventListener('pointerup', up, true);
  canvas.addEventListener('pointercancel', cancel, true);
  canvas.addEventListener('lostpointercapture', cancel, true);
  window.addEventListener('keydown', key);
  window.addEventListener('blur', blur);
  return () => {
    finish(true);
    canvas.removeEventListener('pointerdown', down, true);
    canvas.removeEventListener('pointermove', move, true);
    canvas.removeEventListener('pointerup', up, true);
    canvas.removeEventListener('pointercancel', cancel, true);
    canvas.removeEventListener('lostpointercapture', cancel, true);
    window.removeEventListener('keydown', key);
    window.removeEventListener('blur', blur);
  };
}

export function baryBasis(point:DisplayPoint,mode:DragMode):NonNullable<DisplayPoint['constraint']>{
  const {vertices,index}=point.bary!;
  if(mode==='vertical')return {kind:'line',basis:[vertices[index],point.position]};
  const [b,c,d]=vertices.filter((_,i)=>i!==index);
  const shifted=(v:DisplayVector3):DisplayVector3=>new Vector3(...point.position).add(new Vector3(...v)).sub(new Vector3(...b)).toArray();
  return {kind:'plane',basis:[point.position,shifted(c),shifted(d)]};
}
export function lineDragPlane(basis:readonly DisplayVector3[],view:Vector3):Plane|null{
  const a=new Vector3(...basis[0]),d=new Vector3(...basis[1]).sub(a).normalize();
  const normal=view.clone().addScaledVector(d,-view.dot(d));
  return normal.lengthSq()<1e-10?null:new Plane().setFromNormalAndCoplanarPoint(normal.normalize(),a);
}
export function basisParameters(position:DisplayVector3,basis:readonly DisplayVector3[],kind:'line'|'plane'):number[]{
  const a=new Vector3(...basis[0]),u=new Vector3(...basis[1]).sub(a),v=kind==='plane'?new Vector3(...basis[2]).sub(a):new Vector3(),w=new Vector3(...position).sub(a);
  if(kind==='line')return[w.dot(u)/u.lengthSq()];
  const uu=u.dot(u),vv=v.dot(v),uv=u.dot(v),det=uu*vv-uv*uv;
  if(Math.abs(det)<1e-16)throw new Error('当前显示基底无法可靠定位, 请改用命令参数');
  return[(w.dot(u)*vv-w.dot(v)*uv)/det,(w.dot(v)*uu-w.dot(u)*uv)/det];
}
function constrainToBasis(position:Vector3,constraint:NonNullable<DisplayPoint['constraint']>):DisplayVector3{
  if(constraint.kind==='plane')return position.toArray() as [number,number,number];
  let [t]=basisParameters(position.toArray() as [number,number,number],constraint.basis,'line');
  if(constraint.extent==='segment')t=Math.max(0,Math.min(1,t));else if(constraint.extent==='ray')t=Math.max(0,t);
  return new Vector3(...constraint.basis[1]).sub(new Vector3(...constraint.basis[0])).multiplyScalar(t).add(new Vector3(...constraint.basis[0])).toArray() as [number,number,number];
}

export interface PointerSample{origin:DisplayVector3;direction:DisplayVector3;hit?:{id:string;position:DisplayVector3}}
export interface DragInput{id:string;position:DisplayVector3;mode:DragMode}
interface DragCallbacks<T>{
  busy():boolean;
  apply(input:T):void;
  preview(input:T|null,untilRevision?:number):void;
  begin?():void;
  end(cancel:boolean):number;
  /** Omit when the input source already dispatches at most once per frame. */
  frame?(run:()=>void):()=>void;
}
/** Keep the pointer preview immediate without starving the revision-checked solver. */
export class DragCoordinator<T=DragInput>{
  private queued:T|null=null;
  private last:T|null=null;
  private readonly callbacks:DragCallbacks<T>;
  private ticket?:{cancel?:()=>void};
  constructor(callbacks:DragCallbacks<T>){this.callbacks=callbacks;}
  private cancelFrame(){
    const ticket=this.ticket;
    this.ticket=undefined;
    ticket?.cancel?.();
  }
  begin(){this.cancelFrame();this.queued=null;this.last=null;this.callbacks.begin?.();}
  move(input:T){this.queued=input;this.last=input;this.callbacks.preview(input);this.idle();}
  private flush(){const input=this.queued;this.queued=null;if(input!==null)this.callbacks.apply(input);}
  idle(){
    if(this.queued===null||this.ticket||this.callbacks.busy())return;
    if(!this.callbacks.frame)return this.flush();
    const ticket:{cancel?:()=>void}={};
    this.ticket=ticket;
    ticket.cancel=this.callbacks.frame(()=>{
      if(this.ticket!==ticket)return;
      this.ticket=undefined;
      if(!this.callbacks.busy())this.flush();
    });
  }
  end(cancel:boolean){
    this.cancelFrame();
    if(cancel)this.queued=null;else this.flush();
    const revision=this.callbacks.end(cancel);
    this.callbacks.preview(cancel?null:this.last,revision);
    this.last=null;
  }
}
export function placement(sample:PointerSample,anchor?:DisplayVector3):DisplayVector3|null{
  const origin=new Vector3(...sample.origin),direction=new Vector3(...sample.direction);
  const plane=constraintPlane(new Vector3(...(anchor??[0,0,0])),anchor?'vertical':'horizontal',direction);
  if(!plane||Math.abs(plane.normal.dot(direction))<1e-6)return null;
  const t=-(origin.dot(plane.normal)+plane.constant)/direction.dot(plane.normal);if(t<0)return null;
  const p=origin.addScaledVector(direction,t);
  return anchor?[anchor[0],anchor[1],p.z]:p.toArray() as [number,number,number];
}
