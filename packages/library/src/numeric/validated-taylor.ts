import {ball,ballBinary,decimalBall,type NumericBall as B} from './ball.ts';
import {checkImplicitProgram,projectImplicit} from './validated-projection.ts';
import {directions,type Directions} from './validated-directions.ts';
import {chartEvents} from './validated-events.ts';
import {dd,ddAdd,ddMul,ddSqrt,ddSub,twoProd,twoSum,type DD} from './dd.ts';
import type {JetProgram} from './jet-program.ts';
import type {OdeOptions,OdeProblem} from './ode.ts';
import type {FlowChart} from '../riemannian/flow-types.ts';
import type {ChartTransition} from '../riemannian/atlas.ts';
import {checkInitialConstraint,checkTransitionIdentity,qualityComparison} from '../riemannian/atlas-identities.ts';

export interface ChartDecision {time:DD;from:number;to:number;dwell:number}
export class ChartAmbiguityError extends RangeError {}
/** The IVP uses source literals where retained, exact DD words otherwise.
 * Absolute component errors are relative to the returned numerical endpoint,
 * including its projection, in the final chart. */
export interface TaylorEnclosure {
  readonly steps:number;
  readonly start:DD;
  readonly end:DD;
  readonly absoluteError:readonly number[];
  /** Projected minus raw initial components for uncertain implicit data. */
  readonly initialCorrection?:readonly B[];
  readonly at:(time:DD)=>readonly B[];
  readonly switches:readonly ChartDecision[];
  /** Independent continuous threshold proof, without discrete step dwell. */
  readonly chartEvents:()=>ReturnType<typeof chartEvents>;
  readonly chartAt:(time:DD)=>number;
  readonly worldAt:(time:DD)=>readonly B[];
  readonly worldRange:(from:DD,to:DD)=>readonly B[];
  /** Evaluate the same invariant separately in each chart before taking a hull. */
  readonly mappedRange:(from:DD,to:DD,map:(chart:number,state:B[])=>B[])=>B[];
  /** Encloses every real time between the two represented endpoints. */
  readonly range:(from:DD,to:DD)=>readonly B[];
}
type Series=B[][];
const exact=(x:DD|number)=>ball(x,0,'dd');
const zero=exact(0),one=exact(1),half=exact(.5);
const isZero=(x:B)=>!x.estimate&&!x.radius&&!x.mid.hi&&!x.mid.lo;
const isOne=(x:B)=>!x.estimate&&!x.radius&&x.mid.hi===1&&!x.mid.lo;
// Taylor convolutions account for most of the interval work. On the
// bounded exponent range below all split products are normal or zero:
// the smallest nonzero bit is >= 2^(-2*(450+52)) and splitting the
// largest input costs 27 exponent bits. Outside it keep the integer audit.
const safe=(x:number)=>!x||Math.abs(x)>=2**-450&&Math.abs(x)<=2**450;
// At most 16 roundings along any nonnegative sum/product path below.
// Include absolute slack when radii themselves are subnormal or products
// of radii underflow, even if the rounded sum was exactly zero.
const pad=(x:number)=>x*(1+32*Number.EPSILON)+16*Number.MIN_VALUE;
function sum(a:B,b:B,sign:1|-1){
  if(isZero(b))return a;
  if(sign===1&&isZero(a))return b;
  const x=a.mid,y=b.mid;
  if(a.mode!=='dd'||b.mode!=='dd'||a.estimate||b.estimate||
    !safe(x.hi)||!safe(x.lo)||!safe(y.hi)||!safe(y.lo))return ballBinary(sign===1?'+':'-',a,b);
  const high=twoSum(x.hi,sign*y.hi),low=twoSum(x.lo,sign*y.lo);
  const carry=twoSum(high.lo,low.hi),total=twoSum(high.hi,carry.hi);
  const tail=twoSum(total.lo,low.lo);
  // The exact center is mid + carry.lo + tail.lo.
  const mid=twoSum(total.hi,tail.hi),r=Math.abs(carry.lo)+Math.abs(tail.lo)+a.radius+b.radius;
  return ball(mid,r?pad(r):0,'dd');
}
const add=(a:B,b:B)=>sum(a,b,1);
const sub=(a:B,b:B)=>sum(a,b,-1);
function mul(a:B,b:B){
  if(a.mode!=='dd'||b.mode!=='dd'||a.estimate||b.estimate)return ballBinary('*',a,b);
  if(isZero(a)||isZero(b))return zero;
  if(isOne(a))return b;
  if(isOne(b))return a;
  const x=a.mid,y=b.mid;
  if(!safe(x.hi)||!safe(x.lo)||!safe(y.hi)||!safe(y.lo))return ballBinary('*',a,b);
  const p=twoProd(x.hi,y.hi),q=twoProd(x.hi,y.lo),r=twoProd(x.lo,y.hi),s=twoProd(x.lo,y.lo);
  const t=twoSum(q.hi,r.hi),u=twoSum(p.lo,t.hi),v=twoSum(u.hi,s.hi);
  const mid=twoSum(p.hi,v.hi);
  const round=Math.abs(q.lo)+Math.abs(r.lo)+Math.abs(s.lo)+Math.abs(t.lo)+Math.abs(u.lo)+Math.abs(v.lo);
  const drift=(Math.abs(x.hi)+Math.abs(x.lo))*b.radius+(Math.abs(y.hi)+Math.abs(y.lo))*a.radius+a.radius*b.radius;
  return ball(mid,round||a.radius||b.radius?pad(round+drift):0,'dd');
}
const div=(a:B,b:B)=>isOne(b)?a:ballBinary('/',a,b);
// Upward padding for a sum of at most three nonnegative magnitudes.
const up=(x:number)=>x===0?0:x*(1+8*Number.EPSILON)+4*Number.MIN_VALUE;
const mag=(x:B)=>up(Math.abs(x.mid.hi)+Math.abs(x.mid.lo)+x.radius);
const positive=(x:B)=>x.mid.hi>up(Math.abs(x.mid.lo)+x.radius);
const scalar=(x:DD|number)=>typeof x==='number'?dd(x):dd(x.hi,x.lo);
const integers=Array.from({length:34},(_,i)=>exact(i));
function literalBall(literal:string){
  if(literal==='pi'||literal==='e'){
    // Both decimal lower bounds truncate at the 36th fractional digit.
    const lower=literal==='pi'?'3.141592653589793238462643383279502884':'2.718281828459045235360287471352662497';
    return add(decimalBall(lower,'dd'),ball(0,2e-36,'dd'));
  }
  return decimalBall(literal,'dd');
}
function hull(a:B,b:B){
  // Averaging the two midpoints ignores unequal radii and can almost
  // double the width over many adjacent steps. Aim at the midpoint of
  // the outer endpoints; the error audit below accepts any finite center.
  const distance=b.mid.hi-a.mid.hi,delta=b.radius-a.radius;
  const midpoint=Math.abs(distance)<=Math.abs(delta)?(delta>0?b.mid:a.mid):
    ddAdd(ddAdd(ddMul(half.mid,a.mid),ddMul(half.mid,b.mid)),dd(.5*Math.sign(distance)*delta));
  const center=exact(midpoint);
  return ball(center.mid,Math.max(mag(sub(a,center)),mag(sub(b,center))),'dd',a.estimate||b.estimate);
}

