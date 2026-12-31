import {FlowTape} from '../riemannian/flows-tape.ts';
import {fractions} from '../riemannian/atlas-identities.ts';
import {ball,ballBinary,decimalBall,type NumericBall as B} from './ball.ts';
import {dd,ddAdd,ddMul,ddSub,type DD} from './dd.ts';
import {numericCertificate} from './certificate.ts';
import {checkValidation,intervalValues} from './validated-taylor.ts';
import type {JetProgram} from './jet-program.ts';
import type {OdeProblem,OdeOptions} from './ode.ts';

type Options=Pick<OdeOptions,'mode'|'budget'|'initialRadii'|'maxSteps'>;
const exact=(x:DD|number)=>ball(x,0,'dd');
const scalar=(x:DD|number)=>typeof x==='number'?dd(x):dd(x.hi,x.lo);
const add=(a:B,b:B)=>ballBinary('+',a,b),sub=(a:B,b:B)=>ballBinary('-',a,b);
const up=(x:number)=>(1+16*Number.EPSILON)*x+8*Number.MIN_VALUE;
const mag=(x:B)=>{
  const m=Math.abs(x.mid.hi)+Math.abs(x.mid.lo)+x.radius;
  return m?up(m):0;
};
function hull(a:DD,b:DD){
  if(!ddSub(a,b).hi)return exact(a);
  const mid=ddAdd(ddMul(dd(.5),a),ddMul(dd(.5),b));
  return ball(mid,Math.max(...[a,b].map(t=>mag(sub(exact(t),exact(mid))))),'dd');
}

function prepare(problem:OdeProblem,o:Options){
  const n=problem.initial.length;
  if(!problem.program||!n||n>8||problem.program.inputs>n+1||problem.program.results.length!==n||
    problem.program.registers.length>1024||problem.rhs||problem.metric||problem.invariant||problem.residual||
    problem.validationAtlas||problem.validationChart||problem.project||problem.transition||problem.acceptSpan||
    problem.chartPrograms||problem.chart||problem.rechart)throw new RangeError('需至多八维的独立解析方程');
  const radii=checkValidation(problem,o);
  const first=Array.from(problem.initial,(v,i)=>ball(scalar(v),radii?.[i]??0,'dd'));
  const t0=scalar(problem.t0??0),end=scalar(problem.tMax),budget=o.budget;
  let steps=0;
  function charge(){
    if(++steps>(o.maxSteps??4096)||budget&&(!(budget.remaining>=1)||
      budget.deadlineMs!==undefined&&performance.now()>budget.deadlineMs))
      throw new RangeError('非线性方程验证超出预算');
    if(budget)--budget.remaining;
  }
  charge();
  const program=structuredClone(problem.program);
  return {program,n,t0,end,first,radii,charge,count:()=>steps};
}

// A derivative factor is used as mathematical evidence. Check the actual
// paired registers rather than accepting arbitrary caller-supplied signs.
function checkFactors(p:JetProgram){
  for(const [i,r] of p.registers.entries()){
    if(['local','constant','+','-','neg','*','/'].includes(r.op))continue;
    const partner=p.registers[r.b];
    if(r.op==='exp'&&r.b===i&&r.sign===1)continue;
    const pair=({sin:'cos',cos:'sin',sinh:'cosh',cosh:'sinh'} as Record<string,string>)[r.op];
    if(pair&&partner?.op===pair&&partner.a===r.a&&r.sign===(r.op==='cos'?-1:1))continue;
    throw new RangeError('收缩验证无法证明此导数');
  }
}

/** Let p(t) be a reference curve, and s the increasing integration
 * distance. If mu_inf(direction * Df) <= -k on a full tube about p,
 * D+||y-p|| <= -k ||y-p|| + ||f(p,t)-p'||. A strict inward inequality
 * proves existence throughout the tube, even across a stiff initial layer. */
