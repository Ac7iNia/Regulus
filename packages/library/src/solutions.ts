import {Ring,constant,independent,leading,oversizedCoefficient,univariate} from './ideal.ts';
import {plus,times,numeric,coefficient,type Rational as Q,type Polynomial as P} from './polynomial.ts';
import {add,certificateParts,compare,difference,decompose,divRem,divide,encode,extensionProduct,isolatedCoordinates,midpoint,negate,one,trim,valueAt,zero,type Interval,type Poly} from './roots.ts';
import {mathLimits,type IdealSolution,type Equation,type GeometryValue,type ConstructionResult,type DisplayVector3,type HomogeneousInput} from '@projective3d/contracts';
import {rationalScalar} from './coordinate-frame.ts';
import {planarComponents,separateCurve,splitSystem,worldEquation,type CurvePair} from './common-surface.ts';
import {CoefficientField,equationOf,isAlgebraicEquation,selectedField} from './equations.ts';
import {selectedBlock} from './selected-blocks.ts';
import {signAtRoot} from './research-finite.ts';
import {squareFree} from './research-interval.ts';
import {deepComplex,finiteBlocks,finiteCone,orderedGraph} from './finite-blocks.ts';
import {densePowerTrace,traceQuotient} from './trace-quotient.ts';
import {primaryDecomposition,type Decomposition} from './primary-ideal.ts';
import {outside,residualIdeal,type ComponentIdeals} from './residual-ideal.ts';
import {gradedCurveIdeal,transportedCurve} from './common-curve-ideal.ts';
import {assignInfinityLengths,liftChartPoints} from './infinity-layers.ts';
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
function blockSolver(options:SolveOptions){
  return (r:Ring,b:P[]):IdealSolution=>{
    const solved=(options.deep&&r.names.length>1?traceQuotient(r,b):undefined)??solveFinite(r,b,options,undefined,true);
    return options.complex?deepComplex(solved,{mode:options.complex,ring:r}):solved;
  };
}
export function solveIdeal(ring:Ring,system:P[],options:SolveOptions&{exclude?:ComponentIdeals;decompose?:boolean|'extended'}={}):IdealSolution&{decomposition?:Decomposition}{
  if(options.exclude?.length){
    try{system=residualIdeal(ring,system,options.exclude).residual;}
    catch(error){return {status:'unresolved',basis:[],roots:[],reason:error instanceof Error?error.message:'剩余理想未认证'};}
  }
  if(options.decompose){
    const solved=solveIdeal(ring,system,{...options,exclude:undefined,decompose:false});
    return {...solved,decomposition:primaryDecomposition(ring,system,{extended:options.decompose==='extended'})};
  }
  if(ring.names.length>1){
    const graded=ring.fork(ring.names,'grevlex');
    const powers=options.deep&&densePowerTrace(graded,system);
    if(powers)return deepComplex(powers,options.complex&&{mode:options.complex,ring:graded});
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
      const graph=options.complex&&orderedGraph(graded,system,blockSolver(options),options.complex);
      if(graph)return graph;
      const trace=traceQuotient(graded,initial,system);
      if(trace)return deepComplex(trace,options.complex&&{mode:options.complex,ring:graded});
    }
    ring=ring.fork(ring.names,'lex');
    system=initial;
  }
  const result=solveFinite(ring,system,options);
  return options.deep?deepComplex(result,options.complex&&{mode:options.complex,ring}):result;
}
function solveFinite(ring:Ring,system:P[],options:SolveOptions,original?:NonNullable<ReturnType<typeof quotientAlgebra>>,reduced=false):IdealSolution{
  const basis=reduced?system:ring.basis(system),basisText=basis.map(p=>ring.print(p));
  const result:IdealSolution={status:'unresolved',basis:basisText,roots:[]};
  if(basis.some(constant))return {...result,status:'empty'};
  // Finiteness is equivalent to a pure power of each variable belonging
  // to the leading ideal. A positive dimensional ideal is not an empty set.
  const lm=basis.map(p=>leading(p).powers);
  if(ring.names.some((_,j)=>!lm.some(p=>p[j]&&p.every((x,i)=>!x||i===j))))return {...result,status:'component'};
  if(!original){
    const blocks=finiteBlocks(ring,basis,!!options.deep,blockSolver(options));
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

// Project the homogeneous cone onto two coordinates u,v. A projective
// point maps to a line, whereas a non-planar curve projects dominantly.
// Lex division over Q(u,v) inverts only leading coefficients of the
// other two variables. Saturating by them contracts that ideal back to
// Q[x,y,z,w], without vertical components or any isolated points.
function projectedCurve(residual:readonly Equation[],surface:Equation|undefined,deep:boolean,known:CurvePair[]){
  if(residual.length<3||!deep&&residual.some(e=>e.degree>6||e.terms.length>48))return;
  const names=['x','y','z','w'];
  const ring=new Ring(names);
  function polynomial(e:Equation){
    const p:P=new Map();
    for(const t of e.terms)ring.append(p,[...t.powers],coefficient(t.coefficient));
    return p;
  }
  let forms=residual.map(polynomial);
  if(surface)forms=outside(ring,forms,polynomial(surface));
  // A known planar component can dominate the same projection as a
  // hidden space curve. Remove its whole ideal before projecting.
  for(const pair of known)forms=outside(ring,forms,...pair.map(polynomial));
  const basis=ring.basis(forms);
  if(!basis.length||basis.some(p=>independent(p,2)))return;
  if(![0,1].every(j=>basis.some(p=>{
    const powers=leading(p).powers;
    return powers[j]>0&&!powers[1-j];
  })))return;
  const guards=new Map<string,P>();
  for(const p of basis){
    const [a,b]=leading(p).powers;
    const h:P=new Map(),row:Poly=[];
    let degree:number|undefined;
    for(const {powers:[x,y,u,v],value} of p.values())if(x===a&&y===b){
      degree??=u+v;
      if(degree!==u+v)throw new Error('射影投影首系数必须齐次');
      while(row.length<=u)row.push(zero);
      row[u]=value;
    }
    // The open set of a binary form depends only on its support. Retain
    // v=0 when dehomogenizing at v=1 drops any power of that factor.
    const reduced=squareFree(row),d=reduced.length-1+Number(row.length-1<degree!);
    reduced.forEach((q,i)=>ring.append(h,[0,0,i,d-i],q));
    if(!constant(h))guards.set(ring.print(h),h);
  }
  let saturated=basis;
  for(const guard of guards.values())saturated=outside(ring,saturated,guard);
  const graded=ring.fork(names,'grevlex');
  const degree=(p:P)=>graded.leading(p).powers.reduce((a,b)=>a+b,0);
  const generators:P[]=[];
  let reducers:P[]=[];
  for(const p of graded.basis(saturated).sort((a,b)=>degree(a)-degree(b))){
    if(!graded.divide(p,reducers).r.size)continue;
    generators.push(p);
    reducers=graded.basis(generators);
  }
  if(generators.length<2||generators.length>6)return;
  if(deep&&forms.some(p=>graded.divide(p,reducers).r.size))
    throw new Error('饱和所得曲线未通过原方程回代');
  return generators.map(p=>({degree:degree(p),terms:[...p.values()].map(({powers,value})=>({powers,coefficient:encode(value)}))}));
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
  if(equations.some(isAlgebraicEquation)){
    try{
      const residual=equations.map(worldEquation);
      if(!residual.some(isAlgebraicEquation))return intersectEquations(residual,options);
      const sources=residual.flatMap(e=>e.terms.map(t=>t.coefficient));
      const field=options.deep?selectedField(sources):new CoefficientField(sources);
      const {charts,points,sectionDisplay}=solveCharts(residual,undefined,undefined,[],field,options);
      return {status:'valid',value:{kind:'pointSet',points:[],system:{charts,points,residual}},sectionDisplay,
        display:sectionDisplay.filter((p):p is DisplayVector3=>!!p)};
    }catch(error){return {status:'unsupported',reason:error instanceof Error?error.message:String(error)};}
  }
  const transported=options.deep&&transportedCurve(equations);
  if(transported){
    const {charts,points,sectionDisplay}=solveCharts(transported.isolated,undefined,undefined,[],undefined,options);
    if(charts.every(c=>c.status==='finite'||c.status==='empty')){
      const system={charts,points,commonCurveGenerators:transported.generators};
      return {status:'valid',value:{kind:'pointSet',points:[],system},sectionDisplay,
        display:sectionDisplay.filter((p):p is DisplayVector3=>!!p)};
    }
  }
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
  if((options.deep||!curves.length)&&solved.charts.some(c=>c.status==='component')){
    try{
      const generators=(options.deep&&!split&&!curves.length?gradedCurveIdeal(residual):undefined)
        ??projectedCurve(residual,split?.common,!!options.deep,curves);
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

// A disjoint infinity stratum has set earlier coordinates equal to zero.
// That quotient need not retain nilpotents transverse to the stratum. In
// the full pivot=1 chart, subtract the length on its open complement.
// Saturation deletes whole local factors, preserving their original lengths.
function infinityLength(solution:IdealSolution,pivot:number,residual:readonly Equation[],surface:Equation|undefined,
    guard:Equation|undefined,curves:readonly (readonly Equation[])[],field?:ReturnType<typeof selectedField>,mode?:SolveOptions['complex']){
  if(!solution.degree||!solution.supportDegree)return;
  const model=field&&coefficientModel(field);
  const names=[...'xyzw'].filter((_,i)=>i!==pivot),r=new Ring([...names,...model?.names??[]],'grevlex');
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
  if(model)system.push(...model.equations(r));
  const basis=exclude.length?residualIdeal(r,system,exclude).residual:r.basis(system);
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
        solution=block??solveAlgebraicChart(ring.names,residual,pivot,field instanceof CoefficientField?
          field:new CoefficientField(residual.flatMap(e=>e.terms.map(t=>t.coefficient))));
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
