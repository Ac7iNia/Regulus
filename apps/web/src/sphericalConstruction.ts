import {previewSphereCircle} from '@projective3d/basic';
import type {DisplayVector3 as Vec} from '@projective3d/contracts';
import type {ConstructionGuide} from '@projective3d/render';
import {along,chain,cross,dot,sub,unit} from './guideGeometry.ts';

const tools=new Map([
  ['Point','SpherePoint'],['Line','GreatCircle'],['CircleCenterPointPlane','SphereCircle'],['Distance','SphericalDistance']
]);
export const sphericalTool=(id:string|null)=>id?tools.get(id):undefined;
export function sphericalPrompt(tool:string,next:boolean){
  if(tool==='SpherePoint')return '球面点 | 单击球面定位, 或输入经纬度';
  if(tool==='SphereCircle')return next?'球面圆 | 请选择圆周上的一点':'球面圆 | 请选择球面圆心';
  return (tool==='GreatCircle'?'大圆':'球面距离')+(next?' | 请选择球面上的第二点':' | 请选择球面上的第一点');
}

// Screen picks should pass through unrelated points (especially the center).
// The construction still checks incidence exactly, including object-tree picks.
export function nearSphereForPick(p:Vec,ball:{center:Vec;radius:number}){
  const distance=Math.hypot(...sub(p,ball.center));
  const scale=Math.max(Math.hypot(...p),Math.hypot(...ball.center),ball.radius);
  return distance>0&&Math.abs(distance-ball.radius)<=64*Number.EPSILON*scale;
}

// Pick the chart facing the cursor to keep both parameters bounded by 1.
// These are user inputs, not a rounded Cartesian point or a sampled vertex.
export function sphereChart(p:Vec,ball:{center:Vec;radius:number}){
  const [x,y,z]=sub(p,ball.center),r=Math.hypot(x,y,z);
  if(!(r>0&&Number.isFinite(r)))return;
  const denominator=r+Math.abs(z);
  // At the equator resolve the tie antipodally, so opposite rays keep
  // opposite exact images even after the two chart inputs are rounded.
  const south=z<0||z===0&&(x<0||x===0&&y<0);
  return [(x/denominator).toFixed(9),(y/denominator).toFixed(9),south?'-1':'1'];
}

// Hover angles, circles and arcs are view hints only. A click keeps a sphere
// attachment seed or an existing point ID and never submits this tessellation.
export function sphereGuide(ball:{center:Vec;radius:number},tool:string,cursor:Vec,first:Vec|undefined,onPoint:boolean,helpers:boolean){
  const guide:ConstructionGuide={kind:onPoint?'point':'path',cursor,dots:[],strokes:[]};
  const o=ball.center,r=ball.radius,v=sub(cursor,o),xy=Math.hypot(v[0],v[1]);
  const degrees=(angle:number)=>(angle*180/Math.PI).toFixed(1)+'°';
  guide.caption=(xy?'经度 '+degrees(Math.atan2(v[1],v[0]))+'  ':'')+'纬度 '+degrees(Math.atan2(v[2],xy));
  if(helpers)guide.helpers=[
    {a:o,b:along(o,[0,0,1],r),arrow:true},{a:o,b:along(o,[1,0,0],r),arrow:true},{a:o,b:cursor}
  ];
  if(!first)return guide;
  guide.dots.push(first);
  const circle=previewSphereCircle(ball,first,cursor,tool==='SphereCircle');
  if(!circle)return guide;
  const {normal,center,radius}=circle,arc=tool==='SphericalDistance';
  const u=unit(sub(arc?first:cursor,center));
  if(!u)return guide;
  const w=cross(normal,u),angle=arc?Math.atan2(dot(v,w),dot(v,u)):2*Math.PI;
  chain(guide,Array.from({length:arc?73:145},(_,i)=>{
    const t=angle*i/(arc?72:144);
    return along(center,u,radius*Math.cos(t),w,radius*Math.sin(t));
  }),false);
  return guide;
}
