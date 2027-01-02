import {Ring,constant,independent,leading,oversizedCoefficient,univariate} from './ideal.ts';
import {plus,times,numeric,coefficient,PolynomialBudgetError,type Rational as Q,type Polynomial as P} from './polynomial.ts';
import {add,certificateParts,compare,difference,decompose,divRem,divide,encode,extensionProduct,isolatedCoordinates,midpoint,negate,one,trim,valueAt,zero,type Interval,type Poly} from './roots.ts';
import {mathLimits,type IdealSolution,type Equation,type GeometryValue,type ConstructionResult,type DisplayVector3,type HomogeneousInput} from '@projective3d/contracts';
import {hasFrameShape,rationalScalar} from './coordinate-frame.ts';
import {linearComponent,planarComponents,separateCurve,splitSystem,worldEquation,type CurvePair} from './common-surface.ts';
import {CoefficientField,equationOf,isAlgebraicEquation,selectedField} from './equations.ts';
import {selectedBlock} from './selected-blocks.ts';
import {selectedChart} from './selected-coupled.ts';
import {signAtRoot} from './research-finite.ts';
import {squareFree} from './research-interval.ts';
import {deepComplex,finiteBlocks,finiteCone,orderedGraph,sourceFibres,sparseAxis,sparseBlocks} from './finite-blocks.ts';
import {complexFibres} from './complex-fibres.ts';
import {graphPriority} from './primary-cone.ts';
import {withProductIsolation} from './complex-product.ts';
import {densePowerTrace,traceQuotient} from './trace-quotient.ts';
import {primaryDecomposition,primarySystem,type Decomposition} from './primary-ideal.ts';
import {checkGenerators} from './ag-basis.ts';
import {outside,residualIdeal,type ComponentIdeals} from './residual-ideal.ts';
import {gradedCurveIdeal,productGraphCurve,sparseGraphCurve,transportedCurve} from './common-curve-ideal.ts';
import {assignGradedInfinity,assignInfinityLengths,liftChartPoints} from './infinity-layers.ts';
import {coefficientModel} from './infinity-coefficients.ts';
import {standardBoxes} from './ag-invariants.ts';
import {rational} from './selected-field.ts';

