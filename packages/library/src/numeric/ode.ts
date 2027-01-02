import type {NumericCertificate,NumericMode,OdeSolverMode} from '@projective3d/contracts';
import {dd,ddAdd,ddSub,type DD,ScalarPool,ScalarRangeError} from './dd.ts';
import {numericCertificate} from './certificate.ts';
import {JetBasis,JetWorkspace,evaluateDegree} from './jet-nd.ts';
import type {JetProgram} from './jet-program.ts';
import {TaylorFlow} from './taylor-series.ts';
import {solveAffine} from './validated-affine.ts';
import {regularized,solveContractive,solveStiff} from './validated-nonlinear.ts';
import {ChartAmbiguityError,initialRadii,prepareTaylor,type TaylorEnclosure,type ChartDecision} from './validated-taylor.ts';
import type {FlowChart} from '../riemannian/flow-types.ts';

type Method=Exclude<OdeSolverMode,'auto'>;
type Scalar=number|DD;
/** All arguments after pool are integer indices, except chart. State, output
 * and scratch are contiguous. Scratch has at least 32 free scalar slots.
 * For directional calls, state and time must remain unchanged. */
export type OdeField=(pool:ScalarPool,time:number,state:number,out:number,chart:number,scratch:number)=>void;
/** Only an explicitly declared domain edge is recoverable by step subdivision. */
export class OdeDomainError extends RangeError {}
export interface OdeProblem {
  readonly initial:readonly Scalar[];
  readonly t0?:Scalar;
  readonly tMax:Scalar;
  /** Analytic field with inputs (y0,...,yN-1,t). */
  readonly program?:JetProgram;
  /** Optional alternate tapes for different charts, indexed by chart number. */
  readonly chartPrograms?:readonly JetProgram[];
  readonly rhs?:OdeField;
  /** Row-major symmetric positive-definite form repeated for each state block. */
  readonly metric?:OdeField;
  /** For chart-based validation, the analytic metric and coordinate domain. */
  readonly validationChart?:{metric:JetProgram;bounds?:readonly number[]};
  /** Analytic maps and tangent block layout used by validated geometric flows. */
  readonly validationAtlas?:{charts:readonly FlowChart[];tail:number};
  readonly blockSize?:number;
  /** First-block displacements relative to the unrounded step origin.
   * False requests subdivision, never an extrapolation. */
  readonly acceptSpan?:(low:Float64Array,high:Float64Array,chart:number,p:ScalarPool,origin:number)=>boolean;
  /** Optional zero-based reference block per error block. Normalize by its
   * initial metric length, for problems having conserved tangent norms. */
  readonly referenceBlocks?:readonly number[];
  /** Optional conserved scalar, e.g. speed squared or transported product. */
  readonly invariant?:OdeField;
  /** Combined relative drift of several invariants at an accepted point. */
  readonly residual?:(pool:ScalarPool,time:number,state:number,chart:number,scratch:number,initial:boolean)=>number;
  /** Correct the accepted endpoint, returning relative drift before correction. */
  readonly project?:(pool:ScalarPool,time:number,state:number,chart:number,scratch:number)=>number;
  readonly chart?:number;
  /** Apply a coordinate change at an accepted endpoint and return chart id.
   * Called after that step's dense output is consumed. */
  readonly transition?:(pool:ScalarPool,time:number,state:number,chart:number,scratch:number,dwellSteps:number)=>
    number|{chart:number;error:number};
  /** Compare two final states in a common chart if their last switches differ. */
  readonly rechart?:(state:readonly DD[],from:number,to:number)=>readonly DD[];
}
export interface OdeOptions {
  /** True requires a proved enclosure. When a drawing only requests an
   * optional check, retain the original estimate at ambiguous chart seams. */
  readonly validate?:boolean|'when-unambiguous';
  /** Optional componentwise uncertainty. Implicit surfaces require
   * validate:true. Start at the unique orthogonal feet of this box, with
   * velocity and parallel vectors projected into their tangent spaces. */
  readonly initialRadii?:readonly number[];
  /** Retry a failed f64 error check in DD. A pure analytic auto solve
   * validates its source constants and trajectory unless validate:false.
   * Never replay user step callbacks. */
  readonly adaptivePrecision?:boolean;
  readonly mode?:NumericMode;
  readonly method?:OdeSolverMode;
  readonly order?:number;
  readonly rtol?:number;
  readonly atol?:number;
  readonly firstStep?:number;
  readonly maxStep?:number;
  readonly maxSteps?:number;
  readonly interactive?:boolean;
  readonly pixelTolerance?:number;
  /** Mutable, shared by all rays of one object. */
  readonly budget?:{remaining:number;deadlineMs?:number};
  readonly onStep?:(step:DenseStep)=>void;
  readonly path?:DensePath;
}
export interface OdeResult {
  /** Independent interval solution. The ordinary certificate remains an estimate. */
  readonly enclosure?:TaylorEnclosure;
  readonly state:DD[];
  readonly end:DD;
  readonly termination?:string;
  readonly chart:number;
  readonly steps:number;
  readonly rejected:number;
  readonly resets:number;
  readonly verificationSteps:number;
  /** Sampled coarse/fine discrepancies and accumulated rechart estimates. */
  readonly trajectoryError:number;
  readonly chartError:number;
  readonly method:Method;
  readonly certificate:NumericCertificate;
}
/** Borrowed only during onStep. Fraction is in [0,1], including reverse time. */
export interface DenseStep {
  readonly pool:ScalarPool;
  readonly time:number;
  readonly h:number;
  readonly state:number;
  readonly chart:number;
  atFraction(fraction:Scalar,destination:ScalarPool,offset:number):void;
}

function write(p:ScalarPool,i:number,x:Scalar) {
  if (typeof x==='number') p.set(i,x);
  else p.load(i,x);
}
function copy(p:ScalarPool,target:number,source:number,n:number) {
  for (let j=0;j<n;++j) p.copy(target+j,source+j);
}

