import {Color,Mesh,MeshBasicNodeMaterial,PlaneGeometry,Vector3,Vector4,type SphereGeometry} from 'three/webgpu';
import {cameraWorldMatrix,cameraProjectionMatrix,cameraProjectionMatrixInverse,cameraViewMatrix,
  depth,float,positionLocal,screenDPR,uniform,uv,varying,vec2,vec3,vec4,wgslFn} from 'three/tsl';

import type {WorkPlane} from './workPlane.ts';
import {referenceGrid} from './referenceGrid.ts';

const {major,spacing,perspective,orthographic}=referenceGrid;

// The same rotated unit sphere is used by the carrier and this guide.
// Its UV midpoint is +x, its north pole +z. Step by 15 degrees in each
// direction. Fade crowded meridians independently near the poles.
const graticule=wgslFn(`fn sphericalGrid(angles:vec2<f32>,dpr:f32)->f32{
  let p=(angles-0.5)*vec2<f32>(24.0,12.0);
  let span=max(sqrt(dpdx(p)*dpdx(p)+dpdy(p)*dpdy(p))*dpr,vec2<f32>(1e-6));
  let fine=(1.0-smoothstep(vec2<f32>(0.0),vec2<f32>(1.0),abs(p-round(p))/span))
    *smoothstep(vec2<f32>(5.0),vec2<f32>(16.0),vec2<f32>(1.0)/span);
  let strong=(1.0-smoothstep(vec2<f32>(0.0),vec2<f32>(1.2),abs(p-3.0*round(p/3.0))/span))
    *smoothstep(vec2<f32>(5.0),vec2<f32>(16.0),vec2<f32>(3.0)/span);
  return max(max(fine.x,fine.y)*0.35,max(strong.x,strong.y)*0.62);
}`);

export function referenceSphere(geometry:SphereGeometry){
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false});
  const alpha=graticule(uv(),screenDPR) as ReturnType<typeof float>;
  material.opacityNode=alpha;
  material.maskNode=alpha.greaterThan(.001);
  // The grid and its carrier can share the same triangles. Keep the ink
  // on the near side of that depth tie, without replacing the surface.
  material.depthNode=depth.sub(3e-7).clamp(0,1);
  const mesh=new Mesh(geometry,material);
  mesh.renderOrder=1;
  return mesh;
}

// Intersect the pixel ray with the active grid (default z=0). The smooth line coverage uses
// distances in CSS pixels, including when the publication pass changes DPR.
const gridInk=wgslFn(`fn xyReference(p:vec2<f32>, rayZ:f32, k:f32, ortho:f32, params:vec4<f32>,
 tint:vec3<f32>, xInk:vec3<f32>, yInk:vec3<f32>)->vec4<f32>{
  let units=params.x;
  let span=max(sqrt(dpdx(p)*dpdx(p)+dpdy(p)*dpdy(p))*params.y,vec2<f32>(1e-12));
  let spacing=vec2<f32>(units)/span;
  let minor=abs(fract(p/units+0.5)-0.5)*spacing;
  let major=abs(fract(p/(${major}.0*units)+0.5)-0.5)*spacing*${major}.0;
  let nearSpacing=vec2<f32>(${spacing[0]}.0);
  let clearSpacing=vec2<f32>(${spacing[1]}.0);
  let fine=(1.0-smoothstep(vec2<f32>(0.0),vec2<f32>(0.96),minor))*smoothstep(nearSpacing,clearSpacing,spacing);
  let coarse=(1.0-smoothstep(vec2<f32>(0.0),vec2<f32>(1.12),major))*smoothstep(nearSpacing,clearSpacing,spacing*${major}.0);
  let axis=(1.0-smoothstep(vec2<f32>(0.0),vec2<f32>(1.18),abs(p)/span))*params.z;
  let line=max(axis.x,axis.y);
  let a=max(max(fine.x,fine.y)*params.w,max(coarse.x,coarse.y)*params.w*2.0);
  // Orthographic rays describe whole parallel lines. The reference plane
  // extends on both sides of the camera, including past its near plane.
  let fade=select(smoothstep(${perspective[0]},${perspective[1]},abs(rayZ)),smoothstep(${orthographic[0]},${orthographic[1]},abs(rayZ)),ortho>0.5);
  let opacity=max(a,line*0.86)*fade;
  if((ortho<0.5 && k<0.0) || opacity<0.001){discard;}
  return vec4<f32>(mix(tint,select(xInk,yInk,axis.x>axis.y),smoothstep(0.0,0.25,line)),opacity);
}`);

export function referencePlane(){
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false});
  const mesh=new Mesh(new PlaneGeometry(2,2),material);
  mesh.frustumCulled=false;
  mesh.renderOrder=-30;
  material.vertexNode=vec4(positionLocal.xy,0,1);
  const ndc=varying(positionLocal.xy);
  // Compute the ray in camera space before adding the camera translation.
  // Both projections use the same two interior clip depths.
  const near=cameraProjectionMatrixInverse.mul(vec4(ndc,0,1));
  const mid=cameraProjectionMatrixInverse.mul(vec4(ndc,.5,1));
  const a=near.xyz.div(near.w);
  const origin=cameraWorldMatrix.mul(vec4(a,1)).xyz;
  const dir=cameraWorldMatrix.mul(vec4(mid.xyz.div(mid.w).sub(a).normalize(),0)).xyz;
  const base=uniform(new Vector3()),u=uniform(new Vector3(1,0,0)),v=uniform(new Vector3(0,1,0)),n=uniform(new Vector3(0,0,1));
  const angle=dir.dot(n);
  const k=base.sub(origin).dot(n).div(angle.abs().max(1e-7)).mul(angle.sign());
  const point=origin.add(dir.mul(k));
  const clip=cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(point,1));
  const params=uniform(new Vector4(1,1,1,0)),tint=uniform(new Color());
  const x=uniform(new Color()),y=uniform(new Color());
  const ortho=uniform(0);
  const local=vec2(point.sub(base).dot(u),point.sub(base).dot(v));
  const ink=(gridInk(local,angle,k,ortho,params,tint,x,y) as ReturnType<typeof vec4>).toVar('gridInk');
  material.colorNode=ink.xyz as ReturnType<typeof vec3>;
  material.opacityNode=ink.w;
  material.depthNode=clip.z.div(clip.w.max(1e-7)).sub(3e-7).clamp(0,1);
  return {mesh,update(step:number,dpr:number,axes:boolean,dark:boolean,orthographic:boolean,plane?:WorkPlane){
    if(plane){
      base.value.set(...plane.origin);u.value.set(...plane.u);v.value.set(...plane.v);n.value.set(...plane.normal);
    }else{
      base.value.set(0,0,0);u.value.set(1,0,0);v.value.set(0,1,0);n.value.set(0,0,1);
    }
    ortho.value=orthographic?1:0;
    params.value.set(step,dpr,axes?1:0,dark?.075:.14);
    tint.value.set(dark?'#969fac':'#607388');
    x.value.set(dark?'#bf8494':'#b96453');y.value.set(dark?'#81aa93':'#5c8363');
  }};
}
