import type {GeometryValue,KernelPort,MetricValue,NumericMode} from '@projective3d/contracts';
import {coefficient,curvatureFromMetric,dd,ddAdd as add,ddDiv as div,ddMul as mul,ddSqrt as sqrt,ddSub as sub,
  displayEquation,displayVertices,equationOf,fraction,implicitResidual,JetProgram,numericParameter,numericPaths,plus,times,
  validatedInverse,worldEquation,type DD,type JetInstruction,type JetOrder,type MetricEvaluation} from '@projective3d/library';
import {chartProgram as carrierProgram,jetFrame} from '../dg-curve-jet.ts';
import {chartProgram} from './program.ts';
import {numericImplicit} from './numeric-implicit.ts';
import {rationalPosition} from './arguments.ts';

type Row=readonly DD[];
type Polynomial=readonly {powers:readonly number[];coefficient:string}[];
const zero=dd(0),one=dd(1);
const upper=[[0,0],[0,1],[1,1]];
const rational=/^[+-]?\d+(?:\/\d+)?$/;
const workspaces=new WeakMap<JetProgram,ReturnType<JetProgram['workspace']>>();
const polynomials=new WeakMap<GeometryValue,Map<string,JetProgram>>();

function evaluate(program:JetProgram,p:Row){
  let work=workspaces.get(program);
  if(!work)workspaces.set(program,work=program.workspace());
  const {hi,lo}=program.evaluate(work,p.map(x=>x.hi),undefined,p.map(x=>x.lo));
  return program.results.map((_,i)=>Array.from({length:program.width},(_,j)=>{
    const k=i*program.width+j;
    return dd(hi[k],lo[k]);
  }));
}

// Compile rational components without an intermediate binary64 coefficient.
// Implicit polynomials are already in the world affine chart, so w=1.
export function polynomialProgram(source:GeometryValue,terms:readonly Polynomial[],n:1|2|3,order:JetOrder,mode:NumericMode){
  let cache=polynomials.get(source);
  if(!cache)polynomials.set(source,cache=new Map());
  const key=n+'/'+order+'/'+mode,hit=cache.get(key);
  if(hit)return hit;
  const code:JetInstruction[]=[{op:'constant',value:zero}];
  const powers=Array.from({length:n},(_,axis)=>new Map([[1,code.push({op:'local',axis})-1]]));
  const outputs=terms.map(poly=>{
    let sum=0;
    for(const term of poly){
      const c=term.coefficient,[a,b='1']=c.split('/');
      const scalar=rational.test(c)?div(dd(a),dd(b)):evaluate(chartProgram([c],2,1,mode),[zero,zero])[0][0];
      let value=code.push({op:'constant',value:scalar,literal:rational.test(c)?c:undefined})-1;
      for(let i=0;i<n;i++){
        const k=term.powers[i];
        if(!k)continue;
        const row=powers[i];
        if(!row.has(k))row.set(k,code.push({op:'power',a:row.get(1)!,exponent:k})-1);
        value=code.push({op:'binary',operator:'*',a:value,b:row.get(k)!})-1;
      }
      sum=code.push({op:'binary',operator:'+',a:sum,b:value})-1;
    }
    return sum;
  });
  const program=new JetProgram(code,outputs,n,order,mode);
  cache.set(key,program);
  return program;
}

