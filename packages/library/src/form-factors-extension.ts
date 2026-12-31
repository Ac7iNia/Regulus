import type {Equation} from '@projective3d/contracts';
import {selectedField} from './equations.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,times} from './polynomial.ts';
import {add,divide,encode,negate,one,trim,zero,type Poly} from './roots.ts';
import {rational} from './selected-field.ts';

export type ComplexForm={real:Equation;imaginary:Equation};
type Pair=[Poly,Poly];
type Term={powers:number[];value:Pair};
type Form=Map<string,Term>;

// One selected real embedding for both parts of both operands. Conjugation
// only changes the imaginary sign, including for real algebraic coefficients.
export function extensionForms(coefficients:string[]){
  const field=coefficients.every(s=>rational.test(s))?undefined:selectedField(coefficients);
  let work=500000;
  function charge(n:number){
    if((work-=n)<0)throw new Error('复系数分解超出运算预算');
  }
  const read=(s:string)=>field?field.read(s):trim([coefficient(s)]);
  const text=(p:Poly)=>field?field.encode(p):encode(p[0]??zero);
  const empty=(p:Poly)=>field?field.zero(p):!p.length;
  function product(x:Poly,y:Poly){
    if(!x.length||!y.length)return [];
    charge(x.length*y.length);
    return field?field.mul(x,y):trim([times(x[0],y[0])]);
  }
  function inverse([x,y]:Pair):Pair{
    const norm=add(product(x,x),product(y,y));
    if(empty(norm))throw new Error('复系数不能除以零');
    const div=(a:Poly)=>!a.length?[]:field?field.div(a,norm):[divide(a[0],norm[0])];
    return [div(x),div(y.map(negate))];
  }
  const mul=([x,y]:Pair,[u,v]:Pair):Pair=>[
    add(product(x,u),product(y,v).map(negate)),add(product(x,v),product(y,u))];
  function put(p:Form,powers:number[],[x,y]:Pair){
    const key=powers.join(),prev=p.get(key)?.value;
    if(prev){x=add(prev[0],x);y=add(prev[1],y);}
    if(x.some(oversizedCoefficient)||y.some(oversizedCoefficient))throw new Error('复系数超出位长预算');
    if(empty(x)&&empty(y))p.delete(key);
    else p.set(key,{powers,value:[x,y]});
    if(p.size>8192)throw new Error('复系数多项式超出项数预算');
  }
  function parse(f:ComplexForm){
    if(f.real.degree!==f.imaginary.degree||f.real.degree>256)throw new Error('复系数齐次式次数无效');
    const p:Form=new Map();
    for(const [i,e] of [f.real,f.imaginary].entries())for(const t of e.terms){
      const c=read(t.coefficient);
      put(p,[...t.powers],i?[[],c]:[c,[]]);
    }
    if(!p.size)throw new Error('零式没有确定的截线分量');
    return p;
  }
  function leading(p:Form){
    charge(p.size);
    let first:Term|undefined;
    for(const t of p.values()){
      if(!first){first=t;continue;}
      for(let i=0;i<t.powers.length;i++){
        if(t.powers[i]===first.powers[i])continue;
        if(t.powers[i]>first.powers[i])first=t;
        break;
      }
    }
    return first!;
  }
  function asForm(p:Form,degree:number):ComplexForm{
    const part=(i:number):Equation=>({degree,terms:[...p.values()].flatMap(t=>{
      const c=text(t.value[i]);
      return c==='0'?[]:[{powers:t.powers,coefficient:c}];
    })});
    return {real:part(0),imaginary:part(1)};
  }
  function quotient(f:ComplexForm,g:ComplexForm){
    const r=parse(f),h=parse(g),q:Form=new Map();
    const lead=leading(h),rec=inverse(lead.value);
    while(r.size){
      const top=leading(r),powers=top.powers.map((x,i)=>x-lead.powers[i]);
      if(powers.some(x=>x<0))return;
      const c=mul(top.value,rec);
      put(q,powers,c);
      const negative:Pair=[c[0].map(negate),c[1].map(negate)];
      for(const t of h.values())put(r,t.powers.map((x,i)=>x+powers[i]),mul(t.value,negative));
      if(r.has(top.powers.join()))throw new Error('复系数整除回验失败');
    }
    return asForm(q,f.real.degree-g.real.degree);
  }
  function monic(f:ComplexForm){
    const p=parse(f),lead=leading(p);
    const rec=inverse(lead.value);
    const out:Form=new Map();
    for(const t of p.values())put(out,t.powers,t===lead?[[one],[]]:mul(t.value,rec));
    return {form:asForm(out,f.real.degree),scalar:text(lead.value[0])};
  }
  function norm(f:ComplexForm){
    const a=parse(f),out:Form=new Map();
    charge(a.size*a.size);
    for(const s of a.values())for(const t of a.values()){
      const value=add(product(s.value[0],t.value[0]),product(s.value[1],t.value[1]));
      put(out,s.powers.map((n,i)=>n+t.powers[i]),[value,[]]);
    }
    return asForm(out,2*f.real.degree).real;
  }
  return {quotient,monic,norm,field};
}

export const realForm=(real:Equation):ComplexForm=>({real,imaginary:{degree:real.degree,terms:[]}});
export function divideComplex(f:ComplexForm,g:ComplexForm){
  if(f.real.degree<=g.real.degree)return;
  const entries=[f.real,f.imaginary,g.real,g.imaginary].flatMap(e=>e.terms.map(t=>t.coefficient));
  return extensionForms(entries).quotient(f,g);
}