export function solveContractive(problem:OdeProblem,options:Options&{
  reference?:JetProgram;tubeRadius?:number;
}={}){
  const {program,n,t0,end,first,charge,count}=prepare(problem,options);
  intervalValues(program,[...first,exact(t0)]);
  const mode=options.mode??'f64',direction=Math.sign(ddSub(end,t0).hi)||1;
  const reference=options.reference&&structuredClone(options.reference);
  if(reference&&(reference.inputs>1||reference.results.length!==n||reference.registers.length>512))
    throw new RangeError('参考曲线必须仅依赖时间且维数相符');
  checkFactors(program);if(reference)checkFactors(reference);
  const path=(t:B)=>reference?intervalValues(reference,[t]):first.map(()=>exact(0));
  const time=hull(t0,end),center=path(time),base=path(exact(t0));
  const initial=Math.max(...first.map((x,i)=>mag(sub(x,base[i]))));
  const tube=options.tubeRadius??(initial?1.25*initial:1e-8);
  if(!(tube>initial&&Number.isFinite(tube)))throw new RangeError('收缩管未严格包含初值区间');
  const box=[...center.map(x=>add(x,ball(0,tube,'dd'))),time];
  // Keep the original tape, including independent pole guards. Inlining
  // and differentiating alone can simplify expressions on this path.
  charge();intervalValues(program,box);
  const t=new FlowTape(),args=t.locals(n+1),f=t.inline(program,args);
  const jac=t.program(f.flatMap(a=>first.map((_,i)=>t.partial(a,i))),1,1,'dd');
  if(jac.registers.length>16384)throw new RangeError('收缩导数超出预算');
  charge();
  const J=intervalValues(jac,box);
  let contraction=Infinity;
  for(let i=0;i<n;i++){
    const d=J[i*n+i];
    let row=direction===1?d:sub(exact(0),d);
    for(let j=0;j<n;j++)if(j!==i)row=add(row,exact(mag(J[i*n+j])));
    const k=(-row.mid.hi-Math.abs(row.mid.lo)-row.radius)*(1-64*Number.EPSILON);
    const proof=add(row,exact(k));
    if(!(k>0&&-proof.mid.hi>up(Math.abs(proof.mid.lo)+proof.radius)))throw new RangeError('区间无法证明严格收缩');
    contraction=Math.min(contraction,k);
  }
  const a=new FlowTape(),[s]=a.locals(1),p=reference?a.inline(reference,[s]):first.map(()=>a.zero);
  const field=a.inline(program,[...p,s]);
  const defectTape=a.program(field.map((v,i)=>a.sub(v,a.partial(p[i],0))),1,1,'dd');
  charge();
  const defect=Math.max(...intervalValues(defectTape,[time]).map(mag));
  const floor=defect?mag(ballBinary('/',exact(defect),exact(contraction))):0;
  if(!(floor<tube))throw new RangeError('参考曲线残差未通过收缩管内向验证');
  function range(from:DD,to:DD){
    charge();
    let x=scalar(from),y=scalar(to);
    if(direction*ddSub(x,y).hi>0)[x,y]=[y,x];
    if(direction*ddSub(x,t0).hi<0||direction*ddSub(end,y).hi<0)throw new RangeError('收缩验证时间越界');
    if(!ddSub(y,t0).hi)return first.map(v=>({...v,mid:{...v.mid}}));
    // For z>=0, exp(-z) <= 2^-floor(z). Verify the proposed integer
    // directly against the interval product. Clamp before underflow.
    const z=ballBinary('*',exact(direction*contraction),sub(exact(x),exact(t0)));
    let k=Math.max(0,Math.min(1020,Math.floor(z.mid.hi-Math.abs(z.mid.lo)-z.radius)));
    while(k){
      const diff=sub(z,exact(k));
      if(diff.mid.hi>up(Math.abs(diff.mid.lo)+diff.radius))break;
      --k;
    }
    const radius=Math.min(tube,up(initial*2**-k+floor));
    return path(hull(x,y)).map(v=>add(v,ball(0,radius,'dd')));
  }
  const at=(t:DD)=>range(t,t);
  const endpoint=at(end),state=endpoint.map(x=>mode==='dd'?{...x.mid}:dd(x.mid.hi));
  const absoluteError=endpoint.map((v,i)=>mag(sub(v,exact(state[i]))));
  const certificate=numericCertificate(mode,floor,Math.max(...absoluteError));
  return {method:'contractive-tube' as const,contraction,defect,tubeRadius:tube,
    certificate,state,absoluteError,start:{...t0},end:{...end},steps:count(),range,at};
}

/** Explicit continuation only. Each division must be removable on its
 * own, not merely cancelled by a later zero. Exact polynomial division in
 * all state coordinates and time proves the unique continuous extension
 * from the dense original domain. Unused guard registers stay binding. */
export function regularized(problem:OdeProblem,options:Options={}){
  const {program,n,first,t0,end,radii,charge}=prepare(problem,options);
  const live=new Set(program.results),division:number[]=[];
  for(let i=program.registers.length-1;i>=0;--i){
    const {op,a,b}=program.registers[i];
    if(op==='/'){
      if(!live.has(i))throw new RangeError('独立禁点不能用多项式延拓抹去');
      division.push(i);
    }
    if(live.has(i)&&op!=='constant'&&op!=='local'){
      live.add(a);if(op!=='neg')live.add(b);
    }
  }
  if(!division.length||division.length>64)throw new RangeError('多项式延拓需要 1 至 64 个商');
  charge();
  const {evaluate,ring,variables}=fractions(n+1);
  const results=[...division,...program.results];
  // A hole can coincide with the initial state. Before evaluating there,
  // fractions rejects identically zero divisors on the original tape.
  // Verify each intermediate quotient separately, even if later erased.
  const expanded=Object.assign(program,{results});
  const polynomials=evaluate(expanded,variables).map(({num,den})=>{
    charge();
    const {r,q}=ring.divide(num,[den]);
    if(r.size||ring.sub(num,ring.mul(den,q[0])).size)
      throw new RangeError('非零余式, 无法排除原式真实奇点');
    return q[0];
  });
  const tape=new FlowTape(),x=tape.locals(n+1);
  let size=0;
  const outputs=polynomials.slice(division.length).map(p=>{
    let sum=tape.zero;
    for(const {powers,value:[a,b]} of p.values()){
      size+=1+powers.reduce((s,k)=>s+k,0);
      if(size>2048)throw new RangeError('多项式延拓超出预算');
      const literal=b===1n?String(a):a+'/'+String(b);
      let term=tape.constant(decimalBall(literal,'dd').mid,literal);
      for(let i=0;i<powers.length;i++)for(let k=0;k<powers[i];k++)term=tape.mul(term,x[i]);
      sum=tape.add(sum,term);
    }
    return sum;
  });
  const field=tape.program(outputs,1,1,options.mode??'f64');
  intervalValues(field,[...first,exact(t0)]);
  const source={initial:first.map(v=>v.mid),t0,tMax:end,program:field};
  return {source,radii,extension:{kind:'continuous-polynomial' as const,divisions:division}};
}
