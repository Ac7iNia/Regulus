import type {ConstructionResult,Equation,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {complexSectionPoint,compute,intersectEquations,output,splitEquations,withRingBudget,worldEquation} from '@projective3d/library';
import {axes,basis,equation,exactSurface,FormArithmetic,localCoordinates,pair,polynomial,rational,type Complex,type Form} from './singular-polynomial.ts';
import {finishLocal,localType} from './singular-local.ts';
import {embeddedEvaluator} from './singular-quotient.ts';
import {binaryBlocks,shearedBlocks} from './singular-blocks.ts';
import {singularScheme,type SingularScheme} from './singular-scheme.ts';
import {fieldScheme} from './singular-scheme-field.ts';

type Classification=NonNullable<GeometryValue['singularity']>;
type IsolatedPoint=Classification&{coordinates:HomogeneousInput;multiplicity?:number};
type GradientSolution={local:HomogeneousInput[];positiveDimensional:boolean;incomplete?:boolean;
  divisor?:Equation;lengths?:Map<HomogeneousInput,number>;linearComponents?:HomogeneousInput[][]};
export interface Singularities {points:IsolatedPoint[];positiveDimensional:boolean;nonReduced?:boolean;incomplete?:boolean;
  linearComponents?:HomogeneousInput[][];scheme?:SingularScheme;schemeReason?:string}
const cache=new WeakMap<GeometryValue,{budget:number;result:Singularities}>();
const linearRow=(e:Equation)=>axes.map(i=>e.terms.find(t=>t.powers[i]===1)?.coefficient??'0');
const nonzero=([re,im]:Complex)=>re!=='0'||im!=='0';

function equations(v:GeometryValue,kernel:KernelPort):{source:Equation;plane?:Equation;other?:Equation}{
  if(v.kind!=='curve')return {source:exactSurface(v)};
  const forms=v.equations;
  if(!forms||forms.length!==2)throw new Error('曲线奇点需要两个齐次方程');
  const sameFrame=JSON.stringify(forms[0].frame)===JSON.stringify(forms[1].frame);
  let split=v.split;
  if(sameFrame){
    // Here only coprimality is needed. Check that the shared chart is a
    // projective isomorphism even if the singular locus turns out empty.
    // Test in the input variables before expanding sparse powers in world
    // coordinates. A failed local test still admits the world solver.
    if(forms[0].frame)compute(kernel,{protocolVersion:1,op:'construct',tool:'Frame',points:forms[0].frame});
    if(split?.status==='unknown'||!split&&forms[0].frame){
      const local=splitEquations({...forms[0],frame:undefined},{...forms[1],frame:undefined});
      if(local.status!=='unknown')split=local;
    }
  }
  split??=splitEquations(forms[0],forms[1]);
  if(split.status==='shared')throw new Error('两方程含公共曲面, 不构成完全交曲线');
  if(split.status==='unknown')throw new Error('未能排除公共曲面. '+split.reason);
  const index=forms.findIndex(e=>e.degree===1);
  if(index<0){
    const [source,other]=forms;
    if(sameFrame)return {source,other};
    return {source:worldEquation(source),other:worldEquation(other)};
  }
  const [plane,source]=[forms[index],forms[1-index]];
  if(sameFrame)return {source,plane};
  return {source:worldEquation(source),plane:worldEquation(plane)};
}

// The minors alone also vanish on the rank-drop locus off the curve.
// Keep both original equations, including repeated factors.
function spaceSystem(f:Equation,g:Equation,a:Form[],b:Form[],ops:FormArithmetic){
  const minors:Form[]=[];
  for(const i of axes)for(const j of axes)if(i<j){
    const minor=ops.combine(ops.multiply(a[i],b[j]),ops.multiply(a[j],b[i]).values(),'-1');
    if(minor.size)minors.push(minor);
  }
  const system=[{...f,frame:undefined},{...g,frame:undefined},...minors.map(m=>equation(m,f.degree+g.degree-2))];
  return {minors,system};
}

// Restrict before differentiating. The columns c_p e_i - c_i e_p are a
// basis of ker(c) for the carrier plane c.X=0. Its projective tangent
// cone is binary, so a node here has Hessian rank 2 rather than 3.
function tangentDirections(plane:Equation|undefined,ops:FormArithmetic){
  if(!plane)return basis;
  const c=linearRow(plane),pivot=c.findIndex(x=>x!=='0');
  if(pivot<0)throw new Error('曲线所在平面的法向量全零');
  return axes.filter(i=>i!==pivot).map(i=>axes.map(j=>j===i?c[pivot]:j===pivot?ops.mul('-1',c[i]):'0'));
}

function linearSystem(system:Equation[],kernel:KernelPort){
  const value=compute(kernel,{protocolVersion:1,op:'construct',tool:'MatrixKernel',
    matrices:[{dimension:0,entries:system.map(linearRow)}]}) as GeometryValue;
  const rows=value.matrix!.entries,n=rows[0].length;
  return {local:n===1?[[rows[0][0],rows[1][0],rows[2][0],rows[3][0]] as HomogeneousInput]:[],positiveDimensional:n>1};
}

// For a monomial ideal every admissible support spans an entire coordinate
// subspace. A permitted vertex is isolated iff no permitted edge contains it.
function monomialSupport(system:Equation[]){
  const forbidden=system.map(e=>e.terms[0].powers.reduce((mask,n,i)=>n?mask|(1<<i):mask,0));
  const allowed=(mask:number)=>forbidden.every(m=>(mask&m)!==m);
  const local:HomogeneousInput[]=[];
  const linearComponents:HomogeneousInput[][]=[];
  const vertex=(i:number):HomogeneousInput=>[basis[i][0],basis[i][1],basis[i][2],basis[i][3]];
  for(let mask=1;mask<16;mask++){
    if(!allowed(mask)||axes.some(i=>!(mask&(1<<i))&&allowed(mask|(1<<i))))continue;
    const span=axes.filter(i=>mask&(1<<i)).map(vertex);
    if(span.length===1){
      if(mask===8)local.unshift(span[0]);
      else local.push(span[0]);
    }else linearComponents.push(span);
  }
  return {local,positiveDimensional:!!linearComponents.length,linearComponents};
}

// In characteristic zero the derivative ideal of a diagonal form of
// degree d consists of pure powers X_i^(d-1). Its local algebra at the
// sole missing vertex has the box [0,d-2]^3 as a monomial basis.
function diagonalSurface({degree,terms,frame}:Equation,kernel:KernelPort):Singularities|undefined{
  if(!Number.isSafeInteger(degree)||degree<3||!terms.length||terms.length>4)return;
  let mask=0,sign=0;
  for(const {powers,coefficient} of terms){
    if(coefficient!=='1'&&!/^-?[1-9]\d*(?:\/[1-9]\d*)?$/.test(coefficient))return;
    let bit=0;
    for(let i=0;i<4;i++){
      if(powers[i]===0)continue;
      if(bit||powers[i]!==degree)return;
      bit=1<<i;
    }
    if(powers.length!==4||!bit||(mask&bit))return;
    mask|=bit;
    sign|=coefficient[0]==='-'?1:2;
  }
  if(terms.length!==3)return {points:[],positiveDimensional:terms.length<3};
  const axis=axes.find(i=>!(mask&(1<<i)))!;
  const unit=(i:number):Complex=>[i===axis?'1':'0','0'];
  const vertex:HomogeneousInput=[unit(0),unit(1),unit(2),unit(3)];
  const coordinates=frame?(compute(kernel,{protocolVersion:1,op:'construct',tool:'BaryPoint',
    points:frame,scalars:vertex}) as GeometryValue).coordinates!:vertex;
  const point:IsolatedPoint={coordinates,kind:'higher',rank:0,inertia:[0,0,4],multiplicity:degree};
  const length=(degree-1)**3;
  if(Number.isSafeInteger(length))point.milnor=point.tjurina=length;
  else point.localReason='Milnor 数和 Tjurina 数超出安全整数范围';
  if(degree%2===0&&sign!==3)point.subtype='isolated-real';
  return {points:[point],positiveDimensional:false};
}

const gradientBudget=(system:Equation[])=>system.reduce((sum,e)=>sum+e.terms.length*(e.degree+1)**2,0)<=48000;

// Work in the original chart. The four disjoint projective strata of
// intersectEquations include the local fourth coordinate zero. Convert
// back to world coordinates only after exact substitution has succeeded.
function solveGradient(system:Equation[],kernel:KernelPort){
  if(system.some(e=>e.degree===0))return {local:[],positiveDimensional:false};
  if(system.every(e=>e.terms.length===1))return monomialSupport(system);
  if(system.length<3)return {local:[],positiveDimensional:true};
  if(system.every(e=>e.degree===1))return linearSystem(system,kernel);
  if(!gradientBudget(system))throw new Error('奇点消元超出预算');
  const result=intersectEquations(system,{deep:true});
  if(result.status!=='valid')throw new Error(result.reason);
  const {charts,points,common,commonCurve,commonCurveGenerators,commonCurves}=result.value.system!;
  const component=charts.some(c=>c.status==='component');
  const unresolved=charts.find(c=>c.status==='unresolved');
  if(unresolved&&!component)throw new Error(unresolved.reason??'未能认证全部孤立奇点');
  const missing=charts.find(c=>c.status==='finite'&&(c.nonReal===undefined||c.nonRealReason));
  if(missing)throw new Error(missing.nonRealReason??'代数系数方程组的非实奇点尚未认证');
  const lengths=new Map<HomogeneousInput,number>();
  const local=points.map(p=>{
    if(!p.coordinates)throw new Error('奇点精确坐标超出预算');
    if(!p.ideal)lengths.set(p.coordinates,p.multiplicity);
    return p.coordinates;
  });
  const count=charts.reduce((n,c)=>n+(c.complexRoots?.length??c.complex?.factors.reduce((k,f)=>k+f.nonReal,0)??0),0);
  for(let i=1;i<=count;i++){
    const root=complexSectionPoint(result.value,i);
    if(!root)throw new Error('未能认证非实奇点');
    if(!root.multiplicityScope)lengths.set(root.coordinates,root.multiplicity);
    local.push(root.coordinates);
  }
  // An unsaturated positive-dimensional chart may hide isolated points.
  // Only the separated common components permit a complete count.
  return {local,lengths,divisor:common,
    positiveDimensional:!!(component||common||commonCurve||commonCurveGenerators||commonCurves?.length),incomplete:component};
}

// The w=0 stratum was solved with one extra equation, so its length
// cannot measure the full local algebra. Move a nonzero coordinate into
// the w slot and solve the SAME ideal, without that extra equation.
// Transfer lengths only after an exact bijection on the overlap. Each
// new affine chart is tried at most once, under the shared ring budget.
function chartLengths(system:Equation[],original:GradientSolution,kernel:KernelPort){
  const tried=new Set<number>(),lengths=new Map<HomogeneousInput,number>();
  return (p:HomogeneousInput)=>{
    if(!original.lengths||original.positiveDimensional||original.incomplete||nonzero(pair(p[3])))return;
    if(lengths.has(p))return lengths.get(p);
    const pivot=p.findIndex(z=>pair(z)[0]==='1'&&pair(z)[1]==='0');
    if(pivot<0||tried.has(pivot))return;
    tried.add(pivot);
    if(original.local.length**2>1024)throw new Error('局部换图配对超出预算');
    const swap=<T>(a:readonly T[]):[T,T,T,T]=>{
      const q:[T,T,T,T]=[a[0],a[1],a[2],a[3]];
      [q[pivot],q[3]]=[q[3],q[pivot]];
      return q;
    };
    const rotated=system.map(({degree,terms})=>({degree,terms:terms.map(t=>({...t,powers:swap(t.powers)}))}));
    const chart:GradientSolution=solveGradient(rotated,kernel);
    if(chart.positiveDimensional||chart.incomplete||!chart.lengths)return;
    if(chart.lengths.size>original.local.length)return;
    const matched=new Map<HomogeneousInput,number>();
    for(const [b,length] of chart.lengths){
      if(!Number.isSafeInteger(length)||length<=0)return;
      let match:HomogeneousInput|undefined;
      // A zero in a different algebraic embedding need not be spelled
      // '0'. Decide overlap by exact projective equivalence alone.
      for(const q of original.local){
        const result=kernel.evaluate({protocolVersion:1,op:'equivalent',a:swap(q),b});
        if(result.status!=='exact')return;
        if(result.value!==true)continue;
        if(match||matched.has(q))return;
        match=q;
      }
      if(!match)return;
      matched.set(match,length);
    }
    for(const [q,n] of matched)lengths.set(q,n);
    return lengths.get(p);
  };
}

// On a smooth local carrier A, B has zero differential along ker(dA).
// H = A_k B'' - B_k A'' restricted to that kernel is the intrinsic
// quadratic part up to scale. This also works for nonreal singular points.
function spaceClass(a:Form[],b:Form[],h:Form[][],k:Form[][],evaluate:(f:Form)=>Complex,ops:FormArithmetic):Classification{
  let u=a.map(evaluate),v=b.map(evaluate);
  if(!u.some(nonzero)){
    if(!v.some(nonzero))return {rank:0,kind:'higher',jacobianRank:0,subtype:'space'};
    [u,v]=[v,u];[h,k]=[k,h];
  }
  const pivot=u.findIndex(nonzero),indices=axes.filter(i=>i!==pivot);
  const mul=(x:Complex,y:Complex)=>ops.complexProduct(x,y);
  const sub=(x:Complex,y:Complex):Complex=>[ops.add(x[0],ops.mul('-1',y[0])),ops.add(x[1],ops.mul('-1',y[1]))];
  const row=h.map((r,i)=>r.map((t,j)=>sub(mul(u[pivot],evaluate(k[i][j])),mul(v[pivot],evaluate(t)))));
  const restricted=row.map(r=>indices.map(i=>sub(mul(u[pivot],r[i]),mul(u[i],r[pivot]))));
  const entries=indices.map(i=>restricted[i].map((x,j)=>sub(mul(u[pivot],x),mul(u[i],restricted[pivot][j]))));
  return {...classify(entries,ops.kernel),jacobianRank:1};
}

function classify(entries:Complex[][],kernel:KernelPort):Classification{
  const real=entries.every(row=>row.every(z=>z[1]==='0'));
  const value=compute(kernel,{protocolVersion:1,op:'construct',tool:real?'MatrixInertia':'MatrixRank',
    matrices:[{dimension:0,entries}]}) as GeometryValue;
  const inertia=real?value.matrix!.entries[0].map(z=>Number(pair(z)[0])) as [number,number,number]:undefined;
  const rank=inertia?inertia[0]+inertia[1]:Number(value.measure!.value[0]);
  // Euler's identity puts the (nonzero) point itself in this kernel.
  if(!Number.isSafeInteger(rank)||rank<0||rank>=entries.length)throw new Error('奇点 Hessian 秩核验失败');
  return {rank,kind:rank===entries.length-1?'node':rank?'degenerate':'higher',...(inertia&&{inertia})};
}

export function inspectSingularities(v:GeometryValue,kernel:KernelPort,branchBudget=4):Singularities{
  if(v.approximate||v.precision&&v.precision.tier!=='exact')throw new Error('奇点提取需要精确输入');
  if(!Number.isSafeInteger(branchBudget)||branchBudget<1||branchBudget>96)throw new RangeError('分支展开最高重数须为 1 到 96 的整数');
  const previous=cache.get(v);
  if(previous?.budget===branchBudget)return previous.result;
  const {source,plane,other}=equations(v,kernel);
  if(!plane&&!other&&!v.singularCandidates){
    const diagonal=diagonalSurface(source,kernel);
    if(diagonal){cache.set(v,{budget:branchBudget,result:diagonal});return diagonal;}
  }
  const ops=new FormArithmetic(kernel);
  let blocks:ReturnType<typeof binaryBlocks>;
  if(!other&&!v.singularCandidates){
    try{blocks=binaryBlocks(source,plane)??shearedBlocks(source,plane,new FormArithmetic(kernel));}
    catch{ /* A failed univariate lift still permits the general solver. */ }
  }
  const f=polynomial(source),carrier=plane?polynomial(plane):other&&polynomial(other);
  const directions=tangentDirections(plane,ops);
  const gradient=directions.map(dir=>ops.derivative(f,dir));
  const second=other&&directions.map(dir=>ops.derivative(carrier!,dir));
  const space=other&&spaceSystem(source,other,gradient,second!,ops);
  const system=space?.system??gradient.filter(g=>g.size).map(g=>equation(g,source.degree-1));
  if(plane)system.push({...plane,frame:undefined});
  if(!system.length||plane&&system.length===1)throw new Error('限制方程恒零, 无法定义孤立奇点');
  let scheme:SingularScheme|undefined;
  let coneDetail:ReturnType<typeof localType>|undefined;
  function gradientSolution():GradientSolution{
    if(blocks)return blocks;
    // For a cone the gradient equations in the other three variables
    // are homogeneous. Any additional solution gives a line through the
    // vertex in the affine critical locus, contradicting finite colength.
    // This proof works without a global compositum for the coefficients.
    if(!plane&&!other&&source.degree>=3&&source.terms.some(t=>!rational.test(t.coefficient))&&
      source.terms.every(t=>t.powers.length===4&&t.powers.every(d=>Number.isSafeInteger(d)&&d>=0)&&
        t.powers.reduce((a,b)=>a+b,0)===source.degree)){
      const axis=axes.find(i=>source.terms.every(t=>!t.powers[i]));
      if(axis!==undefined){
        const v=basis[axis],p:HomogeneousInput=[v[0],v[1],v[2],v[3]];
        const info=localType(source,undefined,p,{kind:'higher',rank:0});
        if(info.multiplicity===source.degree&&info.milnor===(source.degree-1)**3){
          coneDetail=info;
          return {local:[p],positiveDimensional:false};
        }
      }
    }
    try{return solveGradient(system,kernel);}
    catch(error){
      // The finite elimination may contain positive-dimensional
      // conjugate fibers. Accept a component only after selecting the
      // original embedding and proving its projective dimension.
      if(!gradientBudget(system))throw error;
      scheme=fieldScheme(system,source.frame);
      if(!scheme)throw error;
      return {local:[],positiveDimensional:true,incomplete:!!scheme.warning};
    }
  }
  // Only constructors with an exhaustive algebraic parametrization supply
  // candidates. They still have to vanish on the input AND all derivatives.
  const solved:GradientSolution=!other&&v.singularCandidates?
    {local:v.singularCandidates.map(p=>localCoordinates(kernel,p,source.frame)),positiveDimensional:false}:
    gradientSolution();
  const {local,positiveDimensional}=solved;
  const points:IsolatedPoint[]=[];
  if(local.length)withRingBudget(()=>{
    const hessian=gradient.map(g=>directions.map(dir=>ops.derivative(g,dir)));
    const otherHessian=second?.map(g=>directions.map(dir=>ops.derivative(g,dir)));
    const seen=new Set<string>();
    for(const p of local){
      const direct=ops.at(p),evaluate=source.degree>32?embeddedEvaluator(p,direct):direct;
      if(nonzero(evaluate(f))||carrier&&nonzero(evaluate(carrier))||(space?.minors??gradient).some(g=>nonzero(evaluate(g))))
        throw new Error('候选奇点未通过原方程与梯度的精确回代');
      const result=second?spaceClass(gradient,second,hessian,otherHessian!,evaluate,ops):
        classify(hessian.map(row=>row.map(evaluate)),kernel);
      const coordinates=source.frame?(compute(kernel,{protocolVersion:1,op:'construct',tool:'BaryPoint',
        points:source.frame,scalars:p}) as GeometryValue).coordinates!:localCoordinates(kernel,p);
      const key=JSON.stringify(coordinates);
      if(seen.has(key))throw new Error('奇点候选中存在重复的射影点');
      seen.add(key);
      const detail=coneDetail??blocks?.details?.get(p);
      const known=detail?{...result,...detail}:result;
      const data=detail&&!plane?known:localType(source,plane??other,p,known,solved.lengths?.get(p),branchBudget);
      points.push({coordinates,...data});
    }
    // Finish ordinary local analysis for all points before spending any
    // remaining budget on an optional change of affine chart.
    const recover=chartLengths(system,solved,kernel);
    for(const [i,out] of points.entries()){
      if(out.tjurina!==undefined||out.jacobianRank===0)continue;
      try{
        const length=recover(local[i]);
        if(length===undefined)continue;
        out.tjurina=length;
        finishLocal(local[i],out,!!(plane??other));
      }catch(error){
        if(out.localReason&&error instanceof Error)out.localReason+=', '+error.message;
      }
    }
  });
  // A complete intersection curve is unmixed. In characteristic zero,
  // rank loss along an entire component certifies nonreducedness there.
  const world=new Map<HomogeneousInput,HomogeneousInput>();
  const coordinate=(p:HomogeneousInput)=>{
    if(!source.frame)return p;
    if(!world.has(p))world.set(p,(compute(kernel,{protocolVersion:1,op:'construct',tool:'BaryPoint',
      points:source.frame,scalars:p}) as GeometryValue).coordinates!);
    return world.get(p)!;
  };
  const linearComponents=solved.linearComponents?.map(span=>span.map(coordinate));
  let schemeReason:string|undefined;
  if(positiveDimensional&&!linearComponents?.length&&!blocks&&!scheme){
    try{scheme=fieldScheme(system,source.frame)??singularScheme(system,solved.divisor,source.frame);}
    catch(error){schemeReason=error instanceof Error?error.message:'奇异分量分解未完成';}
  }
  const result={points,positiveDimensional,...(positiveDimensional&&v.kind==='curve'&&{nonReduced:true}),
    ...(linearComponents?.length&&{linearComponents}),
    ...(scheme&&{scheme}),...(schemeReason&&{schemeReason}),
    ...(solved.incomplete&&{incomplete:true})};
  cache.set(v,{budget:branchBudget,result});
  return result;
}

export function singularPoints(v:GeometryValue,kernel:KernelPort,index?:number,branchBudget?:number):ConstructionResult{
  const {points,positiveDimensional,nonReduced,incomplete,scheme}=inspectSingularities(v,kernel,branchBudget);
  const extra=scheme?.layers.some(layer=>layer.role==='embedded'||layer.role==='correction')?', 含嵌入分量':'';
  if(positiveDimensional&&!points.length)
    return {status:'unsupported',reason:(nonReduced?'曲线含非约化分量和正维奇异集, 未分离出孤立奇点':
      '含奇异线或其他正维奇异分量, 未分离出孤立奇点')+extra};
  const items=points.map(({coordinates,multiplicity,...singularity}):GeometryValue=>({
    kind:'point',coordinates,points:[coordinates],singularity,
    ...(multiplicity&&{multiplicity}),
  }));
  if(index!==undefined){
    if(incomplete&&index>items.length)return {status:'unsupported',reason:'尚未完全分离孤立奇点'};
    if(!Number.isSafeInteger(index)||index<1||index>items.length)return {status:'invalid',reason:'孤立奇点序号不存在'};
    return output(kernel,items[index-1]);
  }
  return {status:'valid',value:{kind:'list',points:[],list:{element:'point',items}},display:[],
    ...(positiveDimensional&&{displayReason:(nonReduced?'另含非约化分量, 仅列出已认证的孤立奇点':
      '另含正维奇异分量, 仅列出已认证的孤立奇点')+extra})};
}
