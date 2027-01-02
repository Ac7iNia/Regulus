import type {Equation} from '@projective3d/contracts';
import {formEquation,formGcd,formPolynomial,formQuotient,squareFreeForm} from './common-surface.ts';
import {equationMemo,frameRevision,matchesRows,rowRevision} from './equation-revision.ts';
import {liftTerms} from './homogenize.ts';
import {modularSplit} from './form-factors-modular.ts';
import {singlePencilOrbit} from './form-factors-power-pencil.ts';
import {binaryOrbits,highFactors} from './form-factors-high.ts';
import {certifyAlgebraicForm,certifyReduction,proofBudget,type ReductionProof} from './form-factors-proof.ts';
import {algebraicFactors,divideAlgebraic} from './form-factors-norm.ts';
import {squareFreeOnLine} from './form-factors-residue.ts';
import {Ring,ringBudgetActive} from './ideal.ts';
import {linearFactors} from './linear-factors.ts';
import {coefficient,times,type Polynomial,type Rational as Q} from './polynomial.ts';
import {quadricProducts} from './quadric-products.ts';
import {difference,divide,negate,zero} from './roots.ts';
import {squareRoot} from './section-elimination.ts';
import {rational} from './selected-field.ts';

type Factor={equation:Equation;multiplicity:number;proof?:ReductionProof};
export type FormFactors={factors:Factor[];scalar:string;complete:boolean;warning?:string};
type Work={left:number};
const results=equationMemo(calculateFactors,f=>f.factors.map(row=>row.equation));
export const peekFormFactors=(e:Equation)=>results.peek(e,liftTerms(e));

