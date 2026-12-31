import type {ConstructionDefinition,ConstructionResult,Equation,GeometryValue,HomogeneousInput,
  KernelPort,LibraryImport,ToolSpecification} from '@projective3d/contracts';
import {compute,displayFraction,geometryRequest,guarded,implicitPreview,numericPaths,surfaceResolution} from '@projective3d/library';

type Weights={
  coefficients:readonly (readonly [string,string])[];
  infinity:boolean;
  preview:readonly number[]|null;
};

export function resampleIsogonal(d:ConstructionDefinition,value:GeometryValue,kernel:KernelPort):ConstructionResult{
  const resolution=surfaceResolution(d,36),radius=d.appearance?.bounds;
  if(value.equations)return implicitPreview(value,resolution,radius,kernel);
  const equations=numericPaths.get(value)?.equations;
  if(!equations){
    const complex=(value.isogonalSurface??value.quartic)?.terms.some(t=>typeof t.coefficient!=='string'&&t.coefficient[1]!=='0');
    return {status:'valid',value,display:null,displayReason:complex?'non-real':'out-of-display-range'};
  }
  const result=implicitPreview({...value,equations},resolution,radius,kernel);
  return result.status==='valid'?{...result,value}:result;
}

export function planeImage(d:ConstructionDefinition,points:readonly HomogeneousInput[],plane:HomogeneousInput,kernel:KernelPort):ConstructionResult{
  const frame=points.slice(0,4),fixedPoint=points[4];
  const {coefficients,infinity,preview}=compute(kernel,{
    protocolVersion:1,op:'construct',tool:fixedPoint?'IsoconjugatePlane':'IsogonalPlane',points,planes:[plane]
  }) as Weights;
  // The involution is regular on the torus. Clear precisely the
  // denominators present there, so a plane through a vertex or an edge
  // does not acquire spurious coordinate faces in its image.
  const active=coefficients.flatMap(([r,i],j)=>r==='0'&&i==='0'?[]:[j]);
  const degree=active.length-1;
  const terms=active.map(i=>({coefficient:coefficients[i],
    powers:coefficients.map((_,j)=>i!==j&&active.includes(j)?1:0)}));
  const value:GeometryValue={kind:'surface',points:[],isogonalSurface:{frame,plane,...(fixedPoint?{fixedPoint}:{}),infinity:!fixedPoint&&infinity,terms}};
  return weightedPreview(d,value,kernel,frame,degree,terms,coefficients,active,preview);
}

export function weightedPreview(d:ConstructionDefinition,value:GeometryValue,kernel:KernelPort,frame:readonly HomogeneousInput[],
    degree:number,terms:readonly {powers:readonly number[]}[],coefficients:Weights['coefficients'],active:number[],preview:Weights['preview']){
  const equation=(scalars:readonly string[]):Equation=>({frame,degree,
    terms:terms.map(({powers},i)=>({powers,coefficient:scalars[active[i]]}))});
  if(coefficients.every(([x,im])=>im==='0'&&/^-?\d+(?:\/\d+)?$/.test(x))){
    return resampleIsogonal(d,{...value,equations:[equation(coefficients.map(([x])=>x))]},kernel);
  }
  // Keep rounded coefficients out of the exact equation and intersection
  // paths, just as for focal conics over a radical extension.
  if(preview)numericPaths.set(value,{equations:[equation(preview.map(displayFraction))]});
  return resampleIsogonal(d,value,kernel);
}

export const isogonalPlane:ToolSpecification['evaluate']=(d,inputs,kernel)=>{
  const request=geometryRequest('IsogonalPlane',inputs);
  return planeImage(d,request.points!,request.planes![0],kernel);
};

// A detached equation freezes both the ordered frame and the source
// covector. No rounded coefficients or links to the old inputs remain.
export function fixedIsogonalPlane(library:LibraryImport):ToolSpecification{
  return {
    reference:{package:library.package,version:library.version,name:'FixedIsogonalPlane'},
    inputs:[],output:'surface',domain:'Plane image in a fixed ordered tetrahedral frame',
    degeneracy:'Check the stored frame and the support of the plane',guarantee:'exact-supported-field',
    literalFrom:({isogonalSurface:s})=>s?{literal:(s.fixedPoint?[...s.frame,s.fixedPoint]:s.frame).flat(),coordinates:s.plane}:undefined,
    resample:resampleIsogonal,
    evaluate:guarded((d,_,kernel)=>{
      const {literal,coordinates}=d.parameters;
      if((literal?.length!==16&&literal?.length!==20)||coordinates?.length!==4)return {status:'invalid',reason:'缺少精确标架或平面系数'};
      const vertices=(literal.length===20?[0,4,8,12,16]:[0,4,8,12]).map((j):HomogeneousInput=>[literal[j],literal[j+1],literal[j+2],literal[j+3]]);
      return planeImage(d,vertices,coordinates,kernel);
    })
  };
}