type PairCache=Map<B,Partial<Record<string,B>>>;
function elementary(op:string,x:B,pairs:PairCache):B{
  if(op==='log'){
    if(!positive(x))throw new RangeError('对数区间接触零或负数');
    const k=Math.floor(Math.log2(x.mid.hi));
    if(Math.abs(k)>1022)throw new RangeError('对数区间超出正规数范围');
    const y=mul(x,exact(2**-k)),z=div(sub(y,one),add(y,one));
    if(mag(z)>.5)throw new RangeError('对数区间需进一步细分');
    // log(y) = 2 atanh(z). Omit terms from z^129 onward. The tail is
    // at most 2*(1/2)^129/(129*(1-1/4)) < 1e-40 on this entire box.
    const z2=mul(z,z);
    let sum=z,term=z;
    for(let i=3;i<129;i+=2){
      term=mul(term,z2);
      sum=add(sum,div(term,exact(i)));
    }
    const ln2=add(decimalBall('0.693147180559945309417232121458176568','dd'),ball(0,2e-36,'dd'));
    return add(mul(exact(k),ln2),add(add(sum,sum),ball(0,1e-40,'dd')));
  }
  if(op==='sqrt'){
    if(!positive(x))throw new RangeError('平方根区间接触零');
    const y=exact(ddSqrt(x.mid));
    // |sqrt(x)-y| <= |x-y^2|/y for y>0. The midpoint routine alone
    // does not supply a directed rounding guarantee.
    if(!positive(y))throw new RangeError('平方根区间无效');
    return ball(y.mid,mag(div(sub(x,mul(y,y)),y)),'dd');
  }
  if(!['exp','sin','cos','sinh','cosh'].includes(op))throw new RangeError('区间验证暂不支持此运算');
  const key=x,cached=pairs.get(key);
  if(cached?.[op])return cached[op];
  const exp=op==='exp',hyper=op.endsWith('h');
  let halves=0;
  while(mag(x)>.5){
    if(++halves>16)throw new RangeError('初等函数区间过大');
    x=mul(half,x);
  }
  // On [-1/2,1/2] the Taylor remainder after degree 32 is bounded by
  // 2*(1/2)^33/33! < 1e-45 for exp, sin, cos, sinh and cosh.
  let even=one,odd=zero,term=one;
  for(let k=1;k<=32;k++){
    term=div(mul(x,term),integers[k]);
    const signed=!exp&&!hyper&&(k&2)?sub(zero,term):term;
    if(k&1)odd=add(odd,signed);else even=add(even,signed);
  }
  const tail=ball(0,1e-45,'dd');
  if(exp){
    let y=add(add(even,odd),tail);
    while(halves--)y=mul(y,y);
    return y;
  }
  even=add(even,tail);odd=add(odd,tail);
  while(halves--){
    const product=mul(even,odd);
    even=(hyper?add:sub)(mul(even,even),mul(odd,odd));
    odd=add(product,product);
  }
  // The tape carries a paired sine/cosine for the chain rule. Both were
  // enclosed by this evaluation, for this exact same immutable input box.
  const pair=cached??{};
  pair[hyper?'sinh':'sin']=odd;pair[hyper?'cosh':'cos']=even;
  pairs.set(key,pair);
  return op.startsWith('s')?odd:even;
}

