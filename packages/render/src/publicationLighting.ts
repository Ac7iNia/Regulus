import {Color,Triangle,Vector3} from 'three/webgpu';
import type {PublicationHit} from './pointVisibility';
import type {LightSample} from './publicationMesh';
import {surfaceRimEnabled,type DisplayFace,type DisplayMap} from '@projective3d/contracts';
import {cubicGenerators} from './polynomial-ray.ts';
import {accent,lambert,palette} from './surface-light.ts';
import {polynomialSign,quadricSign} from './surface-accent.ts';

// Atlas seams own distinct indices. For charts without analytic derivatives
// estimate du x dv from the incident world-space triangles, excluding folds.
type Fan={head:Int32Array;next:Int32Array;directions:Float32Array};
const cache=new WeakMap<DisplayMap,Fan>();
const u=new Vector3(),v=new Vector3(),o=new Vector3();
function corner(m:DisplayMap,at:number,face:Vector3,out:Vector3){
  const ids=m.indices;
  let fan=cache.get(m);
  if(!fan){
    const head=new Int32Array(m.vertices.length/3).fill(-1),next=new Int32Array(ids.length);
    for(let i=0;i<ids.length;i++){next[i]=head[ids[i]];head[ids[i]]=i;}
    cache.set(m,fan={head,next,directions:new Float32Array(ids.length*3)});
  }
  const {head,next,directions}=fan;
  if(out.fromArray(directions,3*at).lengthSq())return;
  const id=ids[at],pending=[at],seen=new Set(pending);
  o.fromArray(m.vertices,3*id);
  // Walk through incident manifold edges only. A shared vertex alone
  // does not join two sheets. Never average across a non-manifold edge.
  for(const i of pending){
    const j=i-i%3;
    const a=ids[j+(i+1)%3],b=ids[j+(i+2)%3];
    u.fromArray(m.vertices,3*a).sub(o);
    v.fromArray(m.vertices,3*b).sub(o);
    u.cross(v);
    if(u.dot(face)<=.65*u.length())continue;
    out.add(u);
    for(const other of [a,b]){
      let neighbor=-1;
      for(let k=head[id];k!==-1;k=next[k]){
        if(k===i)continue;
        const base=k-k%3;
        if(ids[base+(k+1)%3]!==other&&ids[base+(k+2)%3]!==other)continue;
        if(neighbor!==-1){neighbor=-1;break;}
        neighbor=k;
      }
      if(neighbor!==-1&&!seen.has(neighbor)){pending.push(neighbor);seen.add(neighbor);}
    }
  }
  if(!out.lengthSq())out.copy(face);
  out.normalize().toArray(directions,3*at);
}

type RGB=LightSample['rgb'];
// Maps and implicit gradients have already been transformed into the world
// affine chart. Never interpolate between primitives from different sheets.
const a=new Vector3(),b=new Vector3(),c=new Vector3(),p=new Vector3(),w=new Vector3(),n=new Vector3();
function direction(hit:PublicationHit):RGB|undefined{
  if(!hit.valid)return;
  const m=hit.surface;
  if(!('indices' in m)||m.polynomial?.length)return [...hit.normal];
  const i=3*hit.primitive,ids=[m.indices[i],m.indices[i+1],m.indices[i+2]];
  a.fromArray(m.vertices,3*ids[0]);b.fromArray(m.vertices,3*ids[1]);c.fromArray(m.vertices,3*ids[2]);
  if(!Triangle.getBarycoord(p.fromArray(hit.position),a,b,c,w))return [...hit.normal];
  n.set(0,0,0);
  for(let j=0;j<3;j++){
    b.fromArray(hit.normal);
    if(m.normals.length)a.fromArray(m.normals,3*ids[j]);
    else corner(m,i+j,b,a);
    // Use this face's one-sided differential at a collapsed or folded corner.
    const l=a.length(),d=a.dot(b);
    if(!(l>0&&Number.isFinite(l))||Math.abs(d)<.35*l)a.copy(b);
    else a.multiplyScalar(Math.sign(d)/l);
    n.addScaledVector(a,Math.max(0,w.getComponent(j)));
  }
  return n.lengthSq()>0?n.normalize().toArray():[...hit.normal];
}

