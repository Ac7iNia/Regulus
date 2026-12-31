import type {Equation} from '@projective3d/contracts';
import {worldEquation} from '@projective3d/library';
import {equation,type FormArithmetic} from './singular-polynomial.ts';

// Preserve the scale of each input representative. Normalizing either
// summand independently changes the parameter of every pencil member.
export function surfacePencil(f:Equation,g:Equation,parameters:readonly string[],ops:FormArithmetic){
  if(f.degree!==g.degree)throw new RangeError('曲面束要求两个方程的次数相同');
  const [u,v]=(parameters.length===1?['1',...parameters]:parameters).map(s=>ops.real(s));
  if(u==='0'&&v==='0')throw new RangeError('曲面束的两个系数不能同时为零');
  if(f.frame!==g.frame&&JSON.stringify(f.frame)!==JSON.stringify(g.frame)){
    f=worldEquation(f);
    g=worldEquation(g);
  }
  const result=ops.combine(new Map(),f.terms,u);
  ops.combine(result,g.terms,v);
  return equation(result,f.degree,f.frame);
}