// Rows are y0 followed by the extension coefficients. DOPRI and DOP853
// alternate s and (1-s), whereas Taylor uses the actual time increment.
function denseValue(p:ScalarPool,s:number,tmp:number,y:number,coefficients:number,n:number,order:number,
  taylor:boolean,destination:ScalarPool,out:number) {
  for (let j=0;j<n;++j) {
    p.set(tmp,0);
    for (let k=order-1;k>=0;--k) {
      p.add(tmp,tmp,coefficients+k*n+j);p.mul(tmp,tmp,taylor?s:s+(k%2));
    }
    p.add(tmp,y+j,tmp);
    destination.set(out+j,p.hi[tmp],p.lo[tmp]);
  }
}

/** Durable dense output. Store one flat coefficient buffer, never references
 * to the borrowed workspaces and never a polynomial spanning a transition. */
export class DensePath {
  private data?:ScalarPool;
  private stride=0;
  private capacity=0;
  private count=0;
  private n=0;
  private order=0;
  private taylor=false;

  reset() { this.count=0;this.data=undefined; }
  append(step:Integration) {
    const {pool:p,n,flow}=step;
    if (!this.data) {
      this.n=n;this.taylor=!!flow;
      this.order=flow?flow.order:3+step.tableau!.dense.length;
      this.stride=4+(this.order+1)*n;
      this.capacity=8;
      this.data=new ScalarPool(4+this.stride*this.capacity,p.extended?'dd':'f64');
    }
    const base=4+this.stride*this.count++;
    let a=this.data;
    if (this.count>this.capacity) {
      this.capacity*=2;
      a=new ScalarPool(4+this.stride*this.capacity,p.extended?'dd':'f64');
      a.hi.set(this.data.hi);a.lo.set(this.data.lo);this.data=a;
    }
    a.set(base,step.chart);
    a.set(base+1,p.hi[step.time],p.lo[step.time]);
    a.set(base+2,p.hi[step.h],p.lo[step.h]);
    a.set(base+3,p.hi[step.nextTime],p.lo[step.nextTime]);
    for (let j=0;j<n;++j) a.set(base+4+j,p.hi[step.state+j],p.lo[step.state+j]);
    const b=base+4+n;
    for (let k=0;k<this.order;++k) for (let j=0;j<n;++j) {
      const source=flow?flow.series:p,i=flow?(k+1)*(n+1)+j:step.dense+k*n+j;
      a.set(b+k*n+j,source.hi[i],source.lo[i]);
    }
  }

  read(t:DD,destination:ScalarPool,offset:number) {
    const {data:p,count,stride,n,order,taylor}=this;
    if (!p||offset<0||offset+n>destination.hi.length) throw new RangeError('稠密插值越界');
    p.load(0,t);
    const direction=Math.sign(p.hi[6]);
    let lo=0,hi=count;
    while (hi-lo>1) {
      const mid=(lo+hi)>>>1;
      p.sub(1,0,5+mid*stride);
      if (direction*p.hi[1]<0) hi=mid;
      else lo=mid;
    }
    const base=4+lo*stride;
    p.sub(1,0,base+1);p.sub(2,base+3,0);
    if (direction*p.hi[1]<0||direction*p.hi[2]<0) throw new RangeError('稠密插值越界');
    if (!taylor) {
      p.div(1,1,base+2);p.set(2,1);p.sub(2,2,1);
    }
    denseValue(p,1,3,base+4,base+4+n,n,order,taylor,destination,offset);
    return p.hi[base];
  }
}

interface Tableau {
  readonly rows:DD[][];
  readonly nodes:DD[];
  readonly embedded:DD[];
  readonly lower?:DD[];
  readonly dense:DD[][];
  readonly stages:number;
  readonly order:number;
}

function dopri5():Tableau {
  const rows=[[],[1/5],[3/40,9/40],[44/45,-56/15,32/9],
    [19372/6561,-25360/2187,64448/6561,-212/729],
    [9017/3168,-355/33,46732/5247,49/176,-5103/18656],
    [35/384,0,500/1113,125/192,-2187/6784,11/84]].map(row=>row.map(x=>dd(x)));
  const embedded=[71/57600,0,-71/16695,71/1920,-17253/339200,22/525,-1/40].map(x=>dd(x));
  const dense=[[-12715105075/11282082432,0,87487479700/32700410799,-10690763975/1880347072,
    701980252875/199316789632,-1453857185/822651844,69997945/29380423].map(x=>dd(x))];
  return {rows,nodes:[0,1/5,3/10,4/5,8/9,1,1].map(x=>dd(x)),embedded,dense,stages:6,order:5};
}

