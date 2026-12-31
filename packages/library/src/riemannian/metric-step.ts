import type {JetProgram} from '../numeric/jet-program.ts';
import type {ScalarPool} from '../numeric/dd.ts';
import type {FlowChart} from './flow-types.ts';

// Estimate ranges on the compiled metric tape, including retained domain
// checks. A finite number of samples can entirely miss a narrow peak. No
// derivative is required and the buffers are reused across trials. The
// elementary functions here and the interpolated path are numerical, so
// this is a subdivision guard, not a validated global ODE enclosure.
const monotone:Record<string,(x:number)=>number>={
  exp:Math.exp,log:Math.log,sqrt:Math.sqrt,sinh:Math.sinh,tanh:Math.tanh,
  asin:Math.asin,acos:Math.acos,atan:Math.atan,asinh:Math.asinh,acosh:Math.acosh,atanh:Math.atanh,
};

function metricRange(program:JetProgram,n:number){
  const {registers,results}=program;
  const lo=new Float64Array(registers.length),hi=new Float64Array(registers.length);
  // Tangent bound with each coordinate weighted by its step width. A
  // narrow feature can have a small amplitude and a very large slope
  // even if all individual denominators are well conditioned.
  const slope=new Float64Array(registers.length);
  const magnitude=(i:number)=>Math.max(Math.abs(lo[i]),Math.abs(hi[i]));
  const scale=new Float64Array(n),center=new Float64Array(n*n);
  // Fold literal chart translations into the origin *before* adding
  // displacements. Otherwise e.g. (u - 10^8) loses a DD sub-ulp step
  // to the padding of the two binary64 operands, even after subdivision.
  const shifts=registers.map(({op,a,b})=>{
    if(op!=='-'&&op!=='+')return;
    const x=registers[a],y=registers[b],s=op==='-'?-1:1;
    if(x.op==='local'&&y.op==='constant')return {axis:x.a,sign:1,h:s*y.high,l:s*y.low};
    if(x.op==='constant'&&y.op==='local')return {axis:y.a,sign:s,h:x.high,l:x.low};
  });
  return (low:Float64Array,high:Float64Array,p:ScalarPool,start:number)=>{
    for(let i=0;i<registers.length;i++){
      const {op,a,b,high:c,low:d}=registers[i];
      let l:number,h:number;
      const shift=shifts[i];
      if(shift||op==='local'){
        const axis=shift?.axis??a,sign=shift?.sign??1;
        const value=(sign*p.hi[start+axis]+(shift?.h??0))+(sign*p.lo[start+axis]+(shift?.l??0));
        l=value+(sign===1?low[axis]:-high[axis]);
        h=value+(sign===1?high[axis]:-low[axis]);
        slope[i]=high[axis]-low[axis];
      }else switch(op){
        case 'constant':
          if(!d){lo[i]=hi[i]=c;continue;}
          l=c-Math.abs(d);h=c+Math.abs(d);break;
        case 'neg':l=-hi[a];h=-lo[a];slope[i]=slope[a];break;
        case '+':l=lo[a]+lo[b];h=hi[a]+hi[b];slope[i]=slope[a]+slope[b];break;
        case '-':l=lo[a]-hi[b];h=hi[a]-lo[b];slope[i]=slope[a]+slope[b];break;
        case '*':case '/':{
          // A small peak on a large constant background can pass the
          // matrix test below. Limit relative variation before division
          // hides it. Crossing zero also invalidates the original domain.
          if(op==='/'){
            if(lo[b]<=0&&hi[b]>=0)return false;
            const x=Math.abs(lo[b]),y=Math.abs(hi[b]);
            if(Math.max(x,y)>32*Math.min(x,y))return false;
          }
          if(op==='*'&&a===b){
            const x=lo[a]*lo[a],y=hi[a]*hi[a];
            l=lo[a]<=0&&hi[a]>=0?0:Math.min(x,y);h=Math.max(x,y);
          }else{
            const x=op==='*'?lo[b]:1/hi[b],y=op==='*'?hi[b]:1/lo[b];
            l=Math.min(lo[a]*x,lo[a]*y,hi[a]*x,hi[a]*y);
            h=Math.max(lo[a]*x,lo[a]*y,hi[a]*x,hi[a]*y);
          }
          slope[i]=op==='*'?magnitude(a)*slope[b]+magnitude(b)*slope[a]:
            (slope[a]+Math.max(Math.abs(l),Math.abs(h))*slope[b])/Math.min(Math.abs(lo[b]),Math.abs(hi[b]));
          break;
        }
        case 'abs':
          if(lo[a]<=0&&hi[a]>=0)return false;
          slope[i]=slope[a];
          l=Math.min(Math.abs(lo[a]),Math.abs(hi[a]));h=Math.max(Math.abs(lo[a]),Math.abs(hi[a]));break;
        case 'cosh':{
          const x=Math.cosh(lo[a]),y=Math.cosh(hi[a]);
          l=lo[a]<=0&&hi[a]>=0?1:Math.min(x,y);h=Math.max(x,y);
          slope[i]=Math.sinh(magnitude(a))*slope[a];break;
        }
        case 'sin':case 'cos':{
          // Both are 1-Lipschitz. No phase reduction or monotonicity
          // assumption is needed, including at a period seam.
          const mid=lo[a]/2+hi[a]/2,r=Math.max(mid-lo[a],hi[a]-mid);
          if(r>Math.PI/2)return false;
          const y=op==='sin'?Math.sin(mid):Math.cos(mid);
          slope[i]=slope[a];
          l=Math.max(-1,y-r);h=Math.min(1,y+r);break;
        }
        default:{
          const f=monotone[op];
          if(!f)return false;
          if(op==='exp'&&hi[a]-lo[a]>Math.log(32))return false;
          const x=f(lo[a]),y=f(hi[a]);
          l=Math.min(x,y);h=Math.max(x,y);
          // Other unaries have an earlier derivative register on the
          // JetProgram tape. sqrt and exp point forward or to themselves.
          const factor=op==='sqrt'?.5/l:op==='exp'?h:op==='sinh'?Math.cosh(magnitude(a)):magnitude(b);
          slope[i]=factor*slope[a];
        }
      }
      if(!Number.isFinite(l)||!Number.isFinite(h))return false;
      lo[i]=l-(Math.abs(l)*8*Number.EPSILON+Number.MIN_VALUE);
      hi[i]=h+(Math.abs(h)*8*Number.EPSILON+Number.MIN_VALUE);
    }

    // Scale each coordinate separately. For a symmetric interval matrix
    // M +/- R, |z' E z| <= sum_i z_i^2 sum_j R_ij whenever |E| <= R.
    // Require positive pivots even after doubling the row uncertainty.
    // This also limits changes of the metric in every tangent direction,
    // including an off-diagonal change with constant diagonal entries.
    for(let i=0;i<n;i++){
      const k=results[i*n+i];
      if(!(lo[k]>0))return false;
      scale[i]=Math.sqrt(hi[k]);
    }
    for(let i=0;i<n;i++){
      let delta=0;
      for(let j=0;j<n;j++){
        const k=results[i*n+j],x=lo[k]/scale[i]/scale[j],y=hi[k]/scale[i]/scale[j];
        // If the whole component range could fit into less than 1/8
        // of the step at the estimated slope, resolve it by subdivision.
        const rate=slope[k]/scale[i]/scale[j];
        if(!(rate<=8*(y-x)+32*Number.EPSILON))return false;
        center[i*n+j]=(x+y)/2;
        delta+=y-x;
      }
      center[i*n+i]-=delta;
    }
    for(let i=0;i<n;i++){
      const pivot=center[i*n+i];
      if(!(pivot>32*Number.EPSILON))return false;
      for(let j=i+1;j<n;j++)for(let k=i+1;k<n;k++)
        center[j*n+k]-=center[j*n+i]*center[i*n+k]/pivot;
    }
    return true;
  };
}

export function metricSpanGuard(charts:readonly FlowChart[]){
  // Implicit surfaces use ambient identity here and the independent
  // constraint projector. Constant metrics need no range evaluation.
  const guards=charts.map(c=>!c.implicit&&c.metric.inputs?metricRange(c.metric,c.n):undefined);
  if(!guards.some(Boolean))return;
  return (low:Float64Array,high:Float64Array,chart:number,p:ScalarPool,start:number)=>
    guards[chart]?.(low,high,p,start)??true;
}
