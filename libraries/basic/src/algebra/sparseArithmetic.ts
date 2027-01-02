import {fraction,times} from '@projective3d/library';
import {cost,type Arithmetic} from './matrices.ts';
import {zero} from './scalar.ts';

export function sparseArithmetic(work:number,full:Arithmetic):Arithmetic{
  return (token,u,v)=>{
    const units=Math.max(cost(u),cost(v));
    if((work-=units)<0)throw new Error('稀疏矩阵计算预算耗尽');
    // At unit cost each numerator and denominator is below 2^256 in
    // magnitude. Even before reduction both products fit in 512 bits.
    if(units===1&&!u[1][0]&&!v[1][0]){
      if(token==='*')return [times(u[0],v[0]),zero[1]];
      if(token==='/'&&v[0][0])return [fraction(u[0][0]*v[0][1],u[0][1]*v[0][0]),zero[1]];
    }
    return full(token,u,v);
  };
}
