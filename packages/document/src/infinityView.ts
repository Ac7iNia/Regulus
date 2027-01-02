import type {Bounds as WindowRect} from './persistence.ts';

type Axis=[number,number,number];
export type InfinityView={
  chart:'XY'|'YZ'|'ZX';
  basis?:Axis[];
  camera:{x:number;y:number;span:number};
  layers:Record<string,boolean>;
  hidden:string[];
  labels:Record<string,[number,number]>;
  rect?:WindowRect;
};

// The basis is a floating-point display rotation, never an exact geometric frame.
export function readInfinityBasis(raw:unknown):Axis[]{
  const fail=()=>new Error('无穷远平面坐标基无效');
  if(!Array.isArray(raw)||raw.length!==3)throw fail();
  const axes=Array.from(raw,(v):Axis=>{
    if(!Array.isArray(v)||v.length!==3||![v[0],v[1],v[2]].every(Number.isFinite))throw fail();
    return [v[0],v[1],v[2]];
  });
  const [a,b,c]=axes,tolerance=1e-8;
  const dot=(u:Axis,v:Axis)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
  if(axes.some(u=>Math.abs(dot(u,u)-1)>tolerance)||Math.abs(dot(a,b))>tolerance||
    Math.abs(dot(b,c))>tolerance||Math.abs(dot(c,a))>tolerance||
    dot([a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],c)<=0)throw fail();
  return axes;
}
