import type {TensorValue} from '@projective3d/contracts';
import {dd,ddAdd as add,ddSub as sub,ddMul as mul,ddDiv as div,ddSqrt,ddAtan2,type DD} from '../numeric/dd.ts';
import {chartTransitionAt,type ChartTransition} from './atlas.ts';
import {validatedInverse} from './metric.ts';

type Data=readonly DD[];
const zero=dd(0);

// Dense derived tensors have no fixed rank. Bound allocation before taking
// a product, especially when a drawing repeatedly squares a tensor.
function size(n:number,p:number,q:number) {
  if((n!==2&&n!==3)||![p,q].every(i=>Number.isSafeInteger(i)&&i>=0))
    throw new RangeError('张量维数或阶数无效');
  const count=n**(p+q);
  if(count>65536)throw new RangeError('张量分量超出计算预算');
  return count;
}
function check(data:Data,count:number) {
  if(data.length!==count||!data.every(x=>Number.isFinite(x.hi)&&Number.isFinite(x.lo)))
    throw new RangeError('分量数不符或含非有限数值');
}
function validate(t:TensorValue,allowConnection=false) {
  const [p,q]=t.rank;
  if(t.tensorKind!=='tensor'&&!(allowConnection&&t.tensorKind==='connection'&&p===1&&q===2))
    throw new RangeError('联络不能按普通张量运算');
  check(t.components,size(t.dimension,p,q));
  // An implicit surface keeps its world anchor in a pointwise tangent chart.
  check(t.point,t.dimension===2&&t.point.length===3?3:t.dimension);
}
export function assertSameTangentSpace(a:TensorValue,b:TensorValue):void {
  validate(a);
  validate(b);
  if(a.metricId!==b.metricId||a.dimension!==b.dimension||a.chartId!==b.chartId||a.chartKey!==b.chartKey||a.mode!==b.mode||
    a.point.length!==b.point.length||a.point.some((x,i)=>{
      const y=b.point[i];
      // Only a lattice translation may have introduced a DD subtraction tail.
      const bound=a.periodic&&b.periodic&&!a.chartOrigin&&!b.chartOrigin?
        16*2**-104*Math.max(Math.abs(x.hi),Math.abs(y.hi)):0;
      return Math.abs(sub(x,y).hi)>bound;
    }))
    throw new RangeError('须使用同度量, 同一坐标图, 同点且精度相同的张量');
}

export function tensorProduct(a:TensorValue,b:TensorValue):TensorValue {
  assertSameTangentSpace(a,b);
  const n=a.dimension,[p,q]=a.rank,[r,s]=b.rank;
  const components=Array<DD>(size(n,p+r,q+s));
  // Concatenate upper blocks first, then lower blocks, including empty blocks.
  const aLower=n**q,bLower=n**s,bUpper=n**r;
  let k=0;
  for(let i=0;i<a.components.length;i+=aLower)for(let j=0;j<bUpper;++j)
    for(let l=0;l<aLower;++l)for(let m=0;m<bLower;++m)
      components[k++]=mul(a.components[i+l],b.components[j*bLower+m]);
  return {...a,rank:[p+r,q+s],components};
}

// Insert a digit in a base-n flat index. The stride is the number of
// component combinations following the affected slot.
function insert(index:number,stride:number,digit:number,n:number) {
  return (Math.floor(index/stride)*n+digit)*stride+index%stride;
}
function checkSlot(t:TensorValue,slot:number,upper:boolean) {
  const [p,q]=t.rank;
  if(!Number.isInteger(slot)||slot<1||slot>p+q||(slot<=p)!==upper)
    throw new RangeError(upper?'需要有效的上标指标位置':'需要有效的下标指标位置');
}
export function contractTensor(t:TensorValue,i:number,j:number):TensorValue {
  validate(t);
  if(i>j)[i,j]=[j,i];
  checkSlot(t,i,true);
  checkSlot(t,j,false);
  const [p,q]=t.rank,n=t.dimension;
  const a=n**(p+q-i),b=n**(p+q-j);
  const components=Array.from({length:t.components.length/(n*n)},(_,k)=>{
    const offset=insert(insert(k,b,0,n),a,0,n);
    let sum=zero;
    for(let d=0;d<n;++d)sum=add(sum,t.components[offset+d*(a+b)]);
    return sum;
  });
  return {...t,rank:[p-1,q-1],components};
}

