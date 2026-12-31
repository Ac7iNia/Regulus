import {OrthographicCamera,PerspectiveCamera,Vector3,type Ray} from 'three/webgpu';
import {clipSegments,type DisplayRegion,type DisplayPoint,type DisplaySnapshot,type DisplayVector3 as Vec} from '@projective3d/contracts';
import {circlePath} from './strokePatterns.ts';

type Camera=PerspectiveCamera|OrthographicCamera;
type Edge={a:Vector3;b:Vector3;x:number;y:number;dx:number;dy:number;length2:number;w:number;v:number};

function carrier(s:DisplaySnapshot,id:string,camera:Camera){
  const circle=s.circles?.find(c=>c.id===id);
  if(circle)return circlePath(circle);
  const map=s.maps?.find(m=>m.kind==='curve'&&m.id===id);
  if(map)return map;
  // A strict isogonal line image may drop to degree one while retaining
  // its curve ID. Match the same finite frustum interval as screenLine.
  const line=s.segments?.find(e=>e.id===id&&e.extent==='line');
  if(line){
    const a=new Vector3(...line.endpoints[0]),u=new Vector3(...line.endpoints[1]).sub(a).normalize();
    const centre=a.addScaledVector(u,camera.position.clone().sub(a).dot(u));
    const ends=[-1,1].flatMap(k=>centre.clone().addScaledVector(u,k*camera.far*2).toArray());
    return {vertices:ends,indices:[0,1],bounds:line.bounds,clip:line.clip};
  }
}

// Build screen-space chords once, while the camera is fixed for the gesture.
// The returned position is a *seed* for the original analytic carrier. In
// particular it is never used as either a point definition or an incidence.
export function startCurveDrag(snapshot:DisplaySnapshot,point:DisplayPoint,camera:Camera,height:number,limit=Infinity,
  hiddenCarrier?:(id:string,revision:number)=>DisplaySnapshot|undefined){
  if(!point.curveId||height<=0)return;
  if(!point.position.every(Number.isFinite)||!Number.isFinite(height))return ()=>undefined;
  let path=carrier(snapshot,point.curveId,camera);
  if(!path&&hiddenCarrier){
    const source=hiddenCarrier(point.curveId,snapshot.revision);
    if(!source||source.revision!==snapshot.revision)return ()=>undefined;
    path=carrier(source,point.curveId,camera);
  }
  if(!path)return;
  const {vertices,indices}=path,clips:DisplayRegion[]=[...path.clip??[]];
  const radius=Math.min(path.bounds??Infinity,limit);
  if(Number.isFinite(radius))clips.push({shape:'box',center:[0,0,0],radius});
  const vertex=(i:number):Vec=>[vertices[3*i],vertices[3*i+1],vertices[3*i+2]];
  const perspective=camera instanceof PerspectiveCamera;
  const scale=height*camera.projectionMatrix.elements[5]/2;
  const eye=camera.matrixWorldInverse,edges:Edge[]=[];
  const e=eye.elements;
  const toEye=(v:Vector3)=>{
    const {x,y,z}=v.sub(camera.position);
    return v.set(x*e[0]+y*e[4]+z*e[8],x*e[1]+y*e[5]+z*e[9],x*e[2]+y*e[6]+z*e[10]);
  };
  for(let i=0;i<indices.length;i+=2)for(const [p,q] of clipSegments(vertex(indices[i]),vertex(indices[i+1]),clips)){
    const a=toEye(new Vector3(...p)),b=toEye(new Vector3(...q));
    // Never project a chord across the eye: unbounded curves frequently
    // leave the frustum on one side and re-enter from the opposite side.
    const near=-camera.near,far=-camera.far;
    if(a.z>near&&b.z>near||a.z<far&&b.z<far)continue;
    if(a.z>near||a.z<far)a.lerp(b,((a.z>near?near:far)-a.z)/(b.z-a.z));
    if(b.z>near||b.z<far)b.lerp(a,((b.z>near?near:far)-b.z)/(a.z-b.z));
    const w=perspective?-a.z:1,v=perspective?-b.z:1;
    const x=scale*a.x/w,y=scale*a.y/w,dx=scale*b.x/v-x,dy=scale*b.y/v-y;
    const length2=dx*dx+dy*dy;
    if(length2>0&&Number.isFinite(length2))edges.push({a,b,x,y,dx,dy,length2,w,v});
  }
  if(!edges.length)return;
  const previous=toEye(new Vector3(...point.position));
  const screen=new Vector3(),candidate=new Vector3(),chosen=new Vector3();
  return (ray:Ray,pixels:number)=>{
    if(!Number.isFinite(ray.origin.lengthSq()+ray.direction.lengthSq()+pixels)||!ray.direction.lengthSq()||pixels<0)return;
    if(perspective)screen.copy(ray.direction).transformDirection(eye);
    else toEye(screen.copy(ray.origin));
    if(perspective&&screen.z>=0)return;
    const factor=perspective?scale/-screen.z:scale;
    const px=screen.x*factor,py=screen.y*factor;
    const units=(perspective?-previous.z:1)/scale;
    let best=Infinity;
    for(const {a,b,x,y,dx,dy,length2,w,v} of edges){
      const rx=px-x,ry=py-y;
      const t=Math.max(0,Math.min(1,(dx*rx+dy*ry)/length2));
      const error=(rx-t*dx)**2+(ry-t*dy)**2;
      if(error>=best)continue;
      // Undo the perspective division before interpolation. Prefer the
      // current strand where distant pieces overlap in projection.
      candidate.lerpVectors(a,b,t*w/((1-t)*v+t*w));
      const excess=Math.max(0,candidate.distanceTo(previous)/units-2*pixels-4);
      const score=error+0.01*excess*excess;
      if(score<best){best=score;chosen.copy(candidate);}
    }
    if(Number.isFinite(best)){
      previous.copy(chosen);
      return chosen.applyMatrix4(camera.matrixWorld).toArray();
    }
  };
}
