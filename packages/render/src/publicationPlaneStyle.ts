import {PerspectiveCamera,Vector3,type OrthographicCamera} from 'three/webgpu';
import {clipSegments,type DisplayFace} from '@projective3d/contracts';
import {facePolygon} from './planePatch.ts';
import {publicationCircle} from './publicationDetail.ts';
import type {VectorInk} from './publicationLines.ts';
import type {Crop} from './publication';

type Point=[number,number];
type Camera=OrthographicCamera|PerspectiveCamera;

// Keep the real edges separate. Closing a clipped polygon would draw
// false borders at the page, the near plane or an occluder.
export function planeEdges(surface:DisplayFace,camera:Camera,width:number,height:number,crop:Crop,
  limit:number,padding:number,scale:number){
  const paths:VectorInk['paths']=[];
  const spheres=surface.clip?.flatMap(c=>c.shape==='sphere'?[c]:[]);
  const polygon=facePolygon(spheres?.length?{...surface,clip:surface.clip?.filter(c=>c.shape!=='sphere')}:surface,limit);
  const [o,u,v]=surface.vertices.map(p=>new Vector3(...p));
  const normal=u.sub(o).cross(v.sub(o)).normalize();
  const back=camera instanceof PerspectiveCamera?camera.position.clone().sub(o):new Vector3().setFromMatrixColumn(camera.matrixWorld,2);
  const side=normal.dot(back)>0?-1:1;
  const depth=(p:Vector3)=>-p.clone().applyMatrix4(camera.matrixWorldInverse).z;
  const project=(p:Vector3):Point=>{
    const q=p.project(camera);
    return [(1+q.x)*width/2-crop.left,(1-q.y)*height/2-crop.top];
  };
  function edge(a:Vector3,b:Vector3){
    const da=depth(a),db=depth(b);
    if(Math.max(da,db)<camera.near||Math.min(da,db)>camera.far)return;
    const at=(p:Vector3,z:number)=>z<camera.near||z>camera.far?
      a.clone().lerp(b,((z<camera.near?camera.near:camera.far)-da)/(db-da)):p.clone();
    const p=project(at(a,da)),q=project(at(b,db));
    let lo=0,hi=1;
    for(let j=0;j<2;j++){
      const d=q[j]-p[j],bound=j?crop.height:crop.width;
      if(!d){if(p[j]<-padding||p[j]>bound+padding)hi=0;continue;}
      const from=(-padding-p[j])/d,to=(bound+padding-p[j])/d;
      lo=Math.max(lo,Math.min(from,to));hi=Math.min(hi,Math.max(from,to));
    }
    if(!(lo<hi))return;
    const point=(t:number):Point=>[p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])];
    const start=point(lo),end=point(hi);
    if(start[0]!==end[0]||start[1]!==end[1])paths.push([start,end]);
  }
  for(let i=0;i<polygon.length;i++){
    const a=polygon.at(i-1)!,b=polygon[i];
    if(!spheres?.length)edge(a,b);
    else for(const [p,q] of clipSegments(a.toArray(),b.toArray(),spheres))edge(new Vector3(...p),new Vector3(...q));
  }
  for(const sphere of spheres??[]){
    const center=new Vector3(...sphere.center),distance=normal.dot(center.clone().sub(o));
    const r2=(sphere.radius-Math.abs(distance))*(sphere.radius+Math.abs(distance));
    if(!(r2>0))continue;
    center.addScaledVector(normal,-distance);
    // Use the rational-arc deviation bound in screen space. The visible
    // layer mask supplies the patch sides and excludes all occluded pieces.
    const circle=publicationCircle({id:surface.id,color:surface.color??'#7797c7',center:center.toArray(),normal:normal.toArray(),
      radius:Math.sqrt(r2),bounds:surface.bounds,clip:surface.clip?.filter(c=>c!==sphere)},
      camera,width,height,scale*2,limit,padding);
    const at=(i:number)=>new Vector3().fromArray(circle.vertices,3*circle.indices[i]);
    for(let i=0;i<circle.indices.length;i+=2)edge(at(i),at(i+1));
  }
  return {paths,side};
}