/** Interval Taylor recurrence, independent of the floating solver tape
 * evaluator. The normalized kth derivative on a box encloses that derivative
 * at every possible initial point of the autonomous system (y,t)'=(f,1). */
function series(program:JetProgram,x:B[],time:B,order:number,direction?:B[]):Series{
  const y=[x],rows:Series=[];
  let pairs:PairCache|undefined;
  for(let k=0;k<order;k++){
    const row:B[]=[];
    rows.push(row);
    for(const {op,a,b,high,low,sign,literal} of program.registers){
      let z=zero;
      switch(op){
        case 'local':z=a===x.length?(k===0?time:k===1?one:zero):k===1&&direction?direction[a]:y[k][a];break;
        case 'constant':if(!k)z=literal===undefined?exact(dd(high,low)):literalBall(literal);break;
        case 'neg':z=sub(zero,row[a]);break;
        case '+':z=add(row[a],row[b]);break;
        case '-':z=sub(row[a],row[b]);break;
        case '*':
          for(let i=0;i<=k;i++)z=add(z,mul(rows[i][a],rows[k-i][b]));
          break;
        case '/':
          z=row[a];
          for(let i=0;i<k;i++)z=sub(z,mul(rows[i][row.length],rows[k-i][b]));
          z=div(z,rows[0][b]);break;
        default:
          if(!k)z=elementary(op,row[a],pairs??=new Map());
          else {
            // (f(x))'=sign*x'*g(x), including paired registers for sin/cos.
            for(let i=1;i<=k;i++)z=add(z,mul(integers[i],mul(rows[i][a],rows[k-i][b])));
            z=div(mul(exact(sign),z),integers[k]);
          }
      }
      row.push(z);
    }
    y.push(program.results.map(i=>div(row[i],integers[k+1])));
  }
  return y;
}

export function intervalValues(program:JetProgram,x:readonly B[]){
  if(program.inputs>x.length)throw new RangeError('区间验证坐标维数不足');
  return series(program,x.slice(),zero,1)[1].map(v=>({...v,mid:{...v.mid}}));
}

// For a geodesic the metric must stay positive on the whole tube. Verify
// the signs of the symmetric elimination pivots, using the compiled metric
// entries before any factorization by the numerical solver.
function checkChart(problem:OdeProblem,tube:B[],time:B){
  const chart=problem.validationChart;
  if(!chart)return;
  const {metric,bounds}=chart,n=metric.dimension;
  for(let i=0;bounds&&i<n;i++){
    const l=bounds[2*i],r=bounds[2*i+1];
    if(Number.isFinite(l)&&!positive(sub(tube[i],exact(l)))||
       Number.isFinite(r)&&!positive(sub(exact(r),tube[i])))throw new RangeError('区间接触坐标图边界');
  }
  const g=series(metric,tube,time,1)[1];
  const c=problem.validationAtlas?.charts[problem.chart??0];
  const world=c&&intervalValues(c.world,tube.slice(0,n));
  if(c?.implicit)intervalValues(c.implicit,tube.slice(0,n));
  for(let k=0;k<n;k++){
    const pivot=g[k*n+k];
    if(!positive(pivot))throw new RangeError('区间度量未能验证正定性');
    for(let i=k+1;i<n;i++){
      const q=div(g[i*n+k],pivot);
      for(let j=k+1;j<n;j++)g[i*n+j]=sub(g[i*n+j],mul(q,g[k*n+j]));
    }
  }
  return world;
}