/** Apply one matrix along an index, optionally moving the result to a new
 * slot. Cost O(n * number of components), independent of the other slots. */
function applySlot(input:Data,n:number,matrix:Data,slot:number,destination=slot) {
  const stride=input.length/n**slot,target=input.length/n**destination;
  const result=Array<DD>(input.length);
  for(let k=0;k<input.length/n;++k){
    const offset=insert(k,stride,0,n),out=insert(k,target,0,n);
    for(let row=0;row<n;++row){
      let value=zero;
      for(let col=0;col<n;++col)value=add(value,mul(matrix[row*n+col],input[offset+col*stride]));
      result[out+row*target]=value;
    }
  }
  return result;
}

// A moved index is appended to the destination variance group. In
// particular lowering the sole upper index of R^l_ijk yields Lee's R_ijkl.
export function raiseIndex(t:TensorValue,i:number,inverse:Data):TensorValue {
  validate(t);
  checkSlot(t,i,false);
  const [p,q]=t.rank,n=t.dimension;
  check(inverse,n*n);
  return {...t,rank:[p+1,q-1],components:applySlot(t.components,n,inverse,i,p+1)};
}
export function lowerIndex(t:TensorValue,i:number,g:Data):TensorValue {
  validate(t);
  checkSlot(t,i,true);
  const [p,q]=t.rank,n=t.dimension;
  check(g,n*n);
  return {...t,rank:[p-1,q+1],components:applySlot(t.components,n,g,i,p+q)};
}

function checkMetric(g:Data,v:Data) {
  const n=v.length;
  if(n!==2&&n!==3)throw new RangeError('切向量应为二维或三维');
  check(v,n);
  validatedInverse(g,n,'riemannian');
}
function norm(g:Data,v:Data) {
  const scale=dd(Math.max(...v.map(x=>Math.abs(x.hi))));
  if(!scale.hi)return zero;
  const scaled=v.map(x=>div(x,scale));
  let square=zero;
  for(let i=0;i<v.length;++i)for(let j=0;j<v.length;++j)
    square=add(square,mul(mul(scaled[i],g[i*v.length+j]),scaled[j]));
  return mul(scale,ddSqrt(square));
}
export function metricLength(g:Data,v:Data):DD {
  checkMetric(g,v);
  return norm(g,v);
}
export function metricAngle(g:Data,v:Data,w:Data):DD {
  checkMetric(g,v);
  check(w,v.length);
  const a=norm(g,v),b=norm(g,w);
  if(!a.hi||!b.hi)throw new RangeError('零向量无夹角');
  // The half-angle formula avoids acos cancellation near 0 and pi.
  const x=v.map(c=>div(c,a)),y=w.map(c=>div(c,b));
  const minus=norm(g,x.map((c,i)=>sub(c,y[i]))),plus=norm(g,x.map((c,i)=>add(c,y[i])));
  return mul(dd(2),ddAtan2(minus,plus));
}

export function transformChart(t:TensorValue,transition:ChartTransition):TensorValue {
  validate(t,true);
  if(t.point.length!==t.dimension)throw new RangeError('隐式曲面的单点切平面图不能换图');
  if(t.chartId!==transition.from||t.mode!==transition.forward.mode)
    throw new RangeError('张量与换图的起始图或精度不符');
  const {point,jacobian,inverse,hessian}=chartTransitionAt(transition,t.point);
  const [p,q]=t.rank,n=t.dimension;
  const pull=inverse.map((_,k)=>inverse[(k%n)*n+Math.floor(k/n)]);
  let components=t.components;
  for(let i=1;i<=p;++i)components=applySlot(components,n,jacobian,i);
  // At this stage only the upper index is transformed. Subtract D²phi
  // before applying either inverse Jacobian to the two source indices.
  if(t.tensorKind==='connection')components=components.map((x,i)=>sub(x,hessian[i]));
  for(let i=p+1;i<=p+q;++i)components=applySlot(components,n,pull,i);
  // Preserve exact matrix symmetry for a symmetric metric. Computing both
  // triangles independently may leave a last-bit discrepancy after a basis change.
  if((p===2&&q===0||p===0&&q===2)&&
    t.components.every((x,k)=>!sub(x,t.components[(k%n)*n+Math.floor(k/n)]).hi))
    components=components.map((x,k)=>Math.floor(k/n)>k%n?components[(k%n)*n+Math.floor(k/n)]:x);
  return {...t,chartId:transition.to,point,components};
}
