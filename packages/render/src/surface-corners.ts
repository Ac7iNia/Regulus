import {Vector3} from 'three/webgpu';
import type {DisplayMap} from '@projective3d/contracts';

type Patch=Pick<DisplayMap,'vertices'|'indices'|'normals'>;

// A sampled singular vertex has no preferred normal. WebGPU normalizes
// vertex normals before interpolation, so an all-zero vector can darken
// its entire incident strip. Give each corner a one-sided limit, retaining
// the shared mathematical indices for queries, clipping and publication.
export function shadeCorners(m:Patch):Patch{
  const {vertices:v,indices:I,normals:g}=m;
  if(!I.length||!g.length||v.length!==g.length)return m;
  const zero=(a:number)=>g[a]===0&&g[a+1]===0&&g[a+2]===0;
  let i=0;
  while(i<g.length&&!zero(i))i+=3;
  if(i===g.length)return m;
  let count=0;
  for(const id of I)if(zero(3*id))count++;
  if(!count||count>131072)return m;
  const vertices=v instanceof Float32Array?new Float32Array(v.length+count*3):new Float64Array(v.length+count*3);
  const normals=new Float32Array(vertices.length),indices=new Uint32Array(I);
  vertices.set(v);normals.set(g);
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),limit=new Vector3();
  let tail=v.length;
  for(let j=0;j<I.length;j+=3){
    const u=3*I[j],w=3*I[j+1],t=3*I[j+2];
    if(!zero(u)&&!zero(w)&&!zero(t))continue;
    a.fromArray(v,u);b.fromArray(v,w);c.fromArray(v,t);
    limit.crossVectors(b.sub(a),c.sub(a)).normalize();
    for(let k=j;k<j+3;k++){
      const p=3*I[k];
      if(!zero(p))continue;
      indices[k]=tail/3;
      for(let d=0;d<3;d++)vertices[tail+d]=v[p+d];
      limit.toArray(normals,tail);
      tail+=3;
    }
  }
  return {vertices,indices,normals};
}