function evaluate(coefficients:Series,h:B){
  let y=coefficients.at(-1)!;
  for(let k=coefficients.length-2;k>=0;k--)y=y.map((a,i)=>add(coefficients[k][i],mul(a,h)));
  return y;
}

function proveStep(problem:OdeProblem,order:number,x:B[],start:DD,end:DD,frame?:Directions){
  const program=problem.program!,t=exact(start),h=sub(exact(end),t);
  const offset=mul(h,half);
  const span=ball(offset.mid,up(mag(offset)+offset.radius),'dd');
  const time=add(t,span);
  // Picard inclusion. The entire closed tube is in the domain of a smooth
  // field. Enclosing x+[0,h]f(tube) in its interior prevents first exit.
  let tube=x;
  for(let pass=0;pass<12;pass++){
    const derivative=series(program,tube,time,1)[1];
    const needed=derivative.map((f,i)=>up(x[i].radius+mag(mul(span,f))));
    if(needed.every((r,i)=>r<tube[i].radius)){
      const world=checkChart(problem,tube,time);
      const remainder=series(program,tube,time,order+1)[order+1];
      const length=mag(h)**(order+1);
      // Reject an oversized remainder before evaluating the center
      // series. This screen cannot accept a step or relax its final test.
      if(remainder.some((r,i)=>mag(r)*length>1e-28*Math.max(1,mag(tube[i]))))
        throw new RangeError('Taylor 余项过大');
      const coefficients=series(program,x,t,order);
      coefficients.push(remainder);
      let endpoint=evaluate(coefficients,h);
      // Split for usefulness, never as a substitute for the enclosure.
      if(remainder.some((r,i)=>mag(r)*length>1e-28*Math.max(1,mag(endpoint[i]))))
        throw new RangeError('Taylor 余项过大');
      if(frame)endpoint=frame.advance(program,endpoint,tube,time,h,()=>{
        // The same Picard tube covers the exact midpoint solution and
        // every segment from it to an admissible state.
        const origin=series(program,x.map(a=>exact(a.mid)),t,order);
        origin.push(remainder);
        return evaluate(origin,h);
      });
      return {start,end,coefficients,endpoint,world};
    }
    tube=x.map((a,i)=>ball(a.mid,Math.max(1e-300,tube[i].radius,1.25*needed[i]),'dd'));
  }
  throw new RangeError('Picard 区间不能闭合');
}

// Read each caller-owned element once. Array iteration helpers silently
// skip holes, and a second read of an accessor need not yield the same box.
export function initialRadii(input:OdeOptions['initialRadii'],size:number){
  if(input===undefined)return;
  if(!Array.isArray(input)||input.length!==size)throw new RangeError('初值区间半径无效');
  const radii:number[]=[];
  for(let i=0;i<size;i++){
    if(!Object.hasOwn(input,i))throw new RangeError('初值区间半径缺项');
    const x=input[i];
    if(!Number.isFinite(x)||x<0)throw new RangeError('初值区间半径无效');
    radii.push(x);
  }
  return radii;
}

