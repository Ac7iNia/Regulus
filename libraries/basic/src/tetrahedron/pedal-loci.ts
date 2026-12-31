import type {ConstructionDefinition,Equation,GeometryValue,HomogeneousInput,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {complexLiteral,compute,geometryRequest,guarded,implicitPreview,locus,surfaceResolution} from '@projective3d/library';
import {axes,equation,FormArithmetic,pair,type Form} from '../singular-polynomial.ts';
import {previewQuartic} from './tet-quartics.ts';

type Evaluate=ToolSpecification['evaluate'];
type Metric={gram:string[][];volume:string;areas:{squared:string}[]};
const other=(i:number)=>axes.filter(j=>j!==i);
const metrics=new WeakMap<GeometryValue,Metric>();
function metric(t:GeometryValue,kernel:KernelPort){
  let m=metrics.get(t);
  if(!m)metrics.set(t,m=compute(kernel,geometryRequest('TetraMetrics',[t])) as Metric);
  return m;
}

// The polynomials are sparse in the original barycentric frame.
function algebra(t:GeometryValue,kernel:KernelPort){
  const ops=new FormArithmetic(kernel),m=metric(t,kernel);
  const mul=(...a:string[])=>a.reduce((u,v)=>ops.mul(u,v));
  const add=(a:string,b:string)=>ops.add(a,b);
  const sub=(a:string,b:string)=>add(a,mul('-1',b));
  const d=mul('6',m.volume); // absolute determinant of the edge basis
  const p=m.areas.map(a=>mul('4',a.squared)); // d² |grad x_i|²
  // g(i,j) = (A_i-A_0).(A_j-A_0), dot(i,j,k) = (A_j-A_i).(A_k-A_i).
  const g=(i:number,j:number)=>i&&j?m.gram[i-1][j-1]:'0';
  const dot=(i:number,j:number,k:number)=>add(sub(g(j,k),g(i,k)),sub(g(i,i),g(i,j)));
  function form(degree:number){
    const terms:Form=new Map();
    function append(factors:number[],value:string){
      const powers=[0,0,0,0];
      for(const i of factors)powers[i]++;
      ops.accumulate(terms,powers,value);
    }
    return {append,finish:()=>equation(terms,degree,t.points)};
  }
  return {ops,mul,add,sub,d,p,dot,form};
}
type Build=(data:ReturnType<typeof algebra>,d:ConstructionDefinition,inputs:readonly GeometryValue[])=>Equation[];
const sampling=(d:ConstructionDefinition,kernel:KernelPort)=>[surfaceResolution(d,36),d.appearance?.bounds,kernel] as const;
// The drag sampler accepts rational coefficients only. For a single surface
// the existing preview adapter rounds radicals in a temporary copy.
export const resamplePedal:NonNullable<ToolSpecification['resample']>=(d,value,kernel)=>
  kernel.surfacePreview&&value.kind==='surface'?previewQuartic(d,value,kernel):implicitPreview(value,...sampling(d,kernel));

function evaluator(build:Build):Evaluate{
  return guarded((definition,inputs,kernel)=>{
    if(inputs.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))
      return {status:'unsupported',reason:'需要精确的几何输入'};
    try{
      const equations=build(algebra(inputs[0],kernel),definition,inputs);
      if(equations.some(e=>!e.terms.length))return {status:'invalid',reason:'轨迹方程恒为零'};
      if(equations.length===1)return resamplePedal(definition,{kind:'surface',points:[],equations},kernel);
      return locus('curve',equations,...sampling(definition,kernel));
    }catch(e){
      if(!(e instanceof Error))throw e;
      return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
    }
  });
}

// With h=1, F_i=P-x_i grad(x_i)/|grad(x_i)|². Expanding the oriented
// determinant of F_1-F_0,... in the dual basis contributes 1/d, with
// orientation measured relative to T. Thus V_ped=-d^5 sum(Y_i)/(6 prod p_i)
// where Y_i=p_i prod_{j!=i} x_j. Preserve the actual volume units of k.
export const pedalVolume=evaluator(({ops,mul,d,p,form},definition)=>{
  const a=definition.parameters.scalars;
  if(a?.length!==1)throw new RangeError('需要一个有向体积');
  const [source,imaginary]=pair(complexLiteral(a[0]));
  if(imaginary!=='0'&&ops.real(imaginary)!=='0')throw new RangeError('有向体积须为实数');
  const k=ops.real(source),f=form(3),d5=mul(d,d,d,d,d);
  for(const i of axes)f.append(other(i),mul(d5,p[i]));
  if(k!=='0'){
    const level=mul('6',k,...p);
    for(const i of axes)for(const j of axes)for(const l of axes)f.append([i,j,l],level);
  }
  return [f.finish()];
});