// Model floating source-over and two common 8-bit rasterisation paths.
// Reusing the ideal opacity increment for every nested inset can accumulate
// many levels of rounding error. At each requested alpha, try neighbouring
// source codes on both sides of the 255/256 quantisation thresholds.
function fadeLevels(opacity:number,steps:number){
  let exact=0,up=0,nearest=0;
  return Array.from({length:steps},(_,i)=>{
    const target=255*opacity*(i+1)/steps;
    const ideal=Math.max(0,(target-exact)/(255-exact));
    let best=Infinity,next=exact,nextUp=up,nextNearest=nearest,alpha=ideal;
    const code=Math.round(ideal*255);
    for(let m=Math.max(0,code-2);m<=Math.min(255,code+2);m++){
      for(const candidate of [m/255,(m/255+m/256)/2,(m/255+(m+1)/256)/2,ideal]){
        const x=Number(candidate.toFixed(6));
        const a=exact+(255-exact)*x;
        if(Math.abs(a-target)>.65)continue;
        const b=up+Math.ceil((255-up)*Math.floor(255*x)/255);
        const c=nearest+Math.round((255-nearest)*Math.min(255,Math.floor(256*x))/255);
        const error=Math.max(Math.abs(a-target),Math.abs(b-target),Math.abs(c-target));
        if(error<best||error===best&&Math.abs(a-target)<Math.abs(next-target)){
          best=error;alpha=x;next=a;nextUp=b;nextNearest=c;
        }
      }
    }
    exact=next;up=nextUp;nearest=nextNearest;
    return alpha;
  });
}

function fadeLines(surface:DisplayFace,camera:Camera,width:number,height:number,crop:Crop,limit:number,radius:number,scale:number){
  const {paths,side}=planeEdges(surface,camera,width,height,crop,limit,radius,scale);
  return paths.map(([[x,y],[a,b]])=>{
    const k=side/Math.hypot(a-x,b-y);
    const u=(y-b)*k,v=(a-x)*k;
    return {u,v,w:u*x+v*y};
  });
}

// The layered PDF sampler needs the actual opacity on this ray, for both
// the plane's soft mask and any foreground layer's colour compensation.
export function planeFadeAt(surface:DisplayFace,camera:Camera,width:number,height:number,crop:Crop,
  limit:number,pointScale:number,scale:number){
  const radius=24*pointScale,lines=fadeLines(surface,camera,width,height,crop,limit,radius,scale);
  return (x:number,y:number)=>{
    let distance=radius;
    for(const {u,v,w} of lines)distance=Math.min(distance,u*x+v*y-w);
    const t=Math.max(0,distance/radius);
    return t*t*(3-2*t);
  };
}

// Place nested, convex screen-space insets over the same visibility mask.
// Each step pays only the additional source-over opacity. Disjoint ribbons
// would leave antialiasing cracks. This approximates the shader's local
// derivative, particularly on oblique, curved and perspective boundaries.
export function planeFadeInk(surface:DisplayFace,clips:VectorInk['paths'],originId:string,opacity:number,color:string,
  camera:Camera,width:number,height:number,crop:Crop,limit:number,pointScale:number,scale:number):VectorInk[]{
  const radius=24*pointScale,lines=fadeLines(surface,camera,width,height,crop,limit,radius,scale);
  if(!lines.length)return [{color,originId,opacity,paths:clips}];
  let budget=48_000_000;
  const items:VectorInk[]=[];
  const steps=Math.max(1,Math.ceil(opacity*100));
  const levels=fadeLevels(opacity,steps);
  for(let i=1;i<=steps;i++){
    // Invert smoothstep at each half-level. Quantisation of the profile
    // costs <= 1.275/255, and source adjustment <= .65/255 in float.
    const t=.5-Math.sin(Math.asin(1-(2*i-1)/steps)/3);
    const distance=t*radius;
    let polygon:Point[]=[[0,0],[crop.width,0],[crop.width,crop.height],[0,crop.height]];
    for(const {u,v,w} of lines){
      if((budget-=polygon.length)<0)throw Error(originId+' 的平面渐隐超出细分预算');
      const next:Point[]=[];
      let a=polygon.at(-1)!,s=u*a[0]+v*a[1]-w-distance;
      for(const b of polygon){
        const d=u*b[0]+v*b[1]-w-distance;
        if((s<0&&d>0)||(s>0&&d<0)){
          const k=s/(s-d);
          next.push([a[0]+k*(b[0]-a[0]),a[1]+k*(b[1]-a[1])]);
        }
        if(d>=0)next.push(b);
        a=b;s=d;
      }
      if(next.length<3){
        // Keep a very narrow component even if the first inset is empty.
        if(!items.length)items.push({color,originId,opacity:opacity/(2*steps),paths:clips});
        return items;
      }
      polygon=next;
    }
    items.push({color,originId,opacity:levels[i-1],paths:[polygon],clips});
  }
  return items;
}
