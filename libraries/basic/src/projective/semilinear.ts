import type {GeometryValue,KernelPort,MatrixValue} from '@projective3d/contracts';
import {compute,geometryRequest} from '@projective3d/library';

export function conjugateMatrix(kernel:KernelPort,data:MatrixValue):MatrixValue{
  const source:GeometryValue={kind:'matrix',points:[],matrix:data};
  return (compute(kernel,geometryRequest('MatrixConjugate',[source])) as GeometryValue).matrix!;
}

// A real affine frame F satisfies F A bar(F^-1) = F A F^-1. The kernel
// validates that assumption and canonicalizes both representatives.
export function conjugateMap(kernel:KernelPort,data:MatrixValue,frame:readonly GeometryValue[]=[]):GeometryValue{
  const source:GeometryValue={kind:'matrix',points:[],matrix:data};
  const value=compute(kernel,geometryRequest(frame.length?'BaryTransformMap':'TransformMap',[...frame,source])) as GeometryValue;
  const action=value.projectiveMap!;
  return {...value,projectiveMap:{...action,conjugate:true,inverse:conjugateMatrix(kernel,action.inverse)}};
}

export function conjugateObject(kernel:KernelPort,x:GeometryValue):GeometryValue{
  if(x.cubic)return compute(kernel,{protocolVersion:1,op:'construct',tool:'ConjugateCubic',coefficients:x.cubic.entries}) as GeometryValue;
  if(x.kind==='circle'){
    const plane=conjugateObject(kernel,{kind:'plane',points:[],coordinates:x.plane});
    const sphere=conjugateObject(kernel,{kind:'sphere',points:[],coefficients:x.coefficients});
    return {...x,plane:plane.coordinates,coefficients:sphere.coefficients};
  }
  if(x.kind==='curve'||x.kind==='surface'){
    // The equation and parameter polynomial paths accept real rational
    // coefficients only. The additional ruled presentation can be complex.
    if(!x.ruled)return x;
    const bar=(entries:MatrixValue['entries'])=>conjugateMatrix(kernel,{dimension:0,entries}).entries;
    const [a,b]=x.ruled.columns;
    return {...x,ruled:{...x.ruled,columns:[bar(a),bar(b)],plucker:bar(x.ruled.plucker)}};
  }
  return compute(kernel,geometryRequest('Conjugate',[x])) as GeometryValue;
}
