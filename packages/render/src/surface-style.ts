import {ClippingGroup,Color,Group,Mesh,MeshBasicNodeMaterial,MeshLambertNodeMaterial,Plane,Vector3,Vector4,type Node} from 'three/webgpu';
import {bool,color,normalWorld,positionWorld,positionLocal,modelWorldMatrix,uniform,userData,uv,wgslFn,vec3,vec2,vec4,float,screenDPR,mix,select} from 'three/tsl';
import type {DisplayRegion,DisplayVector3,WireStyle,PlaneStyle} from '@projective3d/contracts';
import {patternIndex} from './strokePatterns.ts';
import {palette} from './surface-light.ts';
import {attribute} from 'three/tsl';

// Use identical, specular-free palettes for mesh normals and analytic hits.
export const shade=wgslFn(`fn surfaceShade(p:vec3<f32>, n:vec3<f32>, tint:vec3<f32>, mode:f32)->vec3<f32>{
 let l=abs(dot(n,normalize(vec3<f32>(${palette.direction}))));
 if(mode<0.5){return tint;}
 if(mode<1.5){return tint*(${palette.ambient}+${palette.diffuse}*l);}
 if(mode<2.5){return mix(tint,abs(n),${palette.normal});}
 if(mode<3.5){return tint*(${palette.bandBase}+${palette.bandStep}*floor(min(l,${palette.bandLimit})*${palette.bands}.0));}
 return mix(mix(tint,vec3<f32>(${palette.low}),${palette.lowMix}),mix(tint,vec3<f32>(${palette.high}),${palette.highMix}),
   0.5+0.5*tanh(p.z*${palette.heightScale}))*(${palette.heightAmbient}+${palette.heightDiffuse}*l);
}`);
export function shadeMode(style='diffuse'){return ['flat','diffuse','normal','bands','height'].indexOf(style);}

// Transform only the local displacement in f32. Grid phase is periodic
// and sphere centres can be translated in f64 before uploading uniforms.
const worldOffset=modelWorldMatrix.mul(vec4(positionLocal,0)).xyz;
export function gridPhase(origin:Vector3,density:number){
  return origin.clone().multiplyScalar(density).sub(origin.clone().multiplyScalar(density).round()).divideScalar(density||1);
}
function periodicPosition(density:number,precise:boolean){
  const phase=uniform(new Vector3()).onObjectUpdate(({object})=>{
    if(object)return gridPhase(new Vector3().setFromMatrixPosition(object.matrixWorld),density);
  });
  if(!precise)return worldOffset.add(phase);
  // Reduce the large, exactly shared part modulo a grid period before
  // adding the sub-ulp displacement. Derivatives across a period must
  // still come from the unwrapped coordinates.
  return phase.add(attribute('worldLow','vec3'));
}
// Trace coordinate contours, independent of the sampler's tessellation.
// Ignore constant coordinates and subpixel grids seen nearly edge-on.
const wireGrid=wgslFn(`fn wireGrid(p:vec3<f32>, density:f32, mode:f32, dpr:f32, high:vec3<f32>)->bool{
 let q0=high*density;
 let q1=p*density;
 let q=(q0-round(q0))+q1;
 let dx=(dpdx(q0)+dpdx(q1))*dpr;
 let dy=(dpdy(q0)+dpdy(q1))*dpr;
 let grad=sqrt(dx*dx+dy*dy);
 let diff=abs(q-round(q));
 let dist=select(vec3<f32>(1e5),diff/max(grad,vec3<f32>(1e-6)),(grad>vec3<f32>(1e-6)) & (grad<vec3<f32>(0.28)));
 if(density==0.0){return true;}
 let width=min(dist.x,min(dist.y,dist.z));
 if(width>0.84){return false;}
 if(mode<0.5){return true;}
 // Use the other coordinate along this contour. The dots remain fixed on
 // the object during an orbit and the phase repeats at grid crossings.
 let i=select(select(2,1,dist.y<=dist.z),0,dist.x<=min(dist.y,dist.z));
 let j=(i+1)%3;
 let k=(i+2)%3;
 let u=select(k,j,abs(dx[i]*dy[j]-dy[i]*dx[j])>=abs(dx[i]*dy[k]-dy[i]*dx[k]));
 let phase=fract(q[u]*3.0);
 let d=min(phase,1.0-phase);
 if(mode<1.5){return d<0.085;}
 if(mode<2.5){return d<0.30;}
 return d<0.22 || d>0.43;
}`);
export const grid=(p:Node,density:Node,mode:Node,dpr:Node)=>wireGrid(p,density,mode,dpr,vec3(0));
const planeEdge=wgslFn(`fn planeEdgePixels(p:vec3<f32>, a:vec4<f32>, b:vec4<f32>, c:vec4<f32>,
    u:vec4<f32>, v:vec4<f32>, local:vec4<f32>, dpr:f32)->f32{
  let q=vec4<f32>(p,1.0);
  let sides=min(dot(a,q),min(dot(b,q),dot(c,q)));
  let support=u.w-max(abs(dot(p,u.xyz)),abs(dot(p,v.xyz)));
  let world=v.w-max(abs(p.x),max(abs(p.y),abs(p.z)));
  let d=abs(p-local.xyz);
  let box=local.w-max(d.x,max(d.y,d.z));
  let clip=select(box,-local.w-length(d),local.w<0.0);
  let edge=min(min(sides,support),min(world,select(clip,1e20,local.w==0.0)));
  return edge/max(length(vec2<f32>(dpdx(edge),dpdy(edge)))*dpr,1e-7);
}`);
const planeDistance=()=>planeEdge(positionWorld,userData('planeEdge0','vec4'),userData('planeEdge1','vec4'),userData('planeEdge2','vec4'),
  userData('planeU','vec4'),userData('planeV','vec4'),userData('planeRange','vec4'),screenDPR) as Node<'float'>;