// View lighting and explicit publication finishes both operate in linear light.
// Colour encoding and device-space interpolation belong to the PDF backend.
export type LightOptions={gloss?:number;balanced?:boolean;meshMode?:'auto'|4|5|6|7;
  followView?:boolean;surfaceRim?:boolean;twoSidedColor?:boolean;transparent?:boolean;
  pool?:import('./publicationContours.ts').ContourPool;
  coverage?:import('./publicationSurfaces').CoverageCache;layerBudgets?:Map<number,number>};

// At a singular coordinate axis the depth-ordered roots can exchange
// limiting normals. Mark the two projection sides for the same mesh
// separator as other chart seams, without changing either ray colour.
function generatorSides(m:DisplayMap,p:readonly number[],d:readonly number[]){
  if(m.rayLayers)return;
  const axes=cubicGenerators(m.polynomial!);
  if(!axes.length)return;
  let side=0;
  for(const i of axes){
    const j=(i+1)%3;
    side=2*side+Number(p[i]*d[j]>p[j]*d[i]);
  }
  return side;
}

const direct=new Vector3(...lambert.position).normalize().toArray();
const wash=new Color(lambert.tint).toArray();
const keyLength=Math.hypot(...palette.direction);
const dot=(n:RGB,v:readonly number[])=>n[0]*v[0]+n[1]*v[1]+n[2]*v[2];

// Three flips the Lambert normal on back faces. The accent, on the other
// hand, reads the original normal and acts on the material *before* lighting.
function viewSample(surface:PublicationHit['surface'],normal:RGB,tint:RGB,depth:number,height:number,
    opacity:number,ray:readonly number[]|undefined,light:LightOptions):LightSample{
  const analytic='coefficients' in surface;
  const diffuse=!analytic&&(!surface.shading||surface.shading==='diffuse');
  const cosine=ray?-dot(normal,ray):1;
  const sample:LightSample=diffuse?{rgb:[...tint],normal,depth}:shade(normal,depth,surface.shading,height,tint);
  const rgb=sample.rgb;
  if(diffuse){
    const mix=Math.abs(normal[2])*lambert.amount;
    for(let i=0;i<3;i++)rgb[i]+=(wash[i]-rgb[i])*mix;
  }
  const active=opacity>0&&!surface.wireframe&&(analytic||'center' in surface||'indices' in surface&&!surface.plane);
  if(active&&ray){
    if(light.twoSidedColor){
      // Implicit publication rays already return the polynomial gradient,
      // not a vertex normal that needs the meshSign reconciliation.
      const sign=analytic?quadricSign(surface.coefficients):
        'indices' in surface&&surface.polynomial?.length?polynomialSign(surface.polynomial):1;
      if(cosine*sign<0)for(let i=0;i<3;i++)rgb[i]=rgb[i]*accent.backFactor+accent.backOffset[i];
    }
    if(surfaceRimEnabled(light)){
      const edge=Math.max(0,1-Math.abs(cosine))**accent.edgePower;
      const value=1-(1-accent.edgeFactor)*edge**accent.tintPower;
      for(let i=0;i<3;i++)rgb[i]*=value;
      if(opacity<1&&edge>0)sample.alpha=opacity+accent.opacity*opacity*(1-opacity)*edge;
    }
  }
  if(diffuse){
    const strength=(lambert.ambient+lambert.intensity*Math.max(0,(cosine<0?-1:1)*dot(normal,direct)))/Math.PI;
    for(let i=0;i<3;i++)rgb[i]=Math.min(1,strength*rgb[i]);
  }
  return sample;
}

