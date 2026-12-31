import type {ExactComplexInput,KernelPort} from '@projective3d/contracts';
import {complexLiteral} from '@projective3d/library';
import {Linear} from './dynamics-linear.ts';

// Convert only after exact evaluation. An input just above 1 can round
// to 1 in binary64 even though its canonical value has a denominator.
export function canonicalIndices(kernel:KernelPort,raw:readonly string[]):readonly ExactComplexInput[]{
  if(raw.every(s=>/^-?\d+$/.test(s)))return raw;
  return new Linear(kernel).canonical([raw.map(complexLiteral)])[0];
}
function integer(z:ExactComplexInput){
  const s=typeof z==='string'?z:z[1]==='0'?z[0]:'';
  return /^-?\d+$/.test(s)?Number(s):NaN;
}
export function indices(kernel:KernelPort,raw:readonly string[]){
  return canonicalIndices(kernel,raw).map(integer);
}
export function ordinal(z:ExactComplexInput,max:number,label='序号'){
  const i=integer(z);
  if(Number.isNaN(i))throw new RangeError(label+'必须是整数');
  if(!Number.isSafeInteger(i)||i<1||i>max)throw new RangeError(label+'超出范围, 应为 1 至 '+max);
  return i;
}
