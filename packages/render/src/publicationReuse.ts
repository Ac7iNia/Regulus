import type {ProjectionRequest} from './publicationJob';
import type {CoverageCache} from './publicationSurfaces';
import {publicationFootprint} from './publicationFootprint.ts';

// Store immutable sets of projected outlines per viewport. Never
// reuse the colors, normals or sampled strokes on a new document revision.
export function coverageKey({snapshot,camera,width,height,crop,scale,options,lighting,light}:ProjectionRequest){
  const {faces,spheres,surfaces,maps}=snapshot;
  const sheets=[...faces,...spheres??[],...surfaces??[],...maps?.filter(m=>m.kind==='surface')??[]];
  const geometry=sheets.map(({color,shading,wireStyle,wireDensity,...sheet})=>sheet);
  const {region,regionSize}=options;
  return {camera,width,height,crop,scale,region,regionSize,lighting,balanced:!!light?.balanced,geometry};
}
type Key=ReturnType<typeof coverageKey>;
function same(a:unknown,b:unknown):boolean{
  if(Object.is(a,b))return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Object.getPrototypeOf(a)!==Object.getPrototypeOf(b))return false;
  if(ArrayBuffer.isView(a)&&ArrayBuffer.isView(b)){
    if(a.byteLength!==b.byteLength)return false;
    const x=new Uint8Array(a.buffer,a.byteOffset,a.byteLength),y=new Uint8Array(b.buffer,b.byteOffset,b.byteLength);
    for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;
    return true;
  }
  if(Array.isArray(a))return Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>same(v,b[i]));
  const keys=Object.keys(a) as (keyof typeof a)[];
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
}
export function coverageSlot(limit=32*1024*1024){
  const slots:{key:Key;value:CoverageCache;bytes:number}[]=[];
  let size=0;
  return {
    get(key:Key):CoverageCache{
      const index=slots.findIndex(s=>same(s.key,key));
      if(index<0)return {issues:[]};
      const [hit]=slots.splice(index,1);
      slots.unshift(hit);
      return hit.value;
    },
    set(key:Key,value?:CoverageCache){
      const index=slots.findIndex(s=>same(s.key,key));
      if(index>=0)size-=slots.splice(index,1)[0].bytes;
      let count=0;
      if(!value?.regions)return;
      for(const paths of value.regions.values())for(const p of paths)if((count+=p.length)>150000)return;
      const bytes=publicationFootprint({key,value},limit);
      if(bytes>limit)return;
      while(slots.length>=4||size+bytes>limit)size-=slots.pop()!.bytes;
      slots.unshift({key,value,bytes});size+=bytes;
    },
    clear(){slots.length=0;size=0;}
  };
}
