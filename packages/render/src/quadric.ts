import {shade,shadeMode,grid} from './surface-style.ts';
import {applyAccent,quadricSign,type Accents} from './surface-accent.ts';
import {depthSlack} from './pickDepth.ts';
import {integers} from './publicationPlanes.ts';
import {crossings,approximate} from './publicationQuadricRoots.ts';
import {patternIndex} from './strokePatterns.ts';
import {PlaneGeometry,Color,InstancedMesh,MeshBasicNodeMaterial,Vector4} from 'three/webgpu';
import {bool,float,instanceIndex,screenDPR,cameraWorldMatrix,cameraProjectionMatrix,cameraProjectionMatrixInverse,cameraViewMatrix,positionLocal,varying,uniform,vec3,vec4,wgslFn} from 'three/tsl';
import {insideClips,surfaceRimEnabled,type DisplaySphere,type DisplaySurface,type DisplayVector3} from '@projective3d/contracts';

// Floating display/picking only. The exact quadric remains in the kernel.
export type RayFilter=(p:DisplayVector3,orientation:number,normal:DisplayVector3,separation?:number)=>boolean;
export function quadricRayHit(c:readonly number[],origin:DisplayVector3,d:DisplayVector3,bounds:number,regions?:DisplaySurface['clip'],accept?:RayFilter,cut?:DisplaySurface['cut']):DisplayVector3|null{
  if(c.length<10)return null;
  // As in the shader, shift the ray towards the scene before evaluating
  // coefficients. Orthographic cameras can have very distant near planes.
  const shift=Math.max(0,-(origin[0]*d[0]+origin[1]*d[1]+origin[2]*d[2])/(d[0]**2+d[1]**2+d[2]**2));
  const o=[origin[0]+shift*d[0],origin[1]+shift*d[1],origin[2]+shift*d[2]];
  const field=(p:readonly number[])=>c[0]*p[0]**2+c[1]*p[1]**2+c[2]*p[2]**2+c[3]+c[4]*p[0]*p[1]+c[5]*p[0]*p[2]+c[6]*p[0]+c[7]*p[1]*p[2]+c[8]*p[1]+c[9]*p[2];
  const a=c[0]*d[0]**2+c[1]*d[1]**2+c[2]*d[2]**2+c[4]*d[0]*d[1]+c[5]*d[0]*d[2]+c[7]*d[1]*d[2];
  const b=2*(c[0]*o[0]*d[0]+c[1]*o[1]*d[1]+c[2]*o[2]*d[2])+c[4]*(o[0]*d[1]+o[1]*d[0])+c[5]*(o[0]*d[2]+o[2]*d[0])+c[7]*(o[1]*d[2]+o[2]*d[1])+c[6]*d[0]+c[8]*d[1]+c[9]*d[2];
  const constant=field(o),disc=b*b-4*a*constant;
  const hit=(t:number,orientation:number,exact?:DisplayVector3)=>{
    if(!(t+shift>0&&Number.isFinite(t)))return null;
    const p:DisplayVector3=exact??[o[0]+t*d[0],o[1]+t*d[1],o[2]+t*d[2]];
    if(cut&&cut.side*(p[cut.axis]-cut.offset)<0)return null;
    const slack=regions?.some(r=>r.shape==='plane'||r.outside!==undefined)?depthSlack(t+shift):1e-7;
    if(!p.every(v=>Math.abs(v)<=bounds+1e-7)||!insideClips(p,regions,slack))return null;
    if(!accept)return p;
    const [x,y,z]=p;
    return accept(p,orientation,[2*c[0]*x+c[4]*y+c[5]*z+c[6],2*c[1]*y+c[4]*x+c[7]*z+c[8],
      2*c[2]*z+c[5]*x+c[7]*y+c[9]])?p:null;
  };
  if(a===0&&Number.isFinite(b)&&Number.isFinite(constant))return b===0?null:hit(-constant/b,Math.sign(b));
  const tolerance=32*Number.EPSILON*(b*b+Math.abs(4*a*constant));
  // Cancellation in b²-4ac may hide both the front and the back layer.
  // Reuse the dyadic display-ray solver, including its direct recovery
  // of coordinates for an eye very far from the contact.
  if(!Number.isFinite(disc)||Math.abs(disc)<=tolerance+32*Number.MIN_VALUE){
    if(!c.every(Number.isFinite)||!origin.every(Number.isFinite)||!d.every(Number.isFinite))return null;
    const {roots,v}=crossings(integers(c),origin,d);
    for(const [index,root] of roots.entries()){
      const {t,p,side}=approximate(root,v,index);
      if(!p.every(Number.isFinite))continue;
      const point=hit(t-shift,side,p);
      if(point)return point;
    }
    return null;
  }
  if(disc < -tolerance)return null;
  const q=-.5*(b+(b>=0?1:-1)*Math.sqrt(disc));
  const u=q/a,v=constant/q;
  // The sign of dF/dt follows a smooth sheet even when the other root
  // goes through infinity, behind the eye, or outside a clipping region.
  return hit(Math.min(u,v),-Math.sign(a))??hit(Math.max(u,v),Math.sign(a));
}