export function checkValidation(problem:OdeProblem,options:OdeOptions){
  const p=problem.program,radii=initialRadii(options.initialRadii,problem.initial.length);
  const atlas=problem.validationAtlas,charts=atlas?.charts,constraint=charts?.[0]?.implicit;
  if(options.interactive||!p||problem.project&&!constraint||!charts&&(problem.transition||problem.chartPrograms?.some(q=>q!==p)))
    throw new RangeError('区间验证需要显式解析方程, 不支持预览或任意投影及换图回调');
  if(charts&&(!charts.length||problem.chartPrograms?.length!==charts.length||problem.chart||p!==problem.chartPrograms[0]||
    ![0,charts[0].n].includes(atlas!.tail)||problem.initial.length%charts[0].n||
    problem.initial.length-atlas!.tail<2*charts[0].n||
    charts.some(c=>c.n!==charts[0].n||c.metric.dimension!==c.n||c.world.inputs>c.n||
      c.quality&&(c.quality.inputs>c.n||c.quality.results.length!==1)||
      c.world.results.length!==3||c.implicit&&(c.n!==3||charts.length!==1))||
    new Set(charts.map(c=>c.id)).size!==charts.length))
    throw new RangeError('区间验证需要完整图集');
  if(constraint){
    const initial=problem.initial.slice(0,problem.initial.length-atlas!.tail).map(scalar);
    if(radii?.some(r=>r>0)&&options.validate!==true)throw new RangeError('隐式曲面初值投影需要严格区间验证');
    checkImplicitProgram(charts![0],p,atlas!.tail);
    // Uncertainty in one tangent must not weaken exact incidence or
    // exact tangency of a different block at an exact position.
    if(!radii?.slice(0,3).some(Boolean)){
      const state=initial.slice(0,3);
      for(let i=3;i<initial.length;i+=3)if(!radii?.slice(i,i+3).some(Boolean))state.push(...initial.slice(i,i+3));
      if(state.length===3)state.push(dd(0),dd(0),dd(0));
      checkInitialConstraint(constraint,state);
    }
  }
  for(const {metric} of charts??(problem.validationChart?[problem.validationChart]:[])){
    const n=metric.dimension;
    if(n>problem.initial.length||metric.inputs>n||metric.results.length!==n*n||
      metric.results.some((r,i)=>r!==metric.results[(i%n)*n+Math.floor(i/n)]))
      throw new RangeError('区间验证需要结构对称的度量');
  }
  const programs=charts?.flatMap(c=>[c.metric,c.world,c.quality,c.implicit,
    ...(c.transitions?.flatMap(e=>[e.forward,e.inverse])??[])])??[problem.validationChart?.metric];
  const supported=new Set(['local','constant','+','-','neg','*','/','sqrt','exp','sin','cos','sinh','cosh']);
  if(charts)supported.add('log');
  for(const q of [p,...(problem.chartPrograms??[]),...programs]){
    if(q?.registers.some(r=>!supported.has(r.op)))
      throw new RangeError('区间验证暂不支持此运算');
  }
  return radii;
}

function section(problem:OdeProblem,options:OdeOptions,first:B[],t0:DD,end:DD,meter:{attempts:number;work:number},frame?:Directions){
  const direction=Math.sign(ddSub(end,t0).hi);
  const order=options.order??24,steps:ReturnType<typeof proveStep>[]=[];
  let endpoint=first;
  const size=first.length+problem.program!.registers.length+(problem.validationChart?.metric.registers.length??0);
  const c=problem.validationAtlas?.charts[problem.chart??0];
  function advance(start:DD,end:DD,depth:number){
    const budget=options.budget;
    meter.work+=size*order**2+(c?.world.registers.length??0)+(c?.implicit?.registers.length??0);
    if(frame)meter.work+=size*order**2+24*first.length**3;
    if(++meter.attempts>Math.min(options.maxSteps??100000,4096)||meter.work>16e6||
      budget&&(!(budget.remaining>0)||budget.deadlineMs!==undefined&&performance.now()>budget.deadlineMs))
      throw new RangeError('区间 Taylor 验证超出预算');
    if(budget)--budget.remaining;
    try{
      const step=proveStep(problem,order,endpoint,start,end,frame);
      steps.push(step);endpoint=step.endpoint;
    }catch(e){
      if(!(e instanceof RangeError))throw e;
      const middle=ddAdd(start,ddMul(half.mid,ddSub(end,start)));
      if(depth>=32||ddSub(middle,start).hi*direction<=0||ddSub(end,middle).hi*direction<=0)
        throw new RangeError('区间验证无法细分: '+e.message);
      advance(start,middle,depth+1);advance(middle,end,depth+1);
    }
  }
  if(direction)advance(t0,end,0);
  else{
    series(problem.program!,first,exact(t0),1);
    checkChart(problem,first,exact(t0));
  }
  function locate(t:DD){
    if((direction||1)*ddSub(t,t0).hi<0||(direction||1)*ddSub(end,t).hi<0)
      throw new RangeError('区间验证时间越界');
    let lo=0,hi=steps.length;
    while(lo+1<hi){
      const mid=(lo+hi)>>>1;
      if(direction*ddSub(t,steps[mid].start).hi<0)hi=mid;else lo=mid;
    }
    return lo;
  }
  function range(from:DD,to:DD,embedded=false){
    let a=scalar(from),b=scalar(to);
    if(direction*ddSub(b,a).hi<0)[a,b]=[b,a];
    const i=locate(a),j=locate(b);
    if(frame&&!ddSub(a,end).hi&&!ddSub(b,end).hi){
      const at=embedded?intervalValues(c!.world,endpoint.slice(0,c!.n)):endpoint;
      return at.map(x=>({...x,mid:{...x.mid}}));
    }
    let values:B[]|undefined;
    for(let k=i;k<=j&&direction;k++){
      const {start,end,coefficients,world}=steps[k];
      const left=k===i?a:start,right=k===j?b:end;
      const times=ddSub(right,left).hi?hull(exact(left),exact(right)):exact(left);
      let part:B[];
      if(embedded&&world&&left===start&&right===end)part=world;
      else{
        part=evaluate(coefficients,sub(times,exact(start)));
        if(embedded&&world){
          // The Taylor time interval may lose dependencies near a pole.
          // Its Picard tube already has a checked world image for the
          // entire step, including every requested partial interval.
          try{part=intervalValues(c!.world,part.slice(0,c!.n));}
          catch(e){if(!(e instanceof RangeError))throw e;part=world;}
        }
      }
      values=values?values.map((x,l)=>hull(x,part[l])):part;
    }
    const result=values??(embedded?intervalValues(c!.world,first.slice(0,c!.n)):first);
    return result.map(x=>({...x,mid:{...x.mid}}));
  }
  return {start:t0,end,chart:problem.chart??0,steps:steps.length,endpoint,range};
}