// Hairer, Norsett & Wanner, DOP853 8(5,3). Numeric tableau cross-checked
// against https://github.com/scipy/scipy/blob/main/scipy/integrate/_ivp/dop853_coefficients.py
// Preserve decimal digits until DD conversion, including extension stages.
function decimalRow(line:string) { return line.split(' ').map(x=>dd(x)); }
function dop853():Tableau {
  const rows=[[],
    decimalRow('5.26001519587677318785587544488e-2'),
    decimalRow('1.97250569845378994544595329183e-2 5.91751709536136983633785987549e-2'),
    decimalRow('2.95875854768068491816892993775e-2 0 8.87627564304205475450678981324e-2'),
    decimalRow('2.41365134159266685502369798665e-1 0 -8.84549479328286085344864962717e-1 9.24834003261792003115737966543e-1'),
    decimalRow('3.7037037037037037037037037037e-2 0 0 1.70828608729473871279604482173e-1 1.25467687566822425016691814123e-1'),
    decimalRow('3.7109375e-2 0 0 1.70252211019544039314978060272e-1 6.02165389804559606850219397283e-2 -1.7578125e-2'),
    decimalRow('3.70920001185047927108779319836e-2 0 0 1.70383925712239993810214054705e-1 1.07262030446373284651809199168e-1 -1.53194377486244017527936158236e-2 8.27378916381402288758473766002e-3'),
    decimalRow('6.24110958716075717114429577812e-1 0 0 -3.36089262944694129406857109825 -8.68219346841726006818189891453e-1 2.75920996994467083049415600797e1 2.01540675504778934086186788979e1 -4.34898841810699588477366255144e1'),
    decimalRow('4.77662536438264365890433908527e-1 0 0 -2.48811461997166764192642586468 -5.90290826836842996371446475743e-1 2.12300514481811942347288949897e1 1.52792336328824235832596922938e1 -3.32882109689848629194453265587e1 -2.03312017085086261358222928593e-2'),
    decimalRow('-9.3714243008598732571704021658e-1 0 0 5.18637242884406370830023853209 1.09143734899672957818500254654 -8.14978701074692612513997267357 -1.85200656599969598641566180701e1 2.27394870993505042818970056734e1 2.49360555267965238987089396762 -3.0467644718982195003823669022'),
    decimalRow('2.27331014751653820792359768449 0 0 -1.05344954667372501984066689879e1 -2.00087205822486249909675718444 -1.79589318631187989172765950534e1 2.79488845294199600508499808837e1 -2.85899827713502369474065508674 -8.87285693353062954433549289258 1.23605671757943030647266201528e1 6.43392746015763530355970484046e-1'),
    decimalRow('5.42937341165687622380535766363e-2 0 0 0 0 4.45031289275240888144113950566 1.89151789931450038304281599044 -5.8012039600105847814672114227 3.1116436695781989440891606237e-1 -1.52160949662516078556178806805e-1 2.01365400804030348374776537501e-1 4.47106157277725905176885569043e-2'),
    decimalRow('5.61675022830479523392909219681e-2 0 0 0 0 0 2.53500210216624811088794765333e-1 -2.46239037470802489917441475441e-1 -1.24191423263816360469010140626e-1 1.5329179827876569731206322685e-1 8.20105229563468988491666602057e-3 7.56789766054569976138603589584e-3 -8.298e-3'),
    decimalRow('3.18346481635021405060768473261e-2 0 0 0 0 2.83009096723667755288322961402e-2 5.35419883074385676223797384372e-2 -5.49237485713909884646569340306e-2 0 0 -1.08347328697249322858509316994e-4 3.82571090835658412954920192323e-4 -3.40465008687404560802977114492e-4 1.41312443674632500278074618366e-1'),
    decimalRow('-4.28896301583791923408573538692e-1 0 0 0 0 -4.69762141536116384314449447206 7.68342119606259904184240953878 4.06898981839711007970213554331 3.56727187455281109270669543021e-1 0 0 0 -1.39902416515901462129418009734e-3 2.9475147891527723389556272149 -9.15095847217987001081870187138'),
  ];
  const embedded=decimalRow('0.1312004499419488073250102996e-1 0 0 0 0 -0.1225156446376204440720569753e+1 -0.4957589496572501915214079952 0.1664377182454986536961530415e+1 -0.3503288487499736816886487290 0.3341791187130174790297318841 0.8192320648511571246570742613e-1 -0.2235530786388629525884427845e-1');
  const lower=rows[12].slice();
  lower[0]=ddSub(lower[0],dd('0.244094488188976377952755905512'));
  lower[8]=ddSub(lower[8],dd('0.733846688281611857341361741547'));
  lower[11]=ddSub(lower[11],dd('0.0220588235294117647058823529412'));
  const dense=[
    decimalRow('-0.84289382761090128651353491142e+1 0 0 0 0 0.56671495351937776962531783590 -0.30689499459498916912797304727e+1 0.23846676565120698287728149680e+1 0.21170345824450282767155149946e+1 -0.87139158377797299206789907490 0.22404374302607882758541771650e+1 0.63157877876946881815570249290 -0.88990336451333310820698117400e-1 0.18148505520854727256656404962e+2 -0.91946323924783554000451984436e+1 -0.44360363875948939664310572000e+1'),
    decimalRow('0.10427508642579134603413151009e+2 0 0 0 0 0.24228349177525818288430175319e+3 0.16520045171727028198505394887e+3 -0.37454675472269020279518312152e+3 -0.22113666853125306036270938578e+2 0.77334326684722638389603898808e+1 -0.30674084731089398182061213626e+2 -0.93321305264302278729567221706e+1 0.15697238121770843886131091075e+2 -0.31139403219565177677282850411e+2 -0.93529243588444783865713862664e+1 0.35816841486394083752465898540e+2'),
    decimalRow('0.19985053242002433820987653617e+2 0 0 0 0 -0.38703730874935176555105901742e+3 -0.18917813819516756882830838328e+3 0.52780815920542364900561016686e+3 -0.11573902539959630126141871134e+2 0.68812326946963000169666922661e+1 -0.10006050966910838403183860980e+1 0.77771377980534432092869265740 -0.27782057523535084065932004339e+1 -0.60196695231264120758267380846e+2 0.84320405506677161018159903784e+2 0.11992291136182789328035130030e+2'),
    decimalRow('-0.25693933462703749003312586129e+2 0 0 0 0 -0.15418974869023643374053993627e+3 -0.23152937917604549567536039109e+3 0.35763911791061412378285349910e+3 0.93405324183624310003907691704e+2 -0.37458323136451633156875139351e+2 0.10409964950896230045147246184e+3 0.29840293426660503123344363579e+2 -0.43533456590011143754432175058e+2 0.96324553959188282948394950600e+2 -0.39177261675615439165231486172e+2 -0.14972683625798562581422125276e+3'),
  ];
  const nodes=rows.map(row=>row.reduce(ddAdd,dd(0)));
  nodes[11]=nodes[12]=dd(1);
  return {rows,nodes,embedded,lower,dense,stages:12,order:8};
}
let dp:Tableau|undefined,dop:Tableau|undefined;

