import type {GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {compute,geometryRequest} from '@projective3d/library';
import {correlations} from './correlationsGeometry.ts';
import {conjugateObject} from './semilinear.ts';

const plane=(coordinates:HomogeneousInput):GeometryValue=>({kind:'plane',points:[],coordinates});

// A plane is a covector. TransformPlane applies the inverse transpose
// of the selected action, after any explicitly requested field automorphism.
function transport(kernel:KernelPort,h:GeometryValue,p:HomogeneousInput,inverse=false){
  const action=h.projectiveMap!;
  const matrix:GeometryValue={kind:'matrix',points:[],matrix:inverse?action.inverse:action.world};
  const value=action.conjugate?conjugateObject(kernel,plane(p)):plane(p);
  return (compute(kernel,geometryRequest('TransformPlane',[matrix,value])) as GeometryValue).coordinates!;
}

export function inversePlane(kernel:KernelPort,h:GeometryValue){
  return h.plane&&transport(kernel,h,h.plane);
}
export function composePlane(kernel:KernelPort,left:GeometryValue,right:GeometryValue){
  if(!left.plane)return right.plane;
  if(!right.plane)return transport(kernel,right,left.plane,true);
  const image=transport(kernel,right,right.plane);
  if(!compute(kernel,{protocolVersion:1,op:'equivalent',a:image,b:left.plane}))
    throw {status:'invalid',reason:'两次对应的中间载面不一致'};
  return right.plane;
}
export function strictPlaneImage(kernel:KernelPort,h:GeometryValue,x:GeometryValue,inverse:boolean){
  if(!h.plane)return;
  if(x.kind==='segment')x={...x,kind:'line',extent:'line'};
  if(!['point','line','circle','curve'].includes(x.kind))
    return {status:'invalid' as const,reason:'平面对应只作用于载面内的点, 直线或曲线'};
  const r=correlations(kernel).restriction([h,plane(h.plane),x],inverse);
  if(r.status!=='valid')return r;
}