// Differentiate W*X=N by increasing total degree, using JetBasis's exact
// multi-index splittings. Both the tetrahedral frame and the denominator
// participate in *every* derivative, including uuv and uvv.
function affine(program:JetProgram,raw:DD[][],frame?:readonly (readonly number[])[]){
  if(raw.length===3)return raw;
  if(raw.length!==4)throw new RangeError('需要三分量或齐次四分量参数曲面');
  const {products,factorial}=program.basis;
  const weight=frame?raw[0].map((_,i)=>raw.reduce((s,r)=>add(s,r[i]),zero)):raw[3];
  if(!weight[0].hi)throw new RangeError('此处为基点或无穷远点');
  return raw.slice(0,3).map((r,k)=>{
    const row:DD[]=[];
    for(let i=0;i<r.length;i++){
      let value=frame?raw.reduce((s,q,j)=>add(s,mul(q[i],dd(frame[j][k]))),zero):r[i];
      const parts=products[i];
      for(let j=0;j<parts.length;j+=2){
        const a=parts[j],b=parts[j+1];
        if(!b)continue;
        const choose=factorial[i]/(factorial[a]*factorial[b]);
        value=sub(value,mul(dd(choose),mul(row[a],weight[b])));
      }
      row.push(div(value,weight[0]));
    }
    return row;
  });
}

function parameterJets(source:GeometryValue,path:NonNullable<ReturnType<typeof numericParameter>>,
  kernel:KernelPort,p:Row,order:1|3,mode:NumericMode){
  if(p.length!==2||p.some((x,i)=>x.hi<path.ranges[2*i]||x.hi>path.ranges[2*i+1]))
    throw new RangeError('请在曲面的参数区间内指定 u 和 v');
  if(!path.map(p[0].hi,p[1].hi).every(Number.isFinite))throw new RangeError('此处为基点, 无穷远点或参数式无定义');
  const terms=path.components??source.parameterMap?.polynomials;
  const program=terms?polynomialProgram(source,terms,2,order,mode):carrierProgram(source,2,order,mode);
  if(!program)throw new RangeError('该参数曲面没有可求导的定义');
  // numericParameter already composes rational frames exactly.
  const frame=!path.components&&source.parameterMap?.frame?
    displayVertices(source.parameterMap.frame,kernel):jetFrame(source);
  return affine(program,evaluate(program,p),frame);
}

function dot(x:Row,y:Row){return x.reduce((s,v,i)=>add(s,mul(v,y[i])),zero);}
function cross(x:Row,y:Row){
  return [0,1,2].map(i=>{
    const j=(i+1)%3,k=(i+2)%3;
    return sub(mul(x[j],y[k]),mul(x[k],y[j]));
  });
}

function induced(rows:DD[][],sample:boolean){
  // Graded partials: 1, u,v, uu,uv,vv, uuu,uuv,uvv,vvv.
  const d=rows[0].map((_,i)=>rows.map(r=>r[i]));
  return upper.map(([i,j])=>{
    const a=d[1+i],b=d[1+j],value=dot(a,b);
    if(sample)return [value];
    const first=[0,1].map(k=>add(dot(d[3+i+k],b),dot(a,d[3+j+k])));
    const second=upper.map(([k,l])=>add(
      add(dot(d[6+i+k+l],b),dot(a,d[6+j+k+l])),
      add(dot(d[3+i+k],d[3+j+l]),dot(d[3+i+l],d[3+j+k]))));
    return [value,...first,...second];
  });
}

// With a large translation the constant term of a small quadric can lose
// the entire radius, even in dd. For these ten coefficients form the local
// Taylor jet at the checked rational input before rounding. For a purely
// numerical input, use its two binary words without inferring incidence.
export function quadricExpansion(terms:Polynomial,p:Row){
  function binary(x:number){
    if(!x)return fraction(0n);
    const exponent=Math.max(-1074,Math.min(1023,Math.floor(Math.log2(Math.abs(x))))-52);
    const mantissa=BigInt(x/2**exponent);
    return fraction(mantissa<<BigInt(Math.max(exponent,0)),1n<<BigInt(Math.max(-exponent,0)));
  }
  const point=rationalPosition(p)??[...p.map(x=>plus(binary(x.hi),binary(x.lo))),fraction(1n)];
  const jet=Array.from({length:10},()=>fraction(0n));
  const slot=[[4,5,6],[5,7,8],[6,8,9]];
  for(const {powers,coefficient:c} of terms){
    const [i,j]=powers.flatMap((count,axis)=>Array<number>(count).fill(axis)),q=coefficient(c);
    jet[0]=plus(jet[0],times(q,times(point[i],point[j])));
    if(i<3)jet[i+1]=plus(jet[i+1],times(q,point[j]));
    if(j<3)jet[j+1]=plus(jet[j+1],times(q,point[i]));
    if(i<3&&j<3)jet[slot[i][j]]=plus(jet[slot[i][j]],i===j?plus(q,q):q);
  }
  return jet;
}
export function quadricJet(terms:Polynomial,p:Row){
  return quadricExpansion(terms,p).map(([a,b])=>div(dd(String(a)),dd(String(b))));
}

