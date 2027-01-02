import {mathLimits,type Equation,type ExactComplexInput} from '@projective3d/contracts';
import {formPolynomial} from './common-surface.ts';
import {complexSlots} from './complex-roots.ts';
import {CoefficientField,isAlgebraicEquation} from './equations.ts';
import {absoluteFactors} from './form-factors-absolute.ts';
import {extensionForms,realForm,type ComplexForm} from './form-factors-extension.ts';
import {quadraticLift} from './form-factors-quadratic-lift.ts';
import {coefficientNorm,divideAlgebraic} from './form-factors-norm.ts';
import {irreducibleSectionImage} from './form-factors-section.ts';
import {coefficientImages,imagePrimes} from './form-factors-specialize.ts';
import {residueField} from './form-factors-residue.ts';
import {Ring,withRingBudget} from './ideal.ts';
import {coefficient,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,compare,decompose,encode,isolatedCoordinates,negate,one,scale,trim,valueAt,zero,type Poly} from './roots.ts';
import {interpolationQuotient,residueProduct} from './selected-quotient.ts';
import {rational} from './selected-field.ts';
import {echelon} from './trace-quotient.ts';

type Factor={form:ComplexForm;multiplicity:number};
type Orbit={degree:number;modulus:Poly;coefficients:P[];multiplicity:number};
const total=(h:readonly number[])=>h.reduce((s,k)=>s+k,0);

// Pick a chart which omits no component at infinity. Its affine
// factors homogenize uniquely, since none is divisible by the pivot.
function chart(r:Ring,e:Equation,selected:boolean){
  const terms=[...formPolynomial(e).values()];
  if(terms.some(t=>t.powers.length!==4||total(t.powers)!==e.degree))return;
  const axes=r.names.map((_,i)=>i).filter(i=>terms.some(t=>t.powers[i]));
  if(axes.length!==3||terms.length>1200||e.degree>64)return;
  const available=axes.filter(i=>terms.some(t=>!t.powers[i]));
  // Among pure powers, remove the one that minimizes the sum of
  // affine term degrees. A pivot dividing the form is never eligible.
  const pure=available.filter(i=>terms.some(t=>t.powers[i]===e.degree));
  const removed=(i:number)=>terms.reduce((s,t)=>s+t.powers[i],0);
  // The norm of a selected equation must later rejoin its original
  // coefficient field. Preserve the existing pivot for that embedding.
  if(!selected)pure.sort((i,j)=>removed(j)-removed(i));
  const pivot=pure[0]??available[0];
  if(pivot===undefined)return;
  const active=axes.filter(i=>i!==pivot);
  const ring=r.fork(active.map(i=>r.names[i])),p:P=new Map();
  for(const {powers,value} of terms){
    const h=active.map(i=>powers[i]);
    p.set(h.join(),{powers:h,value});
  }
  const result=absoluteFactors(ring,p);
  if(!result.complete)return;
  const factors:Orbit[]=[];
  let weight=0;
  for(const {row,coefficients,modulus,multiplicity} of result.factors){
    const d=Math.max(...[...row.values()].map(t=>total(t.powers)));
    const degree=d/(modulus.length-1);
    if(!Number.isSafeInteger(degree)||degree<1)return;
    const lift=(part:P)=>{
      const f:P=new Map();
      for(const {powers,value} of part.values()){
        const k=degree-total(powers);
        if(k<0)throw new Error('截线因子齐次次数不一致');
        const h=r.names.map(()=>0);
        h[pivot]=k;
        active.forEach((i,j)=>{h[i]=powers[j];});
        r.append(f,h,value);
      }
      return f;
    };
    factors.push({degree,coefficients:coefficients.map(lift),modulus,multiplicity});
    weight+=d*multiplicity;
  }
  if(weight===e.degree)return factors;
}

