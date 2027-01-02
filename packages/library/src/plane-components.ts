import type {ConstructionDefinition,ConstructionResult,Equation,ExactComplexInput,GeometryValue,
  HomogeneousInput,KernelPort,LibraryImport} from '@projective3d/contracts';
import {formEquation,formPolynomial,planeProjection,planeSection as restrictPlane,pullback,splitEquations,worldEquation} from './common-surface.ts';
import {inverseFrame} from './coordinate-frame.ts';
import {frameRevision} from './equation-revision.ts';
import {complexCoordinates} from './complex-roots.ts';
import {complexLinearFactors} from './complex-linear.ts';
import {quadricCoefficients} from './conic-components.ts';
import {CoefficientField,equationOf,extensionPolynomials,isAlgebraicEquation} from './equations.ts';
import {selectedNorm} from './selected-norm.ts';
import {planeCoefficients} from './equation-type.ts';
import type {ExtensionTool} from './extension.ts';
import {divideForm,factorForm} from './form-factors.ts';
import {divideComplex,extensionForms,realForm,type ComplexForm} from './form-factors-extension.ts';
import {geometricSection,irreducibleComplexSection} from './form-factors-geometric.ts';
import {separatedIrreducible} from './form-factors-high.ts';
import {pencilBasis} from './form-factors-pencil.ts';
import {compute,output} from './geometry.ts';
import {Ring} from './ideal.ts';
import {parallelComponents,sectionComponents} from './plane-component-cache.ts';
import {coefficient,plus,times,type Polynomial} from './polynomial.ts';
import {quadricNorm} from './quadric-products.ts';
import {compare,decompose,encode,isolatedCoordinates,negate,one,trim,zero as nil,type Poly} from './roots.ts';
import {spaceComponents} from './space-components.ts';

type Components=NonNullable<GeometryValue['planeComponents']>;
type Component=Components['items'][number];
type Section=Pick<Components,'plane'|'restriction'>&{imaginaryRestriction?:Equation;
  local?:{restriction:Equation;lift:(e:Equation)=>Equation}};
type Curve=(d:ConstructionDefinition,pair:Equation[],kernel:KernelPort)=>ConstructionResult;
const zero=(x:ExactComplexInput)=>typeof x==='string'?x==='0':x[0]==='0'&&x[1]==='0';

// A double plane in a pencil and a residual pair after removing a common
// surface have different multiplicities. Only a direct plane cut qualifies.
function sectionOf(value:GeometryValue):Section{
  const {equations,split,planeSection}=value;
  if(value.kind!=='curve'||value.approximate||equations?.length!==2||!equations.some(e=>e.degree===1))
    throw new Error('需要平面与曲面的精确截线');
  if(split?.status==='shared')throw new Error('整个平面包含在曲面内, 没有有限的截线分量');
  if(split?.status==='unknown')throw new Error(split.reason);
  const cached=planeSection&&!planeSection.weights?planeSection:undefined;
  const shared=equations[0].frame&&frameRevision(equations[0].frame)===frameRevision(equations[1].frame);
  if(cached&&(!shared||cached.restriction.degree<8||cached.restriction.degree>64||
    cached.restriction.terms.length>1200||split?.status!=='coprime'||equations.some(isAlgebraicEquation)||
    isAlgebraicEquation(cached.plane)||isAlgebraicEquation(cached.restriction)))return cached;
  if(split?.status==='coprime'&&equations.every(e=>e.degree===1))
    return {plane:worldEquation(equations[0]),restriction:worldEquation(equations[1])};
  if(split?.status==='coprime'&&equations[0].frame&&shared){
    // Composing the two rational substitutions first avoids re-reading
    // hundreds of coordinates of the same selected root as new atoms.
    // The inverse checks all four finite vertices and non-coplanarity.
    const rows=inverseFrame(equations[0].frame);
    const local=restrictPlane(equations.map(({degree,terms})=>({degree,terms})));
    if(local&&!local.weights&&local.restriction.degree>=3){
      if(cached&&local.restriction.terms.length>=cached.restriction.terms.length)return cached;
      const plane=worldEquation(equations.find(e=>e.degree===1)!);
      const projection=planeProjection(plane);
      const matrix=rows.map(row=>row.map((_,j)=>row.reduce((a,c,k)=>plus(a,times(c,projection[k][j])),nil)));
      const lift=(e:Equation)=>e.terms.length?pullback(e,matrix):e;
      const restriction=lift(local.restriction);
      if(cached){
        // Use a sparse local chart only after replaying both equations
        // in the exact same world coordinates as the given restriction.
        const r=new Ring([...'xyzw']);
        if(cached.restriction.degree!==restriction.degree||
            r.sub(formPolynomial(plane),formPolynomial(cached.plane)).size||
            r.sub(formPolynomial(restriction),formPolynomial(cached.restriction)).size)
          throw new Error('局部截线与世界限制不一致');
      }
      return {plane,restriction,local:{restriction:local.restriction,lift}};
    }
  }
  if(cached)return cached;
  throw new Error('平面限制未能认证');
}

