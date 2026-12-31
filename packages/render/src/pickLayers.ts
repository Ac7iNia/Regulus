import type {DisplaySnapshot,DisplayVector3} from '@projective3d/contracts';
import {WebGLCoordinateSystem,type OrthographicCamera,type PerspectiveCamera,type Raycaster,type Vector2} from 'three/webgpu';
import {pickDepth,pickThrough,tiedDepth} from './pickDepth.ts';
export {pickThrough,depthSlack} from './pickDepth.ts';

export function visibleDepth(z:number,camera:PerspectiveCamera|OrthographicCamera){
  return z>=(camera.coordinateSystem===WebGLCoordinateSystem?-1:0)&&z<=1;
}

// Start all depth candidates on the visible near plane. A perspective
// ray's distance to that plane varies across the viewport.
export function setPickingRay(caster:Raycaster,ndc:Vector2,camera:PerspectiveCamera|OrthographicCamera){
  caster.setFromCamera(ndc,camera);
  caster.ray.origin.set(ndc.x,ndc.y,camera.coordinateSystem===WebGLCoordinateSystem?-1:0).unproject(camera);
  const {direction:d}=caster.ray,e=camera.matrixWorld.elements;
  const cosine=-(d.x*e[8]+d.y*e[9]+d.z*e[10]);
  caster.far=(camera.far-camera.near)/cosine;
}

// Rebuild once per snapshot. Ignore just the affected surface, not separate
// points or strokes such as the edges of a polyhedron or triangle.
export function passThroughSurfaces(snapshot:Pick<DisplaySnapshot,'faces'|'surfaces'|'spheres'|'maps'>){
  const ids=new Set<string>();
  for(const items of [snapshot.faces,snapshot.spheres,snapshot.surfaces])
    for(const s of items??[])if(pickThrough(s))ids.add(s.id);
  for(const m of snapshot.maps??[])if(m.kind==='surface'&&pickThrough(m))ids.add(m.ownerId??m.id);
  return ids;
}

export type LayerHit={
  id:string;position:DisplayVector3;distance:number;
  opaque?:boolean;stroke?:boolean;plane?:boolean;patch?:boolean;overlay?:boolean;
};

// In a sheet the SVG paint order already puts the front hit first. In 3D
// the same rule applies after sorting by ray distance and resolving ties.
export function planeChoices<T>(ordered:T[],plane:(item:T)=>boolean){
  if(ordered.length<2)return ordered;
  if(plane(ordered[0]))return ordered.slice(0,1);
  return ordered.filter(h=>!plane(h));
}

// Pick against rendered depth, never the order of objects in the document.
// Only applied to ray hits. Coincidence in pixels does not imply incidence.
export function pickLayers(hits:readonly LayerHit[],accept:(id:string)=>boolean,nearby?:string[],far=Infinity){
  const byId=new Map<string,LayerHit>();
  const depth=pickDepth();
  for(const h of hits){
    if(!Number.isFinite(h.distance)||h.distance<0||h.distance>far)continue;
    if(h.opaque)depth.block(h.distance);
    const prev=byId.get(h.id);
    if(!prev||prev.distance>h.distance)byId.set(h.id,h);
  }
  const visible=[...byId.values()].filter(h=>(h.overlay||depth.visible(h.distance))&&accept(h.id));
  const strokes=visible.filter(h=>h.stroke);
  const ordered=(strokes.length?strokes:visible).sort((a,b)=>a.distance-b.distance);
  // A bounded triangle on its carrier plane has priority for a visual tie.
  const first=ordered.findIndex(h=>h.patch&&tiedDepth(h.distance,ordered[0].distance));
  if(first>0)ordered.unshift(...ordered.splice(first,1));
  // In crowded drawings exact snapping uses all nearby carriers. Removing
  // planes from that list could lose triple intersections or feet.
  if(nearby)for(const h of ordered)nearby.push(h.id);
  return planeChoices(ordered,h=>!!h.plane);
}