class Integration implements DenseStep {
  readonly problem:OdeProblem;
  readonly options:OdeOptions;
  readonly n:number;
  readonly method:Method;
  readonly rtol:number;
  readonly atol:number;
  readonly report:boolean;
  readonly schedule:ChartDecision[]=[];
  readonly tableau?:Tableau;
  flow?:TaylorFlow;
  private program?:JetProgram;
  private fieldWork?:JetWorkspace;
  private readonly tapes=new Map<JetProgram,{flow?:TaylorFlow;work:JetWorkspace}>();
  readonly pool:ScalarPool;
  readonly time=0;
  readonly h=1;
  readonly end=2;
  readonly nextTime=3;
  readonly stageTime=4;
  readonly invariant0=16;
  readonly state=20;
  readonly next:number;
  readonly stage:number;
  readonly rates:number;
  readonly dense:number;
  readonly error:number;
  readonly block:number;
  private readonly span?:[Float64Array,Float64Array];
  private lengths?:number[];
  private relativeAtol=0;
  readonly metric:number;
  readonly user:number;
  chart:number;
  steps=0;
  rejected=0;
  resets=0;
  drift=0;
  trajectoryError=0;
  chartError=0;
  private checkpoints:{time:DD;state:DD[];chart:number}[]=[];
  private stride=1;
  private checkpoint=0;
  stiff=0;
  termination?:string;
  private ready=false;
  private expanded=false;

  constructor(problem:OdeProblem,options:OdeOptions,method:Method,mode:NumericMode,
    rtol:number,atol:number,report:boolean) {
    const n=problem.initial.length;
    this.problem=problem;this.options=options;this.method=method;
    this.n=n;this.rtol=rtol;this.atol=atol;this.report=report;
    this.chart=problem.chart??0;
    this.block=problem.blockSize??n;
    if (!Number.isSafeInteger(this.block)||this.block<1||n%this.block)
      throw new RangeError('度量分块维数不匹配');
    if (problem.acceptSpan) this.span=[new Float64Array(this.block),new Float64Array(this.block)];
    const refs=problem.referenceBlocks;
    if (refs&&(!problem.metric||refs.length!==n/this.block||
      refs.some(j=>!Number.isSafeInteger(j)||j<0||j>=refs.length)))
      throw new RangeError('度量误差参考分块无效');
    this.next=this.state+n;this.stage=this.next+n;this.rates=this.stage+n;
    this.dense=this.rates+16*n;this.error=this.dense+7*n;
    this.metric=this.error+3*n;
    this.user=this.metric+(problem.metric?this.block*this.block:0);
    const p=this.pool=new ScalarPool(this.user+32+2*n,mode);
    write(p,this.time,problem.t0??0);write(p,this.end,problem.tMax);
    for (let i=0;i<n;++i) write(p,this.state+i,problem.initial[i]);
    if (method!=='taylor-ad') this.tableau=method==='dopri5'?(dp??=dopri5()):(dop??=dop853());
    this.selectProgram();
  }

  private selectProgram() {
    const program=this.problem.chartPrograms?.[this.chart]??this.problem.program;
    if (!program||program===this.program) return;
    let tape=this.tapes.get(program);
    if (!tape) {
      const mode=this.pool.extended?'dd':'f64';
      tape={flow:this.method==='taylor-ad'?new TaylorFlow(program,this.options.order??24):undefined,
        work:new JetWorkspace(program.registers,new JetBasis(0,1),this.n,mode)};
      this.tapes.set(program,tape);
    }
    this.program=program;this.flow=tape.flow;this.fieldWork=tape.work;
  }

  private call(field:OdeField,time:number,state:number,out:number,size:number) {
    const p=this.pool;
    p.hi.fill(NaN,out,out+size);p.lo.fill(0,out,out+size);
    field(p,time,state,out,this.chart,this.user);
    for (let j=0;j<size;++j) if (!Number.isFinite(p.hi[out+j])||!Number.isFinite(p.lo[out+j]))
      throw new RangeError('微分方程或度量未返回有限值');
  }

  // Revalidate at each field evaluation. Cholesky supplies both the weighted
  // norm and a conservative condition bound from ||L^-1||_F and ||g||_inf.
  private checkMetric(time:number,state:number) {
    const field=this.problem.metric;
    if (!field) return;
    const p=this.pool,m=this.metric,n=this.block;
    this.call(field,time,state,m,n*n);
    let scale=0;
    for (let i=0;i<n;++i) {
      let sum=0;
      for (let j=0;j<n;++j) {
        p.sub(5,m+i*n+j,m+j*n+i);
        if (p.hi[5]) throw new RangeError('局部度量不对称');
        sum+=Math.abs(p.hi[m+i*n+j]);
      }
      scale=Math.max(sum,scale);
    }
    for (let i=0;i<n;++i) for (let j=0;j<=i;++j) {
      const index=m+i*n+j;
      for (let k=0;k<j;++k) {
        p.mul(5,m+i*n+k,m+j*n+k);p.sub(index,index,5);
      }
      if (i===j) {
        if (!(p.hi[index]>0)) throw new RangeError('局部度量非正定');
        p.unary(index,'sqrt',index);
      } else p.div(index,index,m+j*n+j);
    }
    let inverse=0;
    for (let j=0;j<n;++j) for (let i=j;i<n;++i) {
      let x=i===j?1:0;
      for (let k=j;k<i;++k) x-=p.hi[m+i*n+k]*p.hi[this.user+k];
      x/=p.hi[m+i*n+i];p.hi[this.user+i]=x;inverse+=x*x;
    }
    if (!(inverse*scale*(p.extended?1e-28:1e-13)<1)) throw new RangeError('局部度量接近奇异');
  }
  private blockLength(offset:number) {
    const p=this.pool,b=this.block;
    let length=0;
    for (let i=0;i<b;++i) {
      p.set(5,0);
      for (let k=i;k<b;++k) {
        p.mul(6,this.metric+k*b+i,offset+k);p.add(5,5,6);
      }
      length=Math.hypot(length,p.hi[5]);
    }
    return length;
  }
  private norm(offset:number) {
    const p=this.pool,b=this.block;
    let max=0;
    if (!this.problem.metric) {
      for (let j=0;j<this.n;++j) max=Math.max(max,Math.abs(p.hi[offset+j]));
      return max;
    }
    for (let j=0;j<this.n;j+=b) {
      const length=this.blockLength(offset+j);
      max=Math.max(max,this.lengths?length/this.lengths[j/b]:length);
    }
    return max;
  }
  private invariant(initial=false) {
    if (this.problem.residual)
      this.observe(this.problem.residual(this.pool,this.time,this.state,this.chart,this.user,initial));
    if (!this.problem.invariant) return;
    const p=this.pool,i=this.invariant0;
    this.call(this.problem.invariant,this.time,this.state,initial?i:i+1,1);
    if (initial) return;
    p.sub(i+1,i+1,i);
    this.drift=Math.max(this.drift,Math.abs(p.hi[i+1])/(Math.abs(p.hi[i])||1));
  }
  private observe(drift:number) {
    if (!Number.isFinite(drift)||drift<0) throw new RangeError('积分残差无效');
    this.drift=Math.max(this.drift,drift);
  }
  private rhs(time:number,y:number,rate:number) {
    this.checkMetric(time,y);
    const {problem,program,pool:p,n,fieldWork:w}=this;
    if (w&&program) {
      copy(p,this.user,y,n);p.copy(this.user+n,time);
      evaluateDegree(w,program.results,0,p.hi,undefined,p.lo,undefined,this.user);
      for (let i=0;i<n;++i) p.set(rate+i,w.hi[i],w.lo[i]);
    } else this.call(problem.rhs!,time,y,rate,n);
  }