// A residue separating the logarithmic forms can have very high
// coefficients. Try coordinates of the monic factor as a new primitive
// element. Require a full power basis and replay every coordinate map.
function rebase(r:Ring,f:Poly,coordinates:Poly[]){
  const n=f.length-1;
  if(n<3||n>8)return {f,coordinates};
  const sparse=(p:Poly)=>new Map(p.flatMap((q,i)=>q[0]?[[i,q] as const]:[]));
  const cost=f.map(encode).join().length,seen=new Set<string>();
  const binomial=!compare(f[n],one)&&f.slice(1,n).every(q=>!q[0]);
  for(const t of coordinates)if(t.length>=2){
    // Charge the first power step up front. In Q[T]/(T^n+c) the
    // characteristic polynomial of multiplication by t has coefficient
    // -Tr(t)=-n*t[0] at degree n-1. A full power basis forces exactly
    // this polynomial. A lower-degree element cannot replace the basis.
    // Each of the n other coefficients and n separators costs >=1.
    r.spend(1+n*n);
    if(binomial&&2*n+encode(times([-BigInt(n),1n],t[0])).length>=cost)continue;
    const key=t.map(encode).join();
    if(seen.has(key))continue;
    seen.add(key);
    const reduce=echelon(r),powers:Poly[]=[];
    let power=[one];
    for(let i=0;i<n;i++){
      if(reduce(sparse(power),true))break;
      powers.push(power);
      if(i)r.spend(1+n*n);
      power=residueProduct(f,power,t);
    }
    if(powers.length!==n)continue;
    function convert(p:Poly){
      const row=reduce(sparse(p));
      if(!row)throw new Error('截线参数换基失败');
      const residual=row.reduce<Poly>((q,c,i)=>add(q,scale(powers[i],negate(c))),p);
      if(residual.length)throw new Error('截线参数回代失败');
      return row;
    }
    const g=Array<Q>(n+1).fill(zero);
    convert(power).forEach((q,i)=>g[i]=negate(q));
    g[n]=one;
    if(g.map(encode).join().length<cost)
      return {f:g,coordinates:coordinates.map(convert)};
  }
  return {f,coordinates};
}

function* candidates(r:Ring,orbit:Orbit,rationalSource:boolean){
  const {degree,modulus,coefficients}=orbit;
  const keys=[...new Set(coefficients.flatMap(p=>[...p.keys()]))];
  const powers=keys.map(key=>key.split(',').map(Number));
  const map=keys.map(key=>trim(coefficients.map(p=>p.get(key)?.value??zero)));
  r.spend((1+keys.length)*modulus.length**2);
  // A rational pivot keeps sparse conjugate coordinates sparse across
  // changes of frame. Dividing by a generic field element can turn
  // every coefficient into a full vector of dimension deg(modulus).
  const pivot=map.find(q=>q.length===1)??map[0];
  const inverse=interpolationQuotient(modulus,[one],pivot);
  const normalized=map.map(q=>residueProduct(modulus,q,inverse));
  const unit=normalized[map.indexOf(pivot)];
  if(unit.length!==1||compare(unit[0],one))throw new Error('截线因子归一化回验失败');
  const {f,coordinates}=rebase(r,modulus,normalized);
  const replay=rationalSource&&f.length>=4;
  const direct=coordinates.findIndex(q=>q.length===2&&!q[0][0]&&
    (q[1][0]===1n||q[1][0]===-1n)&&q[1][1]===1n);
  function verified(values:ExactComplexInput[],parameter:ExactComplexInput){
    if(!replay)return false;
    // Prefer an already lifted coordinate if it equals +/- T. In
    // particular this shares the new generator after quadraticLift.
    if(direct>=0){
      const z=values[direct];
      const opposite=(s:string)=>s==='0'?s:'-('+s+')';
      parameter=coordinates[direct][1][0]>0n?z:typeof z==='string'?opposite(z):[opposite(z[0]),opposite(z[1])];
    }
    const entries=[...values,parameter].flatMap(v=>typeof v==='string'?[v]:[v[0],v[1]]);
    let match:boolean;
    try{match=extensionForms(entries).orbitImage(f,coordinates,parameter,values);}
    catch(error){
      // A parameter can require a larger compositum than its images.
      // In that case retain the direct division of the actual form.
      if(!(error instanceof Error)||error.constructor!==Error)throw error;
      return false;
    }
    if(!match)throw new Error('截线轨道的系数嵌入回代失败');
    return true;
  }
  function form(values:ExactComplexInput[]):ComplexForm{
    const part=(j:number):Equation=>({degree,terms:values.flatMap((c,i)=>{
      const coefficient=typeof c==='string'?j?'0':c:c[j];
      return coefficient==='0'?[]:[{powers:powers[i],coefficient}];
    })});
    return {real:part(0),imaginary:part(1)};
  }
  const {roots,factors}=decompose(f);
  const project=isolatedCoordinates(factors,coordinates);
  const parameter=replay&&direct<0?isolatedCoordinates(factors,[[zero,one]]):undefined;
  for(const {interval:[lo,hi]} of roots){
    const values=compare(lo,hi)?project(1,encode(lo),encode(hi)):coordinates.map(q=>encode(valueAt(q,lo)));
    if(!values)throw new Error('截线实嵌入超出编码预算');
    const h=form(values);
    const root=parameter?.(1,encode(lo),encode(hi))?.[0];
    yield {forms:[h],verified:(direct>=0||!!root)&&verified(values,root??'0')};
  }
  for(const layer of factors)if(layer.nonReal){
    const pairs=complexSlots(layer,coordinates,{mode:'extended',ring:r});
    if(pairs.length!==layer.nonReal)throw new Error('截线非实嵌入数不一致');
    for(let i=0;i<pairs.length;i+=2){
      const values=quadraticLift(r,pairs[i].coordinates);
      const h=form(values);
      if(!h.imaginary.terms.length)throw new Error('截线非实嵌入退化');
      const op=extensionForms([...h.real.terms,...h.imaginary.terms].map(t=>t.coefficient));
      // A separating polynomial may be reducible. Use the selected
      // factor's own coordinates so detaching and reparsing this
      // component reproduces exactly the same coefficient strings.
      const k=op.field,imaginary=h.imaginary;
      if(k instanceof CoefficientField&&k.extended){
        const canonical=(e:Equation):Equation=>({degree,terms:e.terms.flatMap(t=>{
          const coefficient=k.encode(k.read(t.coefficient));
          return coefficient==='0'?[]:[{...t,coefficient}];
        })});
        try{
          const real=canonical(h.real),image=canonical(h.imaginary);
          h.real=real;h.imaginary=image;
        }catch(error){
          // A selected encoding may exceed the source's scalar limit.
          // The original exact coordinates are still valid in that case.
          if(!(error instanceof Error)||error.constructor!==Error)throw error;
        }
        if(!h.imaginary.terms.length)throw new Error('截线非实嵌入退化');
      }
      const mate:ComplexForm={real:h.real,imaginary:{degree,terms:imaginary.terms.map(t=>
        ({...t,coefficient:op.field?op.field.encode(op.field.read(t.coefficient).map(negate)):
          encode(negate(coefficient(t.coefficient)))}))}};
      yield {forms:[h,mate],verified:verified(values,pairs[i].parameter)};
    }
  }
}