// The elimination axis is absent from the lifted ternary form. Adjoin its
// coordinate point to a line in the cutting plane to express that line in
// the SAME polynomial ring as the restriction, even for an oblique plane.
function lineCoordinates({plane,restriction,imaginaryRestriction}:Section,line:GeometryValue,kernel:KernelPort){
  const k=planeCoefficients(plane).findIndex((v,i)=>v!=='0'&&restriction.terms.every(t=>!t.powers[i])&&
    !imaginaryRestriction?.terms.some(t=>t.powers[i]));
  if(k<0)throw new Error('无法确定截线的射影基');
  const axis:[string,string,string,string]=['0','0','0','0'];
  axis[k]='1';
  const [p,q]=line.points;
  const {coordinates}=compute(kernel,{protocolVersion:1,op:'plane-through',points:[p,q,axis]}) as GeometryValue;
  return coordinates!;
}
function lineForm(section:Section,line:GeometryValue,kernel:KernelPort){
  const coordinates=lineCoordinates(section,line,kernel);
  if(coordinates!.some(x=>typeof x!=='string'&&x[1]!=='0'))return;
  return equationOf({kind:'plane',coordinates,points:[]},true);
}

function block(plane:Equation,equation:Equation,multiplicity:number):Component{
  const algebraic=isAlgebraicEquation(plane)||isAlgebraicEquation(equation);
  return {equation,degree:equation.degree,multiplicity,field:algebraic?'real-algebraic':'rational',real:true};
}
function linear(plane:Equation,equation:Equation,multiplicity:number,kernel:KernelPort):Component{
  const line=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',
    planes:[planeCoefficients(plane),planeCoefficients(equation)]}) as GeometryValue;
  return {...block(plane,equation,multiplicity),line:{...line,extent:'line',multiplicity}};
}

// In the lifted ternary form the kernel contains the eliminated axis.
// Nullities 1, 2, 3 mean a smooth conic, two distinct lines, a double line.
// Cutting away from the vertex gives one point of each line over C.
function quadratic(section:Section,equation:Equation,multiplicity:number,kernel:KernelPort):Component[]{
  const plane=planeCoefficients(section.plane),coefficients=quadricCoefficients(equation);
  const singular=compute(kernel,{protocolVersion:1,op:'construct',tool:'SingularSpace',coefficients}) as GeometryValue;
  const rows=singular.matrix!.entries;
  const column=(j:number):HomogeneousInput=>[rows[0][j],rows[1][j],rows[2][j],rows[3][j]];
  if(rows[0].length===1)return [block(section.plane,equation,multiplicity)];
  if(rows[0].length===3){
    const {coordinates}=compute(kernel,{protocolVersion:1,op:'plane-through',points:[column(0),column(1),column(2)]}) as GeometryValue;
    return [linear(section.plane,equationOf({kind:'plane',coordinates,points:[]},true),2*multiplicity,kernel)];
  }
  if(rows[0].length!==2)throw new Error('二次限制的秩未能认证');
  return conicLines(plane,coefficients,[column(0),column(1)],multiplicity,kernel).map((line):Component=>{
    const form=lineForm(section,line,kernel);
    return form?{...block(section.plane,form,multiplicity),line}:
      {line,degree:1,multiplicity,field:'complex',real:false};
  });
}

function conicLines(plane:HomogeneousInput,coefficients:ExactComplexInput[],axis:[HomogeneousInput,HomogeneousInput],
  multiplicity:number,kernel:KernelPort){
  const vertex=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectLinePlane',
    planes:[plane],lines:[axis]}) as GeometryValue;
  const p=vertex.coordinates!;
  const cut:[string,string,string,string]=['0','0','0','0'];
  cut[zero(p[3])?p.findIndex(v=>!zero(v)):3]='1';
  return [1,2].map((index):GeometryValue=>{
    const q=(compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectConicPlane',planes:[plane,cut],
      coefficients,scalars:[String(index)]}) as GeometryValue).coordinates!;
    const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:[p,q],normalize:true}) as GeometryValue;
    return {kind:'line',points:[p,q],plucker,extent:'line',multiplicity,branch:{index,rule:'quadratic-formula'}};
  });
}