  /** h times a linear combination of previous stages. */
  private combine(weights:readonly DD[],target:number) {
    const {pool:p,rates,n}=this;
    for (let j=0;j<n;++j) {
      p.set(target+j,0);
      for (let k=0;k<weights.length;++k) {
        const w=weights[k];
        if (!w.hi) continue;
        p.scale(5,rates+k*n+j,w.hi,w.lo);p.add(target+j,target+j,5);
      }
      p.mul(target+j,target+j,this.h);
    }
  }
  private stageAt(k:number) {
    const table=this.tableau!,node=table.nodes[k],p=this.pool;
    const endpoint=k===table.stages,out=endpoint?this.next:this.stage;
    this.combine(table.rows[k],out);
    for (let j=0;j<this.n;++j) {
      if (endpoint) p.copy(this.dense+j,out+j);
      p.add(out+j,out+j,this.state+j);
    }
    p.scale(this.stageTime,this.h,node.hi,node.lo);p.add(this.stageTime,this.stageTime,this.time);
    this.rhs(endpoint?this.nextTime:this.stageTime,out,this.rates+k*this.n);
  }
  private tail(flow:TaylorFlow,k:number,out:number) {
    const {pool:p,n,h}=this;
    if (Math.abs(p.hi[h])**k>=2**-1022) {
      flow.term(p,k,h,out);
      return;
    }
    // Near an edge h^k may round to zero by itself, even when a large
    // coefficient makes a_k h^k representable. Scale the coefficient first.
    // Only this error estimate uses binary64, as does norm() below.
    for (let i=0;i<n;++i) {
      let value=flow.series.hi[k*(n+1)+i];
      for (let j=0;j<k;++j) value*=p.hi[h];
      p.set(out+i,value);
    }
  }
  private trial() {
    const {pool:p,flow,error,state,next,n}=this;
    if (flow) {
      if (!this.expanded) { flow.expand(p,this.time,state);this.expanded=true; }
      flow.evaluate(p,this.h,next);
      // A sparse analytic field can have both last coefficients zero before
      // its leading term (e.g. y'=t^30 at t=0). Check the endpoint defect
      // against a fresh field evaluation as well as the two retained terms.
      this.rhs(this.nextTime,next,this.rates);
      flow.rhs.evaluate(p,this.h,error+2*n);
      for (let j=0;j<n;++j) p.sub(error+2*n+j,error+2*n+j,this.rates+j);
      const defect=Math.abs(p.hi[this.h])*this.norm(error+2*n);
      this.tail(flow,flow.order,error);
      this.tail(flow,flow.order-1,error+n);
      return Math.max(defect,this.norm(error),this.norm(error+n));
    }
    const table=this.tableau!;
    if (!this.ready) { this.rhs(this.time,state,this.rates);this.ready=true; }
    for (let k=1;k<=table.stages;++k) this.stageAt(k);
    this.combine(table.embedded,error);
    const primary=this.norm(error);
    if (!table.lower||primary===0) return primary;
    this.combine(table.lower,error+n);
    return primary*(primary/Math.hypot(primary,0.1*this.norm(error+n)));
  }

  private stiffness() {
    if (this.flow) return;
    const {pool:p,n,rates,error,tableau}=this,k=rates+tableau!.stages*n;
    for (let i=0;i<n;++i) {
      p.sub(error+i,k+i,k-n+i);
      p.sub(error+n+i,this.next+i,this.stage+i);
    }
    const distance=this.norm(error+n);
    const indicator=distance?Math.abs(p.hi[this.h])*this.norm(error)/distance:0;
    this.stiff=indicator>(this.method==='dopri5'?3.1:6)?this.stiff+1:0;
    if (this.stiff>=12) throw new RangeError('检测到刚性, 显式积分无法稳定继续');
  }

  private extend() {
    if (this.flow) return;
    const {pool:p,tableau,rates,n,dense}=this,table=tableau!;
    for (let k=table.stages+1;k<table.rows.length;++k) this.stageAt(k);
    for (let j=0;j<n;++j) {
      p.mul(5,this.h,rates+j);p.sub(dense+n+j,5,dense+j);
      p.mul(5,this.h,rates+table.stages*n+j);p.sub(5,dense+j,5);
      p.sub(dense+2*n+j,5,dense+n+j);
    }
    for (let k=0;k<table.dense.length;++k) this.combine(table.dense[k],dense+(k+3)*n);
  }

