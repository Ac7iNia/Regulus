import type {ExactComplexInput,GeometryValue,HomogeneousInput,NumericMode} from '@projective3d/contracts';
import {normalized} from '../coordinate-frame.ts';
import {equationOf,isAlgebraicEquation,substitute} from '../equations.ts';

function rational(z:ExactComplexInput){
  const s=typeof z==='string'?z:z[1]==='0'?z[0]:'';
  return /^[+-]?\d+(?:\/[1-9]\d*)?$/.test(s);
}

// Use the original homogeneous point and the equation's own rational frame,
// before rounding. Never promote a numerical chart to Q.
export function checkRationalIncidence(surface:GeometryValue,point:HomogeneousInput){
  if(surface.approximate||!point.every(rational))return;
  if(surface.equations?.length!==1&&!surface.coefficients&&!surface.isogonalSurface&&!surface.quartic)return;
  const equation=equationOf(surface,true);
  if(isAlgebraicEquation(equation)||equation.frame?.some(row=>!row.every(rational)))return;
  const affine=normalized(point);
  if(!affine[3][0])throw new RangeError('无穷远点没有局部坐标');
  if(substitute(equation,affine.map(x=>[x])).length)
    throw new RangeError('所选点偏离隐式曲面');
  return affine;
}

// A translation must not allow a normal displacement comparable to the
// local length |grad F| / max |Hess F|. On a sphere this is its local radius.
export function implicitResidual(value:number,gradient:number,hessian:number,distance:number,
  mode:NumericMode,radius=Infinity,inputRoundoff=0){
  const unit=mode==='dd'?2**-104:Number.EPSILON;
  if(!(gradient>128*unit*hessian*distance&&Number.isFinite(gradient)))
    throw new RangeError('隐式曲面梯度为零或过小');
  const local=Math.min(Math.max(1,distance),hessian?gradient/hessian:Infinity,radius);
  const offset=Math.abs(value)/gradient;
  if(!(local>0&&offset<=1024*unit*local+inputRoundoff))throw new RangeError('所选点偏离隐式曲面');
  return offset/local;
}