// On a binary form use the projective ratio t=X_i/X_j, counting the
// missing leading powers separately at infinity. A finite root supplies
// the plane -X_i+t X_j=0. Horner evaluation in the kernel checks the
// actual encoded embedding used by IntersectPlanes, including nonreal t.
function binary(plane:Equation,e:Equation,m:number,kernel:KernelPort):Component[]|undefined{
  const algebraic=isAlgebraicEquation(e);
  if(e.degree>36||algebraic&&[0,1,2,3].filter(i=>e.terms.some(t=>t.powers[i])).length!==2)return;
  const basis=pencilBasis(e);
  if(!basis)return;
  const {i,j,first,second,direct}=basis;
  const source:string[]=Array(e.degree+1).fill('0');
  for(const t of basis.terms)source[t.powers[i]]=t.coefficient;
  let p:Poly;
  if(algebraic){
    const field=new CoefficientField(source);
    const row=extensionPolynomials(field).trim(source.map(s=>field.read(s)));
    if(!row.length||row.length*field.dimension>128)return;
    source.length=row.length;
    p=selectedNorm(field,row);
    if(p.length>37)return;
  }else{
    p=trim(source.map(coefficient));
    source.length=p.length;
  }
  const out:Component[]=[];
  const infinity=e.degree+1-source.length;
  const equation=(coordinates:HomogeneousInput)=>equationOf({kind:'plane',coordinates,points:[]},true);
  if(infinity)out.push(linear(plane,equation(second),m*infinity,kernel));
  const {roots,factors}=decompose(p);
  const lift=isolatedCoordinates(factors,[[nil,one]]);
  let remaining:ExactComplexInput[]=source;
  function append(t:ExactComplexInput,multiplicity:number){
    // A norm only proposes distinct roots, including roots from the
    // wrong embedding. Repeated exact synthetic division in the kernel
    // tests the selected polynomial and counts its actual multiplicity.
    let dividend=algebraic?remaining:source,order=0;
    while(dividend.length>1){
      let value=dividend.at(-1)!;
      const quotient:ExactComplexInput[]=[];
      for(let k=dividend.length-2;k>=0;k--){
        quotient[k]=value;
        const result=compute(kernel,{protocolVersion:1,op:'construct',tool:'MatrixMultiply',matrices:[
          {entries:[[value,dividend[k]]],dimension:0},{entries:[[t],['1']],dimension:0}
        ]}) as GeometryValue;
        value=result.matrix!.entries[0][0];
      }
      if(!zero(value))break;
      order++;
      if(!algebraic)break;
      dividend=quotient;
    }
    if(algebraic){
      if(!order)return;
      multiplicity=m*order;
      if(typeof t==='string')remaining=dividend;
    }else if(!order)throw new Error('二元截线根代回失败');
    const row:[ExactComplexInput,ExactComplexInput,ExactComplexInput,ExactComplexInput]=['0','0','0','0'];
    row[i]='-1';row[j]=t;
    if(!direct){
      const product=compute(kernel,{protocolVersion:1,op:'construct',tool:'MatrixMultiply',matrices:[
        {entries:[['-1',t]],dimension:0},{entries:[first,second],dimension:0}
      ]}) as GeometryValue;
      for(let k=0;k<4;k++)row[k]=product.matrix!.entries[0][k];
    }
    if(typeof t==='string'){
      out.push(linear(plane,equation(row),multiplicity,kernel));
      return;
    }
    const line=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',
      planes:[planeCoefficients(plane),row]}) as GeometryValue;
    out.push({line:{...line,extent:'line',multiplicity},degree:1,multiplicity,field:'complex',real:false});
  }
  for(const {interval:[lo,hi],multiplicity} of roots){
    const t=compare(lo,hi)?lift(multiplicity,encode(lo),encode(hi))?.[0]:encode(lo);
    if(!t)throw new Error('二元截线实根超出精确编码预算');
    append(t,m*multiplicity);
  }
  // All real roots of the selected form have now been divided out.
  // If one conjugate pair remains, form it over the selected real
  // coefficients, avoiding the much larger splitting field of the norm.
  if(algebraic&&remaining.length===3){
    const [c,b,a]=remaining.map(v=>{
      if(typeof v==='string')return '('+v+')';
      if(v[1]!=='0')throw new Error('实系数二次余式出现非实系数');
      return '('+v[0]+')';
    });
    const real=(source:string)=>(compute(kernel,{protocolVersion:1,op:'real',source}) as {exact:string}).exact;
    const x=real('-'+b+'/(2*'+a+')');
    const y=real('sqrt((4*'+a+'*'+c+'-'+b+'^2)/(4*'+a+'^2))');
    if(y==='0')throw new Error('二次余式出现未分离的重实根');
    append([x,y],m);
    append([x,real('-('+y+')')],m);
  }else if(!algebraic||remaining.length>1)for(const layer of factors)if(layer.nonReal){
    const pairs=complexCoordinates(layer,[]);
    if(pairs.length!==layer.nonReal||pairs.length%2)throw new Error('二元截线共轭根计数不符');
    for(const root of pairs)append(root.parameter,m*layer.multiplicity);
  }
  if(out.reduce((s,c)=>s+c.multiplicity,0)!==e.degree*m)throw new Error('二元截线重数校验失败');
  return out;
}

