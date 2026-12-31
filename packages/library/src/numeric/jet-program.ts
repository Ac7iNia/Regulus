import type {NumericMode} from '@projective3d/contracts';
import {evaluateDegree,JetBasis,JetWorkspace,lowerJet,type JetInstruction,type JetOrder,type Register} from './jet-nd.ts';
export type {JetInstruction,JetOrder,JetWorkspace} from './jet-nd.ts';

/** Immutable derivative tape. Its construction, including basis enumeration
 * and exponentiation lowering, is outside the hot loop. Callers own buffers. */
export class JetProgram {
  readonly order:JetOrder;
  readonly dimension:number;
  readonly mode:NumericMode;
  readonly registers:readonly Register[];
  readonly results:readonly number[];
  readonly width:number;
  readonly basis:JetBasis;
  readonly inputs:number;
  constructor(code:readonly JetInstruction[],outputs:readonly number[],dimension:number,
    order:JetOrder,mode:NumericMode='f64') {
    if (!dimension||!outputs.length) throw new RangeError('导数维数与输出不得为空');
    const {registers,results}=lowerJet(code,outputs);
    this.registers=registers;this.results=results;
    this.mode=mode;this.order=order;this.dimension=dimension;
    this.basis=new JetBasis(dimension,order);
    this.width=this.basis.width;
    this.inputs=registers.reduce((n,r)=>r.op==='local'?Math.max(n,r.a+1):n,0);
  }
  workspace() { return new JetWorkspace(this.registers,this.basis,this.results.length,this.mode); }

  /** The output arrays hold ordinary derivatives, one block per result.
   * Optional directions seed a single variable t, at x(t)=base+t*direction. */
  evaluate(work:JetWorkspace,base:ArrayLike<number>,direction?:ArrayLike<number>,
    baseLo?:ArrayLike<number>,directionLo?:ArrayLike<number>) {
    if (work.registers!==this.registers||work.basis!==this.basis||work.capacity!==1)
      throw new RangeError('高阶导数计算缓存尺寸不匹配');
    if (this.inputs>base.length||(direction?(this.dimension!==1||direction.length<this.inputs):
      this.inputs>this.dimension)) throw new RangeError('自变量或方向维数不匹配');
    evaluateDegree(work,this.results,0,base,direction,baseLo,directionLo);
    return work;
  }
}
