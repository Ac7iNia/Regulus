import {mathLimits} from '@projective3d/contracts';
import type {Ring} from './ideal.ts';
import {certifiedParameter,rationalEntry,selectedZero,type Embedding,type IsolatedParameter} from './isolated-embedding.ts';
import type {Polynomial as P} from './polynomial.ts';
import {encode,one,type Poly} from './roots.ts';

export type {IsolatedParameter};
type Terms={powers:number[];coefficient:string}[];
export type IsolatedExpression={parameters:IsolatedParameter[];numerator:Terms;denominator:Terms};
declare const brand:unique symbol;
type Value={readonly [brand]:true};
type Fraction={n:P;d:P};
function checkBytes(data:unknown){
  if(JSON.stringify(data).length>mathLimits.requestBytes)throw new Error('隔离坐标超出文本预算');
}

// Work with sparse fractions, never a dense Cartesian product. Even a
// nonzero selected denominator may be a zero divisor on other fibres.
// Conjugate slots share a defining polynomial, but not an embedding.
export class IsolatedComplexField {
  readonly #parameters:IsolatedParameter[];
  readonly #roots:Embedding[]=[];
  readonly #index:number[]=[];
  readonly #conjugate:number[]=[];
  readonly #r:Ring;
  readonly #basis:P[];
  readonly #one:P;
  readonly #values=new WeakMap<Value,Fraction>();
  constructor(r:Ring,parameters:readonly IsolatedParameter[]){
    if(!Array.isArray(parameters)||!parameters.length||parameters.length>16)
      throw new Error('隔离参数数量超出预算');
    this.#parameters=structuredClone(Array.from(parameters,({coefficients,disk,interval})=>
      ({coefficients,disk,interval})));
    checkBytes(this.#parameters);
    const slots=new Map<string,number>();
    for(const p of this.#parameters){
      const key=JSON.stringify(p);
      const known=slots.get(key);
      if(known!==undefined){this.#index.push(known);continue;}
      const root=certifiedParameter(r,p),i=this.#roots.length;
      slots.set(key,i);
      this.#index.push(i);
      this.#roots.push(root);
      if('disk' in root){
        slots.set(JSON.stringify({coefficients:p.coefficients,disk:root.mirror}),i+1);
        this.#roots.push({...root,disk:root.mirror,mirror:root.disk});
        this.#conjugate.push(i+1,i);
      }else this.#conjugate.push(i);
    }
    this.#r=r.fork(this.#roots.map((_,i)=>'_u'+i)).sparseBasisRing();
    this.#one=this.#r.scalar(one);
    this.#basis=this.#roots.map(({f},i)=>this.#univariate(i,f));
  }
  #univariate(i:number,f:Poly){
    const p:P=new Map();
    this.#r.spend(f.length);
    f.forEach((value,k)=>{
      if(!value[0])return;
      const powers=this.#roots.map((_,j)=>i===j?k:0);
      p.set(powers.join(),{powers,value});
    });
    return p;
  }
  #value(n:P,d=this.#one){
    if(!d.size)throw new Error('所选复嵌入分母为零');
    const value=Object.freeze({}) as Value;
    this.#values.set(value,{n,d});
    return value;
  }
  #get(x:Value){
    const f=this.#values.get(x);
    if(!f)throw new Error('不能混用不同复嵌入的坐标');
    return f;
  }
  #product(a:P,b:P):P{
    if(a===this.#one)return b;
    if(b===this.#one)return a;
    const p=this.#r.mul(a,b);
    for(const {powers} of p.values())if(powers.some((k,i)=>k>=this.#roots[i].f.length-1))
      return this.#r.divide(p,this.#basis).r;
    return p;
  }
  /** Zero-based parameter index. The optional ascending map comes from
   * isolatedComplexPoint, after replay against the original system. */
  parameter(index:number,coefficients:readonly string[]=['0','1']){
    if(!Number.isSafeInteger(index)||index<0||index>=this.#index.length||
        !Array.isArray(coefficients)||coefficients.length>mathLimits.extendedIsolatedDegreeLimit+1)
      throw new Error('隔离参数坐标无效');
    const i=this.#index[index],f=this.#roots[i].f;
    this.#r.spend(1+coefficients.length*f.length);
    const p=this.#univariate(i,Array.from(coefficients,rationalEntry));
    return this.#value(coefficients.length<f.length?p:this.#r.divide(p,[this.#basis[i]]).r);
  }
  add(a:Value,b:Value){return this.#combine(a,b,false);}
  sub(a:Value,b:Value){return this.#combine(a,b,true);}
  #combine(a:Value,b:Value,subtract:boolean){
    const x=this.#get(a),y=this.#get(b);
    const u=x.d===y.d?x.n:this.#product(x.n,y.d);
    const v=x.d===y.d?y.n:this.#product(y.n,x.d);
    return this.#value(subtract?this.#r.sub(u,v):this.#r.sum(u,v),x.d===y.d?x.d:this.#product(x.d,y.d));
  }
  mul(a:Value,b:Value){
    const x=this.#get(a),y=this.#get(b);
    return this.#value(this.#product(x.n,y.n),this.#product(x.d,y.d));
  }
  div(a:Value,b:Value){
    const x=this.#get(a),y=this.#get(b);
    if(selectedZero(this.#r,y.n,this.#roots))throw new Error('所选复嵌入分母为零');
    return this.#value(this.#product(x.n,y.d),this.#product(x.d,y.n));
  }
  zero(a:Value){return selectedZero(this.#r,this.#get(a).n,this.#roots);}
  conjugate(a:Value){
    const swap=(p:P)=>{
      this.#r.spend(p.size*this.#roots.length);
      const q:P=new Map();
      for(const t of p.values()){
        const powers=this.#conjugate.map(i=>t.powers[i]);
        q.set(powers.join(),{powers,value:t.value});
      }
      return q;
    };
    const {n,d}=this.#get(a);
    return this.#value(swap(n),d===this.#one?d:swap(d));
  }
  encode(a:Value):IsolatedExpression{
    const {n,d}=this.#get(a);
    const row=(p:P)=>Array.from(p.values(),({powers,value})=>({powers:powers.slice(),coefficient:encode(value)}));
    const result={parameters:structuredClone(this.#parameters),numerator:row(n),denominator:row(d)};
    checkBytes(result);
    return result;
  }
  read(source:string|IsolatedExpression){
    if(typeof source==='string')return this.#value(this.#r.scalar(rationalEntry(source)));
    const copy=structuredClone(source);
    checkBytes(copy);
    if(JSON.stringify(copy.parameters)!==JSON.stringify(this.#parameters))
      throw new Error('隔离表达式的嵌入与当前参数不符');
    const row=(terms:Terms)=>{
      if(!Array.isArray(terms)||terms.length>1200)throw new Error('隔离表达式过长');
      const p:P=new Map();
      this.#r.spend(1+terms.length*this.#roots.length);
      for(const term of terms){
        const {powers,coefficient}=term,value=rationalEntry(coefficient);
        if(!value[0]||!Array.isArray(powers)||powers.length!==this.#roots.length||
          Array.from(powers).some((k,i)=>!Number.isSafeInteger(k)||k<0||k>=this.#roots[i].f.length-1)||
          p.has(powers.join()))throw new Error('隔离表达式幂次无效');
        p.set(powers.join(),{powers,value});
      }
      return p;
    };
    const n=row(copy.numerator),d=row(copy.denominator);
    if(selectedZero(this.#r,d,this.#roots))throw new Error('所选复嵌入分母为零');
    return this.#value(n,d);
  }
}