// Lift a verified norm only in the selected quadratic field. A complex
// conic needs both real and imaginary coefficients. Its real part by
// itself is not an equation for that component.
function conicPair(section:Section,e:Equation,m:number,kernel:KernelPort):Component[]|undefined{
  if(e.degree!==4||isAlgebraicEquation(e))return;
  const norm=quadricNorm(formPolynomial(e));
  if(!norm)return;
  const {center,shift,k}=norm,real=k[0]>0n;
  const sqrt='sqrt('+encode(real?k:negate(k))+')';
  const keys=[...new Set([...center.keys(),...shift.keys()])];
  const part=(sign:number):Equation=>{
    const terms=keys.flatMap(key=>{
      const a=center.get(key),b=shift.get(key);
      const base=real&&a?encode(a.value):'0';
      if(!b)return base==='0'?[]:[{powers:a!.powers,coefficient:base}];
      const source='('+base+')+('+encode(sign===1?b.value:negate(b.value))+')*'+sqrt;
      const {exact}=compute(kernel,{protocolVersion:1,op:'real',source}) as {exact:string};
      return exact==='0'?[]:[{powers:b.powers,coefficient:exact}];
    });
    return {degree:2,terms};
  };
  if(real)return [1,-1].flatMap(sign=>quadratic(section,part(sign),m,kernel));
  const a=formEquation(center),b=part(1),imaginary=quadricCoefficients(b);
  const coefficients=quadricCoefficients(a).map((s,i)=>[s,imaginary[i]] as const);
  // The missing coordinate gives one kernel vector. Exactly one means
  // this ternary conic and hence also its conjugate are nonsingular.
  const singular=compute(kernel,{protocolVersion:1,op:'construct',tool:'SingularSpace',coefficients}) as GeometryValue;
  const rows=singular.matrix!.entries;
  if(rows[0].length===2){
    const column=(j:number):HomogeneousInput=>[rows[0][j],rows[1][j],rows[2][j],rows[3][j]];
    const lines=conicLines(planeCoefficients(section.plane),coefficients,[column(0),column(1)],m,kernel);
    // Conjugation preserves the real carrier plane and exchanges the two
    // conics. Pair the lines by conjugating their exact point bases, never
    // by comparing two independent quadratic-formula branch indices.
    function conjugate(z:ExactComplexInput):ExactComplexInput{
      if(typeof z==='string'||z[1]==='0')return z;
      const {exact}=compute(kernel,{protocolVersion:1,op:'real',source:'-('+z[1]+')'}) as {exact:string};
      return [z[0],exact];
    }
    const point=(p:HomogeneousInput):HomogeneousInput=>[conjugate(p[0]),conjugate(p[1]),conjugate(p[2]),conjugate(p[3])];
    const result:Component[]=[];
    for(const line of lines){
      if(!line.plucker!.some(z=>typeof z!=='string'&&z[1]!=='0'))return;
      const points:[HomogeneousInput,HomogeneousInput]=[point(line.points[0]),point(line.points[1])];
      const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:points,normalize:true}) as GeometryValue;
      const mate:GeometryValue={kind:'line',points,plucker,extent:'line',multiplicity:m};
      for(const value of [line,mate])result.push({line:value,degree:1,multiplicity:m,field:'complex',real:false});
    }
    return result;
  }
  if(rows[0].length!==1)return;
  return [b,part(-1)].map(imaginary=>({degree:2,multiplicity:m,real:false,field:'complex',
    complexEquation:{real:a,imaginary}}));
}