export const pedalOrthocentric=evaluator(({mul,sub,p,dot,form})=>{
  // M_ij=d² grad(x_i).grad(x_j). At vertex k the two oriented normals
  // are (A_j-A_k) x (A_l-A_k) and (A_l-A_k) x (A_i-A_k).
  function term(i:number,j:number){
    const [k,l]=other(i).filter(a=>a!==j);
    const m=sub(mul(dot(k,j,l),dot(k,i,l)),mul(dot(k,j,i),dot(k,l,l)));
    return mul(m,p[k],p[l]);
  }
  function opposite(a:number,b:number,c:number,d:number){
    const f=form(2);
    for(const i of [a,b])for(const j of [c,d])
      f.append([i,j],mul((i===a)===(j===c)?'1':'-1',term(i,j)));
    return f.finish();
  }
  return [opposite(0,1,2,3),opposite(0,2,1,3)];
});

export const reflectionSphere=evaluator(({ops,mul,add,sub,d,p,dot,form},_,[t,point])=>{
  const {normalized}=compute(ops.kernel,geometryRequest('FrameCoordinates',[t,point])) as {normalized:HomogeneousInput|null};
  if(!normalized||normalized.some(z=>pair(z)[1]!=='0'))throw new RangeError('共球定点须为有限实点');
  const q=normalized.map(z=>pair(z)[0]),f=form(5);
  // For h=1 the sphere center S has weights Y_i. For every reflection R_i,
  // (sum Y_j)(|R_i-S|² - |P-S|²) = 4d² prod x_j. Homogenizing gives
  // sum_i Y_i (h² |Q-A_i|² - |P-h A_i|²) - 4d² h prod x_j = 0.
  // No division by sum Y_i, so planar limits and edge points survive.
  for(const i of axes){
    let distance='0';
    for(const j of axes)for(const k of axes)
      distance=add(distance,mul(q[j],q[k],dot(i,j,k)));
    for(const j of axes)for(const k of axes)
      f.append([...other(i),j,k],mul(p[i],sub(distance,dot(i,j,k))));
    f.append([...axes,i],mul('-4',d,d));
  }
  return [f.finish()];
});

export const pedalSphereTangent=evaluator(({ops,mul,add,sub,d,p,dot},_,[t,sphere])=>{
  if(!sphere.center||sphere.radiusSquared===undefined)throw new RangeError('需要一个球');
  const [r2,imaginary]=pair(sphere.radiusSquared);
  const center:GeometryValue={kind:'point',coordinates:sphere.center,points:[sphere.center]};
  const {normalized}=compute(ops.kernel,geometryRequest('FrameCoordinates',[t,center])) as {normalized:HomogeneousInput|null};
  if(!normalized||normalized.some(z=>pair(z)[1]!=='0')||imaginary!=='0'||r2==='0')
    throw new RangeError('需要有限实球心与非零实半径平方');
  const q=normalized.map(z=>pair(z)[0]);
  const projection=axes.map(i=>axes.map(j=>mul(q[j],dot(0,i,j))).reduce(add));
  const offset=sub(axes.map(i=>mul(q[i],projection[i])).reduce(add),r2);

  // Y_i=p_i prod_{j!=i} x_j, C=sum Y_i, N=sum Y_i A_i, D=d² prod x_i.
  // At h=1 the four feet have center M=(P+N/C)/2 and squared radius
  // R²=|P-N/C|²/4+D/C. Build B=C(|M-Q|²-R²-r²) and Z=CP-hN
  // directly as quartics. This avoids introducing a spurious C² factor.
  const b:Form=new Map(),z=axes.map(():Form=>new Map()),chD:Form=new Map();
  const d2=mul(d,d);
  ops.accumulate(b,[1,1,1,1],mul('-1',d2));
  for(const i of axes)for(const j of axes){
    const powers=axes.map(k=>1+Number(k===i)-Number(k===j));
    const entry=sub(add(dot(0,i,j),offset),add(projection[i],projection[j]));
    ops.accumulate(b,powers,mul(p[j],entry));
    ops.accumulate(chD,powers.map(n=>n+1),mul(p[j],d2));
    if(i!==j){
      ops.accumulate(z[i],powers,p[j]);
      ops.accumulate(z[j],powers,mul('-1',p[j]));
    }
  }
  // Since sum Z_i=0, |Z|²=-sum_{i<j}|A_i-A_j|² Z_i Z_j.
  // B²-r²(|Z|²+4hCD) retains both tangencies and their algebraic limits.
  const result=ops.multiply(b,b);
  ops.combine(result,chD.values(),mul('-4',r2));
  for(const i of axes)for(const j of axes)if(i<j)
    ops.combine(result,ops.multiply(z[i],z[j]).values(),mul(r2,dot(i,j,j)));
  return [equation(result,8,t.points)];
});
