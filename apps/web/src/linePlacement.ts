import {gridVisibility,referenceGrid} from '@projective3d/render/grid';
import {cameraHalfSpan,chartDepth,dollyDistance} from '@projective3d/render/camera';
import type {Dot} from './lineSpaceMath.ts';

export type ParamView={yaw:number;pitch:number;pixels:number;distance?:number;target?:Dot};
type Screen={x:number;y:number};
const origin={x:0,y:0,z:0};
const {near,far}=chartDepth;
const visibleDepth=(w:number)=>w>=near&&w<=far;

// Scale is measured on the focal plane in the 400 x 400 SVG viewBox.
// Recover its full height before applying the 3D camera's aspect correction.
export function chartView(yaw:number,pitch:number,extent:number,scale:number,perspective:boolean,
  {w,h}:{w:number;h:number},target?:Dot):ParamView{
  const pixels=123/extent,unit=400/Math.min(w,h);
  const homeDistance=h*unit/(2*pixels*cameraHalfSpan(w,h));
  return {yaw,pitch,pixels:pixels*scale,distance:perspective?dollyDistance(homeDistance,scale):undefined,target};
}

// Camera space uses the same axes and depth sign as projectPlot. A zero
// reciprocal distance gives an orthographic camera without a separate path.
export function chartCamera(view:ParamView){
  const {yaw,pitch,pixels,distance,target=origin}=view;
  const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),s=Math.sin(pitch);
  const k=distance?1/distance:0;
  function depth(p:Dot){return (b*(p.x-target.x)-a*(p.y-target.y))*c+(p.z-target.z)*s;}
  function project(p:Dot):Dot|undefined{
    const px=p.x-target.x,py=p.y-target.y,pz=p.z-target.z;
    const h=b*px-a*py,z=h*c+pz*s,w=1-k*z;
    if(!visibleDepth(w))return;
    const scale=pixels/w;
    return {x:(a*px+b*py)*scale,y:(s*h-c*pz)*scale,z};
  }
  function segment(p:Dot,q:Dot){
    const start=1-k*depth(p),end=1-k*depth(q);
    if(Math.max(start,end)<near||Math.min(start,end)>far)return;
    function clipped(point:Dot,w:number){
      if(visibleDepth(w))return project(point);
      const limit=w<near?near+1e-9:far-1e-9;
      const t=Math.max(0,Math.min(1,(limit-start)/(end-start)));
      return project({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t,z:p.z+(q.z-p.z)*t});
    }
    const u=clipped(p,start),v=clipped(q,end);
    if(u&&v)return {a:u,b:v};
  }
  return {project,segment,scaleAt:(p:Dot)=>pixels/(1-k*depth(p))};
}

// Invert the projected horizontal plane through start or the projected
// vertical fibre. Reject collapsed planes, horizons and points behind the eye.
export function paramMotion(view:ParamView,start:Dot,delta:Screen,vertical:boolean):Dot|undefined{
  const {yaw,pitch,pixels,distance,target=origin}=view;
  if(!(pixels>0))return;
  const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),s=Math.sin(pitch);
  const k=distance?1/distance:0;
  const px=start.x-target.x,py=start.y-target.y,z=start.z-target.z;
  const u=a*px+b*py,h=b*px-a*py;
  const w=1-k*(c*h+s*z);
  if(!visibleDepth(w))return;
  if(vertical){
    // A perspective vertical can tilt. Project the mouse motion onto that
    // screen line, then invert the 1D projectivity along the fibre.
    const dx=u*s*k,dy=h*k-c,length2=dx*dx+dy*dy;
    if(length2<.04**2)return;
    const t=(delta.x*dx+delta.y*dy)/(pixels*length2);
    const dz=t*w*w/(1+t*w*s*k);
    if(Number.isFinite(start.z+dz)&&visibleDepth(w-s*k*dz))return {...start,z:start.z+dz};
    return;
  }
  if(Math.abs(s-k*z)<.04)return;
  const x=u/w+delta.x/pixels,y=(s*h-c*z)/w+delta.y/pixels;
  const nextH=(y*(1-k*s*z)+c*z)/(s+y*c*k);
  const nextW=1-k*(c*nextH+s*z);
  const nextU=x*nextW;
  if(!Number.isFinite(nextH)||!Number.isFinite(nextU)||!visibleDepth(nextW))return;
  return {x:target.x+a*nextU+b*nextH,y:target.y+b*nextU-a*nextH,z:start.z};
}