// If F is a quadratic in X^d, Y^d, W^d, lift its lines over C. The
// pullback of a line need not be irreducible. Requiring all three pure
// powers certifies smoothness by the gradient, and exact division checks
// the embedding, scalar and multiplicity in the original coordinates.
function diagonalPair(section:Section,e:Equation,m:number,kernel:KernelPort):Component[]|undefined{
  const d=e.degree/2;
  if(!Number.isInteger(d)||d<2||e.degree>256||e.terms.some(t=>t.powers.some(n=>n%d)))return;
  const reduced={degree:2,terms:e.terms.map(t=>({...t,powers:t.powers.map(n=>n/d)}))};
  const lines=quadratic(section,reduced,1,kernel);
  const lift=(a:Equation):Equation=>({degree:d,terms:a.terms.map(t=>({...t,powers:t.powers.map(n=>n*d)}))});
  const items:Component[]=[];
  let rest=realForm(e);
  for(const c of lines){
    if(!c.line)return;
    const line=c.equation?realForm(c.equation):complexLine(section,c.line,kernel);
    const f={real:lift(line.real),imaginary:lift(line.imaginary)};
    const axes=new Set([...f.real.terms,...f.imaginary.terms].map(t=>t.powers.indexOf(d)));
    if(axes.size!==3||axes.has(-1))return;
    for(let j=0;j<c.multiplicity;j++){
      const entries=[rest.real,rest.imaginary,f.real,f.imaginary].flatMap(a=>a.terms.map(t=>t.coefficient));
      const q=extensionForms(entries).quotient(rest,f);
      if(!q)return;
      rest=q;
    }
    const multiplicity=c.multiplicity*m;
    items.push(c.real?block(section.plane,f.real,multiplicity):
      {complexEquation:f,degree:d,multiplicity,real:false,field:'complex'});
  }
  if(rest.real.degree===0)return items;
}

// A homogeneous gradient ideal with a pure leading power on each of the
// three axes has only the origin as a zero. A smooth projective plane curve
// is geometrically irreducible, since any two components must intersect.
function smooth(ring:Ring,equation:Equation){
  const axes=[0,1,2,3].filter(i=>equation.terms.some(t=>t.powers[i]));
  if(axes.length!==3||isAlgebraicEquation(equation))return false;
  const form:Polynomial=new Map();
  for(const t of equation.terms)ring.append(form,axes.map(i=>t.powers[i]),coefficient(t.coefficient));
  const gradient=axes.map((_,i)=>ring.derivative(form,i));
  const heads=ring.basis(gradient).map(g=>ring.leading(g).powers);
  return axes.every((_,i)=>heads.some(p=>p[i]>0&&p.every((k,j)=>j===i||!k)));
}

export function planeComponents(value:GeometryValue,kernel:KernelPort):Components{
  if(value.planeComponents)return value.planeComponents;
  return sectionComponents(value,kernel,()=>{
    if(value.complexSection&&!value.approximate)return splitComplexSection(value.complexSection,kernel);
    const section=sectionOf(value);
    const surface=!section.local&&value.split?.status==='coprime'?
      value.equations?.find(e=>e.degree>1):undefined;
    return parallelComponents(surface,kernel,section,()=>splitSection(section,kernel));
  });
}