const planeBorder=(distance:Node<'float'>)=>distance.smoothstep(.6,1.8).oneMinus();

// Studio finishes are per mesh. Install this on first selection only and
// switch it off for captures without replacing the finish or its lighting.
export function installPlaneOutline(m:MeshBasicNodeMaterial){
  const enabled=uniform(0);
  m.colorNode=mix(m.colorNode as ReturnType<typeof vec3>,color('#101820'),planeBorder(planeDistance()).mul(.7).mul(enabled));
  m.needsUpdate=true;
  return enabled;
}

export function applySurfaceStyle(m:MeshBasicNodeMaterial|MeshLambertNodeMaterial,hex:string,style:string,wire:WireStyle&PlaneStyle,coords:'plane'|'sphere'|'world',precise=false){
  if(shadeMode(style)>=2)m.colorNode=shade(positionWorld,normalWorld,color(new Color(hex)),float(shadeMode(style))) as ReturnType<typeof vec3>;
  let ink:Node<'float'>=float(0);
  if(wire.wireframe||wire.planeGrid){
    const p=coords==='plane'?vec3(uv(),0):coords==='sphere'?vec3(uv().mul(vec2(16,8)),0):periodicPosition(wire.wireDensity??1,precise);
    const line=wireGrid(p,float(wire.wireDensity??1),float(patternIndex(wire.wireStyle)),screenDPR,precise?worldOffset:vec3(0)) as ReturnType<typeof bool>;
    if(wire.wireframe)m.maskNode=line;
    if(wire.planeGrid)ink=select(line,float(.4),float(0));
  }
  if(wire.planeFade||wire.planeBorder){
    const distance=planeDistance();
    const border=wire.planeBorder?planeBorder(distance):float(0);
    if(wire.planeBorder){
      ink=ink.max(border.mul(.7));
      if(m.maskNode)m.maskNode=(m.maskNode as ReturnType<typeof bool>).or(distance.lessThan(1.5));
    }
    if(wire.planeFade){
      m.transparent=true;m.depthWrite=false;
      m.opacityNode=distance.smoothstep(0,24).max(border).mul(m.opacity);
    }
  }
  if(wire.planeGrid||wire.planeBorder){
    const tint=new Color(hex),contrast=tint.r+tint.g+tint.b<.45?'#ffffff':'#101820';
    m.colorNode=mix((m.colorNode as ReturnType<typeof vec3>|null)??color(tint),color(contrast),ink);
  }
}