export function placeMember(view:ParamView,cursor:Screen,anchor?:Dot){
  const start=anchor??{...view.target??origin,z:0};
  const p=chartCamera(view).project(start);
  if(p)return paramMotion(view,start,{x:cursor.x-p.x,y:cursor.y-p.y},!!anchor);
}

// The inverse projection goes to infinity at the horizon. Stop sampling
// at four camera distances and taper to zero before that boundary.
export const gridFarFraction=.75;
type Axis='x'|'y';
export function gridFade(view:ParamView,unit:number,step:number,axis:Axis,major:boolean){
  const {yaw,pitch,pixels,distance}=view;
  const s=Math.abs(Math.sin(pitch)),tan=Math.tan(pitch);
  const horizon=distance&&Math.abs(Math.cos(pitch))>1e-6?-distance*pixels*tan:0;
  const a=Math.cos(yaw),b=Math.sin(yaw),u=axis==='x'?a:b,v=axis==='x'?b:a;
  const scale=step*pixels*(major?referenceGrid.major:1)/unit;
  // At a fraction t of the distance to the horizon, reciprocal depth
  // scales as 1-t. Evaluate the spacing normal to this family of lines
  // on the central viewing ray, in CSS pixels as in the WebGPU shader.
  function opacity(t:number){
    if(!horizon)t=0;
    if(!s||t>=gridFarFraction)return 0;
    const inv=1-t;
    const spacing=scale*inv/Math.hypot(u,v/(s*inv));
    const angle=s*inv/Math.hypot(1,t*tan);
    const edge=Math.min(1,(gridFarFraction-t)/.2);
    return gridVisibility(spacing,angle,!!distance)*edge*edge*(3-2*edge);
  }
  return {horizon,opacity};
}

export function chartGrid(view:ParamView,center:Screen,visible:Screen,step:number){
  // A corner above the horizon has no ground intersection. Cap the far
  // footprint before inverting it so a grazing view still has a finite grid.
  const {distance,pitch,pixels,yaw,target=origin}=view,s=Math.sin(pitch);
  if(!(pixels>0&&step>0)||Math.abs(s)<=referenceGrid.orthographic[0])return [];
  const a=Math.cos(yaw),b=Math.sin(yaw);
  const horizon=distance?-distance*pixels*Math.tan(pitch):0;
  const groundDepth=distance?1+target.z/(distance*s):1;
  if(groundDepth<=0)return [];
  const corners=[-1,1].flatMap(x=>[-1,1].map(y=>{
    // Unlike placement, drawing the grid is well-defined even when the
    // plane is too close to edge-on to use as a positioning constraint.
    const sy=visible.y*y-center.y;
    const t=horizon?Math.max(1-1/near,Math.min(gridFarFraction,sy/horizon)):0;
    const scale=groundDepth/(pixels*(1-t));
    const u=(visible.x*x-center.x)*scale,h=((horizon?t*horizon:sy)*scale-Math.cos(pitch)*target.z)/s;
    return {x:target.x+a*u+b*h,y:target.y+b*u-a*h};
  }));
  const extent=(axis:Axis)=>{
    const values=corners.map(p=>Math.floor(p[axis]/step));
    return [Math.min(...values)-1,Math.max(...values)+2];
  };
  const [l,r]=extent('x'),[bottom,top]=extent('y');
  const lines:{a:Dot;b:Dot;axis:Axis;major:boolean}[]=[];
  function add(axis:Axis,from:number,to:number,point:(i:number)=>[Dot,Dot]){
    const stride=to-from>400?referenceGrid.major:1;
    if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||to-from>1400)return;
    for(let i=Math.ceil(from/stride)*stride;i<=to;i+=stride){
      const [a,b]=point(i);
      lines.push({a,b,axis,major:i%referenceGrid.major===0});
    }
  }
  add('x',l,r,i=>[{x:i*step,y:bottom*step,z:0},{x:i*step,y:top*step,z:0}]);
  add('y',bottom,top,i=>[{x:l*step,y:i*step,z:0},{x:r*step,y:i*step,z:0}]);
  return lines;
}