function inside(x:B[],bounds?:readonly number[]){
  if(!bounds)return true;
  if(bounds.length!==2*x.length)throw new RangeError('换图范围无效');
  let ambiguous=false;
  for(let i=0;i<x.length;i++){
    const a=bounds[2*i],b=bounds[2*i+1];
    if(!(a<b))throw new RangeError('换图范围无效');
    if(Number.isFinite(a)){
      if(positive(sub(exact(a),x[i])))return false;
      if(!positive(sub(x[i],exact(a))))ambiguous=true;
    }
    if(Number.isFinite(b)){
      if(positive(sub(x[i],exact(b))))return false;
      if(!positive(sub(exact(b),x[i])))ambiguous=true;
    }
  }
  if(ambiguous)throw new RangeError('换图范围接触边界');
  return true;
}

function faceGaps(bounds:readonly number[],x:B[],threshold:1|4){
  const faces:{gap:B;axis:number;sign:number}[]=[];
  for(let i=0;i<x.length;i++){
    const a=bounds[2*i],b=bounds[2*i+1];
    if(!Number.isFinite(b-a))continue;
    // Do not round the reciprocal width before deciding equality.
    if(!(a<b))throw new RangeError('换图质量范围无效');
    const limit=mul(integers[threshold],sub(exact(b),exact(a)));
    faces.push({gap:sub(mul(integers[10],sub(x[i],exact(a))),limit),axis:i,sign:1},
      {gap:sub(mul(integers[10],sub(exact(b),x[i])),limit),axis:i,sign:-1});
  }
  return faces;
}

// The hysteresis rule compares min(q_i) with 1/5 and 4/5. A threshold
// straddled by a first enclosure can be settled by an exact sign proof.
function below(chart:FlowChart,x:B[],threshold:1|4,refine:boolean){
  const gaps:B[]=[];
  let ambiguous=false;
  if(chart.quality){
    const [z]=intervalValues(chart.quality,x),upper=sub(one,z);
    if(!positive(z)&&!isZero(z)||!positive(upper)&&!isZero(upper))ambiguous=true;
    else gaps.push(sub(mul(integers[5],z),integers[threshold]));
  }else if(chart.bounds)for(const {gap} of faceGaps(chart.bounds,x,threshold))gaps.push(gap);
  for(const gap of gaps){
    if(positive(sub(zero,gap)))return true;
    if(!positive(gap)&&!(refine&&isZero(gap)))ambiguous=true;
  }
  if(ambiguous){
    if(refine&&chart.quality){
      const result=qualityComparison(chart.quality,x,threshold);
      if(result!==undefined)return result;
    }
    throw new ChartAmbiguityError('区间无法决定换图阈值');
  }
  return false;
}