export {algebraicQuotient} from './selected-quotient.ts';
// Standard monomials span the finite quotient algebra. Multiplication
// by a linear form has the point values as eigenvalues, repeated with
// the local algebra lengths. This also handles non-curvilinear fat points.
function quotientAlgebra(r:Ring,basis:P[],lm:number[][]){
  const monomials=[r.names.map(()=>0)],index=new Map([[monomials[0].join(),0]]);
  for(let i=0;i<monomials.length;i++)for(let j=0;j<r.names.length;j++){
    const m=monomials[i].slice();m[j]++;
    if(index.has(m.join())||lm.some(a=>a.every((k,i)=>k<=m[i])))continue;
    index.set(m.join(),monomials.length);monomials.push(m);
    if(monomials.length>18)return;
  }
  const n=monomials.length;
  function characteristic(p:P):Poly{
    const columns=monomials.map(m=>{
      const v=Array<Q>(n).fill(zero);
      for(const t of r.divide(r.mul(p,r.term(m)),basis).r.values())v[index.get(t.powers.join())!]=t.value;
      return v;
    });
    let b=columns.map((_,i)=>columns.map((_,j)=>i===j?one:zero));
    const coefficients:Poly=[one];
    for(let k=1;k<=n;k++){
      const product=b.map(row=>columns.map(col=>{
        let sum=zero;
        for(let j=0;j<n;j++)if(row[j][0]&&col[j][0])sum=plus(sum,times(row[j],col[j]));
        return sum;
      }));
      const c=divide(product.reduce<Q>((s,row,i)=>plus(s,row[i]),zero),[-BigInt(k),1n]);
      if(oversizedCoefficient(c))throw new Error('特征多项式系数过大');
      coefficients.unshift(c);
      b=product.map((row,i)=>row.map((q,j)=>i===j?plus(q,c):q));
    }
    return coefficients;
  }
  // Adjoin the square-free coordinate polynomials. The resulting ideal
  // is radical over Q and has the same geometric points.
  const radical=r.names.map((_,i)=>{
    const a=characteristic(r.variable(i));
    const sf=squareFree(a);
    return sf.reduce((p,q,k)=>r.sum(p,r.term(r.names.map((_,j)=>i===j?k:0),q)),new Map() as P);
  });
  return {radical,characteristic};
}
type SolveOptions={deep?:boolean;complex?:'tower'|'extended'};
function blockSolver(options:SolveOptions,liftSource?:()=>boolean){
  return (r:Ring,b:P[]):IdealSolution=>{
    const solved=(options.deep&&r.names.length>1?traceQuotient(r,b):undefined)??solveFinite(r,b,options,undefined,true);
    return options.complex?deepComplex(solved,{mode:options.complex,ring:r,liftSource},b):solved;
  };
}
export function solveIdeal(ring:Ring,system:P[],options:SolveOptions&{exclude?:ComponentIdeals;decompose?:boolean|'extended'}={}):IdealSolution&{decomposition?:Decomposition}{
  const original=system;
  try{
    checkGenerators(ring,system);
    if(options.exclude!==undefined&&!Array.isArray(options.exclude))throw new Error('排除理想生成元列表无效');
  }catch(error){
    if(!(error instanceof Error)||error.constructor!==Error)throw error;
    const reason=error.message;
    return {status:'unresolved',basis:[],roots:[],reason,...options.decompose&&{
      decomposition:{field:'Q',complete:false,components:[],reason}
    }};
  }
  if(options.exclude?.length){
    try{system=residualIdeal(ring,system,options.exclude).residual;}
    catch(error){return {status:'unresolved',basis:[],roots:[],reason:error instanceof Error?error.message:'剩余理想未认证'};}
  }
  const extended=options.decompose==='extended';
  const high=(p:P)=>{
    for(const t of p.values())if(t.powers.reduce((a,b)=>a+b,0)>64)return true;
    return false;
  };
  const sparse=system.some(high);
  if(extended||sparse&&!options.decompose){
    let basis:string[]=[],decomposition:Decomposition|undefined;
    const result=(v:IdealSolution)=>decomposition?{...v,decomposition}:v;
    const unresolved=(reason?:string)=>result({status:'unresolved',basis,roots:[],reason});
    try{
      const primary=extended?primarySystem(ring,system,{extended:true}):undefined;
      decomposition=primary?.decomposition;
      const graded=ring.fork(ring.names,'grevlex');
      const r=primary?.r??graded.sparseBasisRing(graphPriority(graded,system));
      const initial=primary?primary.initial:r.basis(system);
      if(!initial)return unresolved(decomposition?.reason);
      basis=initial.map(p=>r.print(p));
      if(initial.some(constant))return result({status:'empty',basis,roots:[]});
      const heads=initial.map(p=>r.leading(p).powers);
      if(r.names.some((_,j)=>!heads.some(p=>p[j]&&p.every((x,i)=>!x||i===j))))
        return result({status:'component',basis,roots:[]});
      const cone=finiteCone(r,initial,system);
      if(cone)return result(cone);
      const next={deep:options.deep,complex:options.complex};
      if(!initial.some(high))return result(solveIdeal(ring,sparse?initial:system,next));
      if(!options.deep)return unresolved('稀疏有限商超出求根预算');
      // A sparse input may have a tiny support and arbitrarily thick
      // nilpotents. Do not allocate a dense row before bounding its degree.
      const blocks=sparseBlocks(r,initial,(part,rows)=>solveIdeal(part,rows,next));
      if(blocks)return result(blocks);
      const finite=r.names.length===1?
        sparseAxis(r,initial,(part,rows)=>solveFinite(part,rows,next,undefined,true)):traceQuotient(r,initial,system);
      if(!finite)return unresolved('稀疏有限商超出求根预算');
      return result(deepComplex(finite,options.complex&&{mode:options.complex,ring:r},system));
    }catch(error){
      if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
      return unresolved(error.message);
    }
  }
  if(options.decompose){
    const solved=solveIdeal(ring,system,{...options,exclude:undefined,decompose:false});
    return {...solved,decomposition:primaryDecomposition(ring,system)};
  }
  const source=system;
  const fallback=options.deep&&options.complex==='extended'&&!options.exclude?.length&&ring.names.length>1&&source.length===ring.names.length?
    sourceFibres(ring,source,blockSolver(options)):undefined;
  const liftSource=fallback?.liftSource;
  const finish=(v:IdealSolution)=>options.deep&&options.complex==='extended'?
    withProductIsolation(ring,source,fallback?.restore(v)??v):v;
  if(ring.names.length>1){
    const graded=ring.fork(ring.names,'grevlex');
    const powers=options.deep&&densePowerTrace(graded,system);
    if(powers)return finish(deepComplex(powers,options.complex&&{mode:options.complex,ring:graded},original));
    const initial=graded.basis(system);
    const heads=initial.map(p=>graded.leading(p).powers);
    if(initial.some(constant))return {status:'empty',roots:[],basis:['1']};
    if(graded.names.some((_,j)=>!heads.some(p=>p[j]&&p.every((x,i)=>!x||i===j))))
      return {status:'component',roots:[],basis:initial.map(p=>graded.print(p))};
    // The graded basis already generates the same ideal. Only finite
    // quotients need the more expensive lexicographic elimination.
    const cone=finiteCone(graded,initial);
    if(cone)return cone;
    if(options.deep){
      if(options.complex&&system.some(p=>[...p.values()].some(t=>t.powers.some(k=>k>6)))){
        const solve=blockSolver(options);
        // A direct triangular result already tried the original fibres.
        // Keep the remaining fuel for isolation instead of trying them
        // a second time through the fallback for transformed systems.
        const fibres=options.complex==='extended'&&complexFibres(graded,system,solve);
        if(fibres)return withProductIsolation(ring,source,fibres);
        const graph=orderedGraph(graded,system,solve);
        if(graph)return finish(graph);
      }
      const trace=traceQuotient(graded,initial,system);
      if(trace)return finish(deepComplex(trace,options.complex&&{mode:options.complex,ring:graded,liftSource},original));
    }
    ring=ring.fork(ring.names,'lex');
    system=initial;
  }
  const result=solveFinite(ring,system,options,undefined,false,liftSource);
  return options.deep?finish(deepComplex(result,options.complex&&{mode:options.complex,ring,liftSource},original)):result;
}
function solveFinite(ring:Ring,system:P[],options:SolveOptions,original?:NonNullable<ReturnType<typeof quotientAlgebra>>,reduced=false,
    liftSource?:()=>boolean):IdealSolution{
  const basis=reduced?system:ring.basis(system),basisText=basis.map(p=>ring.print(p));
  const result:IdealSolution={status:'unresolved',basis:basisText,roots:[]};
  if(basis.some(constant))return {...result,status:'empty'};
  // Finiteness is equivalent to a pure power of each variable belonging
  // to the leading ideal. A positive dimensional ideal is not an empty set.
  const lm=basis.map(p=>leading(p).powers);
  if(ring.names.some((_,j)=>!lm.some(p=>p[j]&&p.every((x,i)=>!x||i===j))))return {...result,status:'component'};
  if(!original){
    const blocks=finiteBlocks(ring,basis,!!options.deep,blockSolver(options,liftSource));
    if(blocks)return blocks;
  }
  const n=ring.names.length;
  for(const trial of [0,1,2,-2,3]){
    let r=ring,b=basis;
    if(trial){
      if(n>=32)break;
      r=ring.fork([...ring.names,'_sep'+n]);
      const extend=(p:P):P=>new Map([...p.values()].map(t=>{
        const powers=[...t.powers,0];return [powers.join(),{...t,powers}];
      }));
      let equation=r.variable(n);
      for(let i=0;i<n;i++)equation=r.sub(equation,r.scale(r.variable(i),[BigInt(trial)**BigInt(i),1n]));
      b=r.basis([...basis.map(extend),equation]);
    }
    const last=r.names.length-1,poly=b.find(p=>independent(p,last));
    if(!poly)continue;
    const expressions=ring.names.map((_,i)=>r.divide(r.variable(i),b).r);
    if(expressions.some(p=>!independent(p,last)))continue;
    let row=univariate(poly,last),defining=poly;
    if(original){
      const linear=trial?ring.names.reduce((s,_,i)=>ring.sum(s,ring.scale(ring.variable(i),[BigInt(trial)**BigInt(i),1n])),ring.scalar(zero)):ring.variable(n-1);
      const full=original.characteristic(linear);
      if(divRem(full,row).r.length)throw new Error('重数校验失败');
      row=full;
      defining=row.reduce((p,q,k)=>r.sum(p,r.term(r.names.map((_,j)=>j===last?k:0),q)),new Map() as P);
    }
    if(!options.deep&&row.length>19)throw new Error('单变量表示超过 18 次');
    // The field is defined by a square-free layer, not by the local
    // lengths of the original scheme. Keep those lengths in decompose.
    const sf=options.deep?squareFree(row):undefined;
    if(sf&&sf.length>mathLimits.extendedIsolatedDegreeLimit+1)
      throw new Error('单变量支撑超过 '+mathLimits.extendedIsolatedDegreeLimit+' 次');
    const {roots,factors}=decompose(row);
    const coords=expressions.map(p=>univariate(p,last));
    const lift=isolatedCoordinates(factors,coords);
    const text=(p:P)=>r.print(p).replace(/[A-Za-z_]\w*/g,'α');
    const supportDegree=factors.reduce((s,f)=>s+f.coefficients.length-1,0);
    let radicalBasis=sf&&(original||sf.length===row.length)?basisText:undefined;
    if(!trial&&sf&&!radicalBasis){
      const guard:P=new Map();
      sf.forEach((q,k)=>ring.append(guard,ring.names.map((_,i)=>i===last?k:0),q));
      radicalBasis=ring.basis([...basis,guard]).map(p=>ring.print(p));
    }
    return {...result,status:'finite',degree:row.length-1,supportDegree,...(radicalBasis&&{radicalBasis}),
      polynomial:text(defining),coordinates:expressions.map(text),
      ...(factors.some(f=>f.nonReal)?{complex:{factors,map:coords.map(p=>p.map(encode))}}:{}),
      nonReal:factors.reduce((s,f)=>s+f.nonReal*f.multiplicity,0),
      roots:roots.map(({interval:[lo,hi],multiplicity})=>{
        const t=midpoint(lo,hi),rational=compare(lo,hi)===0n;
        const exact=rational?coords.map(p=>encode(valueAt(p,t))):lift(multiplicity,encode(lo),encode(hi));
        let approximation:number[]|null;
        try{approximation=coords.map(p=>numeric(encode(valueAt(p,t))));}catch{approximation=null;}
        return {interval:[encode(lo),encode(hi)],multiplicity,approximation,
          exact};
      })};
  }
  if(!original){
    // A finite ideal may have no shape in any of the inexpensive lex
    // projections above, including after passing to its radical.
    if(options.deep&&n>1){
      const separated=traceQuotient(ring,basis,system,true);
      if(separated)return separated;
    }
    const algebra=quotientAlgebra(ring,basis,lm);
    if(algebra){
      const reduced=solveFinite(ring,[...basis,...algebra.radical],options,algebra);
      return {...reduced,basis:basisText};
    }
  }
  return result;
}

