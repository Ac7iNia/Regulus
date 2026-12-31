import type {GeometryValue,HomogeneousInput as H,KernelPort,MatrixValue} from '@projective3d/contracts';
import {compute,geometryRequest} from '@projective3d/library';
import type {SurfaceLine} from './classic-lines.ts';

export function modelImage(kernel:KernelPort,map:MatrixValue|undefined,kind:'point'|'plane'){
  const entries=new Map<string,H>();
  return (coordinates:H):H=>{
    if(!map&&kind==='point')return coordinates;
    const key=JSON.stringify(coordinates);
    const known=entries.get(key);
    if(known)return known;
    const request=map?geometryRequest(kind==='point'?'TransformPoint':'TransformPlane',[
      {kind:'matrix',points:[],matrix:map},{kind,points:[],coordinates}
    ]):geometryRequest('PlaneFromMatrix',[{kind:'matrix',points:[],matrix:{dimension:0,entries:[coordinates]}}]);
    const result=(compute(kernel,request) as GeometryValue).coordinates!;
    entries.set(key,result);
    return result;
  };
}

const axes=[0,1,2,3];
const h=(x:readonly string[]):H=>[x[0],x[1],x[2],x[3]];
const pair=(i:number,j:number)=>h(axes.map(k=>k===i?'1':k===j?'-1':'0'));
function partitions([i,j,k,l]:number[]){
  return [[i,j,k,l],[i,k,j,l],[i,l,j,k]];
}

export function cayleyLines(image:(p:H)=>H){
  const vertices=axes.map(i=>image(pair(i,-1)));
  const lines:SurfaceLine[]=[];
  for(let i=0;i<4;i++)for(let j=i+1;j<4;j++)lines.push({u:vertices[i],v:vertices[j],multiplicity:2});
  // For X_i+X_j=X_k+X_l=0 all four monomials cancel in pairs.
  for(const [i,j,k,l] of partitions(axes))lines.push({u:image(pair(i,j)),v:image(pair(k,l))});
  return lines;
}

const five=[0,1,2,3,4];
const phi='(sqrt(5)+1)/2',inverse='(sqrt(5)-1)/2';

export function clebschLines(image:(p:H)=>H){
  const lines:SurfaceLine[]=[];
  for(const omitted of five){
    for(const [i,j,k,l] of partitions(five.filter(a=>a!==omitted)))
      lines.push({u:image(pair(i,j)),v:image(pair(k,l))});
  }
  // The other twelve lines correspond to unoriented five-cycles. The real
  // first Fourier pair of a regular pentagon obeys both diagonal equations.
  // Take the cosine vector and one cyclic shift, dropping x_5 in each.
  const cosine=['2',inverse,'-'+phi,'-'+phi,inverse];
  const visit=(cycle:number[],rest:number[])=>{
    if(rest.length){
      for(const next of rest)visit([...cycle,next],rest.filter(k=>k!==next));
    }else if(cycle[1]<cycle[4]){
      const vector=(shift:number)=>image(h(axes.map(i=>cosine[(cycle.indexOf(i)+shift)%5])));
      lines.push({u:vector(0),v:vector(1)});
    }
  };
  visit([0],[1,2,3,4]);
  return lines;
}

export function clebschPlanes(image:(p:H)=>H){
  const planes:H[]=[];
  // Restrict a five-coordinate covector to x_5=-(x_1+...+x_4).
  const plane=(a:string[])=>planes.push(image(h(axes.map(i=>'('+a[i]+')-('+a[4]+')'))));
  for(const i of five){
    plane(five.map(j=>j===i?'1':'0'));
    // x_i+x_j=0 leaves a sum of three cubes on a zero-sum plane.
    // Its three lines concur at e_i-e_j, the ten Eckardt points.
    for(let j=i+1;j<5;j++)plane(five.map(k=>k===i||k===j?'1':'0'));
    // Each paired line lies in two more tritangents. Reflection of a
    // five-cycle about i gives x_j+x_k = (1/phi or -phi) x_i.
    for(const [j,k] of partitions(five.filter(a=>a!==i))){
      for(const c of ['-'+inverse,phi])plane(five.map(a=>a===i?c:a===j||a===k?'1':'0'));
    }
  }
  return planes;
}