// Use exactly the same carrier selection at creation, curvature evaluation
// and ODE compilation. Sampled vertices and field callbacks contain no jet.
export function implicitDefinition(source:GeometryValue,kernel:KernelPort,mode:NumericMode){
  const program=numericImplicit(source,mode)??carrierProgram(source,3,2,mode);
  if(program)return {program};
  const equations=source.equations??numericPaths.get(source)?.equations;
  if(equations?.length!==1&&!source.coefficients&&!source.isogonalSurface&&!source.quartic)
    throw new RangeError('此曲面没有可求导的定义');
  const equation=equations?.length===1?equations[0]:equationOf(source,true);
  return {equation:worldEquation(displayEquation(equation,kernel))};
}

export function inducedChart(source:GeometryValue,kernel:KernelPort,mode:NumericMode){
  const path=numericParameter(source,kernel);
  if(!path){
    implicitDefinition(source,kernel,mode);
    return '局部切平面 (s, t)';
  }
  if(path.ranges.length!==4||!(path.components??source.parameterMap?.polynomials??carrierProgram(source,2,3,mode)))
    throw new RangeError('此参数曲面没有可求导的定义');
}

function implicitJet(source:GeometryValue,p:Row,kernel:KernelPort,mode:NumericMode){
  const {program,equation}=implicitDefinition(source,kernel,mode);
  if(program)return evaluate(program,p)[0];
  const {degree,terms}=equation!;
  if(degree===2&&terms.every(t=>rational.test(t.coefficient)))return quadricJet(terms,p);
  return evaluate(polynomialProgram(source,[terms],3,2,mode),p)[0];
}

function tangentChart(source:GeometryValue,p:Row,kernel:KernelPort,mode:NumericMode){
  if(p.length!==3)throw new RangeError('隐式曲面须指定世界直角坐标点');
  const jet=implicitJet(source,p,kernel,mode);
  const grad=jet.slice(1,4),length=sqrt(dot(grad,grad));
  const radius=Math.hypot(...p.map(x=>x.hi));
  const scale=Math.max(...jet.slice(4).map(x=>Math.abs(x.hi)));
  const numeric=!!(source.previewBall||source.previewQuadric);
  // A translated DD coordinate can round in its low word. Keep the entire
  // measured offset in the certificate even when it fits input roundoff.
  const rounding=mode==='dd'&&!numeric?Number.EPSILON*Math.hypot(...p.map(x=>x.lo)):0;
  const residual=implicitResidual(jet[0].hi,length.hi,scale,radius,numeric?'f64':mode,source.previewBall?.radius,rounding);
  // Differentiating the normalized gradient divides by its length. The
  // second fundamental form enters the curvature twice. Keep this separate
  // from cond(g), which is identically one in this orthonormal chart.
  const gain=numeric?Math.max(1,2*(Math.max(1,radius)*Math.max(1,scale)/length.hi)**2):1;
  if(numeric&&!(gain*(source.precision!.errorBound+32*Number.EPSILON)<=1e-9))
    throw new RangeError('此处曲面梯度不足以保证曲率精度');
  const normal=grad.map(x=>div(x,length));
  const a=cross(normal,Math.abs(normal[0].hi)<0.8?[one,zero,zero]:[zero,one,zero]);
  const norm=sqrt(dot(a,a)),e=a.map(x=>div(x,norm)),basis=[e,cross(normal,e)];
  const [xx,xy,xz,yy,yz,zz]=jet.slice(4);
  const hessian=[[xx,xy,xz],[xy,yy,yz],[xz,yz,zz]];
  // X(s,t) = p + se + tf + h(s,t)n. At the origin dh=0 and
  // h_ij=-Hess(F)(e_i,e_j)/|grad F|, so g=I, dg=0 there.
  const h=upper.map(([i,j])=>div(sub(zero,dot(basis[i],hessian.map(r=>dot(r,basis[j])))),length));
  const jets=upper.map(([i,j])=>[i===j?one:zero,zero,zero,
    ...upper.map(([k,l])=>add(mul(h[i+k],h[j+l]),mul(h[i+l],h[j+k])))]);
  return {jets,residual,gain,chartId:'局部切平面 (s, t)',position:p.map(x=>x.hi),tangents:basis.map(r=>r.map(x=>x.hi))};
}

