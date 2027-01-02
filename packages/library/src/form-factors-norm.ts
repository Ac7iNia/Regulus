import type {Equation} from '@projective3d/contracts';
import {formEquation,splitEquations} from './common-surface.ts';
import {CoefficientField,isAlgebraicEquation,selectedField} from './equations.ts';
import {extensionForms,realForm} from './form-factors-extension.ts';
import {fieldLayers,normPower} from './form-factors-field.ts';
import {separatedIrreducible} from './form-factors-high.ts';
import {pack,unpack} from './form-factors-integer.ts';
import {certifyAlgebraicForm,certifyReduction,proofBudget} from './form-factors-proof.ts';
import type {FormFactors} from './form-factors.ts';
import {oversizedCoefficient} from './ideal.ts';
import {plus,times,type Polynomial,type Rational as Q} from './polynomial.ts';
import {add,negate,one,zero,type Poly} from './roots.ts';
import type {SelectedField} from './selected-field.ts';

function bounded(q:Q){
  if(oversizedCoefficient(q))throw new Error('代数范数超出系数预算');
  return q;
}

// Tr(alpha^j) by Newton sums for a power basis. In a multiquadratic
// basis every nonconstant radical has a sign-changing automorphism.
function basisTraces(field:SelectedField){
  const n=field.dimension,traces:Poly=[[BigInt(n),1n]];
  if(field instanceof CoefficientField)for(let k=1;k<n;k++){
    let sum=times(field.f[n-k],[BigInt(k),1n]);
    for(let j=1;j<k;j++)sum=bounded(plus(sum,times(field.f[n-j],traces[k-j])));
    traces.push(negate(sum));
  }
  return traces;
}

// Faddeev-LeVerrier in the coefficient algebra: B_0=1,
// C_k=-Tr(F B_{k-1})/k, B_k=F B_{k-1}+C_k. Multiplication operators
// compose by multiplying their elements, so no matrix minors are needed.
// Work in the *whole* defining algebra here, even for a reducible modulus.
// Only the later exact divisions take place in the chosen embedding.
export function coefficientNorm(e:Equation){
  const field=selectedField(e.terms.map(t=>t.coefficient)),n=field.dimension;
  if(e.degree*n>256||e.terms.length*n>16384)throw new Error('代数系数范数分解超出预算');
  const traces=basisTraces(field);
  const terms=e.terms.map(t=>({key:pack(t.powers,e.degree),value:field.read(t.coefficient)}));
  let budget=2_000_000;
  let b=new Map<number,Poly>([[0,[one]]]);
  for(let k=1;k<=n;k++){
    const next=new Map<number,Poly>();
    for(const [i,x] of b)for(const {key:j,value:y} of terms){
      if((budget-=1+x.length*y.length)<0)throw new Error('代数系数范数分解超出预算');
      const key=i+j,value=add(next.get(key)??[],field.mul(x,y));
      value.forEach(bounded);
      if(value.length)next.set(key,value);else next.delete(key);
      if(next.size>8192)throw new Error('代数范数超出项数预算');
    }
    const result:Polynomial=new Map();
    const step:Q=[-1n,BigInt(k)];
    for(const [key,x] of next){
      let t=zero;
      for(let j=0;j<Math.min(x.length,traces.length);j++)if(x[j][0]&&traces[j][0])
        t=bounded(plus(t,times(x[j],traces[j])));
      const c=bounded(times(step,t));
      if(c[0]){
        const residual=add(x,[c]);
        residual.forEach(bounded);
        if(residual.length)next.set(key,residual);else next.delete(key);
        if(k===n){
          const powers=unpack(key);
          result.set(powers.join(),{powers,value:n%2?negate(c):c});
        }
      }
    }
    if(k===n){
      if(next.size||!result.size)throw new Error('代数范数未通过特征恒等式校验');
      return {equation:formEquation(result,true),dimension:n,field};
    }
    b=next;
  }
  throw new Error('系数扩张维数无效');
}

function normalize(e:Equation){
  const arithmetic=extensionForms(e.terms.map(t=>t.coefficient));
  return {...arithmetic.monic(realForm(e)),field:arithmetic.field};
}
export function divideAlgebraic(f:Equation,h:Equation){
  const arithmetic=extensionForms([...f.terms,...h.terms].map(t=>t.coefficient));
  return arithmetic.quotient(realForm(f),realForm(h))?.real;
}

