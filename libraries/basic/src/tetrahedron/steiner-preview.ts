import type {Equation,ToolSpecification} from '@projective3d/contracts';
import {compute,displayVertices,surfaceResolution} from '@projective3d/library';
import {previewQuartic} from './tet-quartics.ts';

// A plane u0+u1+u2+u3=0 maps to the Steiner surface by x_i=p_i u_i².
// For an interior triple point the denominator never vanishes. For exterior
// points retain the implicit sampler, which handles the pole and clipping.
const charts=new WeakMap<Equation,readonly string[]>();
export function steinerChart(surface:Equation,weights:readonly string[]){
  charts.set(surface,weights);
  return surface;
}

// Three faces of a cube modulo antipodal identification cover RP² once.
// Weld along chart boundaries only. Each double line has two preimages
// with distinct tangent planes, even though both occupy the same pixels.
function mesh(points:number[][],p:number[],n:number){
  const vertices=new Float64Array(3*(12*n*n+1)),indices=new Uint32Array(72*n*n);
  const seams=new Map<number,number>(),span=2*n+1;
  let count=0,cursor=0;
  function vertex(x:number,y:number,z:number,boundary:boolean){
    if(boundary){
      const key=Math.abs((x*span+y)*span+z);
      const previous=seams.get(key);
      if(previous!==undefined)return previous;
      seams.set(key,count);
    }
    const a=p[0]*(x+y+z)**2,b=p[1]*(x-y-z)**2,c=p[2]*(y-x-z)**2,d=p[3]*(z-x-y)**2;
    for(let j=0;j<3;j++)vertices[3*count+j]=
      (a*points[0][j]+b*points[1][j]+c*points[2][j]+d*points[3][j])/(a+b+c+d);
    return count++;
  }
  const grid=new Uint32Array(span*span);
  for(let face=0;face<3;face++){
    for(let i=-n;i<=n;i++)for(let j=-n;j<=n;j++){
      const edge=Math.abs(i)===n||Math.abs(j)===n;
      grid[(i+n)*span+j+n]=face===0?vertex(n,i,j,edge):face===1?vertex(j,n,i,edge):vertex(i,j,n,edge);
    }
    for(let i=0;i<span-1;i++)for(let j=0;j<span-1;j++){
      const k=i*span+j;
      indices[cursor++]=grid[k];indices[cursor++]=grid[k+span];indices[cursor++]=grid[k+span+1];
      indices[cursor++]=grid[k];indices[cursor++]=grid[k+span+1];indices[cursor++]=grid[k+1];
    }
  }
  if(vertices.every(x=>Math.abs(x)<=1e8))return {vertices,indices,normals:[]};
}

export const previewSteiner:NonNullable<ToolSpecification['resample']>=(d,v,k)=>{
  const eq=v.equations![0],weights=charts.get(eq);
  if(weights&&eq.frame){
    try{
      const p=weights.map(source=>(compute(k,{protocolVersion:1,op:'real',source}) as {approximation:number|null}).approximation??NaN);
      if(p.every(x=>x>0&&Number.isFinite(x))){
        const sampledMap=mesh(displayVertices(eq.frame,k),p,surfaceResolution(d,24));
        if(sampledMap)return {status:'valid',value:v,display:[],sampledMap};
      }
    }catch{/* Keep the exact quartic even when its chart cannot be displayed. */}
  }
  return previewQuartic(d,v,k);
};