  /** Interval Horner on the same polynomial as atFraction. Each RK
   * multiplier (s or 1-s) ranges over [0,1]. Taylor uses s*h. Padding
   * accounts for the DD low words and binary64 range arithmetic here.
   * This checks the interpolant, not the unknown exact solution. */
  private spansSafeRegion(predict=false) {
    const {pool:p,flow,n}=this,[low,high]=this.span!;
    const source=flow?flow.series:p,order=flow?flow.order:3+this.tableau!.dense.length;
    const factor=flow?p.hi[this.h]:1;
    for(let i=0;i<this.block;i++){
      if(predict){
        const dx=p.hi[this.rates+i]*p.hi[this.h];
        low[i]=Math.min(0,dx);high[i]=Math.max(0,dx);
        continue;
      }
      let a=0,b=0;
      for(let k=order-1;k>=0;k--){
        const j=flow?(k+1)*(n+1)+i:this.dense+k*n+i;
        const c=source.hi[j],pad=Math.abs(source.lo[j])+8*Number.EPSILON*
          Math.max(Math.abs(a),Math.abs(b),Math.abs(c))+Number.MIN_VALUE;
        const x=(a+c-pad)*factor,y=(b+c+pad)*factor;
        a=Math.min(0,x,y);b=Math.max(0,x,y);
      }
      p.sub(5,this.next+i,this.state+i);
      low[i]=Math.min(a,p.hi[5]-Math.abs(p.lo[5]));
      high[i]=Math.max(b,p.hi[5]+Math.abs(p.lo[5]));
    }
    return this.problem.acceptSpan!(low,high,this.chart,p,this.state);
  }
  atFraction(fraction:Scalar,destination:ScalarPool,offset:number) {
    const {pool:p,n,dense,flow}=this;
    write(p,7,fraction);p.set(8,1);p.sub(8,8,7);
    if (p.hi[7]<0||p.hi[8]<0||offset<0||offset+n>destination.hi.length)
      throw new RangeError('稠密插值越界');
    if (flow) {
      p.mul(9,7,this.h);flow.evaluate(p,9,this.stage);
    } else {
      const count=3+this.tableau!.dense.length;
      denseValue(p,7,9,this.state,dense,n,count,false,p,this.stage);
    }
    for (let j=0;j<n;++j) destination.set(offset+j,p.hi[this.stage+j],p.lo[this.stage+j]);
  }