export function equationsOf(v:GeometryValue){
  if(v.approximate||v.parameterMap)throw new Error('需要精确的隐式方程');
  if(v.kind==='circle'&&v.plane)return [equationOf({...v,kind:'plane',coordinates:v.plane},true),equationOf({...v,kind:'sphere'},true)];
  if(v.kind==='line'||v.kind==='segment'){
    if(v.extent==='segment'||v.extent==='ray'||v.kind==='segment')throw new Error('射影方程组需要完整直线');
    const [a,b]=v.points.map(p=>p.map(rationalScalar));
    if(!a||!b)throw new Error('需要直线上的两个代表点');
    const det=(i:number,j:number)=>difference(times(a[i],b[j]),times(a[j],b[i]));
    for(let i=0;i<4;i++)for(let j=i+1;j<4;j++)if(det(i,j)[0]){
      return [0,1,2,3].filter(k=>k!==i&&k!==j).map(k=>{
        const plane=[zero,zero,zero,zero];
        plane[i]=det(j,k);plane[j]=det(k,i);plane[k]=det(i,j);
        return equationOf({kind:'plane',points:[],coordinates:plane.map(encode) as unknown as HomogeneousInput});
      });
    }
    throw new Error('直线退化');
  }
  return (v.equations??[equationOf(v,true)]).map(worldEquation);
}
export function affinePolynomial(r:Ring,e:Equation,pivot=3){
  const p:P=new Map();
  for(const t of e.terms){
    const powers=t.powers.slice(0,3);
    if(pivot!==3){
      if(t.powers[3]||powers.slice(0,pivot).some(Boolean))continue;
      powers.splice(0,pivot+1);
    }
    while(powers.length<r.names.length)powers.push(0);
    r.append(p,powers,coefficient(t.coefficient));
  }
  return p;
}