// Shared materials read per-object clip regions. A surface can also be the
// common component of two carriers, each with its own spherical restriction.
const sphereMask=wgslFn(`fn inSpheres(p:vec3<f32>,a:vec4<f32>,b:vec4<f32>,c:vec4<f32>)->bool{
 return (a.w==0.0 || sign(a.w)*dot(p-a.xyz,p-a.xyz)<=a.w)
     && (b.w==0.0 || sign(b.w)*dot(p-b.xyz,p-b.xyz)<=b.w)
     && (c.w==0.0 || sign(c.w)*dot(p-c.xyz,p-c.xyz)<=c.w);
}`);
export function relativeSphere(key:string,low=false){
  const result=new Vector4();
  return uniform(result).onObjectUpdate(({object})=>{
    const sphere:Vector4|undefined=object?.userData[key];
    if(!object||!sphere?.w)return result.set(0,0,0,0);
    const e=object.matrixWorld.elements;
    result.set(sphere.x-e[12],sphere.y-e[13],sphere.z-e[14],sphere.w);
    if(low)result.set(result.x-Math.fround(result.x),result.y-Math.fround(result.y),result.z-Math.fround(result.z),0);
    return result;
  });
}
const localSpheres=sphereMask(worldOffset,relativeSphere('sphere0'),relativeSphere('sphere1'),relativeSphere('sphere2')) as ReturnType<typeof bool>;
const preciseSphere=wgslFn(`fn inPreciseSphere(p:vec3f,q:vec3f,a:vec4f,b:vec4f)->bool{
 let d=(p-a.xyz)+(q-b.xyz);
 return a.w==0.0 || sign(a.w)*dot(d,d)<=a.w;
}`);
export function applyLocalMask(m:MeshBasicNodeMaterial|MeshLambertNodeMaterial,precise=false){
  let local:Node<'bool'>=localSpheres;
  if(precise){
    m.setupPositionView=()=>attribute('eyePosition','vec3');
    const mask=(key:string)=>preciseSphere(worldOffset,attribute('worldLow','vec3'),relativeSphere(key),relativeSphere(key,true)) as ReturnType<typeof bool>;
    local=mask('sphere0').and(mask('sphere1')).and(mask('sphere2'));
  }
  m.maskNode=m.maskNode?local.and(m.maskNode as ReturnType<typeof bool>):local;
}
export const clippingBox=(radius:number,center:DisplayVector3=[0,0,0])=>[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)]
  .flatMap((n,i)=>[new Plane(n,radius+1e-5-center[i]),new Plane(n.clone().negate(),radius+1e-5+center[i])]);
export function removeBounded(mesh:Mesh){
  if(mesh.parent?.userData.localBox)mesh.parent.removeFromParent();
  mesh.removeFromParent();
}
export function setBounds(mesh:Mesh,parent:Group,bounds?:number,regions?:readonly DisplayRegion[]){
  const key=JSON.stringify(regions);
  if(mesh.parent&&mesh.userData.sphere0&&mesh.userData.bounds===bounds&&mesh.userData.clipKey===key)return;
  removeBounded(mesh);
  mesh.userData.bounds=bounds;
  mesh.userData.clip=regions;
  mesh.userData.clipKey=key;
  const spheres=regions?.filter(r=>r.shape!=='plane').filter(r=>r.shape==='sphere');
  for(let i=0;i<3;i++){
    const s=spheres?.[i];
    const v:Vector4=mesh.userData['sphere'+i]??=new Vector4();
    if(s)v.set(...s.center,s.outside?-(s.radius**2):s.outside===false?Math.max(1e-24,s.radius**2):(s.radius+1e-5)**2);
    else v.set(0,0,0,0);
  }
  const planes=regions?.flatMap(r=>r.shape==='box'?clippingBox(r.radius,r.center):
    r.shape==='plane'?[new Plane(new Vector3(...r.normal),-r.offset)]:[])??(bounds===undefined?[]:clippingBox(bounds));
  if(!planes.length){parent.add(mesh);return;}
  const clip=new ClippingGroup();
  clip.userData.localBox=true;clip.clippingPlanes=planes;
  parent.add(clip);clip.add(mesh);
}