function decision(charts:readonly FlowChart[],s:ChartDecision,state:B[],refine:boolean){
  const source=charts[s.from],x=state.slice(0,source.n);
  if(!source.transitions?.length||s.dwell<2||!below(source,x,1,refine))return;
  for(const edge of source.transitions){
    const to=charts.findIndex(c=>c.id===edge.to);
    if(edge.from!==source.id||to<0||to===s.from)throw new RangeError('图集过渡映射端点无效');
    if(!inside(x,edge.bounds))continue;
    const point=intervalValues(edge.forward,x);
    if(!inside(point,charts[to].bounds)||below(charts[to],point,4,refine))continue;
    intervalValues(edge.inverse,point);
    return {edge,to,point};
  }
}

function push(edge:ChartTransition,state:B[],point:B[],tail:number){
  const n=point.length,x=state.slice(0,n),out=point.slice();
  for(let i=n;i<state.length-tail;i+=n){
    // The first directional coefficient is divided by two in the ODE
    // recurrence. Undo this normalization for D phi(x) v.
    const row=series(edge.forward,x,zero,2,state.slice(i,i+n))[2];
    out.push(...row.map(a=>mul(integers[2],a)));
  }
  if(tail)out.push(...state.slice(-tail));
  return out;
}

// Verify uncertain implicit data before integrating the nominal path. Keep
// the proof tied to the original input even when its center needs moving.
export function prepareTaylor(problem:OdeProblem,options:OdeOptions){
  // Bind the field and embedding before any callback. Even without a
  // switch, different fields can share an endpoint, and world queries
  // read the embedding after integration. Preserve shared tape identities.
  const {validationAtlas,chartPrograms,program,validationChart,t0,tMax}=problem;
  problem={...problem,...structuredClone({validationAtlas,chartPrograms,program,validationChart,t0,tMax})};
  const radii=checkValidation(problem,options);
  const first=problem.initial.map((x,i)=>ball(scalar(x),radii?.[i]??0,'dd'));
  const atlas=problem.validationAtlas,constraint=atlas?.charts[0]?.implicit;
  const projected=constraint&&first.some(x=>x.radius)?projectImplicit(constraint,first,atlas!.tail,intervalValues,options.budget):undefined;
  return {nominal:projected?.nominal,enclose:(state:DD[],schedule:ChartDecision[])=>
    enclose(problem,options,state,schedule,projected?.state??first,projected?.correction)};
}

export function encloseTaylor(problem:OdeProblem,options:OdeOptions,state:DD[],schedule:ChartDecision[]):TaylorEnclosure{
  return prepareTaylor(problem,options).enclose(state,schedule);
}