// A reduced homogeneous basis may expose a carrier not visible in any
// supplied equation. This bounded search provides candidates only.
function homogeneousRelations(residual:readonly Equation[],deep:boolean){
  const ring=new Ring(['x','y','z','w']);
  // For higher-degree inputs, try coordinate carriers without expanding
  // a homogeneous lex basis. Each candidate still requires the gcd of
  // every original restriction before a component can be removed.
  if(residual.some(e=>e.degree>6||e.terms.length>48))
    return deep?ring.names.map((_,i)=>ring.variable(i)):[];
  const forms=residual.map(e=>{
    const p:P=new Map();
    for(const t of e.terms)ring.append(p,[...t.powers],coefficient(t.coefficient));
    return p;
  });
  return ring.basis(forms).filter(p=>p.size<=48&&leading(p).powers.reduce((a,b)=>a+b,0)<=6).slice(0,12);
}

// Disjoint strata W=1, W=0 and X=1, W=X=0 and Y=1, and the last
// coordinate point. Multiplicities at infinity refer to the slice only.
export function intersectSystem(inputs:readonly GeometryValue[]):ConstructionResult{
  return intersectEquations(inputs.flatMap(equationsOf));
}
export function intersectDeep(inputs:readonly GeometryValue[],complex:'tower'|'extended'='tower'):ConstructionResult{
  return intersectEquations(inputs.flatMap(equationsOf),{deep:true,complex});
}
export function intersectEquations(equations:readonly Equation[],options:SolveOptions={}):ConstructionResult{
  // Every stratum below is a world chart. A rational frame needs the
  // same pullback as an algebraic frame: its fourth weight is not W.
  if(equations.some(e=>e.frame!==undefined)){
    try{
      if(equations.some(e=>e.frame!==undefined&&!hasFrameShape(e.frame)))throw new Error('标架需要四个齐次顶点');
      equations=equations.map(worldEquation);
    }catch(error){
      return {status:'unsupported',reason:error instanceof Error?error.message:'未通过换基核验'};
    }
  }
  if(equations.some(isAlgebraicEquation)){
    try{
      const residual=equations.slice();
      const sources=residual.flatMap(e=>e.terms.map(t=>t.coefficient));
      const field=options.deep?selectedField(sources):new CoefficientField(sources);
      const {charts,points,sectionDisplay}=solveCharts(residual,undefined,undefined,[],field,options);
      return {status:'valid',value:{kind:'pointSet',points:[],system:{charts,points,residual}},sectionDisplay,
        display:sectionDisplay.filter((p):p is DisplayVector3=>!!p)};
    }catch(error){return {status:'unsupported',reason:error instanceof Error?error.message:String(error)};}
  }
  const product=options.deep?productGraphCurve(equations):undefined;
  const graph=options.deep&&(product??transportedCurve(equations)??sparseGraphCurve(equations));
  if(graph)try{
    const parts=product?.planes?linearComponent(equations,product.planes):undefined;
    const {charts,points,sectionDisplay}=solveCharts(graph.isolated??product?.residual??equations,
      undefined,undefined,graph.isolated?[]:[graph.generators],undefined,options);
    if(charts.every(c=>c.status==='finite'||c.status==='empty')){
      const system={...parts,charts,points,commonCurveGenerators:graph.generators};
      return {status:'valid',value:{kind:'pointSet',points:[],system},sectionDisplay,
        display:sectionDisplay.filter((p):p is DisplayVector3=>!!p)};
    }
  }catch{/* Preserve the general factor and saturation path. */}
  const initial=options.deep?solveCharts(equations,undefined,undefined,[],undefined,options):undefined;
  if(initial){
    // If every disjoint stratum is finite, no positive-dimensional
    // component exists. Avoid speculative common-factor searches.
    if(initial.charts.every(c=>c.status==='finite'||c.status==='empty')){
      const {charts,points,sectionDisplay}=initial;
      return {status:'valid',value:{kind:'pointSet',points:[],system:{charts,points,residual:equations.slice()}},sectionDisplay,
        display:sectionDisplay.filter((p):p is DisplayVector3=>!!p)};
    }
  }
  let split:ReturnType<typeof splitSystem>,factorWarning:string|undefined;
  try{split=splitSystem(equations);}
  catch(error){factorWarning=error instanceof Error?error.message:'公共曲面分解未完成';}
  const residual=split?.residual??equations;
  let separated:ReturnType<typeof separateCurve>;
  if(!factorWarning){
    try{separated=separateCurve(residual,split?.common);}
    catch(e){factorWarning=e instanceof Error?e.message:'公共曲线分解未完成';}
  }
  let solved=initial&&!split&&!separated?initial:solveCharts(residual,split?.common,separated?.guard,[],undefined,options);
  const remaining=()=>solved.charts.some(c=>c.status==='component'||c.status==='unresolved');
  let curves:CurvePair[]=separated?[separated.curve]:[];
  if(!factorWarning&&(separated||remaining())){
    // First exploit input factors, then look for hidden planes if the
    // saturated system still has positive dimension. Preserve the old
    // unindexed extraction even when its curve splits into several lines.
    for(const extra of [false,true]){
      if(extra&&!remaining())break;
      try{
        const consequences=extra?homogeneousRelations(residual,!!options.deep):[];
        if(extra&&!consequences.length)break;
        const found=planarComponents(residual,split?.common,separated?.curve,consequences);
        if(!found.length)continue;
        if(remaining()&&JSON.stringify(found)!==JSON.stringify(curves)){
          solved=solveCharts(residual,split?.common,undefined,found,undefined,options);
        }
        curves=found;
      }catch(e){factorWarning=e instanceof Error?e.message:'公共曲线分解未完成';break;}
    }
  }
  let commonCurveGenerators:Equation[]|undefined;
  // A sparse intermediate may exceed the ordinary chart degree before
  // the solver can even report positive dimension. The homogeneous
  // extraction independently proves dimension and containment.
  const small=!curves.length&&residual.every(e=>e.degree<=6&&e.terms.length<=48);
  if(options.deep?remaining():small&&solved.charts.some(c=>c.status==='component')){
    try{
      const generators=gradedCurveIdeal(residual,split?.common,curves);
      if(generators){
        solved=solveCharts(residual,split?.common,undefined,[...curves,generators],undefined,options);
        // Twisted cubics require three independent quadrics. Never expose
        // just two of them as a complete intersection with an extra line.
        if(generators.length===2)curves.push([generators[0],generators[1]]);
        else commonCurveGenerators=generators;
      }
    }catch(e){factorWarning=e instanceof Error?e.message:'非平面公共曲线分离未完成';}
  }
  const {charts,points,sectionDisplay}=solved;
  const system={...split,commonCurve:separated?.curve??curves[0],commonCurves:curves.length?curves:undefined,
    commonCurveGenerators,factorWarning,charts,points};
  return {status:'valid',value:{kind:'pointSet',points:[],system},sectionDisplay,
    display:sectionDisplay.filter((p):p is DisplayVector3=>!!p)};
}

