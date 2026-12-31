import type {DisplayVector3 as Vec,PointShape} from '@projective3d/contracts';
import {BufferGeometry,Color,DynamicDrawUsage,Float32BufferAttribute,InstancedBufferAttribute,
  type Matrix4,type MeshBasicNodeMaterial,type Vector3} from 'three/webgpu';
import {attribute,positionGeometry,varying} from 'three/tsl';
import {screenPoint,unitsPerPixel} from './screen-size.ts';

export const hollowRadius=.6;
export function pointMode(shape?:PointShape){return shape==='hollow'?1:shape==='octahedron'?2:0;}
type Facet={vertices:Vec[];normal:Vec;light:number};
const facets:Facet[]=[];
for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]){
  const vertices:Vec[]=[[x,0,0],[0,y,0],[0,0,z]];
  if(x*y*z<0)vertices.reverse();
  const normal:Vec=[x,y,z];
  // A soft directional tint in linear colour space. Each planar facet
  // has a constant normal, independent of the view and the marker size.
  const cosine=(-3*x-4*y+8*z)/Math.sqrt(3*89);
  facets.push({vertices,normal,light:.69+.31*cosine});
}

// One instanced batch, including the existing far-to-near transparency
// pass. The disk and the eight outward faces share one GPU allocation.
export function pointGeometry(){
  const positions:number[]=[0,0,0],colors:number[]=[1,1,1],indices:number[]=[];
  for(let i=0;i<32;i++){
    const theta=i*Math.PI/16;
    positions.push(Math.cos(theta),Math.sin(theta),0);colors.push(1,1,1);
    indices.push(0,i+1,1+(i+1)%32);
  }
  for(const f of facets)for(const p of f.vertices){
    indices.push(positions.length/3);positions.push(...p);colors.push(f.light,f.light,f.light);
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new Float32BufferAttribute(colors,3));
  geometry.setAttribute('isOctahedron',new Float32BufferAttribute(new Float32Array(positions.length/3).fill(1,33),1));
  geometry.setIndex(indices);
  return geometry;
}
export function pointBuffer(geometry:BufferGeometry,capacity:number){
  geometry.setAttribute('pointMode',new InstancedBufferAttribute(new Float32Array(capacity),1).setUsage(DynamicDrawUsage));
}
export function glyphMaterial(m:MeshBasicNodeMaterial){
  const mode=attribute('pointMode','float'),facet=attribute('isOctahedron','float');
  const xy=varying(positionGeometry.xy);
  m.vertexColors=true;
  m.maskNode=mode.greaterThan(1.5).select(facet.greaterThan(.5),facet.lessThan(.5).and(
    mode.lessThan(.5).or(xy.dot(xy).greaterThanEqual(hollowRadius*hollowRadius))));
}

function extent(x:number,y:number,z:number){
  return Math.sqrt(1-Math.min(x*x,y*y,z*z));
}
export function glyphMatrix(target:Matrix4,camera:Parameters<typeof screenPoint>[1],height:number,
  position:Vector3,radius:number,shape?:PointShape){
  if(shape!=='octahedron')return screenPoint(target,camera,height,position,radius);
  const e=camera.matrixWorldInverse.elements;
  const depth=-(position.x*e[2]+position.y*e[6]+position.z*e[10]+e[14]);
  const scale=unitsPerPixel(camera,height,depth)*radius/extent(e[2],e[6],e[10]);
  return target.makeScale(scale,scale,scale).setPosition(position);
}

const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
// Project the same regular octahedron for the plane view and vector page.
export function pointFacets(x:number,y:number,radius:number,color:string,u:Vec,v:Vec,n:Vec){
  const r=radius/extent(...n);
  return facets.filter(f=>dot(f.normal,n)>0).map(f=>({
    color:'#'+new Color(color).multiplyScalar(f.light).getHexString(),
    path:f.vertices.map(p=>[x+r*dot(p,u),y-r*dot(p,v)] as [number,number])
  }));
}