function splitSection(section:Section,kernel:KernelPort):Components{
  const {plane,restriction,local}=section;
  const result=factorForm(local?.restriction??restriction);
  let warning:string|undefined,ring:Ring|undefined;
  const groups=result.factors.map(({equation,multiplicity,proof}):Component[]=>{
    try{
      const world=()=>local?local.lift(equation):equation;
      if(equation.degree===1)return [linear(plane,world(),multiplicity,kernel)];
      if(equation.degree===2)return quadratic(section,world(),multiplicity,kernel);
      if(proof?.absolute)return [block(plane,world(),multiplicity)];
      if(!local){
        const lines=binary(plane,equation,multiplicity,kernel);
        if(lines)return lines;
        const conics=conicPair(section,equation,multiplicity,kernel);
        if(conics)return conics;
        const diagonal=diagonalPair(section,equation,multiplicity,kernel);
        if(diagonal)return diagonal;
      }
      if(equation.degree>36&&!isAlgebraicEquation(equation)&&separatedIrreducible(equation,{left:400000}))
        return [block(plane,world(),multiplicity)];
      // Singular gradient ideals can exhaust the elimination budget
      // before the much smaller affine orbit computation is attempted.
      // Conversely a failed orbit lift leaves the smoothness test valid.
      let absolute:ReturnType<typeof geometricSection>;
      try{absolute=geometricSection(equation);}
      catch(error){
        if(!smooth(ring??=new Ring(['a','b','c'],'grevlex'),equation))throw error;
        return [block(plane,world(),multiplicity)];
      }
      if(absolute)return absolute.map(({form,multiplicity:m}):Component=>{
        if(local)form={real:local.lift(form.real),imaginary:local.lift(form.imaginary)};
        const count=m*multiplicity,degree=form.real.degree;
        if(!form.imaginary.terms.length)return degree===1?
          linear(plane,form.real,count,kernel):block(plane,form.real,count);
        if(degree!==1)return {complexEquation:form,degree,multiplicity:count,field:'complex',real:false};
        const coefficient=(e:Equation,i:number)=>e.terms.find(t=>t.powers[i]===1)?.coefficient??'0';
        const entry=(i:number):ExactComplexInput=>[coefficient(form.real,i),coefficient(form.imaginary,i)];
        const row:HomogeneousInput=[entry(0),entry(1),entry(2),entry(3)];
        const line=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',
          planes:[planeCoefficients(plane),row]}) as GeometryValue;
        return {line:{...line,extent:'line',multiplicity:count},degree,multiplicity:count,field:'complex',real:false};
      });
      if(smooth(ring??=new Ring(['a','b','c'],'grevlex'),equation))return [block(plane,world(),multiplicity)];
      // Rational irreducibility alone does not certify geometric irreducibility.
      warning??=result.warning??'高次因子的复分解尚未完成';
    }catch(error){
      warning??=error instanceof Error?error.message:
        error&&typeof error==='object'&&'reason' in error?String(error.reason):'截线分量未能完全分离';
    }
    return [{...block(plane,local?local.lift(equation):equation,multiplicity),unresolved:true}];
  });
  const items:Component[]=[];
  for(const group of groups.sort((a,b)=>a[0].degree-b[0].degree)){
    // Both quadratic and lifted roots emit each conjugate pair adjacently.
    for(let k=0;k+1<group.length;k++)if(!group[k].real&&!group[k+1].real){
      group[k].conjugate=items.length+k+2;
      group[k+1].conjugate=items.length+k+1;
      k++;
    }
    items.push(...group);
  }
  if(!items.length||items.reduce((d,c)=>d+c.degree*c.multiplicity,0)!==restriction.degree)
    throw new Error(result.warning??'截线分量的总次数不一致');
  return {plane,restriction,items,complete:!warning,warning};
}

// F*conj(F) supplies candidates only. Divide F itself until a nonzero
// remainder, retaining asymmetric multiplicities and omitting conjugates
// which are absent from F. The public equation remains F throughout.
function splitComplexSection(f:NonNullable<GeometryValue['complexSection']>,kernel:KernelPort){
  const {plane,real,imaginary}=f;
  const all=[...real.terms,...imaginary.terms];
  if(!planeCoefficients(plane).some((v,i)=>v!=='0'&&all.every(t=>!t.powers[i])))
    throw new Error('复方程未限制到同一平面坐标基');
  const original={plane,restriction:real,imaginaryRestriction:imaginary};
  if(!real.terms.length||!imaginary.terms.length)
    return {...splitSection({plane,restriction:real.terms.length?real:imaginary},kernel),...original};
  try{
    const factors=complexLinearFactors(f);
    if(factors)return {...original,complete:true,items:factors.map(({form,multiplicity}):Component=>{
      if(!form.imaginary.terms.length)return linear(plane,form.real,multiplicity,kernel);
      const value=(e:Equation,i:number)=>e.terms.find(t=>t.powers[i])?.coefficient??'0';
      const entry=(i:number):ExactComplexInput=>[value(form.real,i),value(form.imaginary,i)];
      const line=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',
        planes:[planeCoefficients(plane),[entry(0),entry(1),entry(2),entry(3)]]}) as GeometryValue;
      return {line:{...line,extent:'line',multiplicity},complexEquation:form,degree:1,multiplicity,field:'complex',real:false};
    })};
    if(irreducibleComplexSection(f))return {...original,complete:true,
      items:[{complexEquation:{real,imaginary},degree:real.degree,multiplicity:1,field:'complex',real:false}]} satisfies Components;
  }catch{/* Keep the exact norm and division route for an inconclusive reduction. */}
  if(real.degree>128)throw new Error('复截线范数超出分解预算');
  const norm=extensionForms(all.map(t=>t.coefficient)).norm(f);
  const candidates=splitSection({plane,restriction:norm},kernel);
  const items:Component[]=[],indices=new Map<number,number>();
  let rest:ComplexForm=f;
  for(const [i,c] of candidates.items.entries()){
    if(c.unresolved||!rest.real.degree)continue;
    const h=c.complexEquation??(c.equation?realForm(c.equation):complexLine(original,c.line!,kernel));
    const entries=[rest.real,rest.imaginary,h.real,h.imaginary].flatMap(a=>a.terms.map(t=>t.coefficient));
    const op=extensionForms(entries);
    let multiplicity=0;
    while(rest.real.degree>=c.degree&&multiplicity<c.multiplicity){
      const q=op.quotient(rest,h);
      if(!q)break;
      rest=q;
      multiplicity++;
    }
    if(multiplicity){
      items.push({...c,multiplicity,line:c.line&&{...c.line,multiplicity}});
      indices.set(i+1,items.length);
    }
  }
  if(rest.real.degree||items.reduce((d,c)=>d+c.degree*c.multiplicity,0)!==real.degree)
    throw new Error(candidates.warning??'复截线分量整除校验未完成');
  for(const c of items)if(c.conjugate)c.conjugate=indices.get(c.conjugate);
  return {...original,items,complete:true};
}