/** Unit camera rays. Avoid tessellation error when picking a globe. */
export function sphereRayHit(s:DisplaySphere,o:DisplayVector3,d:DisplayVector3,limit:number,accept?:RayFilter){
  const x=o[0]-s.center[0],y=o[1]-s.center[1],z=o[2]-s.center[2];
  const t=-(x*d[0]+y*d[1]+z*d[2]);
  const h2=s.radius**2-(x+t*d[0])**2-(y+t*d[1])**2-(z+t*d[2])**2;
  if(h2<0)return;
  const h=Math.sqrt(h2),bound=Math.min(limit,s.bounds??Infinity);
  for(const side of [-1,1]){
    const u=t+side*h;
    if(u<=0)continue;
    const p:DisplayVector3=[o[0]+u*d[0],o[1]+u*d[1],o[2]+u*d[2]];
    if(p.every(v=>Math.abs(v)<=bound+1e-7)&&insideClips(p,s.clip,1e-7)&&
      (!accept||accept(p,h?side:0,[p[0]-s.center[0],p[1]-s.center[1],p[2]-s.center[2]])))return p;
    if(!h)return;
  }
}

// Share the shifted polynomial and stable roots with reflected publication
// rays. A miss on the latter must not discard the primary fragment.
export const quadricRoots=`
 let shift=clamp(-dot(origin,rd),0.0,reach);
 let ro=origin+shift*rd;
 let a=dot(c.xyz,rd*rd)+e.x*rd.x*rd.y+e.y*rd.x*rd.z+e.w*rd.y*rd.z;
 let b=2.0*dot(c.xyz,ro*rd)+e.x*(ro.x*rd.y+ro.y*rd.x)+e.y*(ro.x*rd.z+ro.z*rd.x)+e.w*(ro.y*rd.z+ro.z*rd.y)+e.z*rd.x+f.x*rd.y+f.y*rd.z;
 let k=dot(c.xyz,ro*ro)+c.w+e.x*ro.x*ro.y+e.y*ro.x*ro.z+e.z*ro.x+e.w*ro.y*ro.z+f.x*ro.y+f.y*ro.z;
 var t0=1e30;var t1=1e30;
 if(abs(a)<1e-8){if(abs(b)>1e-8){t0=-k/b;}}
 else{let disc=b*b-4.0*a*k;if(disc>=0.0){let sign=select(-1.0,1.0,b>=0.0);let q=-0.5*(b+sign*sqrt(disc));if(abs(q)>1e-20){t0=q/a;t1=k/q;}else{t0=-b/(2.0*a);}}}
 let near=min(t0,t1);let far=max(t0,t1);`;
