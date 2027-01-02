import type {Equation} from '@projective3d/contracts';
import {CoefficientField} from './equations.ts';
import {extensionForms,type ComplexForm} from './form-factors-extension.ts';
import {add,compare,decompose,encode,isolatedCoordinates,negate,one,scale,selectedSign,trim,zero,type Poly} from './roots.ts';
import {RadicalField,rational} from './selected-field.ts';
import {certifyAlgebraic,selectedNorm} from './selected-norm.ts';

const entries=(f:ComplexForm)=>[...f.real.terms,...f.imaginary.terms].map(t=>t.coefficient);
const half=[1n,2n] as const;

// Extract the unique positive solution of a quadratic or biquadratic
// over the selected real field. A norm root from another embedding is
// insufficient, even if it is the only positive root of the norm.
function positive(field:CoefficientField|RadicalField,p:Poly[]){
  const q=field instanceof CoefficientField?selectedNorm(field,p):trim(p.map(v=>v[0]??zero));
  const rows=Array.from({length:Math.max(...p.map(t=>t.length))},(_,i)=>trim(p.map(t=>t[i]??zero)));
  const {roots,factors}=decompose(q);
  const lift=isolatedCoordinates(factors,[[zero,one]]);
  for(const {interval,multiplicity} of roots){
    const [lo,hi]=interval;
    if((compare(lo,hi)?selectedSign(q,interval,[zero,one]):lo[0])<=0n)continue;
    if(field instanceof CoefficientField&&!certifyAlgebraic(field,rows,q,interval))continue;
    if(!compare(lo,hi))return encode(lo);
    const s=lift(multiplicity,encode(lo),encode(hi))?.[0];
    if(s)return s;
  }
  throw new Error('复二次式的根未在指定嵌入中分离');
}

// Complete the square before taking a norm. For sqrt(a+i b)=u+i v,
// b!=0 gives u^4-a*u^2-b^2/4=0 and v=b/(2u). This avoids isolating
// all nonreal conjugates of the norm of a norm.
export function complexLinearFactors(input:ComplexForm){
  const d=input.real.degree;
  if(d!==input.imaginary.degree||d!==1&&d!==2)return;
  for(const term of [...input.real.terms,...input.imaginary.terms]){
    if(term.powers.length!==4||term.powers.some(k=>!Number.isSafeInteger(k)||k<0)||
      term.powers.reduce((n,k)=>n+k,0)!==d)return;
  }
  const source=entries(input);
  const {form}=extensionForms(source).monic(input);
  if(!form.imaginary.terms.length)return;
  const divide=(f:ComplexForm,g:ComplexForm)=>extensionForms([...entries(f),...entries(g)]).quotient(f,g);
  if(d===1)return divide(input,form)?[{form,multiplicity:1}]:undefined;
  const terms=[...form.real.terms,...form.imaginary.terms];
  const axes=[0,1,2,3].filter(i=>terms.some(t=>t.powers[i]));
  if(axes.length!==2||!terms.some(t=>t.powers[axes[0]]===2))return;
  const [x,y]=axes;
  const values=entries(form);
  const field=values.every(s=>rational.test(s))?new RadicalField(new Set()):new CoefficientField(values);
  const get=(e:Equation,n:number)=>field.read(e.terms.find(t=>t.powers[y]===n)?.coefficient??'0');
  const h=scale(get(form.real,1),half),k=scale(get(form.imaginary,1),half);
  const a=add(add(field.mul(h,h),field.mul(k,k).map(negate)),get(form.real,2).map(negate));
  const b=add(scale(field.mul(h,k),[2n,1n]),get(form.imaginary,2).map(negate));
  const imag=field.zero(b)&&field.sign(a)<0n;
  const root=field.zero(b)?field.zero(a)?'0':positive(field,[imag?a:a.map(negate),[],[one]]):
    positive(field,[scale(field.mul(b,b),[-1n,4n]),[],a.map(negate),[],[one]]);
  const coords=[h,k,b].map(c=>field.encode(c));
  const joint=extensionForms([...coords,root]);
  const target=joint.field??new RadicalField(new Set());
  const [re,im,t,v]=[...coords,root].map(c=>target.read(c));
  const u=imag?[]:v;
  const w=imag?v:target.zero(t)?[]:target.div(scale(t,half),v);
  const term=(axis:number,c:string)=>c==='0'?[]:[{powers:[0,1,2,3].map(i=>Number(i===axis)),coefficient:c}];
  const first:ComplexForm={
    real:{degree:1,terms:[...term(x,'1'),...term(y,target.encode(add(re,u)))]},
    imaginary:{degree:1,terms:term(y,target.encode(add(im,w)))}
  };
  const rest=divide(input,first);
  if(!rest)return;
  const second=extensionForms(entries(rest)).monic(rest).form;
  if(!divide(rest,second))return;
  if(field.zero(a)&&field.zero(b)){
    if(!divide(rest,first))return;
    return [{form:first,multiplicity:2}];
  }
  return [{form:first,multiplicity:1},{form:second,multiplicity:1}];
}