export function publicationSample(hit:PublicationHit,tint:RGB,ray?:readonly number[],gloss=0,light?:LightOptions):LightSample{
  const normal=direction(hit),depth=hit.t;
  const style=hit.surface.shading;
  if(!normal){
    // quadricGradient returns zero at a singular point. The GPU skips
    // both accents there. Never hand the mesher a fake unit normal.
    if(light?.followView&&'coefficients' in hit.surface){
      const result=shade([0,0,0],depth,style,hit.position[2],tint);
      delete result.normal;
      return result;
    }
    return {rgb:tint,depth};
  }
  const sample=light?.followView?
    viewSample(hit.surface,normal,tint,depth,hit.position[2],hit.opacity,ray,light):
    shade(normal,depth,style,hit.position[2],tint);
  if(ray&&'indices' in hit.surface&&hit.surface.polynomial?.length){
    const branch=generatorSides(hit.surface,hit.position,ray);
    if(branch!==undefined)sample.branch=branch;
  }
  if(light?.followView||!ray||!(gloss>0)||style&&style!=='diffuse')return sample;
  // Both sides of a translucent sheet have the same finish. Keep the
  // specular response view dependent, without changing layer opacity.
  const [x,y,z]=normal,[dx,dy,dz]=ray;
  const ndv=Math.min(1,Math.abs(x*dx+y*dy+z*dz));
  const inv=1/keyLength,[lx,ly,lz]=palette.direction;
  const hx=lx*inv-dx,hy=ly*inv-dy,hz=lz*inv-dz;
  const length=Math.hypot(hx,hy,hz);
  const h=length>1e-8?Math.min(1,Math.abs(x*hx+y*hy+z*hz)/length):0;
  const key=Math.abs(dot(normal,palette.direction))*inv;
  const body=.09+.59*key+.43*ndv;
  const shine=.14*h**12+.36*h**70;
  const strength=Math.min(gloss,1);
  for(let i=0;i<3;i++){
    const lit=Math.min(1,tint[i]*body);
    const finish=lit+(1-lit)*shine;
    sample.rgb[i]+=strength*(finish-sample.rgb[i]);
  }
  return sample;
}

export function planeColor(face:DisplayFace,color:string,ray?:readonly number[],light?:LightOptions):{
    color:string;linearRGB:RGB;alpha?:number}{
  const [p,q,r]=face.vertices;
  const normal=a.fromArray(q).sub(b.fromArray(p)).cross(c.fromArray(r).sub(b)).normalize();
  const tint=new Color(color);
  const rgbIn=tint.toArray() as RGB;
  const {rgb}=light?.followView?viewSample(face,normal.toArray(),rgbIn,0,0,face.opacity??.28,ray,light):
    shade(normal.toArray(),0,face.shading,0,rgbIn);
  // Keep the CSS colour for legacy ink consumers. PDF can carry the
  // unquantised light response through to device-space compositing.
  return {color:'#'+tint.fromArray(rgb).getHexString(),linearRGB:rgb};
}

export function shade(normal:RGB,depth:number,style:DisplayFace['shading'],height:number,tint:RGB):LightSample{
  const l=Math.min(1,Math.abs(dot(normal,palette.direction))/keyLength);
  const field=Math.min(palette.bandLimit,l)*palette.bands,band=Math.floor(field);
  const k=.5+.5*Math.tanh(palette.heightScale*height);
  const rgb=tint.map((v,i)=>{
    switch(style){
      case 'normal':return (1-palette.normal)*v+palette.normal*Math.abs(normal[i]);
      case 'bands':return v*(palette.bandBase+palette.bandStep*band);
      case 'height':return ((1-k)*((1-palette.lowMix)*v+palette.lowMix*palette.low[i])+
        k*((1-palette.highMix)*v+palette.highMix*palette.high[i]))*(palette.heightAmbient+palette.heightDiffuse*l);
      case 'flat':return v;
      default:return v*(palette.ambient+palette.diffuse*l);
    }
  }) as RGB;
  return {rgb,normal,depth,...style==='bands'&&{field,band}};
}