// Keep the coefficient generator in the zero-dimensional ideal, so every
// solution, including non-simple points, has a joint primitive embedding.
// Check its interval and reduce the ORIGINAL equations at that embedding.
// The eliminant and complex roots of the auxiliary ideal include conjugate
// branches. Neither may be returned as properties of the selected system.
function solveAlgebraicChart(names:string[],equations:readonly Equation[],pivot:number,field:CoefficientField):IdealSolution{
  const ring=new Ring([...names,'_coefficient']);
  const system=equations.map(e=>{
    const p:P=new Map();
    for(const t of e.terms){
      const powers=t.powers.slice(0,3);
      if(pivot!==3){
        if(t.powers[3]||powers.slice(0,pivot).some(Boolean))continue;
        powers.splice(0,pivot+1);
      }
      while(powers.length<names.length)powers.push(0);
      field.read(t.coefficient).forEach((q,k)=>ring.append(p,[...powers,k],q));
    }
    return p;
  });
  const modulus:P=new Map();
  field.f.forEach((q,i)=>ring.append(modulus,[...names.map(()=>0),i],q));
  system.push(modulus);
  if(pivot===2)system.push(ring.variable(0));
  const {status,basis,roots,nonReal}=solveIdeal(ring,system);
  if(status!=='finite')return status==='empty'?{status,basis,roots:[]}:
    {status:'unresolved',basis,roots:[],reason:'代数系数理想可能含未分离的公共分量'};
  const accepted:IdealSolution['roots']=[];
  for(const root of roots){
    if(!root.exact)throw new Error('代数坐标超出编码预算');
    const interval:Interval=[coefficient(root.interval[0]),coefficient(root.interval[1])];
    let f:Poly|undefined;
    const coordinates=root.exact.map(s=>{
      if(!s.startsWith('alg('))return trim([coefficient(s)]);
      const [poly,lo,hi,p]=certificateParts(s);
      if(f&&poly!==f.map(encode).join(',')||lo!==root.interval[0]||hi!==root.interval[1])
        throw new Error('消元结果不在同一隔离实根上');
      f=poly.split(',').map(coefficient);
      return trim(p.split(',').map(coefficient));
    });
    const sign=(p:Poly)=>f?signAtRoot(f,interval,p):p[0]?.[0]??0n;
    const alpha=coordinates.at(-1)!;
    const [l,h]=field.interval;
    if(sign(add(alpha,[negate(l)]))<0n||sign(add(alpha,[negate(h)]))>0n)continue;
    for(const p of system){
      let sum:Poly=[];
      for(const {value,powers} of p.values()){
        let term:Poly=[value];
        for(const [i,k] of powers.entries())for(let j=0;j<k;j++){
          term=extensionProduct(term,coordinates[i]);
          if(f)term=divRem(term,f).r;
        }
        sum=add(sum,term);
      }
      if(sign(sum))throw new Error('原代数方程回代核验失败');
    }
    accepted.push({...root,exact:root.exact.slice(0,-1),approximation:root.approximation?.slice(0,-1)??null});
  }
  // The selected embedding is a subset of the auxiliary solutions. Zero
  // nonreal points transfers to every subset, a positive count does not.
  return {status,basis,roots:accepted,...(nonReal===0?{nonReal:0}:{nonRealReason:'代数系数方程组的非实根尚未分离'})};
}