// An internal fourth variable with exponent zero also covers ternary
// sections. No world substitution or dehomogenization takes place here.
function validate(e:Equation){
  const n=e.terms[0]?.powers.length??4;
  if(!Number.isSafeInteger(e.degree)||e.degree<0||e.degree>256||e.terms.length>65536)
    throw new Error('齐次式分解超出预算');
  if(n!==3&&n!==4)throw new Error('需三元或四元齐次式');
  for(const {powers,coefficient:c} of e.terms){
    if(powers.length!==n||powers.some(k=>!Number.isSafeInteger(k)||k<0)||powers.reduce((s,k)=>s+k,0)!==e.degree)
      throw new Error('齐次式次数不一致');
    if(c.length>2500)throw new Error('齐次式系数超出预算');
    if(!rational.test(c)&&!/(?:sqrt|alg)\(/.test(c))throw new Error('无效的齐次式系数');
  }
  return {degree:e.degree,terms:n===4?e.terms:e.terms.map(t=>({...t,powers:[...t.powers,0]}))};
}
const algebraic=(e:Equation)=>e.terms.some(t=>/(?:sqrt|alg)\(/.test(t.coefficient));
function restore(f:Equation,input:Equation):Equation{
  const terms=input.terms[0].powers.length===4?f.terms:f.terms.map(t=>({...t,powers:t.powers.slice(0,3)}));
  return input.frame?{degree:f.degree,terms,frame:input.frame}:{degree:f.degree,terms};
}
export function divideForm(e:Equation,divisor:Equation):Equation|undefined{
  if(frameRevision(e.frame)!==frameRevision(divisor.frame)||
    e.terms[0]?.powers.length!==divisor.terms[0]?.powers.length)return;
  try{
    const a=validate(e),b=validate(divisor);
    if(algebraic(a)||algebraic(b)){
      const q=divideAlgebraic(a,b);
      return q&&restore(q,e);
    }
    const f=formPolynomial(a),h=formPolynomial(b);
    if(!f.size||!h.size)return;
    const q=formQuotient(formEquation(f),formEquation(h),{left:400000});
    if(q)return restore(q,e);
  }catch{/* An undefined result gives no certificate of divisibility. */}
}

// For a large perfect power the gcd with its derivative is nearly as
// expensive as the expanded form. Try a small monic base directly. The
// leading term of F-B^m determines the next missing term of B uniquely.
function perfectPower(f:Equation,work:Work):Factor|undefined{
  const ring=new Ring([...'xyzw']),source=formPolynomial(f),lead=f.terms[0].powers;
  const start=work.left;
  function mul(a:Polynomial,b:Polynomial){
    work.left-=1+a.size*b.size;
    if(work.left<0||start-work.left>50000)throw new Error('幂分解超出预算');
    return ring.mul(a,b);
  }
  for(let d=1;d<=4&&2*d<=f.degree;d++){
    const m=f.degree/d;
    if(!Number.isInteger(m)||lead.some(n=>n%m))continue;
    const head=lead.map(n=>n/m);
    let base=ring.term(head);
    for(;;){
      let power=ring.scalar(),term=base;
      for(let n=m;n>0;n>>=1){
        if(n&1)power=mul(power,term);
        if(n>1)term=mul(term,term);
      }
      const rest=ring.sub(source,power);
      if(!rest.size)return {equation:formEquation(base),multiplicity:m};
      const next=ring.leading(rest),powers=next.powers.map((n,i)=>n-(m-1)*head[i]);
      if(powers.some(n=>n<0)||base.has(powers.join()))break;
      base=ring.sum(base,ring.term(powers,divide(next.value,[BigInt(m),1n])));
    }
  }
}

// Merge known divisors back into their square-free layers. Sorting and
// splitting the original layers keeps existing component slots stable.
function mergeLayers(result:Factor[],known:Factor[]){
  const ring=new Ring([...'xyzw']);
  for(const factor of known){
    const same=result.find(layer=>layer.multiplicity===factor.multiplicity);
    if(!same)result.push(factor);
    else same.equation=formEquation(ring.mul(formPolynomial(same.equation),formPolynomial(factor.equation)));
  }
  return result.sort((a,b)=>a.multiplicity-b.multiplicity);
}

// Yun's square-free layers. At step m the support contains every factor of
// multiplicity >=m once, and the other copy has multiplicity reduced by m.
function layers(f:Equation,work:Work):Factor[]{
  if(f.degree>=4){
    // Strip the maximal coordinate monomial before interpolation. Its
    // multiplicities follow directly from the support. Put each axis back
    // into its square-free layer so the usual ordering of lines is kept.
    const minimum=[0,1,2,3].map(i=>Math.min(...f.terms.map(t=>t.powers[i])));
    const degree=f.degree-minimum.reduce((s,n)=>s+n,0);
    if(degree<f.degree){
      const terms=f.terms.map(t=>({...t,powers:t.powers.map((n,i)=>n-minimum[i])}));
      const result=degree?layers({degree,terms},work):[];
      return mergeLayers(result,minimum.flatMap((multiplicity,i)=>{
        const powers=minimum.map((_,j)=>Number(i===j));
        return multiplicity?[{equation:{degree:1,terms:[{powers,coefficient:'1'}]},multiplicity}]:[];
      }));
    }
    if(squareFreeOnLine(f,work))return [{equation:f,multiplicity:1}];
    let power:Factor|undefined;
    try{power=perfectPower(f,work);}catch{/* Fall back to the derivative gcd. */}
    if(power){
      const {equation,multiplicity:m}=power;
      return layers(equation,work).map(layer=>({...layer,multiplicity:layer.multiplicity*m}));
    }
    // A repeated oblique plane can obscure a perfect power of a low-degree
    // nonlinear form. Remove certified rational lines before the costly gcd.
    if(f.degree>12&&f.degree<=36){
      const {factors,remainder}=linearFactors(formPolynomial(f),work.left);
      if(factors.length){
        const q=formEquation(remainder,true);
        return mergeLayers(q.degree?layers(q,work):[],factors.map(({polynomial,multiplicity})=>
          ({equation:formEquation(polynomial,true),multiplicity})));
      }
    }
  }
  return squareFreeLayers(f,work);
}

function squareFreeLayers(f:Equation,work:Work):Factor[]{
  const out:Factor[]=[];
  function exact(a:Equation,b:Equation){
    const q=formQuotient(a,b,work);
    if(!q)throw new Error('重因子整除校验失败');
    return q;
  }
  let support=squareFreeForm(f,work);
  if(support.degree===f.degree)return [{equation:f,multiplicity:1}];
  let rest=exact(f,support);
  for(let m=1;m<=f.degree;m++){
    // For a long run of equal square-free supports the entire smaller
    // polynomial divides the larger one. Avoid interpolating a known gcd.
    if(rest.degree>=support.degree&&rest.terms.length>=64){
      const q=formQuotient(rest,support,work);
      if(q){rest=q;continue;}
    }
    const next=rest.degree?formGcd([support,rest],work):undefined;
    if(!next){
      if(rest.degree)throw new Error('重因子分层校验失败');
      out.push({equation:support,multiplicity:m});
      return out;
    }
    if(support.degree>next.degree)out.push({equation:exact(support,next),multiplicity:m});
    rest=exact(rest,next);
    support=next;
  }
  throw new Error('重因子次数不一致');
}

// A reducible even monic quartic with nonzero constant has a pair of
// quadratic factors (a linear root brings its opposite). Comparing the
// odd coefficients gives either two even factors or equal constants.
// This also covers irreducible biquadratic extensions with no prime of
// irreducible reduction. A square-root budget refusal proves nothing.
function irreducibleBiquadratic(f:Equation){
  if(f.degree!==4||f.terms[0].coefficient!=='1')return false;
  const axes=[0,1,2,3].filter(i=>f.terms.some(t=>t.powers[i]));
  if(axes.length!==2||f.terms.some(t=>t.powers[axes[0]]%2))return false;
  const bottom=f.terms.at(-1)!;
  if(f.terms[0].powers[axes[0]]!==4||bottom.powers[axes[1]]!==4)return false;
  const a=f.terms.length===3?coefficient(f.terms[1].coefficient):zero,b=coefficient(bottom.coefficient);
  const within=(q:Q)=>q.every(n=>n.toString(2).length<=512);
  const delta=difference(times(a,a),times([4n,1n],b));
  if(!within(delta)||!within(b)||!delta[0]||squareRoot(delta))return false;
  const c=squareRoot(b);
  if(!c)return true;
  return [c,negate(c)].every(r=>{
    const d=difference(times([2n,1n],r),a);
    return within(d)&&!!d[0]&&!squareRoot(d);
  });
}

function split(e:Equation,m:number,out:Factor[],work:Work):string|undefined{
  if(e.degree===1){out.push({equation:e,multiplicity:m});return;}
  const {factors,remainder,warning}=linearFactors(formPolynomial(e),work.left);
  for(const h of factors)out.push({equation:formEquation(h.polynomial,true),multiplicity:m*h.multiplicity});
  const residual=formEquation(remainder,true);
  if(!residual.degree)return warning;
  const binary=binaryOrbits(residual,work);
  if(binary){
    for(const item of binary)out.push({...item,multiplicity:m});
    return;
  }
  // Without a linear factor, quadratics and cubics are irreducible over Q.
  let issue=warning;
  if(warning||residual.degree>=4){
    let parts:Equation[]|null|undefined;
    try{
      if(!warning&&residual.degree===4){
        const pair=quadricProducts(remainder);
        if(pair?.length===2)parts=pair.map(p=>formEquation(p,true));
      }
      parts??=irreducibleBiquadratic(residual)||singlePencilOrbit(remainder,residual.degree)?
        null:modularSplit(residual,work);
      issue=parts===undefined?warning??'高次余式尚未完成有理分解':undefined;
    }catch(error){
      issue=error instanceof Error?error.message:'有理分解未完成';
    }
    if(parts){
      for(const part of parts){
        const message=split(part,m,out,work);
        issue??=message;
      }
      return issue;
    }
  }
  out.push({equation:residual,multiplicity:m});
  return issue;
}

function decompose(e:Equation,proofWork=proofBudget()):FormFactors{
  const input=validate(e);
  const small=(p:Equation)=>decompose(p,proofWork);
  const prove=(p:Equation)=>p.degree>=8&&p.terms.length>=24?certifyReduction(p,proofWork):undefined;
  if(algebraic(input)){
    if(input.terms.length<2)throw new Error('代数单项式尚未分解');
    if(input.degree>=4&&input.terms.length>=3){
      const certified=certifyAlgebraicForm(input,proofWork);
      if(certified){
        const {equation,scalar,proof,multiplicity}=certified;
        return {scalar,complete:true,factors:[{equation:restore(equation,e),multiplicity,proof}]};
      }
    }
    const result=algebraicFactors(input,small,proofWork);
    for(const item of result.factors)item.equation=restore(item.equation,e);
    return result;
  }
  const source=formPolynomial(input);
  if(!source.size)return {factors:[],complete:false,scalar:'0',warning:'零式没有有限因子分解'};
  const scalar=formEquation(source).terms[0].coefficient;
  if(!e.degree)return {factors:[],complete:true,scalar};
  const normalized=formEquation(source,true);
  if(e.degree>36||source.size>1200){
    const result=highFactors(normalized,small,squareFreeLayers,prove);
    for(const item of result.factors)item.equation=restore(item.equation,e);
    return {...result,scalar};
  }
  const factors:Factor[]=[],work={left:400000};
  let warning:string|undefined;
  const proof=prove(normalized);
  if(proof)factors.push({equation:normalized,multiplicity:1,proof});
  else for(const layer of layers(normalized,work)){
    const reduced=layer.equation.degree<normalized.degree&&prove(layer.equation);
    if(reduced){factors.push({...layer,proof:reduced});continue;}
    const issue=split(layer.equation,layer.multiplicity,factors,work);
    warning??=issue;
  }
  const ring=new Ring([...'xyzw']);
  let check=ring.scalar(coefficient(scalar));
  for(const factor of factors){
    const p=formPolynomial(factor.equation);
    for(let i=0;i<factor.multiplicity;i++)check=ring.mul(check,p);
    factor.equation=restore(factor.equation,e);
  }
  if(ring.sub(check,source).size)throw new Error('齐次式分解乘回校验失败');
  return {factors,scalar,complete:!warning,warning};
}

/** Complete means irreducible factors over the input coefficient field.
 * An unresolved residual is
 * retained in factors, so scalar times the product still equals the input. */
export function factorForm(e:Equation):FormFactors{
  if(ringBudgetActive())return calculateFactors(e);
  return results(e,liftTerms(e));
}
// Preview may materialize the identical world restriction on every
// drag tick. Keep just one small, private rational product, including
// its exact residual and warning. No exceptions, local frames, selected
// embeddings, pending lifts or request-metered computations enter it.
let last:{degree:number;rows:ReturnType<typeof rowRevision>;result:FormFactors}|undefined;
function productInput(e:Equation){
  if(ringBudgetActive()||e.frame||e.sourceChart||liftTerms(e)||e.degree<5||e.degree>12)return;
  const {degree,terms}=e;
  if(!terms.length||terms.length>128)return;
  const copy:Equation['terms'][number][]=[];
  for(const {coefficient,powers} of terms){
    if(coefficient.length>128||!rational.test(coefficient)||powers.length!==3&&powers.length!==4)return;
    copy.push({coefficient,powers:Array.from(powers)});
  }
  // Match and decompose the same private snapshot. A moving getter
  // cannot supply one set of exponents for the key and another for
  // the computation stored under that key.
  if(e.degree!==degree||!matchesRows(copy,rowRevision(e.terms)))throw new Error('齐次式在读取期间发生变化');
  return {degree,terms:copy};
}
function calculateFactors(e:Equation):FormFactors{
  let result:FormFactors;
  try{
    const small=productInput(e);
    if(small&&last?.degree===small.degree&&matchesRows(small.terms,last.rows))
      result=structuredClone(last.result);
    else{
      result=decompose(small??e);
      if(small&&result.factors.length&&
        result.factors.reduce((n,f)=>n+f.equation.terms.reduce((m,t)=>m+64+t.coefficient.length,0),0)<=65536)
        last={degree:small.degree,rows:rowRevision(small.terms),result:structuredClone(result)};
    }
  }
  catch(error){
    result={factors:[{equation:e,multiplicity:1}],complete:false,scalar:'1',
      warning:error instanceof Error?error.message:'齐次式分解未完成'};
  }
  // The memo rechecks editable equations and their frames. Witnesses
  // are generated here and reused as evidence by plane components.
  // Freeze their nested arrays too, including after a cache clone.
  for(const row of result.factors){
    const {proof}=row;
    if(proof){
      for(const probe of proof.lines){
        Object.freeze(probe.line);
        Object.freeze(probe.degrees);
        Object.freeze(probe);
      }
      Object.freeze(proof.lines);
      if(proof.image){
        Object.freeze(proof.image.roots);
        Object.freeze(proof.image);
      }
      Object.freeze(proof);
    }
    Object.freeze(row);
  }
  Object.freeze(result.factors);
  return Object.freeze(result);
}