function enclose(problem:OdeProblem,options:OdeOptions,state:DD[],schedule:ChartDecision[],
  first:B[],correction?:B[]):TaylorEnclosure{
  const t0=scalar(problem.t0??0),end=scalar(problem.tMax),direction=Math.sign(ddSub(end,t0).hi)||1;
  const meter={attempts:0,work:0},atlas=problem.validationAtlas,charts=atlas?.charts;
  const parts:ReturnType<typeof section>[]=[],switches:ChartDecision[]=[];
  const edges:ChartTransition[]=[];
  // A pullback proof belongs to the source metric and embedding as well
  // as the transition object. Never reuse it between different charts.
  const checked=charts?.map(()=>new Set<ChartTransition>());
  // Keep directions on multi-switch paths with a bounded derivative tape.
  // Larger problems retain the full natural interval enclosure.
  const small=(p:JetProgram)=>p.registers.length*first.length<=16384;
  const frame=atlas&&first.length<=12&&schedule.filter(s=>s.from!==s.to).length>=2&&
    problem.chartPrograms!.every(small)&&atlas.charts.every(c=>!c.transitions||c.transitions.every(e=>small(e.forward)))?
    directions(first,atlas.tail,{add,mul,mag,intervalValues}):undefined;
  let start=t0,chart=problem.chart??0,steps=0;
  // The constrained ODE keeps F and grad(F).V constant for each tangent
  // block V. Enclose this exact flow from every projected initial state.
  // Floating point Newton corrections do not re-seed the interval IVP.
  // Fine accepted step times define a discrete switching policy. Recheck
  // every decision (including no-switch) on the independently enclosed
  // trajectory. Only actual changes interrupt the Taylor recurrence.
  if(schedule.length)schedule[schedule.length-1]={...schedule.at(-1)!,time:end};
  let left=0;
  for(let i=0;i<=schedule.length;i++){
    const next=schedule[i];
    if(next&&next.from===next.to)continue;
    const stop=next?.time??end;
    if(direction*ddSub(stop,start).hi<0||direction*ddSub(end,stop).hi<0)throw new RangeError('换图时间越界');
    const part=section({...problem,chart,program:problem.chartPrograms?.[chart]??problem.program,
      validationChart:charts?.[chart]??problem.validationChart},options,first,start,stop,meter,frame);
    parts.push(part);steps+=part.steps;
    for(;left<=i&&left<schedule.length;left++){
      const budget=options.budget;
      if(budget){
        if(!(budget.remaining>=1)||budget.deadlineMs!==undefined&&performance.now()>budget.deadlineMs)
          throw new RangeError('区间换图检查超出预算');
        --budget.remaining;
      }
      const d=schedule[left],x=part.range(d.time,d.time);
      const choice=decision(charts!,d,x,options.validate===true);
      if(chart!==d.from||(choice?.to??chart)!==d.to)throw new RangeError('区间未能验证自动换图决定');
      if(!choice)continue;
      const {edge,to,point}=choice;
      const proofs=checked![chart];
      if(!proofs.has(edge)){
        const a=charts![chart],b=charts![to];
        checkTransitionIdentity(a,b,edge,x.slice(0,a.n));
        // Branch-dependent square roots need a fresh sign proof at every
        // visit. Only identities independent of the local box are reusable.
        if(![a.metric,b.metric,a.world,b.world,edge.forward,edge.inverse].some(p=>
          p.registers.some(r=>r.op==='sqrt')))proofs.add(edge);
      }
      first=push(edge,x,point,atlas!.tail);
      if(frame)first=frame.change(edge.forward,first,x);
      chart=to;start=stop;switches.push({...d,time:{...stop}});edges.push(edge);
    }
  }
  function index(time:DD){
    if(direction*ddSub(time,t0).hi<0||direction*ddSub(end,time).hi<0)throw new RangeError('区间验证时间越界');
    let i=parts.length-1;
    while(i>0&&direction*ddSub(time,parts[i].start).hi<0)--i;
    return i;
  }
  function range(a:DD,b:DD){
    const i=index(a);
    if(i!==index(b))throw new RangeError('不可跨图合并坐标分量, 请使用世界坐标区间');
    return parts[i].range(a,b);
  }
  function across(a:DD,b:DD,map?:((chart:number,state:B[])=>B[])){
    if(direction*ddSub(b,a).hi<0)[a,b]=[b,a];
    const i=index(a),j=index(b);
    let result:B[]|undefined;
    for(let k=i;k<=j;k++){
      const part=parts[k],x=part.range(k===i?a:part.start,k===j?b:part.end,!map);
      const w=map?map(part.chart,x):x;
      result=result?result.map((v,l)=>hull(v,w[l])):w;
    }
    return result!;
  }
  function worldRange(a:DD,b:DD){
    if(!charts)throw new RangeError('缺少世界坐标嵌入');
    return across(a,b);
  }
  const endpoint=parts.at(-1)!.endpoint;
  return {start:{...t0},end:{...end},steps,switches,absoluteError:state.map((z,i)=>mag(sub(exact(z),endpoint[i]))),
    ...correction&&{initialCorrection:correction.map(x=>({...x,mid:{...x.mid}}))},
    at:t=>range(t,t),range,chartAt:t=>parts[index(t)].chart,worldAt:t=>worldRange(t,t),worldRange,
    mappedRange:(a,b,map)=>across(a,b,map),
    chartEvents:()=>{
      if(!charts||charts.length<2)throw new RangeError('连续换图事件需要已验证图集');
      return chartEvents(parts,charts,problem.chartPrograms!,edges,direction,{
        values:intervalValues,inside,below,
        monotone:(bounds,x,v,threshold,sign)=>faceGaps(bounds,x,threshold).every(face=>
          positive(face.gap)||isZero(face.gap)||positive(sub(zero,face.gap))||
          positive(sign*face.sign>0?v[face.axis]:sub(zero,v[face.axis]))),
        derivative:(f,x,v)=>series(f,x,zero,2,v)[2].map(a=>mul(integers[2],a)),
        rhs:(f,y,a,b)=>series(f,y,hull(exact(a),exact(b)),1)[1],
        positive:(x,sign)=>!x.estimate&&positive(sign>0?x:sub(zero,x)),
        valid:x=>!x.estimate&&(isZero(x)||positive(x))&&(isOne(x)||positive(sub(one,x))),
      },options.budget);
    }};
}