export function quadricCut(cut?:DisplaySurface['cut']):[number,number,number,number]{
  const plane:[number,number,number,number]=[0,0,0,0];
  if(cut){plane[cut.axis]=cut.side;plane[3]=cut.side*cut.offset;}
  return plane;
}
// The analytic shader and the mirror texture must test both roots against
// identical regions. At most two tetrahedra, plus a legacy local range.
export function splitRegions(clip:DisplaySurface['clip']){
  const ranges=clip?.filter(r=>r.shape!=='plane')??[],planes=clip?.filter(r=>r.shape==='plane')??[];
  const flags:[number,number,number,number]=[0,0,0,planes.length];
  for(let i=0;i<ranges.length;i++)if(ranges[i].outside!==undefined)flags[i]=ranges[i].outside?1:-1;
  return {ranges,planes,flags};
}
const intersect=wgslFn(`fn quadricHit(origin:vec3<f32>,rd:vec3<f32>,reach:f32,c:vec4<f32>,e:vec4<f32>,f:vec4<f32>,bound:f32,r0:vec4<f32>,r1:vec4<f32>,r2:vec4<f32>,density:f32,sheet:f32,cut:vec4<f32>,flags:vec4<f32>,
 h0:vec4<f32>,h1:vec4<f32>,h2:vec4<f32>,h3:vec4<f32>,h4:vec4<f32>,h5:vec4<f32>,h6:vec4<f32>,h7:vec4<f32>)->vec4<f32>{
 ${quadricRoots}
 var first=vec4<f32>(0.0,0.0,0.0,-1.0);
 for(var i=0;i<2;i++){
   let t=select(near,far,i!=0);
   if(t+shift<=0.0||t+shift>reach){continue;}
   let p=ro+t*rd;
   if(dot(p,cut.xyz)<cut.w){continue;}
   if(any(abs(p)>vec3<f32>(bound+0.0001))){continue;}
   var retained=true;
   for(var j=0;j<3;j++){
     let region=select(select(r0,r1,j==1),r2,j==2);
     if(region.w==0.0){break;}
     let delta=abs(p-region.xyz);
     let distance=select(max(max(delta.x,delta.y),delta.z),length(delta),region.w>0.0);
     let slack=select(0.0,0.00001,flags[j]==0.0);
     if(select(distance>abs(region.w)+slack,(distance<region.w),flags[j]>0.0)){retained=false;break;}
   }
   if(flags.w>0.0){
     let sides=array<vec4<f32>,8>(h0,h1,h2,h3,h4,h5,h6,h7);
     for(var j=0;j<i32(flags.w);j++){
       let h=sides[j];
       if(dot(h.xyz,p)<h.w){retained=false;break;}
     }
   }
   if(!retained){continue;}
   if(density<=0.0){
     if(sheet<0.5){return vec4<f32>(p,0.0);}
     if(first.w>=0.0 && far>near){return vec4<f32>(p,0.0);}
     first=vec4<f32>(p,0.0);
     continue;
   }
   if(first.w>=0.0){return vec4<f32>(first.xyz,length(p-first.xyz));}
   first=vec4<f32>(p,0.0);
 }
 if(first.w<0.0 || sheet>0.5){discard;}
 return first;
}`);
export const quadricGradient=`
 let n=vec3<f32>(2.0*c.x*p.x+e.x*p.y+e.y*p.z+e.z,2.0*c.y*p.y+e.x*p.x+e.w*p.z+f.x,2.0*c.z*p.z+e.y*p.x+e.w*p.y+f.y);
 // The gradient vanishes at the cone vertex or the common line of two planes.
 return n*inverseSqrt(max(dot(n,n),1e-30));`;