function metricJets(metric:MetricValue,p:Row,kernel:KernelPort,sample:boolean){
  const {dimension:n,source,carrier,expressions,mode,bounds,chartId}=metric;
  if(!p.every(x=>Number.isFinite(x.hi)&&Number.isFinite(x.lo)))throw new RangeError('度量坐标超出有限范围');
  const path=carrier&&numericParameter(carrier,kernel);
  if(carrier&&n!==2)throw new RangeError('曲面载体需要二维度量');
  if(carrier&&path?.ranges.length!==4){
    if(source!=='induced')throw new RangeError('自定义度量需要参数曲面作为载体');
    return tangentChart(carrier,p,kernel,mode);
  }
  if(p.length!==n)throw new RangeError('坐标图维数不匹配');
  if(bounds&&(bounds.length!==2*n||p.some((x,i)=>!(bounds[2*i]<=x.hi&&x.hi<=bounds[2*i+1]))))
    throw new RangeError('点不在度量的坐标图定义域内');
  const rows=carrier&&path?parameterJets(carrier,path,kernel,p,source==='induced'&&!sample?3:1,mode):undefined;
  let jets:DD[][];
  if(source==='custom'){
    if(expressions?.length!==n*(n+1)/2)throw new RangeError('度量上三角分量数不匹配');
    jets=evaluate(chartProgram(expressions,n,sample?1:2,mode),p);
    if(rows){
      const [[a],[b],[c]]=induced(rows,true);
      validatedInverse([a,b,b,c],2,'riemannian');
    }
  }else{
    if(!rows)throw new RangeError('诱导度量缺少曲面载体');
    jets=induced(rows,sample);
  }
  const position=rows?rows.map(r=>r[0].hi):[p[0].hi,p[1].hi,p[2]?.hi??0];
  const tangents=rows?[1,2].map(i=>rows.map(r=>r[i].hi)):[[1,0,0],[0,1,0],[0,0,1]].slice(0,n);
  return {jets,residual:0,gain:1,chartId,position,tangents};
}

export function evaluateMetric(metric:MetricValue,p:Row,kernel:KernelPort):MetricEvaluation{
  const {jets,chartId,position,tangents,residual,gain}=metricJets(metric,p,kernel,false);
  const result=curvatureFromMetric({...metric,chartId},jets);
  return {...result,position,tangents,condition:Math.max(result.condition,gain),residual:Math.max(residual,result.residual)};
}

/** Tissot preview requires just the point and its first differential. */
export function evaluateMetricSample(metric:MetricValue,p:Row,kernel:KernelPort){
  const {jets,chartId,position,tangents}=metricJets(metric,p,kernel,true);
  const {dimension:n}=metric;
  const g=Array<DD>(n*n);
  let k=0;
  for(let i=0;i<n;i++)for(let j=i;j<n;j++)g[i*n+j]=g[j*n+i]=jets[k++][0];
  validatedInverse(g,n,'riemannian');
  return {dimension:n,chartId,g,position,tangents};
}
