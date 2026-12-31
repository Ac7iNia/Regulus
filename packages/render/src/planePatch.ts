import {Vector3,Vector4,type Mesh} from 'three/webgpu';
import type {DisplayFace} from '@projective3d/contracts';

// An oblique local box may reach sqrt(3) times its enclosing world radius
// along a plane axis. Keep rendering, selection and publication in sync.
export const planeExtent=(f:DisplayFace)=>Math.max(200,Math.sqrt(3)*(f.bounds??0));

// Keep plane materials shareable. Store signed distances to the real
// boundaries, never the internal diagonal used to triangulate a quad.
export function setPlaneStyle(mesh:Mesh,f:DisplayFace,limit=Infinity){
  if(!f.planeFade&&!f.planeBorder)return;
  const vector=(key:string):Vector4=>mesh.userData[key]??=new Vector4();
  const clip=f.clip?.find(c=>c.shape!=='plane');
  // A plane owns one local range in addition to the viewport box.
  // Negative radius denotes a sphere, zero denotes no local clip.
  if(clip)vector('planeRange').set(...clip.center,clip.shape==='box'?clip.radius:-clip.radius);
  else vector('planeRange').set(0,0,0,f.bounds??0);
  const points=f.vertices.map(p=>new Vector3(...p));
  const u=points[1].clone().sub(points[0]).normalize(),n=u.clone().cross(points[2].clone().sub(points[0])).normalize();
  const v=n.clone().cross(u);
  vector('planeU').set(u.x,u.y,u.z,f.region==='patch'||!f.region?1e20:planeExtent(f));
  vector('planeV').set(v.x,v.y,v.z,Number.isFinite(limit)?limit:1e20);
  const count=f.region==='full'?0:f.region==='half'?1:3;
  for(let i=0;i<3;i++){
    const edge=vector('planeEdge'+i);
    if(i>=count){edge.set(0,0,0,1e20);continue;}
    const a=points[i],inward=n.clone().cross(points[(i+1)%3].clone().sub(a)).normalize();
    edge.set(inward.x,inward.y,inward.z,-inward.dot(a));
  }
}

export function planePatch(f:DisplayFace){
  const [a,b,c]=f.vertices.map(p=>new Vector3(...p));
  const u=b.sub(a).normalize(),n=u.clone().cross(c.sub(a)).normalize(),v=n.clone().cross(u).normalize();
  const o=n.clone().multiplyScalar(n.dot(a)),r=planeExtent(f),min=f.region==='half'?Math.max(-r,v.dot(a)):-r;
  const polygon=min>=r?[]:[[-r,min],[r,min],[r,r],[-r,r]].map(([x,y])=>o.clone().addScaledVector(u,x).addScaledVector(v,y));
  return {u,v,polygon};
}

export function clipPolygon(vertices:Vector3[],distance:(p:Vector3)=>number){
  const out:Vector3[]=[];
  if(vertices.length){
    let a=vertices.at(-1)!,s=distance(a);
    for(const b of vertices){
      const t=distance(b);
      if(s*t<0)out.push(a.clone().lerp(b,s/(s-t)));
      if(t>=0)out.push(b);
      a=b;s=t;
    }
  }
  return out;
}

// Visible support of the face in world space. A spherical boundary is
// approximated from outside so a visible sliver cannot trigger an arrow.
export function facePolygon(f:DisplayFace,limit:number){
  let poly=f.region&&f.region!=='patch'?planePatch(f).polygon:f.vertices.map(p=>new Vector3(...p));
  const local=Math.min(limit,f.bounds??Infinity),clips=[...f.clip??[]];
  if(Number.isFinite(local))clips.push({shape:'box',radius:local,center:[0,0,0]});
  for(const c of clips){
    if(poly.length<3)return [];
    if(c.shape==='plane'){
      const n=new Vector3(...c.normal);
      poly=clipPolygon(poly,v=>v.dot(n)-c.offset);
    }else if(c.shape==='box'){
      for(const i of [0,1,2])for(const k of [-1,1])
        poly=clipPolygon(poly,v=>c.radius-k*(v.getComponent(i)-c.center[i]));
    }else{
      if(c.outside)continue;
      const [a,b,g]=f.vertices.map(p=>new Vector3(...p)),center=new Vector3(...c.center);
      const u=b.sub(a).normalize(),n=u.clone().cross(g.sub(a)).normalize();
      const v=n.clone().cross(u),r2=c.radius**2-n.dot(a.sub(center))**2;
      if(r2<=0)return [];
      for(let i=0;i<96;i++){
        const t=i*Math.PI/48,d=u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v,Math.sin(t));
        const h=Math.sqrt(r2)+center.dot(d);
        poly=clipPolygon(poly,p=>h-p.dot(d));
      }
    }
  }
  return poly;
}