function splitNorm(f:Equation,scalar:string,rationalFactors:(e:Equation)=>FormFactors,degreeBound:number):FormFactors{
  if(!isAlgebraicEquation(f)){
    const rational=rationalFactors(f);
    // A split over Q is still a valid product. A rational factor may split
    // further in the larger field unless it is geometrically irreducible.
    const complete=rational.factors.every(h=>h.equation.degree===1||h.proof?.absolute||separatedIrreducible(h.equation,{left:400000}));
    return {...rational,scalar,complete,warning:complete?undefined:'有理因子在指定代数域内尚未完全分解'};
  }
  const {equation,dimension,field}=coefficientNorm(f);
  const candidates=rationalFactors(equation);
  // F divides its norm over the chosen embedding. When the norm is
  // irreducible and has full degree, the field degree bound alone
  // excludes any proper factor. No high-degree gcd is needed.
  if(candidates.factors.length===1){
    const {multiplicity:m,equation:h}=candidates.factors[0];
    if(candidates.complete&&dimension===degreeBound&&m*h.degree===f.degree*dimension){
      const root=m===1?f:normPower(f,m,field);
      if(root)return {scalar,factors:[{equation:root,multiplicity:m}],complete:true};
    }
    // A lone unresolved full-degree candidate is the norm itself.
    // Its gcd with F is already known and provides no information.
    if(m===1)return {scalar,factors:[{equation:f,multiplicity:1}],complete:f.degree===1,
      warning:f.degree===1?undefined:'代数因子的不可约性未能认证'};
  }
  const factors:FormFactors['factors']=[];
  let rest=f,warning:string|undefined;
  for(const candidate of candidates.factors){
    if(!rest.degree)break;
    const h=candidate.equation;
    const split=splitEquations(rest,h);
    if(split.status==='unknown')throw new Error(split.reason);
    if(split.status!=='shared')continue;
    const factor=normalize(split.common).form.real;
    let multiplicity=0;
    while(rest.degree>=factor.degree){
      const q=divideAlgebraic(rest,factor);
      if(!q)break;
      rest=q;
      multiplicity++;
    }
    if(!multiplicity)throw new Error('代数因子整除回验失败');
    // Every nonconstant divisor over K of an irreducible H over Q has
    // degree at least deg H/[K:Q]. The defining algebra dimension is a
    // safe upper bound on [K:Q], even if the modulus was not minimal.
    const certified=factor.degree===1||candidates.complete&&factor.degree*Math.max(dimension,degreeBound)===h.degree||
      !isAlgebraicEquation(factor)&&separatedIrreducible(factor,{left:400000});
    if(!certified)warning??='代数因子的不可约性未能认证';
    factors.push({equation:factor,multiplicity});
  }
  if(rest.degree){
    factors.push({equation:rest,multiplicity:1});
    if(rest.degree>1)warning??='代数因子尚未完全分解';
  }else if(rest.terms.length!==1||rest.terms[0].coefficient!=='1')throw new Error('代数分解标量回验失败');
  return {scalar,factors,complete:!warning,warning};
}

// When distinct K-factors have the same rational norm, separate their
// conjugates by a K-linear diagonal change of variables. This keeps the
// support sparse, including in the inverse transformation. An unlucky
// change is discarded, never used as evidence of irreducibility.
function rescale(e:Equation,scales:string[],inverse:boolean){
  const field=selectedField([...scales,...e.terms.map(t=>t.coefficient)]);
  const steps=scales.map(s=>{
    const c=field.read(s);
    if(field.zero(c))throw new Error('系数域换基退化');
    return inverse?field.div([one],c):c;
  });
  return {degree:e.degree,terms:e.terms.map(t=>{
    let v=field.read(t.coefficient);
    for(const [i,n] of t.powers.entries())for(let k=0;k<n;k++)v=field.mul(v,steps[i]);
    return {...t,coefficient:field.encode(v)};
  })};
}

export function algebraicFactors(e:Equation,rationalFactors:(e:Equation)=>FormFactors,proofWork=proofBudget()):FormFactors{
  const field=selectedField(e.terms.map(t=>t.coefficient)),dimension=field.dimension;
  if(e.degree<=2||dimension*e.degree>12){
    try{
      const split=fieldLayers(e,field,h=>{
        if(!isAlgebraicEquation(h)){
          const proof=certifyReduction(h,proofWork);
          if(proof?.absolute||h.degree>12)return proof;
          const result=rationalFactors(h);
          if(result.complete)return result.factors;
          return;
        }
        const result=certifyAlgebraicForm(h,proofWork);
        if(result?.multiplicity===1)return result.proof;
      });
      if(split)return split;
    }catch{/* An unsuccessful line or excessive arithmetic is not a certificate. */}
  }
  const {form,scalar}=normalize(e);
  const direct=splitNorm(form.real,scalar,rationalFactors,dimension);
  if(direct.complete||dimension<2||e.degree*dimension>256||e.terms.length*dimension**2>3000)return direct;
  for(const step of [1,2]){
    try{
      const scales=[0,1,2,3].map(i=>i?field.encode([one,[BigInt(i*step),1n]]):'1');
      const changed=normalize(rescale(form.real,scales,false));
      const split=splitNorm(changed.form.real,changed.scalar,rationalFactors,dimension);
      if(!split.complete)continue;
      let rest=form.real;
      const factors=split.factors.map(({equation,multiplicity})=>{
        const h=normalize(rescale(equation,scales,true)).form.real;
        for(let i=0;i<multiplicity;i++){
          const q=divideAlgebraic(rest,h);
          if(!q)throw new Error('系数域换基后整除校验失败');
          rest=q;
        }
        return {equation:h,multiplicity};
      });
      if(!rest.degree&&rest.terms.length===1&&rest.terms[0].coefficient==='1')return {scalar,factors,complete:true};
    }catch{/* Keep the verified, possibly incomplete direct decomposition. */}
  }
  return direct;
}
