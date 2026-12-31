import {sheetLimits,type CameraState,type DisplayVector3 as Vec} from '@projective3d/contracts';
import type {Frame,XY,planarObjects} from './planeGeometry.ts';
import type {PlaneCamera} from './workspacePlanes.ts';

type Camera=PlaneCamera&{angle?:number;flipped?:boolean};
type Pixel=readonly [number,number];
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=([a,b,c]:Vec,[x,y,z]:Vec):Vec=>[b*z-c*y,c*x-a*z,a*y-b*x];
const combine=(a:Vec,s:number,b:Vec,t:number):Vec=>[a[0]*s+b[0]*t,a[1]*s+b[1]*t,a[2]*s+b[2]*t];
const sub=(a:Vec,b:Vec)=>combine(a,1,b,-1);
const opposite=([a,b,c]:Vec):Vec=>[-a,-b,-c];
const finite=(n:number,fallback:number)=>Number.isFinite(n)?n:fallback;
const coord=(n:number)=>Math.max(-sheetLimits.coordinate,Math.min(sheetLimits.coordinate,finite(n,0)));
const span=(n:number)=>Math.max(sheetLimits.min,Math.min(sheetLimits.max,n));
function wrap(angle:number){
  const t=angle%(2*Math.PI);
  return t>Math.PI?t-2*Math.PI:t< -Math.PI?t+2*Math.PI:t||0;
}
function checked(c:Camera):Camera{
  return {x:coord(c.x),y:coord(c.y),span:span(finite(c.span,10)),
    ...c.angle!==undefined&&{angle:wrap(finite(c.angle,0))},
    ...c.flipped!==undefined&&{flipped:!!c.flipped}};
}

// Camera position is always expressed in the intrinsic sheet frame.
// Only the display axes change. Positive angles rotate the drawing CCW.
function axes(c:Camera){
  const a=c.angle??0,s=Math.sin(a),t=Math.cos(a),sign=c.flipped?-1:1;
  return {rx:sign*t,ry:-s,ux:sign*s,uy:t};
}
const vector=(f:Frame,a:number,b:number)=>combine(f.u,a,f.v,b);
export function planeProjection(frame:Frame,camera:Camera,width:number,height:number){
  const c=checked(camera),{rx,ry,ux,uy}=axes(c);
  const w=Math.max(0,finite(width,0)),h=Math.max(0,finite(height,0));
  const origin:XY=[w/2,h/2],unit=Math.max(1,Math.min(w,h)),k=unit/c.span;
  const center=frame.world([c.x,c.y]),right=vector(frame,rx,ry),up=vector(frame,ux,uy);
  const normal=c.flipped?opposite(frame.normal):frame.normal;
  const screen=(p:Vec):XY=>{
    const d=sub(p,center);
    return [origin[0]+dot(d,right)*k,origin[1]-dot(d,up)*k];
  };
  const world=([x,y]:Pixel):Vec=>combine(center,1,combine(right,(x-origin[0])/k,up,(origin[1]-y)/k),1);
  const pan=(dx:number,dy:number):Camera=>{
    if(!Number.isFinite(dx)||!Number.isFinite(dy))return c;
    return checked({...c,x:c.x+(-rx*dx+ux*dy)/k,y:c.y+(-ry*dx+uy*dy)/k});
  };
  // The same world point has offsets before and after the gesture.
  // Use the actual clamped span, including at both zoom limits.
  function anchored(next:Camera,[x,y]:Pixel=origin):Camera{
    if(!Number.isFinite(x)||!Number.isFinite(y))return next;
    const d=axes(next),i=(x-origin[0])/unit,j=(origin[1]-y)/unit;
    return checked({...next,
      x:c.x+i*(rx*c.span-d.rx*next.span)+j*(ux*c.span-d.ux*next.span),
      y:c.y+i*(ry*c.span-d.ry*next.span)+j*(uy*c.span-d.uy*next.span)});
  }
  const zoom=(factor:number,anchor?:Pixel)=>Number.isFinite(factor)&&factor>0?
    anchored({...c,span:span(c.span*factor)},anchor):c;
  const rotate=(delta:number,anchor?:Pixel)=>Number.isFinite(delta)?
    anchored({...c,angle:wrap((c.angle??0)+wrap(delta))},anchor):c;
  const flip=(anchor?:Pixel)=>anchored({...c,angle:wrap(-(c.angle??0)),flipped:!c.flipped},anchor);
  return {center,right,up,normal,k,screen,world,pan,zoom,rotate,flip};
}

export function centerPlaneCamera(f:Frame,c:Camera,p:Vec):Camera{
  const [x,y]=f.project(p);
  return checked(Number.isFinite(x)&&Number.isFinite(y)?{...c,x,y}:c);
}