  // Retain at most 64 verification samples even on a long trajectory. Compare
  // at equal times before leaving each refined polynomial, in the metric and
  // chart of that polynomial. This remains a sampled estimate, not a bound.
  private compareInterior(coarse:Integration,direction:number,extended:boolean){
    const p=this.pool;
    for(;this.checkpoint<coarse.checkpoints.length;this.checkpoint++){
      const {time,state,chart}=coarse.checkpoints[this.checkpoint];
      p.load(10,time);p.sub(11,this.nextTime,10);
      if(direction*p.hi[11]<0)break;
      if(chart!==this.chart&&!this.problem.rechart)continue;
      if(!extended){this.extend();extended=true;}
      p.sub(10,10,this.time);p.sub(11,this.nextTime,this.time);
      p.div(10,10,11);
      this.atFraction(p.read(10),p,this.stage);
      p.load(10,time);this.checkMetric(10,this.stage);
      const aligned=chart===this.chart?state:this.problem.rechart!(state,chart,this.chart);
      for(let j=0;j<this.n;j++){
        p.load(5,aligned[j]);p.sub(this.error+j,5,this.stage+j);
      }
      const scale=this.lengths?1:Math.max(this.norm(this.stage),1);
      this.trajectoryError=Math.max(this.trajectoryError,this.norm(this.error)/scale);
    }
  }
  run(coarse?:Integration) {
    const {pool:p,options,problem}=this;
    const maxSteps=options.maxSteps??100000,maxStep=options.maxStep??Infinity;
    p.sub(10,this.end,this.time);
    const interval=Math.abs(p.hi[10]),direction=Math.sign(p.hi[10]);
    const refine=this.report&&!options.interactive;
    const initialStep=Math.min(options.firstStep??Math.min(interval/4,this.flow?0.5:0.1),interval)/
      (refine?2:1);
    const power=this.flow?this.flow.order-1:this.tableau!.order;
    if (!Number.isSafeInteger(maxSteps)||maxSteps<1||!(maxStep>0)||!(initialStep>0||!interval))
      throw new RangeError('积分步长或预算无效');
    this.checkMetric(this.time,this.state);this.invariant(true);
    if (problem.referenceBlocks) {
      // Only measure the reference once. Recomputing it from a drifting
      // state could relax its own error budget. A zero vector stays zero.
      this.lengths=problem.referenceBlocks.map(j=>this.blockLength(this.state+j*this.block)||1);
      const largest=this.lengths.reduce((a,b)=>Math.max(a,b),1);
      if (!Number.isFinite(largest)) throw new RangeError('度量参考长度超出有限范围');
      // No block gets a physical absolute tolerance larger than atol.
      this.relativeAtol=this.atol/largest;
    }
    let step=Math.min(maxStep,initialStep),oldError=1,retries=0,dwell=0;
    const subdivide=()=>{
      ++this.rejected;
      step=Math.abs(p.hi[this.h])/2;
      if (++retries>48||step<=(p.extended?1e-29:4*Number.EPSILON)*Math.abs(p.hi[this.time]))
        throw new RangeError('步内度量可能退化或变化过快, 无法核验');
    };
    while (direction) {
      p.sub(10,this.end,this.time);
      if (!p.hi[10]) break;
      const budget=options.budget;
      if (this.steps+this.rejected>=maxSteps||(budget&&(!(budget.remaining>0)||
        (budget.deadlineMs!==undefined&&performance.now()>budget.deadlineMs))))
        throw new RangeError('积分步数超出预算, 请缩小积分范围或提高步长细分上限');
      if (budget) --budget.remaining;
      if (Math.abs(p.hi[10])<=step) {
        p.copy(this.h,10);p.copy(this.nextTime,this.end);
      } else {
        p.set(this.h,direction*step);p.add(this.nextTime,this.time,this.h);
      }
      p.sub(10,this.nextTime,this.time);
      if (p.hi[10]*direction<=0) throw new RangeError('步长下溢或积分刚性过强');
      let ratio:number;
      try {
        const error=this.trial();
        const tolerance=this.lengths?this.relativeAtol+this.rtol:
          this.atol+this.rtol*Math.max(this.norm(this.state),this.norm(this.next));
        ratio=error/tolerance;
        if (!Number.isFinite(ratio)||!Number.isFinite(tolerance)) throw new RangeError('局部误差发散');
        if (ratio<=1&&this.span) {
          this.extend();
          if (!this.spansSafeRegion()) {
            // A sharp peak or a singularity can be invisible both to the
            // embedded estimate and to two integrations with different h.
            subdivide();continue;
          }
        }
      } catch (error) {
        if (!(error instanceof OdeDomainError)) {
          // A trial RK stage can overflow before dense output exists.
          // Only retry when the initial slope independently indicates an
          // unresolved metric span. Never accept a prediction as a step.
          if(error instanceof RangeError&&this.span&&this.ready&&!this.spansSafeRegion(true)){
            subdivide();continue;
          }
          throw error;
        }
        // No accepted step may sample the field beyond a chart boundary.
        // Approach from inside until the remaining bracket reaches roundoff.
        ++this.rejected;
        step=0.5*Math.abs(p.hi[this.h]);
        if (step<=(p.extended?1e-29:4*Number.EPSILON)*Math.max(1,Math.abs(p.hi[this.time]))) {
          // The rejected trial invalidated the metric scratch. Restore the
          // last accepted norm before comparing coarse and refined endpoints.
          this.checkMetric(this.time,this.state);
          this.termination='outside-domain';break;
        }
        continue;
      }
      if (ratio>1) {
        if (++retries>24) throw new RangeError('积分刚性过强, 无法满足误差要求');
        ++this.rejected;
        step=Math.abs(p.hi[this.h])*Math.max(0.1,0.85*ratio**(-1/power));
        continue;
      }
      this.stiffness();
      ++this.steps;
      if (this.report&&(options.path||options.onStep)) {
        if(!this.span)this.extend();
        options.path?.append(this);options.onStep?.(this);
      }
      if(coarse)this.compareInterior(coarse,direction,!!(this.span||options.path||options.onStep));
      copy(p,this.state,this.next,this.n);p.copy(this.time,this.nextTime);
      if (problem.project) this.observe(problem.project(p,this.time,this.state,this.chart,this.user));
      const change=problem.transition?.(p,this.time,this.state,this.chart,this.user,++dwell)??this.chart;
      const chart=typeof change==='number'?change:change.chart;
      if(typeof change!=='number'){
        this.observe(change.error);this.chartError+=change.error;
      }
      if (!Number.isSafeInteger(chart)) throw new RangeError('换图返回无效图号');
      const switched=chart!==this.chart;
      if(this.report&&options.validate&&problem.transition){
        if(this.schedule.length>=4096)throw new RangeError('区间换图检查超出预算');
        this.schedule.push({time:p.read(this.time),from:this.chart,to:chart,dwell});
      }
      this.chart=chart;
      if (switched) { dwell=0;this.selectProgram(); }
      this.checkMetric(this.time,this.state);this.invariant();
      if(!this.report&&this.steps%this.stride===0){
        this.checkpoints.push({time:p.read(this.time),chart,state:Array.from({length:this.n},(_,j)=>p.read(this.state+j))});
        if(this.checkpoints.length===64){
          this.checkpoints=this.checkpoints.filter((_,i)=>i%2===1);this.stride*=2;
        }
      }
      this.expanded=false;
      if (switched) {
        // No dense polynomial spans the transition. Forget both the endpoint
        // derivative (FSAL) and the previous PI error before the next trial.
        this.ready=false;oldError=1;this.stiff=0;++this.resets;
        step=Math.min(maxStep,initialStep,Math.abs(p.hi[this.h]));
      } else {
        // A projection changes the point but leaves the local error scale intact.
        if (problem.project) this.ready=false;
        else if (this.tableau) copy(p,this.rates,this.rates+this.tableau.stages*this.n,this.n);
        const factor=0.92*Math.max(ratio,1e-16)**(-0.8/power)*oldError**(0.2/power);
        step=Math.min(maxStep,Math.abs(p.hi[this.h])*Math.max(0.2,Math.min(retries?1:5,factor)));
        oldError=Math.max(ratio,1e-12);
      }
      retries=0;
    }
  }

  difference(coarse:Integration) {
    const p=this.pool;
    let aligned:readonly DD[]|undefined;
    if (coarse.chart!==this.chart) {
      if (!this.problem.rechart) throw new RangeError('两次积分终点所在图不同, 无法认证全局误差');
      aligned=this.problem.rechart(Array.from({length:this.n},(_,j)=>coarse.pool.read(coarse.state+j)),
        coarse.chart,this.chart);
    }
    for (let j=0;j<this.n;++j) {
      if (aligned) p.load(5,aligned[j]);
      else p.set(5,coarse.pool.hi[coarse.state+j],coarse.pool.lo[coarse.state+j]);
      p.sub(this.error+j,5,this.state+j);
    }
    p.set(5,coarse.pool.hi[coarse.time],coarse.pool.lo[coarse.time]);p.sub(5,5,this.time);
    const timeError=Math.abs(p.hi[5])/Math.max(1,Math.abs(p.hi[this.time]));
    const scale=this.lengths?1:Math.max(this.norm(this.state),1);
    return Math.max(timeError,this.norm(this.error)/scale);
  }

  // Reduce independent absolute component bounds to the controller's
  // normalized endpoint scale. Applying abs(L^T) prevents unknown signs
  // from cancelling during the metric norm calculation.
  enclosureError(errors:readonly number[]){
    const b=this.block,p=this.pool;
    if(!this.problem.metric)return errors.reduce((m,e)=>Math.max(m,e),0)/Math.max(this.norm(this.state),1);
    let max=0;
    for(let j=0;j<this.n;j+=b){
      let length=0;
      for(let i=0;i<b;i++){
        let component=0;
        for(let k=i;k<b;k++)component+=Math.abs(p.hi[this.metric+k*b+i])*errors[j+k];
        length=Math.hypot(length,component);
      }
      max=Math.max(max,length/(this.lengths?.[j/b]??Math.max(1,this.norm(this.state))));
    }
    return max;
  }
}