// A supplied line need not have been discovered by factorization. Check
// incidence and divide the original restriction once, retaining repetitions.
function residual(value:GeometryValue,line:GeometryValue,kernel:KernelPort):Equation[]|undefined{
  const section=sectionOf(value),{plane,restriction}=section;
  if(line.approximate||line.points.length!==2||line.extent&&line.extent!=='line')
    throw new Error('需要精确的射影直线');
  for(const point of line.points)if(!compute(kernel,{protocolVersion:1,op:'incident',point,plane:planeCoefficients(plane)}))return;
  if(restriction.degree===1)return;
  const form=lineForm(section,line,kernel);
  if(!form)throw new Error('非实直线的单独余式需要复系数方程');
  const quotient=divideForm(restriction,form);
  if(quotient)return [plane,quotient];
  // The shared algebraic division also distinguishes a certified nonfactor
  // from a failed field conversion or an exhausted rational division budget.
  const split=splitEquations(restriction,form);
  if(split.status==='unknown')throw new Error(split.reason);
  if(split.status==='shared')return [plane,split.quotients[0]];
}

function complexLine(section:Section,line:GeometryValue,kernel:KernelPort):ComplexForm{
  const coordinates=lineCoordinates(section,line,kernel);
  const part=(j:number):Equation=>({degree:1,terms:coordinates.flatMap((z,i)=>{
    const coefficient=typeof z==='string'?j?'0':z:z[j];
    return coefficient==='0'?[]:[{powers:[0,1,2,3].map(k=>Number(k===i)),coefficient}];
  })});
  return {real:part(0),imaginary:part(1)};
}
function complexSectionOf(v:GeometryValue){
  if(v.complexSection&&!v.approximate)return v.complexSection;
  const {plane,restriction}=sectionOf(v);
  return {plane,...realForm(restriction)};
}
function complexCurve(plane:Equation,f:ComplexForm):ConstructionResult{
  // One complex equation on the carrier. Do not expose the two parts as
  // two independent real equations or mesh either of them as this curve.
  return {status:'valid',display:null,value:{kind:'curve',points:[],complexSection:{plane,...f}}};
}
function complexResidual(source:GeometryValue,divisor:GeometryValue,kernel:KernelPort):ConstructionResult{
  const f=complexSectionOf(source);
  const {plane,real,imaginary}=f;
  const restriction={degree:real.degree,terms:[...real.terms,...imaginary.terms]};
  const invalid={status:'invalid',reason:'指定对象不是该截线的分量或已无余式曲线'} as const;
  let g:ComplexForm;
  if(divisor.kind==='line'){
    if(divisor.approximate||divisor.points.length!==2||divisor.extent&&divisor.extent!=='line')
      throw new Error('需要精确的射影直线');
    for(const point of divisor.points)if(!compute(kernel,{protocolVersion:1,op:'incident',point,plane:planeCoefficients(plane)}))return invalid;
    g=complexLine({plane,restriction},divisor,kernel);
  }else{
    const h=complexSectionOf(divisor);
    const entries=[planeCoefficients(plane),planeCoefficients(h.plane)];
    const rank=compute(kernel,{protocolVersion:1,op:'construct',tool:'MatrixRank',matrices:[{entries,dimension:0}]}) as GeometryValue;
    if(rank.measure!.value[0]!=='1')return invalid;
    // Equality modulo the carrier is tested in a common ternary basis.
    const all=[...restriction.terms,...h.real.terms,...h.imaginary.terms];
    if(!entries[0].some((x,i)=>x!=='0'&&all.every(t=>!t.powers[i])))
      throw new Error('两条截线未使用同一平面坐标基');
    g=h;
  }
  const q=divideComplex(f,g);
  return q?complexCurve(plane,q):invalid;
}