// Fit in the displayed axes, then return to intrinsic camera coordinates.
// A single point has no natural zoom level and keeps the current span.
export function planeBounds(frame:Frame,camera:Camera){
  const projection=planeProjection(frame,{...camera,x:0,y:0,span:1},1,1);
  let left=Infinity,bottom=Infinity,right=-Infinity,top=-Infinity;
  function fit(p:Vec,r=0){
    const [x,y]=projection.screen(p);
    if(!Number.isFinite(x+y+r))return;
    left=Math.min(left,x-r);right=Math.max(right,x+r);bottom=Math.min(bottom,y-r);top=Math.max(top,y+r);
  }
  function result(pointSpan=camera.span){
    if(!Number.isFinite(left))return;
    const extent=Math.max(right-left,top-bottom);
    const center=projection.world([(left+right)/2,(top+bottom)/2]);
    return centerPlaneCamera(frame,{...camera,span:extent>0?extent*1.52:pointSpan},center);
  }
  return {fit,result};
}

export function focusPlaneCamera(frame:Frame,camera:Camera,objects:ReturnType<typeof planarObjects>,id:string,showFaces:boolean){
  const {fit,result}=planeBounds(frame,camera);
  const matches=(o:{id:string;ownerId?:string;compositeId?:string})=>o.id===id||o.ownerId===id||o.compositeId===id;
  for(const p of objects.points)if(matches(p))fit(p.position);
  for(const c of objects.circles)if(matches(c))fit(c.center,c.radius);
  // Infinite carriers have no finite bounding box. Frame their defining span.
  for(const l of objects.segments)if(matches(l))for(const p of l.endpoints)fit(p);
  if(showFaces)for(const f of objects.faces)if(matches(f))for(const p of f.vertices)fit(p);
  for(const m of objects.maps)if(matches(m)&&(showFaces||m.kind==='curve')){
    // Multiple components can share a vertex buffer, but not the index list.
    const v=m.vertices;
    for(const i of m.indices)fit([v[3*i],v[3*i+1],v[3*i+2]]);
  }
  return result();
}
function orient(f:Frame,c:Camera,d:Vec,vertical:boolean):Camera{
  const [x,y]=f.project(d);
  if(!(Math.hypot(x,y)>1e-12*Math.hypot(...d)))return checked(c);
  const t=c.flipped?-1:1;
  return checked({...c,angle:vertical?Math.atan2(t*x,y):Math.atan2(-y,t*x)});
}
export function orientPlaneCamera(f:Frame,c:Camera,a:Vec,b:Vec,vertical=false):Camera{
  return orient(f,c,sub(b,a),vertical);
}
export function standardPlaneCamera(f:Frame,c:Camera,basis?:readonly Vec[]):Camera{
  const home=checked({...c,angle:0,flipped:false});
  if(!basis||basis.length<3)return home;
  const [a,b,d]=basis,x=sub(b,a),y=sub(d,a),area=dot(cross(x,y),f.normal);
  if(!area||!Number.isFinite(area))return home;
  return orient(f,{...home,flipped:area<0},x,false);
}
export function alignPlaneCamera(f:Frame,c:Camera,space?:CameraState,basis?:readonly Vec[]):Camera{
  const standard=()=>standardPlaneCamera(f,c,basis);
  if(!space)return standard();
  const eye=sub(space.position,space.target),length=Math.hypot(...eye);
  if(!length||!Number.isFinite(length))return standard();
  const side=dot(eye,f.normal)/length;
  if(Math.abs(side)<1e-8)return standard();
  // The space camera has Z up. At its poles only the side is known.
  const right=cross([0,0,1],eye),facing={...c,flipped:side<0};
  if(Math.hypot(...right)<1e-8*length)return basis&&basis.length>=2?
    orientPlaneCamera(f,{...facing,angle:0},basis[0],basis[1]):checked({...facing,angle:0});
  return orient(f,facing,cross(eye,right),true);
}

// Select the nearer oriented normal, then parallel transport tangent
// vectors along the short great-circle arc. The denominator stays >= 1.
// A switch of normal pivot or reference axis in planeFrame is invisible.
export function transportPlaneCamera(previous:Frame,next:Frame,camera:Camera):Camera{
  const c=checked(camera);
  if(previous===next||previous.u.every((x,i)=>x===next.u[i]&&previous.v[i]===next.v[i]))return c;
  const from=c.flipped?opposite(previous.normal):previous.normal;
  const flipped=dot(from,next.normal)<0,to=flipped?opposite(next.normal):next.normal;
  const sum=combine(from,1,to,1),denominator=1+dot(from,to);
  const carry=(p:Vec)=>combine(p,1,sum,-dot(p,to)/denominator);
  const {rx,ry}=axes(c);
  const [x,y]=next.project(carry(vector(previous,c.x,c.y)));
  return orient(next,{...c,x,y,flipped},carry(vector(previous,rx,ry)),false);
}