// The full norm contains every selected factor, but may also contain
// factors from unrelated embeddings. Divide the original equation in
// its selected embedding, pairing nonreal factors by exact conjugation.
// The norm multiplicity is only an upper bound on the actual order.
function split(input:Equation){
  if(!Number.isSafeInteger(input.degree)||input.degree<3||input.degree>64||input.terms.length>1200)return;
  const width=input.terms[0]?.powers.length;
  if(width!==3&&width!==4)return;
  // Setting a pivot equal to 1 is injective only on a single fixed
  // homogeneous degree. Otherwise the affine norm would certify a
  // different polynomial upon rehomogenization.
  if(input.terms.some(({powers:p})=>p.length!==width||p.some(k=>!Number.isSafeInteger(k)||k<0)||
    total(p)!==input.degree))return;
  const source:Equation={degree:input.degree,terms:width===4?input.terms:
    input.terms.map(t=>({...t,powers:[...t.powers,0]}))};
  const r=new Ring([...'xyzw']);
  const field=isAlgebraicEquation(source);
  const norm=field?coefficientNorm(source).equation:source;
  const orbits=chart(r,norm,field);
  if(!orbits)return;
  if(field&&orbits.every(o=>o.degree>=source.degree)){
    // A nonconstant divisor of the norm cannot have smaller degree
    // than its smallest absolute factor, irrespective of the embedding.
    if(!divideAlgebraic(norm,source))return;
    return [{form:realForm(input),multiplicity:1}];
  }
  const restore=(e:Equation):Equation=>({
    degree:e.degree,terms:width===4?e.terms:e.terms.map(t=>({...t,powers:t.powers.slice(0,3)})),
    ...(input.frame?{frame:input.frame}:{})
  });
  const out:Factor[]=[];
  // Different embeddings of one orbit are distinct absolute factors.
  // Distinct orbits are coprime by the certified decomposition of the
  // norm. Test each against the original separately, without adjoining
  // all previous roots to the next field. The source is real, so a
  // nonreal divisor and its exact conjugate have the same order.
  let remaining=input.degree,bytes=0;
  for(const orbit of orbits){
    if(!remaining)break;
    for(const {forms,verified} of candidates(r,orbit,!field)){
      const h=forms[0],entries=[source,h.real,h.imaginary].flatMap(e=>e.terms.map(t=>t.coefficient));
      r.spend(1+source.terms.length*(h.real.terms.length+h.imaginary.terms.length)*orbit.multiplicity);
      const multiplicity=verified?orbit.multiplicity:extensionForms(entries).realOrder(source,h,orbit.multiplicity);
      if(multiplicity)for(const {real,imaginary} of forms){
        for(const t of [...real.terms,...imaginary.terms])bytes+=64+t.coefficient.length;
        if(bytes>mathLimits.requestBytes)throw new Error('截线分量的精确编码超出预算');
        out.push({form:{real:restore(real),imaginary:restore(imaginary)},multiplicity});
      }
      remaining-=h.real.degree*multiplicity*forms.length;
      if(!remaining)break;
    }
  }
  if(remaining||
    out.reduce((sum,f)=>sum+f.form.real.degree*f.multiplicity,0)!==input.degree)return;
  return out;
}

