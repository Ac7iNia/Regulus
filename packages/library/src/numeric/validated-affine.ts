import {ball,ballBinary,type NumericBall as B} from './ball.ts';
import {dd,ddSub,type DD} from './dd.ts';
import {numericCertificate} from './certificate.ts';
import {checkValidation,intervalValues} from './validated-taylor.ts';
import type {OdeOptions,OdeProblem} from './ode.ts';

const exact=(x:number|DD)=>ball(x,0,'dd');
const zero=exact(0),one=exact(1),half=exact(.5);
const add=(a:B,b:B)=>ballBinary('+',a,b);
const sub=(a:B,b:B)=>ballBinary('-',a,b);
const mul=(a:B,b:B)=>ballBinary('*',a,b);
const div=(a:B,b:B)=>ballBinary('/',a,b);
const scalar=(x:DD|number)=>typeof x==='number'?dd(x):dd(x.hi,x.lo);
const magnitude=(x:B)=>(Math.abs(x.mid.hi)+Math.abs(x.mid.lo)+x.radius)*(1+8*Number.EPSILON)+4*Number.MIN_VALUE;
const dot=(a:B[],b:B[])=>a.reduce((s,x,j)=>add(s,mul(x,b[j])),zero);

type Options=Pick<OdeOptions,'mode'|'budget'|'initialRadii'|'maxSteps'>;

/** A separate endpoint and point-sampling solver for stiff constant
 * systems y'=Ay+bt+c. No callbacks, numerical linearizations or invented
 * chart continuation. The two extra states avoid ever inverting A. */
export function solveAffine(problem:OdeProblem,options:Options={},chargeParent?:()=>void){
  const {program,initial}=problem,n=initial.length;
  const mode=options.mode??'f64',budget=options.budget;
  if(!program||!n||n>10||program.inputs>n+1||program.results.length!==n||
    program.registers.length>4096||problem.rhs||problem.metric||problem.invariant||problem.residual||
    problem.validationAtlas||problem.validationChart||problem.project||problem.transition||problem.acceptSpan||problem.chartPrograms)
    throw new RangeError('仿射指数积分需要至多十维的独立解析方程');
  const radii=checkValidation(problem,options);
  // Structural proof first. Evaluation at basis vectors alone cannot
  // distinguish a nonlinear function from its affine interpolant.
  const dependent:boolean[]=[];
  for(const {op,a,b} of program.registers){
    const x=dependent[a],y=dependent[b];
    if(op==='local'){dependent.push(true);continue;}
    if(op==='constant'){dependent.push(false);continue;}
    if(op==='*'&&x&&y||op==='/'&&y||!['neg','+','-','*','/'].includes(op)&&x)
      throw new RangeError('指数积分仅适用于仿射方程');
    dependent.push(!!(x||op!=='neg'&&y));
  }
  let steps=0;
  function charge(){
    chargeParent?.();
    if(++steps>(options.maxSteps??4096)||budget&&(!(budget.remaining>=1)||
      budget.deadlineMs!==undefined&&performance.now()>budget.deadlineMs))throw new RangeError('仿射指数积分超出预算');
    if(budget)--budget.remaining;
  }
  const row=Array<B>(n+1).fill(zero);
  const c=intervalValues(program,row);
  const columns=row.map((_,i)=>intervalValues(program,row.map((v,j)=>i===j?one:v)));
  const M=c.map((b,i)=>[...columns.map(v=>sub(v[i],b)),b]);
  M.push([...row,one],[...row,zero]);
  const t0=scalar(problem.t0??0),end=scalar(problem.tMax),direction=Math.sign(ddSub(end,t0).hi)||1;
  const input=[...initial.map((v,i)=>ball(scalar(v),radii?.[i]??0,'dd')),exact(t0),one];
  const I=M.map((r,i)=>r.map((_,j)=>i===j?one:zero));
  function product(a:B[][],b:B[][]){
    charge();
    const transposed=b.map((_,j)=>b.map(r=>r[j]));
    return a.map(r=>transposed.map(column=>dot(r,column)));
  }
  function at(time:DD){
    const t=scalar(time);
    if(direction*ddSub(t,t0).hi<0||direction*ddSub(end,t).hi<0)throw new RangeError('仿射积分时间越界');
    const h=sub(exact(t),exact(t0));
    if(!h.mid.hi&&!h.mid.lo&&!h.radius)return input.slice(0,n).map(a=>({...a,mid:{...a.mid}}));
    let matrix=M.map(r=>r.map(x=>mul(h,x))),squarings=0;
    // The row sum includes at most 12 triples of nonnegative words.
    // Use a strict 1/4 cutoff with ample slack for the 1/2 norm bound.
    while(matrix.some(r=>r.reduce((s,x)=>s+Math.abs(x.mid.hi)+Math.abs(x.mid.lo)+x.radius,0)>.25)){
      if(++squarings>60)throw new RangeError('仿射指数缩放超出预算');
      matrix=matrix.map(r=>r.map(x=>mul(x,half)));
    }
    let E=I;
    for(let k=32;k>=1;k--){
      const scale=exact(k);
      E=product(matrix,E).map((r,i)=>r.map((x,j)=>add(I[i][j],div(x,scale))));
    }
    // Submultiplicativity gives a uniform entrywise tail bound
    // exp(1/2)*(1/2)^33/33! < 1e-45. The final two rows terminate exactly.
    const tail=ball(0,1e-45,'dd');
    E=E.map((r,i)=>i<n?r.map(x=>add(x,tail)):r);
    while(squarings--){
      // Fast stable modes can decay below the DD exponent range. Move a
      // tiny midpoint into the radius before squaring instead of silently
      // rounding a nonzero product to exact zero.
      const safe=E.map(r=>r.map(x=>Math.abs(x.mid.hi)<1e-135&&(x.mid.hi||x.mid.lo)?
        ball(0,magnitude(x),'dd'):x));
      E=product(safe,safe);
    }
    return E.slice(0,n).map(r=>dot(r,input));
  }
  const endpoint=at(end),state=endpoint.map(a=>mode==='dd'?{...a.mid}:dd(a.mid.hi));
  const absoluteError=endpoint.map((a,i)=>magnitude(sub(a,exact(state[i]))));
  const bound=Math.max(...absoluteError);
  return {method:'affine-exponential' as const,state,end:{...end},steps,absoluteError,at,
    certificate:numericCertificate(mode,0,bound,mode==='dd'?1e-20:1e-9)};
}
