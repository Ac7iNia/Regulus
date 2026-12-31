import type {NumericMode} from '@projective3d/contracts';
import {dd,ddAdd as add,ddSub as sub,ddMul as mul,ddDiv as div,type DD} from '../numeric/dd.ts';
import {JetProgram,type JetInstruction} from '../numeric/jet-program.ts';
import {solveDD} from '../numeric/linear-dd.ts';

const zero=dd(0),one=dd(1);
type Coordinates=readonly DD[];

/** Both maps are explicit. The reverse map is only differentiated once. */
export interface ChartTransition {
  readonly from:string;
  readonly to:string;
  readonly forward:JetProgram;
  readonly inverse:JetProgram;
  readonly quality?:JetProgram;
  /** Source overlap in coordinate order, [uMin,uMax,vMin,vMax,...]. */
  readonly bounds?:readonly number[];
}

function check(values:Coordinates,size:number) {
  if(values.length!==size||!values.every(x=>Number.isFinite(x.hi)&&Number.isFinite(x.lo)))
    throw new RangeError('坐标或矩阵的维数无效或分量不是有限数');
}

function inverseResidual(a:Coordinates,b:Coordinates,n:number) {
  let error=0;
  for(let i=0;i<n;++i)for(let j=0;j<n;++j){
    let total=zero;
    for(let k=0;k<n;++k)total=add(total,mul(a[n*i+k],b[n*k+j]));
    error=Math.max(error,Math.abs(sub(total,i===j?one:zero).hi));
  }
  return error;
}

/** General (possibly orientation reversing) matrix, stored row-major. */
export function matrixInverse(matrix:Coordinates,n:2|3):DD[] {
  check(matrix,n*n);
  const result=Array<DD>(n*n);
  for(let j=0;j<n;++j){
    const rhs=Array<DD>(n).fill(zero);
    rhs[j]=one;
    const column=solveDD(matrix,rhs);
    for(let i=0;i<n;++i)result[n*i+j]=column[i];
  }
  if(Math.max(inverseResidual(matrix,result,n),inverseResidual(result,matrix,n))>1e-14)
    throw new RangeError('矩阵奇异或求逆残差超限');
  return result;
}

function evaluate(program:JetProgram,point:Coordinates,outputs:number,mode:NumericMode) {
  if(program.dimension!==point.length||program.results.length!==outputs||program.mode!==mode)
    throw new RangeError('换图的输入输出维数或精度不一致');
  const work=program.evaluate(program.workspace(),point.map(x=>x.hi),undefined,point.map(x=>x.lo));
  return (row:number,slot:number)=>{
    const k=row*program.width+slot;
    return dd(work.hi[k],work.lo[k]);
  };
}

function overlapQuality(point:Coordinates,bounds?:readonly number[]) {
  if(!bounds)return 1;
  if(bounds.length!==2*point.length||!bounds.every(Number.isFinite))
    throw new RangeError('坐标图重叠域无效');
  let q=1;
  for(let i=0;i<point.length;++i){
    const low=dd(bounds[2*i]),high=dd(bounds[2*i+1]),width=sub(high,low);
    const left=sub(point[i],low),right=sub(high,point[i]);
    if(width.hi<=0||left.hi<0||right.hi<0)throw new RangeError('点不在坐标图重叠域内');
    q=Math.min(q,2*div(left.hi<right.hi?left:right,width).hi);
  }
  return q;
}

/** Pointwise overlap check. The inverse used for components is computed
 * from D phi itself, not inferred from the supplied reverse expression. */
export function chartTransitionAt(transition:ChartTransition,source:Coordinates) {
  const {from,to,forward,inverse:reverse,bounds}=transition;
  const {dimension:n,mode}=forward;
  if(!from||!to||from===to||(n!==2&&n!==3)||forward.order<2)
    throw new RangeError('需要两个不同的坐标图及正向二阶导数');
  check(source,n);
  let quality=overlapQuality(source,bounds);
  if(transition.quality){
    const q=evaluate(transition.quality,source,1,mode)(0,0);
    if(q.hi<0||sub(q,one).hi>0)throw new RangeError('图质量须在 [0,1] 内');
    quality=q.hi;
  }
  const f=evaluate(forward,source,n,mode);
  const point=Array.from({length:n},(_,i)=>f(i,0));
  const gradient=(read:typeof f)=>Array.from({length:n*n},(_,k)=>read(Math.floor(k/n),1+k%n));
  const jacobian=gradient(f),inverse=matrixInverse(jacobian,n);
  const back=evaluate(reverse,point,n,mode),reverseJacobian=gradient(back);
  let residual=Math.max(inverseResidual(jacobian,reverseJacobian,n),inverseResidual(reverseJacobian,jacobian,n));
  for(let i=0;i<n;++i)
    residual=Math.max(residual,Math.abs(sub(back(i,0),source[i]).hi)/Math.max(1,Math.abs(source[i].hi)));
  if(residual>(mode==='dd'?1e-28:1e-9))
    throw new RangeError('换图正逆映射或雅可比在该点不互逆');
  // JetProgram stores ordinary second derivatives as uu, uv, uw, vv, vw, ww.
  const hessian=Array<DD>(n*n*n);
  for(let c=0;c<n;++c){
    let slot=n+1;
    for(let i=0;i<n;++i)for(let j=i;j<n;++j)
      hessian[(c*n+i)*n+j]=hessian[(c*n+j)*n+i]=f(c,slot++);
  }
  return {point,jacobian,inverse,hessian,quality,residual};
}