export function geometricSection(input:Equation){
  return withRingBudget(()=>split(input));
}

// A selected real field K cannot contain i. Any good reduction of K
// extends to K[i] by choosing a square root of -1. Tag the two parts by
// distinct monomials so coefficientImages uses ONE embedding, including
// when the two parts have different sets of algebraic coefficients.
export function irreducibleComplexSection(form:ComplexForm){
  const {real,imaginary}=form,d=real.degree;
  if(!Number.isSafeInteger(d)||d<3||d>32||imaginary.degree!==d)return false;
  const terms=[...real.terms,...imaginary.terms];
  if(terms.length>1200||terms.some(t=>t.powers.length!==4||total(t.powers)!==d||
      t.powers.some(k=>!Number.isSafeInteger(k)||k<0)))return false;
  const axes=[0,1,2,3].filter(j=>terms.some(t=>t.powers[j]));
  if(axes.length!==3)return false;
  const marker=[0,1,2,3].find(j=>!axes.includes(j))!;
  const tagged:Equation={degree:d+1,terms:[real,imaginary].flatMap((part,i)=>part.terms.map(t=>{
    const powers=[...t.powers];
    powers[i?marker:axes[0]]++;
    return {...t,powers};
  }))};
  const r=new Ring(['u','v']),work={left:500000};
  const algebraic=terms.some(t=>!rational.test(t.coefficient));
  const reduce=algebraic?coefficientImages(tagged,work):undefined;
  if(algebraic&&!reduce)return false;
  let attempts=0;
  for(const p of imagePrimes){
    if(p%4!==1||p<=d+1)continue;
    const image=reduce?reduce(p)?.equation:tagged;
    if(!image)continue;
    const field=residueField(p,work);
    let root=1;
    while(root<p&&root*root%p!==p-1)root++;
    if(root===p)continue;
    const rows:{powers:number[];value:number}[]=[];
    for(const t of image.terms){
      const value=field.residue(coefficient(t.coefficient));
      if(value===undefined){rows.length=0;break;}
      const powers=[...t.powers],imag=!!powers[marker];
      powers[imag?marker:axes[0]]--;
      rows.push({powers,value:imag?root*value%p:value});
    }
    if(!rows.length)continue;
    for(const pivot of axes){
      if(!rows.some(t=>!t.powers[pivot]))continue;
      const active=axes.filter(j=>j!==pivot),q:P=new Map();
      r.spend(1+rows.length);
      for(const {powers:h,value} of rows){
        const powers=active.map(j=>h[j]),key=powers.join();
        const n=((q.get(key)?.value[0]??0n)+BigInt(value))%BigInt(p);
        if(n)q.set(key,{powers,value:[n,1n]});else q.delete(key);
      }
      if(!irreducibleSectionImage(r,q,d,p))continue;
      // A scalar complex multiple of a real form remains a real curve.
      return !!extensionForms(terms.map(t=>t.coefficient)).monic(form).form.imaginary.terms.length;
    }
    if(++attempts===3)break;
  }
  return false;
}