export class OdeSolver {
  solveStiff(problem:OdeProblem,options?:Parameters<typeof solveStiff>[1]){
    return solveStiff(problem,options);
  }
  solveContractive(problem:OdeProblem,options?:Parameters<typeof solveContractive>[1]){
    return solveContractive(problem,options);
  }
  solveRegularized(problem:OdeProblem,options:Parameters<typeof regularized>[1]={}){
    const {source,radii,extension}=regularized(problem,options);
    const {mode,maxSteps,budget}=options;
    const result=this.solve(source,{mode,maxSteps,budget,initialRadii:radii,validate:true});
    return {...result,extension};
  }
  solveAffine(problem:OdeProblem,options?:Parameters<typeof solveAffine>[1]){
    return solveAffine(problem,options);
  }
  solve(problem:OdeProblem,options:OdeOptions={}):OdeResult {
    const n=problem.initial.length,program=problem.program;
    if (!n||(!program&&!problem.rhs)||(program&&problem.rhs)||
        (problem.chartPrograms&&(!program||problem.chartPrograms.some(p=>p.results.length!==n||p.inputs>n+1)))||
        (program&&(program.results.length!==n||program.inputs>n+1)))
      throw new RangeError('微分方程输入或输出维数不匹配');
    const mode=options.interactive?'f64':options.mode??'f64';
    const {initialRadii:raw,...settings}=options;
    const retry=!!(program&&options.adaptivePrecision&&!options.interactive&&!options.onStep&&!options.path&&
      !problem.metric&&!problem.transition&&!problem.project&&!problem.residual&&!problem.invariant&&
      !problem.acceptSpan&&!problem.rechart&&(!options.method||options.method==='auto'));
    const adaptive=retry&&!problem.chartPrograms&&!problem.validationAtlas&&!problem.validationChart;
    if(raw!==undefined&&!(settings.validate??adaptive))throw new RangeError('初值区间需要启用区间验证');
    options={...settings,validate:options.validate??adaptive,initialRadii:initialRadii(raw,n)};
    const validation=options.validate?prepareTaylor(problem,options,adaptive):undefined;
    const nominal=validation?.snapshot?{...problem,...validation.snapshot}:
      validation?.nominal?{...problem,initial:validation.nominal}:problem;
    // Both trials use the same validation snapshot and the same mutable
    // work budget. A true pole must still fail the DD or interval check.
    if(mode==='f64'&&retry&&!validation?.elevated){
      try{
        const result=this.integrate(nominal,options,mode,validation);
        if(result.certificate.certified)return result;
      }catch(error){
        if(!(error instanceof ScalarRangeError))throw error;
      }
    }
    return this.integrate(nominal,options,retry?'dd':mode,validation);
  }

  private integrate(nominal:OdeProblem,options:OdeOptions,mode:NumericMode,
    validation:ReturnType<typeof prepareTaylor>|undefined):OdeResult{
    const {program}=nominal,n=nominal.initial.length;
    const choice=options.interactive?'dopri5':options.method??'auto';
    const method=choice==='auto'?(mode==='f64'?'dopri5':program&&!nominal.project?'taylor-ad':'dop853'):choice;
    if ((method==='taylor-ad'&&(mode!=='dd'||!program))||(method==='dopri5'&&mode!=='f64'))
      throw new RangeError('积分算法与精度模式或微分方程不兼容');
    if (options.order!==undefined&&(!Number.isInteger(options.order)||options.order<20||options.order>26))
      throw new RangeError('Taylor-AD 需采用 20 至 26 阶');
    const standard=mode==='f64'?1e-10:method==='taylor-ad'?1e-27:1e-23;
    const rtol=options.interactive?Math.min(1e-5,Math.max(1e-6,options.pixelTolerance??1e-6)):
      options.rtol??standard;
    const atol=options.interactive?rtol*0.01:options.atol??rtol*0.01;
    if (!(rtol>0&&atol>0&&Number.isFinite(rtol+atol))) throw new RangeError('积分容差无效');
    options.path?.reset();
    const coarse=new Integration(nominal,options,method,mode,rtol,atol,!!options.interactive);
    coarse.run();
    const fine=options.interactive?coarse:new Integration(nominal,options,method,mode,rtol/32,atol/32,true);
    if (fine!==coarse) fine.run(coarse);
    const state=Array.from({length:n},(_,j)=>fine.pool.read(fine.state+j));
    if(options.validate&&fine.termination)throw new RangeError('区间验证要求完整积分范围');
    let enclosure:TaylorEnclosure|undefined;
    if(validation)try{enclosure=validation.enclose(state,fine.schedule);}
    catch(error){
      if(options.validate!=='when-unambiguous'||options.initialRadii||!(error instanceof ChartAmbiguityError))throw error;
    }
    const bound=options.interactive?rtol:Math.max(fine.difference(coarse),fine.trajectoryError,
      enclosure?fine.enclosureError(enclosure.absoluteError):0)+fine.chartError;
    const certificate=options.interactive?
      {tier:'preview-only' as const,mode,residual:fine.drift,errorBound:bound,certified:false}:
      {...numericCertificate(mode,fine.drift,bound,Math.min(1e-9,rtol*(mode==='f64'?10:100))),errorKind:'estimate' as const};
    return {state,method,certificate,...enclosure&&{enclosure},
      end:enclosure?{...enclosure.end}:fine.pool.read(fine.time),termination:fine.termination,
      chart:fine.chart,steps:fine.steps,rejected:fine.rejected,resets:fine.resets,
      trajectoryError:fine.trajectoryError,chartError:fine.chartError,
      verificationSteps:options.interactive?0:coarse.steps};
  }
}
