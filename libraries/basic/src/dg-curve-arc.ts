import type {Chart} from './differential-curve.ts';
import {cross,norm,sub,unit} from './numeric-vector.ts';

// Positive abscissae and weights of Gauss-Legendre quadrature on [-1,1].
// Compare unrelated orders to avoid a single regular sampling lattice.
const four=[[.3399810435848563,.6521451548625461],[.8611363115940526,.34785484513745385]];
const eight=[[.1834346424956498,.36268378337836196],[.525532409916329,.3137066458778873],
  [.7966664774136267,.22238103445337448],[.9602898564975363,.10122853629037626]];
type Cell={lo:number;hi:number;start:number;length:number};
type Table={length:number;cells:Cell[]};
const cache=new WeakMap<Chart,Table>();

export function integrateScale(chart:Chart,divisions:number){
  let budget=65536;
  function integral(lo:number,hi:number,rule=eight){
    const span=(hi-lo)/2,mid=lo+span;
    budget-=rule.length*2;
    if(budget<0)throw new Error('弧长积分尚未收敛, 请缩短参数区间或减少等分数');
    let sum=0;
    for(const [node,weight] of rule){
      const left=chart.jet(mid-span*node),right=chart.jet(mid+span*node);
      sum+=weight*(norm(left.d1)+norm(right.d1));
    }
    return span*sum;
  }

  function table(){
    let length=0;
    const cells:Cell[]=[];
    function visit(lo:number,hi:number,depth:number){
      const clear=chart.clear(lo,hi),fine=clear?integral(lo,hi):NaN;
      if(Number.isFinite(fine)&&Math.abs(fine-integral(lo,hi,four))<=1e-10*fine){
        if(fine>0)cells.push({lo,hi,start:length,length:fine});
        length+=fine;return;
      }
      const mid=lo+(hi-lo)/2;
      if(depth>=18||mid===lo||mid===hi)
        throw new Error('曲线的参数区间存在断点, 或无法可靠地计算有限弧长');
      visit(lo,mid,depth+1);
      visit(mid,hi,depth+1);
    }
    // Split before testing for convergence, also near periodic functions.
    const span=chart.hi-chart.lo;
    for(let i=0;i<8;i++)visit(chart.lo+i*span/8,i===7?chart.hi:chart.lo+(i+1)*span/8,0);
    if(!Number.isFinite(length))throw new Error('此区间的弧长超出数值范围');
    const result={length,cells};
    cache.set(chart,result);
    return result;
  }
  const {cells,length}=cache.get(chart)??table();
  // A length query needs no mark directions. In particular a stationary
  // endpoint does not make the integral of the speed invalid.
  if(divisions===1)return {length,ticks:[]};
  if(!length)throw new Error('此区间的弧长为零, 无法等分');
  let index=0;
  // Invert the cumulative integral, not a polyline length or the parameter.
  function inverse(target:number){
    while(index+1<cells.length&&target>cells[index+1].start)index++;
    const cell=cells[index];
    let {lo,hi}=cell;
    if(Math.abs(target-cell.start)<=32*Number.EPSILON*length)return lo;
    if(Math.abs(target-cell.start-cell.length)<=32*Number.EPSILON*length)return hi;
    let t=lo+(hi-lo)*Math.min(1,Math.max(0,(target-cell.start)/cell.length));
    for(let i=0;i<42;i++){
      const error=cell.start+integral(cell.lo,t)-target;
      if(Math.abs(error)<=1e-11*length)return t;
      if(error>0)hi=t;else lo=t;
      const step=t-error/norm(chart.jet(t).d1);
      t=step>lo&&step<hi?step:lo+(hi-lo)/2;
    }
    throw new Error('当前精度无法定位等弧长分点');
  }
  const ticks=Array.from({length:divisions+1},(_,i)=>{
    const t=!i?chart.lo:i===divisions?chart.hi:inverse(i*length/divisions);
    const {point,d1,d2,d3}=chart.jet(t);
    // At a stationary end use the first nonzero one-sided derivative.
    const axis=norm(d1)||i>0&&i<divisions?d1:!norm(d2)?d3:!i?d2:sub([0,0,0],d2);
    if(!point.every(Number.isFinite)||!norm(axis))throw new Error('等弧长分点位于奇点或无穷远, 无法确定刻度方向');
    const tangent=unit(axis),b=cross(tangent,d2);
    // The principal normal keeps each mark in the osculating plane.
    const normal=norm(d1)&&norm(b)>128*Number.EPSILON*norm(d2)?unit(cross(b,tangent)):undefined;
    return {point,tangent,normal};
  });
  return {length,ticks};
}