function chartComponents(surface:Equation|undefined,guard:Equation|undefined,
    curves:readonly (readonly Equation[])[],patch:(e:Equation)=>P){
  const groups=curves.map(generators=>generators.map(patch));
  if(guard)groups.unshift([patch(guard)]);
  if(surface)groups.unshift([patch(surface)]);
  return groups;
}

const infinityAxes=(pivot:number)=>[...'xyzw'].filter((_,i)=>i!==pivot);
// A disjoint infinity stratum has set earlier coordinates equal to zero.
// That quotient need not retain nilpotents transverse to the stratum. In
// the full pivot=1 chart, subtract the length on its open complement.
// Saturation deletes whole local factors, preserving their original lengths.
function infinityLength(solution:IdealSolution,pivot:number,residual:readonly Equation[],surface:Equation|undefined,
    guard:Equation|undefined,curves:readonly (readonly Equation[])[],field?:ReturnType<typeof selectedField>,mode?:SolveOptions['complex'],work?:Ring){
  if(!solution.degree||!solution.supportDegree)return;
  const model=field&&coefficientModel(field);
  const names=infinityAxes(pivot),r=work??new Ring([...names,...model?.names??[]],'grevlex');
  function patch(e:Equation){
    const p:P=new Map();
    for(const t of e.terms){
      const powers=t.powers.filter((_,i)=>i!==pivot);
      if(model)model.append(r,p,powers,t.coefficient);
      else r.append(p,powers,coefficient(t.coefficient));
    }
    return p;
  }
  const system=residual.map(patch),exclude=chartComponents(surface,guard,curves,patch);
  if(!pivot&&!model&&!exclude.length&&assignGradedInfinity(r,system,solution))return;
  if(model)system.push(...model.equations(r));
  const basis=exclude.length?residualIdeal(r,system,exclude).residual:r.sparseBasisRing().basis(system);
  function length(forms:P[]){
    const {rank,degree}=standardBoxes(r,forms);
    if(rank>0||degree>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('局部长度未能认证');
    return Number(degree);
  }
  const total=length(basis);
  const on=(guards:P[])=>total-length(r.basis(outside(r,basis,...guards)));
  const previous=[r.variable(2),...names.slice(0,pivot).map((_,i)=>r.variable(i))];
  const nilpotent=previous.every(x=>{
    const axis=leading(x).powers.indexOf(1);
    return basis.some(p=>p.size===1&&leading(p).powers.every((k,i)=>!k||i===axis));
  });
  const away=nilpotent?[r.scalar()]:r.basis(outside(r,basis,...previous)),value=total-length(away);
  if(value<solution.degree)return;
  if(model){
    assignInfinityLengths(r,basis,away,previous,pivot,solution,value,model.selected,mode);
    return;
  }
  solution.projectiveLength=value;
  liftChartPoints(solution);
  const points=[...solution.roots,...solution.complexRoots??[]];
  if(value===solution.degree)for(const p of points)p.localMultiplicity=p.multiplicity;
  else if(solution.supportDegree===1&&points.length===1)points[0].localMultiplicity=value;
  else if(solution.supportDegree===2&&!solution.roots.length&&value%2===0)
    for(const p of points)p.localMultiplicity=value/2;
  else if(solution.roots.length<=16)for(const p of solution.roots){
    if(!p.exact?.every(x=>rational.test(x)))continue;
    const coordinates=p.exact.slice(0,2-pivot).map((x,i)=>r.sub(r.variable(i+pivot),r.scalar(coefficient(x))));
    const local=on([...previous,...coordinates]);
    if(local>=p.multiplicity&&local<=value)p.localMultiplicity=local;
  }
  if(points.some(p=>p.localMultiplicity===undefined)||solution.nonRealReason&&solution.nonReal)
    assignInfinityLengths(r,basis,away,previous,pivot,solution,value,undefined,mode);
}

function solveCharts(residual:readonly Equation[],surface:Equation|undefined,guard:Equation|undefined,curves:readonly (readonly Equation[])[],field?:ReturnType<typeof selectedField>,options:SolveOptions={}){
  const charts:IdealSolution[]=[],points:({coordinates?:HomogeneousInput;ideal:boolean;multiplicity:number})[]=[];
  const sectionDisplay:(DisplayVector3|null)[]=[];
  for(const pivot of [3,0,1,2]){
    const ring=new Ring(pivot===3?['x','y','z']:pivot===2?['dummy']:['x','y','z'].slice(pivot+1));
    let solution:IdealSolution;
    try{
      if(field){
        const block=options.deep?selectedBlock(ring,residual,pivot,field,solveIdeal,options.complex):undefined;
        const legacy=()=>solveAlgebraicChart(ring.names,residual,pivot,field instanceof CoefficientField?
          field:new CoefficientField(residual.flatMap(e=>e.terms.map(t=>t.coefficient))));
        solution=block??(pivot===3&&options.deep&&options.complex==='extended'?
          selectedChart(ring,residual,field,legacy):legacy());
      }
      else{
        const system=residual.map(e=>affinePolynomial(ring,e,pivot));
        if(pivot===2)system.push(ring.variable(0));
        const toChart=(e:Equation)=>affinePolynomial(ring,e,pivot);
        solution=solveIdeal(ring,system,{...options,exclude:chartComponents(surface,guard,curves,toChart)});
      }
      // A later slice can intersect a curve from an earlier stratum.
      // A finite slice alone does not prove isolation in projective space.
      if(solution.status==='finite'&&charts.some(c=>c.status==='component'||c.status==='unresolved')){
        solution={status:'unresolved',roots:[],basis:solution.basis,reason:'截面点可能属于前一坐标片的未分离分量'};
      }
    }catch(error){
      solution={status:'unresolved',basis:[],roots:[],reason:error instanceof Error?error.message:'未完成消元'};
    }
    // Lazy maps and Cartesian products of small layers do not require
    // an enlarged field until a later construction combines the point.
    if(options.complex==='extended'&&(solution.complex||solution.complexRoots))solution.complexExtended=true;
    charts.push(solution);
    for(const root of solution.roots){
      const v=root.exact;
      const coords=v?(pivot===3?[...v,'1']:[...Array<string>(pivot).fill('0'),'1',...v.slice(0,2-pivot),'0']):undefined;
      points.push({ideal:pivot!==3,coordinates:coords as HomogeneousInput|undefined,multiplicity:root.multiplicity});
      const p=root.approximation;
      sectionDisplay.push(pivot===3&&p?.every(x=>Math.abs(x)<=1e8)?p as [number,number,number]:null);
    }
  }
  if(options.deep)for(const [i,c] of charts.entries())if(c.status==='finite'){
    if(field&&!c.supportDegree&&c.nonReal===0&&c.roots.length){
      c.supportDegree=c.roots.length;
      c.degree=c.roots.reduce((n,p)=>n+p.multiplicity,0);
    }
    if(!i){
      // W=1 has no earlier coordinates set to zero.
      if(c.degree)c.projectiveLength=c.degree;
      liftChartPoints(c);
      for(const p of [...c.roots,...c.complexRoots??[]])p.localMultiplicity=p.multiplicity;
      continue;
    }
    try{infinityLength(c,i-1,residual,surface,guard,curves,field,options.complex);}
    catch{/* An unavailable local length must never replace the certified slice. */}
  }
  // Four equations can describe a non-complete intersection even on
  // the lightweight curve/curve path. Only enrich existing roots after
  // all charts are solved. A failed optional lift cannot reorder points,
  // change their slice multiplicities or spend the remaining reserve.
  if(!options.deep&&!field&&residual.length===4)for(const [i,c] of charts.entries()){
    if(c.status!=='finite'||!c.degree||!c.supportDegree)continue;
    if(!i){
      c.projectiveLength=c.degree;
      for(const p of [...c.roots,...c.complexRoots??[]])p.localMultiplicity=p.multiplicity;
      continue;
    }
    const r=new Ring(infinityAxes(i-1),'grevlex');
    try{
      const copy=structuredClone(c);
      r.optional(400000,()=>infinityLength(copy,i-1,residual,surface,guard,curves,undefined,undefined,r));
      if(copy.projectiveLength)c.projectiveLength=copy.projectiveLength;
      copy.roots.forEach((p,j)=>{if(p.localMultiplicity)c.roots[j].localMultiplicity=p.localMultiplicity;});
      c.complexRoots?.forEach((p,j)=>{
        const m=copy.complexRoots?.[j]?.localMultiplicity;
        if(m)p.localMultiplicity=m;
      });
    }catch{/* Leave the certified slice intact. */}
  }
  return {charts,points,sectionDisplay};
}

export function evaluatePolynomial(p:P,values:Q[]){
  let result=zero;
  for(const {powers,value} of p.values()){
    let q=value;
    for(let i=0;i<powers.length;i++)for(let j=0;j<powers[i];j++)q=times(q,values[i]);
    result=plus(result,q);
  }
  return result;
}
export function polynomialIn(r:Ring,source:string){
  return trim(univariate(r.parse(source),0));
}
