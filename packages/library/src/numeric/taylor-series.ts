import {ScalarPool} from './dd.ts';
import {JetBasis,JetWorkspace,evaluateDegree} from './jet-nd.ts';
import type {JetProgram} from './jet-program.ts';

/** Incremental normalized time series evaluated on the same tape as JetProgram.
 * With spatial=true each time slice contains ordinary spatial partials, in
 * JetProgram order. Otherwise each slice contains only vector values. */
export class TaylorSeries {
  readonly program:JetProgram;
  readonly work:JetWorkspace;
  readonly hi:Float64Array;
  readonly lo:Float64Array;
  readonly width:number;
  readonly order:number;
  private next=0;
  constructor(program:JetProgram,order:number,spatial=false) {
    if (!Number.isInteger(order)||order<1||order>26) throw new RangeError('时间幂级数阶数无效');
    if (spatial&&program.inputs>program.dimension) throw new RangeError('空间偏导自变量维数不匹配');
    this.program=program;
    this.order=order;
    const basis=spatial?program.basis:new JetBasis(0,1);
    this.width=basis.width*program.results.length;
    this.work=new JetWorkspace(program.registers,basis,program.results.length,'dd',order+1);
    this.hi=this.work.hi;this.lo=this.work.lo;
  }
  append(k:number,high:ArrayLike<number>,low?:ArrayLike<number>,offset=0) {
    if ((k!==0&&k!==this.next)||k>this.order||offset<0||offset+this.program.inputs>high.length)
      throw new RangeError('幂级数须从零阶开始逐阶计算');
    evaluateDegree(this.work,this.program.results,k,high,undefined,low,undefined,offset);
    this.next=k+1;
  }
  evaluate(pool:ScalarPool,h:number,out:number) {
    if (!this.next) throw new RangeError('幂级数尚未初始化');
    const {width,hi,lo}=this,t=this.work.scratch,p=this.work.pool;
    for (let j=0;j<width;++j) {
      p.set(t,0);
      for (let k=this.next-1;k>=0;--k) {
        p.scale(t,t,pool.hi[h],pool.lo[h]);
        p.set(t+1,hi[k*width+j],lo[k*width+j]);p.add(t,t,t+1);
      }
      pool.set(out+j,p.hi[t],p.lo[t]);
    }
  }
}

/** y[k+1] = rhs[k]/(k+1). State slots precede the explicit time slot.
 * One set of coefficients is reusable after a rejected trial at smaller h. */
export class TaylorFlow {
  readonly rhs:TaylorSeries;
  readonly series:ScalarPool;
  readonly n:number;
  readonly order:number;
  readonly scratch:number;
  constructor(program:JetProgram,order:number) {
    this.rhs=new TaylorSeries(program,order);
    this.n=program.results.length;
    this.order=order;
    this.scratch=(order+1)*(this.n+1);
    this.series=new ScalarPool(this.scratch+3);
  }
  expand(pool:ScalarPool,time:number,state:number) {
    const {series:p,rhs,n,scratch:t}=this;
    for (let j=0;j<n;++j) p.set(j,pool.hi[state+j],pool.lo[state+j]);
    p.set(n,pool.hi[time],pool.lo[time]);
    for (let k=0;k<this.order;++k) {
      const base=k*(n+1),next=base+n+1;
      rhs.append(k,p.hi,p.lo,base);
      p.set(next+n,k===0?1:0);p.set(t,k+1);
      for (let j=0;j<n;++j) {
        p.set(t+1,rhs.hi[k*n+j],rhs.lo[k*n+j]);
        p.div(next+j,t+1,t);
      }
    }
  }
  evaluate(pool:ScalarPool,h:number,out:number) {
    const {series:p,n,scratch:t,order}=this;
    for (let j=0;j<n;++j) {
      p.copy(t,order*(n+1)+j);
      for (let k=order-1;k>=0;--k) {
        p.scale(t,t,pool.hi[h],pool.lo[h]);p.add(t,t,k*(n+1)+j);
      }
      pool.set(out+j,p.hi[t],p.lo[t]);
    }
  }
  term(pool:ScalarPool,k:number,h:number,out:number) {
    const {series:p,n,scratch:t}=this;
    p.set(t,1);
    for (let j=0;j<k;++j) p.scale(t,t,pool.hi[h],pool.lo[h]);
    for (let j=0;j<n;++j) {
      p.mul(t+1,k*(n+1)+j,t);
      pool.set(out+j,p.hi[t+1],p.lo[t+1]);
    }
  }
}