export function shouldSwitchChart(sourceQuality:number,targetQuality:number,dwellSteps:number,
  minDwellSteps=2,qOut=0.2,qIn=0.8) {
  if(![sourceQuality,targetQuality,qOut,qIn].every(q=>q>=0&&q<=1)||qOut>=qIn||
    ![dwellSteps,minDwellSteps].every(k=>Number.isSafeInteger(k)&&k>=0))
    throw new RangeError('坐标图质量, 滞回阈值或停留步数无效');
  return sourceQuality<qOut&&targetQuality>=qIn&&dwellSteps>=minDwellSteps;
}

/** Dimensionless stereographic coordinates give phi(x)=x/|x|^2 at any
 * sphere radius, with a common q=1/(1+|x|^2) on both charts. */
export function stereographicAtlas(mode:NumericMode,north='north',south='south'):readonly ChartTransition[] {
  const base:JetInstruction[]=[
    {op:'local',axis:0},{op:'local',axis:1},
    {op:'power',a:0,exponent:2},{op:'power',a:1,exponent:2},
    {op:'binary',operator:'+',a:2,b:3},
  ];
  const code:JetInstruction[]=[...base,
    {op:'binary',operator:'/',a:0,b:4},{op:'binary',operator:'/',a:1,b:4}];
  const forward=new JetProgram(code,[5,6],2,2,mode),inverse=new JetProgram(code,[5,6],2,1,mode);
  const quality=new JetProgram([...base,{op:'constant',value:1},
    {op:'binary',operator:'+',a:4,b:5},{op:'binary',operator:'/',a:5,b:6}],[7],2,1,mode);
  return [{from:north,to:south,forward,inverse,quality},{from:south,to:north,forward,inverse,quality}];
}

/** Lattice storage is [v1.u,v1.v,v2.u,v2.v]. Deck translations preserve
 * the lifted coordinates. Only reduce at a quotient evaluation boundary. */
export function validateLattice(lattice:Coordinates):void {
  check(lattice,4);
  const [a,b,c,d]=lattice;
  const scale=Math.max(Math.abs(a.hi),Math.abs(b.hi))*Math.max(Math.abs(c.hi),Math.abs(d.hi));
  if(!Number.isFinite(scale)||!scale||Math.abs(sub(mul(a,d),mul(b,c)).hi)<=1e-14*scale)
    throw new RangeError('周期格点基向量退化或近似共线');
}

export function deckTransform(lattice:Coordinates,point:Coordinates,shift:readonly number[]):DD[] {
  validateLattice(lattice);
  check(point,2);
  if(shift.length!==2||!shift.every(Number.isSafeInteger))throw new RangeError('格点平移须提供两个整数');
  return point.map((x,i)=>add(x,add(mul(dd(shift[0]),lattice[i]),mul(dd(shift[1]),lattice[i+2]))));
}

export function reduceLattice(lattice:Coordinates,point:Coordinates):DD[] {
  validateLattice(lattice);
  check(point,2);
  const [a,b,c,d]=lattice,[x,y]=point;
  const ad=mul(a,d),bc=mul(b,c),det=sub(ad,bc);
  // Evaluate both oriented areas before division. At an integer seam,
  // test the residual against the roundoff of the original products.
  function shift(left:DD,right:DD) {
    const area=sub(left,right),q=div(area,det),nearest=Math.round(q.hi);
    const scale=Math.abs(left.hi)+Math.abs(right.hi)+Math.abs(nearest)*(Math.abs(ad.hi)+Math.abs(bc.hi));
    const error=16*2**-104*scale;
    if(!Number.isSafeInteger(nearest)||error>=0.25*Math.abs(det.hi))
      throw new RangeError('格点周期编号超出可分辨范围');
    if(Math.abs(sub(area,mul(dd(nearest),det)).hi)<=error)return -nearest;
    // The high word can round up to an integer even for a negative tail.
    return -(Number.isInteger(q.hi)&&q.lo<0?q.hi-1:Math.floor(q.hi));
  }
  return deckTransform(lattice,point,[shift(mul(x,d),mul(y,c)),shift(mul(a,y),mul(b,x))]);
}
