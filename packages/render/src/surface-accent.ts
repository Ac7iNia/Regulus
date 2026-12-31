import type {DisplayMap,ViewOptions} from '@projective3d/contracts';
import type {MeshBasicNodeMaterial,MeshLambertNodeMaterial,Node} from 'three/webgpu';
import {float,materialOpacity,mix,select,vec3} from 'three/tsl';
import {accent} from './surface-light.ts';

export type Accents=Pick<ViewOptions,'twoSidedColor'|'surfaceRim'>;

// For implicit surfaces use the gradient after making the leading
// affine coefficient positive (graded lexicographic x,y,z). Scaling the
// equation by a negative number reverses both factors, never the tint.
export function quadricSign(c:readonly number[]){
  for(const i of [0,4,5,1,7,2,6,8,9,3])if(c[i])return Math.sign(c[i]);
  return 1;
}

export function polynomialSign(terms:NonNullable<DisplayMap['polynomial']>){
  let sign=1,rank=-1;
  for(const {powers:[x,y,z],c} of terms){
    const key=((x+y+z)*512+x)*512+y;
    if(c&&key>rank){rank=key;sign=Math.sign(c);}
  }
  return sign;
}

const signs=new WeakMap<DisplayMap,number>();
export function meshSign(map:DisplayMap){
  const {polynomial:terms,normals,vertices}=map;
  if(!terms?.length||normals.length!==vertices.length)return 1;
  const cached=signs.get(map);
  if(cached)return cached;
  const sign=polynomialSign(terms);
  // Simplified display fields may reverse the supplied normal convention.
  // Compare only regular samples. Repeated factors with vanishing gradient
  // and parametric maps retain the mesh's own orientation.
  let result=1;
  for(let i=0;i<vertices.length;i+=3*Math.max(1,Math.ceil(vertices.length/24))){
    const p=[vertices[i],vertices[i+1],vertices[i+2]],g=[0,0,0];
    let magnitude=0;
    for(const {powers,c} of terms)for(let j=0;j<3;j++)if(powers[j]){
      let x=c*powers[j];
      for(let k=0;k<3;k++)x*=p[k]**(powers[k]-Number(j===k));
      magnitude+=Math.abs(x);
      g[j]+=x;
    }
    const dot=g[0]*normals[i]+g[1]*normals[i+1]+g[2]*normals[i+2];
    if(Math.abs(dot)>1e-8*magnitude){result=sign*Math.sign(dot);break;}
  }
  signs.set(map,result);
  return result;
}

// Both analytic hits and meshes supply an unflipped view-facing cosine.
// Use the retained fragment's opacity, including inspection fades. At
// alpha=0 or 1 the extra term is identically zero. Do not change picking,
// the depth shader, or the material's stored opacity.
export function applyAccent(m:MeshBasicNodeMaterial|MeshLambertNodeMaterial,
  cosine:Node<'float'>,orientation:number,rim:boolean){
  let base=m.colorNode as Node<'vec3'>;
  if(orientation){
    const back=base.mul(accent.backFactor).add(vec3(...accent.backOffset));
    base=select(cosine.mul(orientation).lessThan(0),back,base);
  }
  if(rim){
    const edge=cosine.abs().saturate().oneMinus().pow(accent.edgePower);
    base=mix(base,base.mul(accent.edgeFactor),edge.pow(accent.tintPower));
    const a=materialOpacity;
    m.opacityNode=a.add(a.mul(float(1).sub(a)).mul(accent.opacity).mul(edge));
  }
  m.colorNode=base;
}