export function planeComponentTools(library:LibraryImport,curve:Curve):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,kind:ExtensionTool['kind'],inputs:ExtensionTool['inputs'],label:string,description:string,indexed=false){
    const id=command+(inputs[0]==='list'?'FromList':inputs[1]==='curve'?'ByComponent':'');
    tools.push({library,id,command,kind,inputs,group:'command',label,description,
      ...(indexed&&{scalars:1,fields:['分量序号'],defaults:['1']}),
      evaluate:(d,[source,line],kernel)=>{
        const args=d.parameters.scalars??[],i=Number(args[0]);
        if(args.length!==(indexed?1:0)||indexed&&(!Number.isSafeInteger(i)||i<1))
          return {status:'invalid',reason:'请输入正整数分量序号'};
        try{
          if(command==='ComplexResidualCurve')return complexResidual(source,line,kernel);
          if(command==='ResidualCurve'){
            const pair=residual(source,line,kernel);
            return pair?curve(d,pair,kernel):{status:'invalid',reason:'该直线不是截线分量或已无余式曲线'};
          }
          if(source.spaceComponents||source.kind==='curve'&&source.equations?.length===2&&
            source.equations.every(e=>e.degree>1)){
            const data=spaceComponents(source,kernel,planeComponents);
            if(command==='Components')return {status:'valid',display:null,value:{kind:'list',points:[],spaceComponents:data}};
            const item=data.items[i-1];
            if(!item)return {status:'invalid',reason:'分量序号不存在'};
            if(command==='ComponentLine')return item.line?output(kernel,item.line):{status:'invalid',reason:'该分量不是直线'};
            if(command==='Component')return item.equations?curve(d,[...item.equations],kernel):
              {status:'unsupported',reason:item.line?'请用 ComponentLine 提取非实直线':'该分量需要复系数方程'};
            if(command==='ComplexComponent')return item.complexSection?
              complexCurve(item.complexSection.plane,item.complexSection):
              {status:'unsupported',reason:item.line?'请用 ComponentLine 提取直线':'请用 Component 提取实系数空间分量'};
            return {status:'valid',display:null,value:{kind:'scalar',points:[],
              scalar:{dimension:0,exact:String(item.multiplicity),approximation:item.multiplicity}}};
          }
          if(source.kind==='list'&&!source.planeComponents)return {status:'invalid',reason:'请选择交线分量列表'};
          const data=planeComponents(source,kernel);
          if(command==='Components')return {status:'valid',display:null,value:{kind:'list',points:[],planeComponents:data}};
          const item=data.items[i-1];
          if(!item)return data.complete?{status:'invalid',reason:'分量序号不存在'}:{status:'unsupported',reason:data.warning!};
          if(command==='Component'){
            if(item.complexEquation)return {status:'unsupported',reason:'该分量需要复系数方程, 无法作为实方程曲线提取'};
            if(!item.equation)return {status:'unsupported',reason:'请用 ComponentLine 提取非实直线'};
            return curve(d,[data.plane,item.equation],kernel);
          }
          if(item.unresolved)return {status:'unsupported',reason:data.warning!};
          if(command==='ComplexComponent'){
            const f=item.complexEquation??(item.equation?realForm(item.equation):complexLine(data,item.line!,kernel));
            return complexCurve(data.plane,f);
          }
          if(command==='ComponentLine')return item.line?output(kernel,item.line):{status:'invalid',reason:'该分量不是直线'};
          return {status:'valid',display:null,value:{kind:'scalar',points:[],
            scalar:{dimension:0,exact:String(item.multiplicity),approximation:item.multiplicity}}};
        }catch(error){
          if(error instanceof Error)return {status:'unsupported',reason:error.message};
          throw error;
        }
      }});
  }
  add('Components','list',['curve'],'交线分量','列出平面截线或两曲面交线的已认证分量和重数, 保留平面截线未分解余式.');
  add('ResidualCurve','curve',['curve','line'],'截线余式','从平面截线中除去一次指定的直线分量.');
  add('ComplexResidualCurve','curve',['curve','line'],'复截线余式','从截线中除去一次指定的实或非实直线.');
  add('ComplexResidualCurve','curve',['curve','curve'],'复截线余式','从截线中除去一次同一平面内的指定分量.');
  for(const input of ['curve','list'] as const){
    add('ComplexComponent','curve',[input],'提取复截线分量','按序号提取分量的复系数方程.',true);
    add('Component','curve',[input],'提取交线分量','按序号提取有实系数方程的分量或余式.',true);
    add('ComponentLine','line',[input],'提取交线直线','按分量序号提取实直线或非实直线.',true);
    add('ComponentMultiplicity','scalar',[input],'交线分量重数','按分量序号读取原交线中的重数.',true);
  }
  return tools;
}
