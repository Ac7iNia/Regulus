import {Vector3,type Ray} from 'three/webgpu';
import {insideClips,type DisplayFace,type DisplayVector3} from '@projective3d/contracts';
import type {PublicationHit} from './pointVisibility';
import {planeExtent,planePatch} from './planePatch.ts';
import {PlaneDepth,planeInstances,compareDepth,type PlaneSupport} from './publicationPlanes.ts';

// Batch the watertight test used by Ray.intersectTriangle. On a tetrahedron
// the four faces use twelve corners but only four different vertices. Keep
// the same shear and edge products for membership. Depth, however, belongs
// to the supporting plane and must not depend on the particular triangle.
export function publicationFaces(faces:DisplayFace[]){
  const points:DisplayVector3[]=[],ids=new Map<string,number>();
  function index(p:DisplayVector3){
    const key=p.map(v=>Object.is(v,-0)?'-0':String(v)).join(',');
    let id=ids.get(key);
    if(id===undefined){id=points.length;points.push(p);ids.set(key,id);}
    return id;
  }
  const planes=planeInstances(faces);
  const depths=new Map<PlaneSupport,PlaneDepth>(),byFace=new Map<DisplayFace,PlaneDepth>();
  const domains=planes.map(({surface,support,normal})=>{
    let depth=depths.get(support);
    if(!depth)depths.set(support,depth=new PlaneDepth(support));
    byFace.set(surface,depth);
    const [a,b,c]=surface.vertices;
    const side=new Vector3(...normal).dot(support.normal)<0?-1:1;
    const patch=!surface.region||surface.region==='patch';
    const frame=patch?undefined:planePatch(surface);
    const extent=planeExtent(surface);
    const bottom=frame&&surface.region==='half'?new Vector3(...a).dot(frame.v):-extent;
    return {surface,depth,normal,side,frame,extent,bottom,a:patch?index(a):0,b:patch?index(b):0,c:patch?index(c):0};
  });
  const axes=[0,1,2].map(k=>Float64Array.from(points,p=>p[k]));
  const x=new Float64Array(points.length),y=new Float64Array(points.length);
  const hit=new Vector3();
  function compare(ray:Ray,a:PublicationHit,b:PublicationHit){
    const first=byFace.get(a.surface as DisplayFace),second=byFace.get(b.surface as DisplayFace);
    return first?compareDepth(ray,first,second,b.t):second?-compareDepth(ray,second,undefined,a.t):a.t-b.t;
  }
  function cast(ray:Ray,far:number,limit:number,recheck=false){
    const {direction,origin}=ray;
    const dx=Math.abs(direction.x),dy=Math.abs(direction.y),dz=Math.abs(direction.z);
    const k=dx>=dy&&dx>=dz?0:dy>=dz?1:2,d=direction.getComponent(k);
    const i=(k+(d>=0?1:2))%3,j=3-i-k;
    const sx=direction.getComponent(i)/d,sy=direction.getComponent(j)/d;
    const ox=origin.getComponent(i),oy=origin.getComponent(j),oz=origin.getComponent(k);
    const px=axes[i],py=axes[j],pz=axes[k];
    for(let h=0;h<pz.length;h++){
      const depth=pz[h]-oz;
      x[h]=(px[h]-ox)-sx*depth;
      y[h]=(py[h]-oy)-sy*depth;
    }
    for(const depth of depths.values())depth.update(ray,far,hit,recheck);
    const hits:PublicationHit[]=[];
    for(const {surface,a,b,c,normal,side,depth,frame,extent,bottom} of domains){
      const {position,t}=depth;
      if(!position)continue;
      if(frame){
        hit.fromArray(position);
        const v=hit.dot(frame.v);
        if(Math.abs(hit.dot(frame.u))>extent||Math.abs(v)>extent||v<bottom)continue;
      }else{
        const u=x[c]*y[b]-y[c]*x[b],v=x[a]*y[c]-y[a]*x[c],w=x[b]*y[a]-y[b]*x[a];
        if((u<0||v<0||w<0)&&(u>0||v>0||w>0)||!(u+v+w))continue;
      }
      const radius=Math.min(limit,surface.bounds??Infinity);
      if(Math.max(Math.abs(position[0]),Math.abs(position[1]),Math.abs(position[2]))>radius||
        surface.clip&&!insideClips(position,surface.clip))continue;
      hits.push({surface,t,distance:t,position,side:side*depth.side,primitive:0,chart:surface.id,
        sourceId:surface.ownerId??surface.id,opacity:surface.opacity??.28,occlude:!!surface.occlude,normal,valid:true});
    }
    return hits;
  }
  return {cast,compare,planes,byFace};
}
