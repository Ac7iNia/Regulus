import type {DisplayVector3,TwistedCubicValue} from '@projective3d/contracts';
import {closestCubic} from '@projective3d/library';

// The cursor chooses a parameter, never a position to be promoted to an
// exact point. Keep both projective charts, including [0:1].
export function pickCubicParameter(matrix:readonly number[],hit:DisplayVector3,cubic?:TwistedCubicValue):[string,string]{
  const nearest=closestCubic(matrix,hit,cubic);
  if(!nearest||nearest.error>0.05**2*Math.max(1,Math.hypot(...hit)**2))
    throw new Error('此处难以定位, 请放大后再选或输入曲线参数');
  const text=nearest.t.toFixed(16).replace(/\.?0+$/,'');
  return nearest.reverse?[text,'1']:['1',text];
}