const lighting=wgslFn(`fn quadricLight(p:vec3<f32>,c:vec4<f32>,e:vec4<f32>,f:vec4<f32>)->vec3<f32>{
 ${quadricGradient}
}`);
export function createQuadric(surface:DisplaySurface,geometry:PlaneGeometry){
  const c=uniform(new Vector4()),e=uniform(new Vector4()),f=uniform(new Vector4()),bound=uniform(0),tint=uniform(new Color(surface.color)),diffuse=uniform(1);
  // Cast through the viewport, so an unlimited quadric never terminates at
  // a proxy box. Find the closest retained root inside the camera frustum.
  const regions=Array.from({length:3},()=>uniform(new Vector4())),ndc=varying(positionLocal.xy);
  const start=cameraProjectionMatrixInverse.mul(vec4(ndc,0,1));
  const end=cameraProjectionMatrixInverse.mul(vec4(ndc,1,1));
  const a=start.xyz.div(start.w),ray=end.xyz.div(end.w).sub(a);
  const origin=cameraWorldMatrix.mul(vec4(a,1)).xyz;
  const direction=cameraWorldMatrix.mul(vec4(ray.normalize(),0)).xyz;
  const density=uniform(0),wireMode=uniform(0),cut=uniform(new Vector4());
  // A transparent quadric can straddle another surface. Submit the second
  // retained root as its own fragment; a clipped or double root contributes once.
  const sheet=varying(float(instanceIndex));
  const flags=uniform(new Vector4()),sides=Array.from({length:8},()=>uniform(new Vector4()));
  const pair=(intersect(origin,direction,ray.length(),c,e,f,bound,regions[0],regions[1],regions[2],density,sheet,cut,flags,...sides) as ReturnType<typeof vec4>).toVar('quadricHits');
  const hit=pair.xyz,back=hit.add(direction.mul(pair.w));
  const frontInk=(grid(hit,density,wireMode,screenDPR) as ReturnType<typeof bool>).toVar('frontWire');
  const backInk=(grid(back,density,wireMode,screenDPR) as ReturnType<typeof bool>).toVar('backWire');
  const wireHit=frontInk.select(hit,back);
  const depthAt=(p:typeof hit)=>{
    const clip=cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p,1));
    return clip.z.div(clip.w);
  };
  const material=new MeshBasicNodeMaterial();
  material.vertexNode=vec4(positionLocal.xy,0,1);
  const depth=new MeshBasicNodeMaterial({colorWrite:false});
  depth.vertexNode=material.vertexNode;
  depth.depthNode=depthAt(hit);
  const mesh=new InstancedMesh(geometry,material,2);mesh.userData.objectId=surface.id;mesh.frustumCulled=false;
  let orientation=0,rim=false;
  function update(s:DisplaySurface,selected:boolean,options?:Accents){
    // Only the wire material evaluates contour derivatives. Where there is
    // no front contour, shade and depth-test the retained back hit itself.
    const active=!s.wireframe&&(s.opacity??1)>0;
    const sign=active&&options?.twoSidedColor?quadricSign(s.coefficients):0;
    const enhance=active&&!!options&&surfaceRimEnabled(options);
    if(!material.colorNode||!!s.wireframe!==!!material.maskNode||orientation!==sign||rim!==enhance){
      orientation=sign;rim=enhance;
      material.maskNode=s.wireframe?frontInk.or(backInk):null;
      const p=s.wireframe?wireHit:hit;
      const normal=lighting(p,c,e,f) as ReturnType<typeof vec3>;
      material.colorNode=shade(p,normal,tint,diffuse) as ReturnType<typeof vec3>;
      material.opacityNode=null;
      if(sign||rim){
        const cosine=normal.dot(normal).greaterThan(.5).select(normal.dot(direction).negate(),float(sign||1));
        applyAccent(material,cosine,sign,rim);
      }
      material.depthNode=s.wireframe?depthAt(wireHit):depth.depthNode;
      material.needsUpdate=true;
    }
    mesh.count=!s.wireframe&&!s.occlude&&(s.opacity??1)<1?2:1;
    density.value=s.wireframe?s.wireDensity??1:0;
    cut.value.set(...quadricCut(s.cut));
    wireMode.value=patternIndex(s.wireStyle);
    const split=splitRegions(s.clip);
    flags.value.set(...split.flags);
    split.planes.forEach((p,i)=>sides[i].value.set(...p.normal,p.offset));
    regions.forEach((region,i)=>{
      const r=split.ranges[i];
      if(r)region.value.set(...r.center,r.shape==='sphere'?Math.max(1e-12,r.radius):-r.radius);
      else region.value.set(0,0,0,0);
    });
    c.value.set(...s.coefficients.slice(0,4) as [number,number,number,number]);e.value.set(...s.coefficients.slice(4,8) as [number,number,number,number]);f.value.set(s.coefficients[8],s.coefficients[9],0,0);bound.value=Number.isFinite(s.bounds)?s.bounds:1e15;tint.value.set(s.color);if(selected)tint.value.lerp(new Color('#ffffff'),.55);diffuse.value=shadeMode(s.shading);const opacity=s.opacity??1;material.opacity=opacity;material.transparent=opacity<1;material.depthWrite=opacity>=1&&!s.wireframe;}
  // Alternate publication materials share the exact same retained ray
  // hit, fragment depth and clipping uniforms as the normal view.
  function studio(){
    return {position:cameraViewMatrix.mul(vec4(hit,1)).xyz,
      normal:cameraViewMatrix.mul(vec4(lighting(hit,c,e,f) as ReturnType<typeof vec3>,0)).xyz};
  }
  update(surface,false);return{mesh,material,depth,update,studio};
}
