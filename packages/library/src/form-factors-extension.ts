import type {Equation,ExactComplexInput} from '@projective3d/contracts';
import {CoefficientField,selectedField} from './equations.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,plus,times,type Rational as Q} from './polynomial.ts';
import {add,divide,encode,negate,one,scale,trim,zero,type Poly} from './roots.ts';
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
  const supports=new WeakMap<Poly,(readonly [number,Q])[]>();
  function sparse(p:Poly){
    let row=supports.get(p);
    if(!row){
      charge(p.length);
      row=p.flatMap((v,i)=>v[0]?[[i,v] as const]:[]);
      supports.set(p,row);
    }
    return row;
  }
  const modulus=field instanceof CoefficientField&&field.f.at(-1)?.[0]===1n&&field.f.at(-1)?.[1]===1n?
    sparse(field.f.slice(0,-1)):undefined;
  // The real and imaginary coordinates of quadratic projections often
  // occupy only one residue class of powers. Multiply only nonzero
  // entries and charge the two scans, the convolution and every
  // nonzero step of monic reduction, all on the same arithmetic meter.
  function sparseProduct(x:Poly,y:Poly,n:number){
    charge(x.length+y.length);
    const a=sparse(x),b=sparse(y),out=Array<Q>(x.length+y.length-1).fill(zero);
    charge(a.length*b.length);
    const append=(i:number,q:Q)=>{
      out[i]=plus(out[i],q);
      if(oversizedCoefficient(out[i]))throw new Error('复系数超出位长预算');
    };
    for(const [i,u] of a)for(const [j,v] of b)append(i+j,times(u,v));
    while(out.length>n){
      const c=negate(out.pop()!);
      if(!c[0])continue;
      charge(modulus!.length);
      for(const [j,v] of modulus!)append(out.length-n+j,times(c,v));
    }
    return trim(out);
  }
  function product(x:Poly,y:Poly){
    if(!x.length||!y.length)return [];
    if(modulus&&field&&modulus.length*3<field.dimension&&x.length*y.length>=128)
      return sparseProduct(x,y,field.dimension);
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
  // A homomorphism from Q[T]/(f) is fixed by one root. Verify the
  // root AND all displayed coefficient maps in one selected field.
  // The original exact norm identity then specializes to this factor
  // with its certified multiplicity, without repeated long division.
  function orbitImage(f:Poly,rows:Poly[],parameter:ExactComplexInput,values:ExactComplexInput[]){
    if(rows.length!==values.length||f.length<2)return false;
    const pair=(z:ExactComplexInput):Pair=>typeof z==='string'?[read(z),[]]:[read(z[0]),read(z[1])];
    const root=pair(parameter),powers=new Map<number,Pair>([[0,[[one],[]]],[1,root]]);
    function power(k:number):Pair{
      const known=powers.get(k);
      if(known)return known;
      const half=power(Math.floor(k/2)),square=mul(half,half);
      const value=k%2?mul(square,root):square;
      if(value.some(row=>row.some(oversizedCoefficient)))throw new Error('复系数超出位长预算');
      powers.set(k,value);
      return value;
    }
    function matches(row:Poly,[x,y]:Pair){
      charge(1+row.length);
      for(const [i,q] of row.entries())if(q[0]){
        const [a,b]=power(i);
        charge(a.length+b.length+x.length+y.length);
        x=add(x,scale(a,negate(q)));y=add(y,scale(b,negate(q)));
        if(x.some(oversizedCoefficient)||y.some(oversizedCoefficient))throw new Error('复系数超出位长预算');
      }
      return empty(x)&&empty(y);
    }
    return matches(f,[[],[]])&&rows.every((row,i)=>matches(row,pair(values[i])));
  }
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
  function leading(p:Form,axis=-1){
    charge(p.size);
    let first:Term|undefined;
    for(const t of p.values()){
      if(!first){first=t;continue;}
      if(axis>=0&&t.powers[axis]!==first.powers[axis]){
        if(t.powers[axis]>first.powers[axis])first=t;
        continue;
      }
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
  function divideOnce(r:Form,h:Form){
    const q:Form=new Map();
    // A pure power with a rational coefficient can be made the
    // leading term by a variable permutation. Use the same order
    // throughout the exact division, avoiding a dense field inverse.
    const simple=[...h.values()].find(({value:[x,y],powers})=>
      x.length===1&&!y.length&&powers.filter(Boolean).length===1);
    const axis=simple?.powers.findIndex(Boolean);
    const lead=leading(h,axis),rec=inverse(lead.value);
    while(r.size){
      const top=leading(r,axis),powers=top.powers.map((x,i)=>x-lead.powers[i]);
      if(powers.some(x=>x<0))return;
      const c=mul(top.value,rec);
      put(q,powers,c);
      const negative:Pair=[c[0].map(negate),c[1].map(negate)];
      for(const t of h.values())put(r,t.powers.map((x,i)=>x+powers[i]),mul(t.value,negative));
      if(r.has(top.powers.join()))throw new Error('复系数整除回验失败');
    }
    return q;
  }
  function quotient(f:ComplexForm,g:ComplexForm){
    const q=divideOnce(parse(f),parse(g));
    if(q)return asForm(q,f.real.degree-g.real.degree);
  }
  // Keep all intermediate coefficients in the original selected field.
  // Re-parsing the quotient can turn each coordinate of a single root
  // into a separate atom, exhausting the coefficient input allowance.
  function realOrder(f:Equation,g:ComplexForm,limit:number){
    if(!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(g.real.degree)||g.real.degree<1)
      throw new Error('截线重数或次数无效');
    const single=parse(g),complex=!!g.imaginary.terms.length;
    if(complex&&![...single.values()].some(t=>!empty(t.value[1])))
      throw new Error('截线非实嵌入退化');
    const h=complex?normRows(single):single;
    const d=complex?2*g.real.degree:g.real.degree;
    let p=parse(realForm(f)),m=0;
    while(m<limit&&(m+1)*d<=f.degree){
      const q=divideOnce(p,h);
      if(!q)break;
      p=q;m++;
    }
    return m;
  }
  function monic(f:ComplexForm){
    const p=parse(f),lead=leading(p);
    const rec=inverse(lead.value);
    const out:Form=new Map();
    for(const t of p.values())put(out,t.powers,t===lead?[[one],[]]:mul(t.value,rec));
    return {form:asForm(out,f.real.degree),scalar:text(lead.value[0])};
  }
  function normRows(a:Form){
    const out:Form=new Map();
    charge(a.size*a.size);
    for(const s of a.values())for(const t of a.values()){
      const value=add(product(s.value[0],t.value[0]),product(s.value[1],t.value[1]));
      put(out,s.powers.map((n,i)=>n+t.powers[i]),[value,[]]);
    }
    return out;
  }
  const norm=(f:ComplexForm)=>asForm(normRows(parse(f)),2*f.real.degree).real;
  return {quotient,realOrder,monic,norm,field,orbitImage};
}

export const realForm=(real:Equation):ComplexForm=>({real,imaginary:{degree:real.degree,terms:[]}});
export function divideComplex(f:ComplexForm,g:ComplexForm){
  if(f.real.degree<=g.real.degree)return;
  const entries=[f.real,f.imaginary,g.real,g.imaginary].flatMap(e=>e.terms.map(t=>t.coefficient));
  return extensionForms(entries).quotient(f,g);
}
