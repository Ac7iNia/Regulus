import type {Equation,ExactComplexInput,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {coefficient,compute,encode,equationOf,plus,times} from '@projective3d/library';

export const axes=[0,1,2,3] as const;
export type Form=Map<string,Equation['terms'][number]>;
export type Complex=readonly [string,string];
export const pair=(x:ExactComplexInput):Complex=>typeof x==='string'?[x,'0']:x;
export const rational=/^-?\d+(?:\/[1-9]\d*)?$/;

// Q does not need a trip through the ABI. Other real coefficients must be
// reduced in the selected algebraic embedding, including every zero test.
export class FormArithmetic{
  private remaining=350000;
  private cache=new Map<string,string>();
  readonly kernel:KernelPort;
  constructor(kernel:KernelPort){this.kernel=kernel;}
  private spend(n:number){
    this.remaining-=n;
    if(this.remaining<0)throw new Error('精确齐次式运算超出预算');
  }
  real(source:string){
    const known=this.cache.get(source);
    if(known!==undefined)return known;
    this.spend(40+source.length);
    const {exact}=compute(this.kernel,{protocolVersion:1,op:'real',source}) as {exact:string};
    this.cache.set(source,exact);
    return exact;
  }
  private binary(a:string,b:string,operator:'+'|'*'){
    this.spend(1+Math.floor((a.length+b.length)/64));
    if(rational.test(a)&&rational.test(b)){
      const x=coefficient(a),y=coefficient(b);
      const s=encode(operator==='+'?plus(x,y):times(x,y));
      if(s.length>4096)throw new Error('齐次式系数过大');
      return s;
    }
    return this.real('('+a+')'+operator+'('+b+')');
  }
  add(a:string,b:string){return a==='0'?b:b==='0'?a:this.binary(a,b,'+');}
  mul(a:string,b:string){
    return a==='0'||b==='0'?'0':a==='1'?b:b==='1'?a:this.binary(a,b,'*');
  }
  complexProduct([a,b]:Complex,[c,d]:Complex):Complex{
    return [this.add(this.mul(a,c),this.mul('-1',this.mul(b,d))),this.add(this.mul(a,d),this.mul(b,c))];
  }
  accumulate(form:Form,powers:readonly number[],c:string){
    if(c==='0')return;
    const key=powers.join(),old=form.get(key);
    const value=old?this.add(old.coefficient,c):c;
    if(value==='0')form.delete(key);
    else form.set(key,{powers,coefficient:value});
    if(form.size>4096)throw new Error('齐次式项数超出预算');
  }
  combine(target:Form,terms:Iterable<Equation['terms'][number]>,factor='1'){
    if(factor!=='0')for(const {powers,coefficient} of terms)this.accumulate(target,powers,this.mul(coefficient,factor));
    return target;
  }
  multiply(left:Form,right:Form){
    this.spend(left.size*right.size);
    const product:Form=new Map();
    for(const a of left.values())for(const b of right.values()){
      const powers=a.powers.map((p,i)=>p+b.powers[i]);
      this.accumulate(product,powers,this.mul(a.coefficient,b.coefficient));
    }
    return product;
  }
  derivative(form:Form,direction:readonly string[]){
    const result:Form=new Map();
    for(const {powers,coefficient} of form.values())for(const i of axes){
      if(!powers[i]||direction[i]==='0')continue;
      const row=powers.slice();
      const factor=this.mul(direction[i],String(row[i]--));
      this.accumulate(result,row,this.mul(factor,coefficient));
    }
    return result;
  }
  // Cache monomial values at one point. No division by a coordinate is
  // used, so the same evaluator works at infinity and on coordinate axes.
  at(point:HomogeneousInput){
    const coordinates=point.map(pair),powers=coordinates.map(v=>new Map<number,Complex>([[1,v]]));
    const zero=coordinates.map(([a,b])=>a==='0'&&b==='0');
    const power=(i:number,n:number):Complex=>{
      const row=powers[i],known=row.get(n);
      if(known)return known;
      if(!Number.isSafeInteger(n)||n<1)throw new Error('齐次式指数无效');
      const half=power(i,Math.floor(n/2)),square=this.complexProduct(half,half);
      const value=n%2?this.complexProduct(square,coordinates[i]):square;
      row.set(n,value);
      return value;
    };
    const monomials=new Map<string,Complex>();
    return (form:Form):Complex=>{
      let re='0',im='0';
      for(const [key,t] of form){
        let v=monomials.get(key);
        if(!v){
          if(axes.some(i=>t.powers[i]&&zero[i]))v=['0','0'];
          else{
            v=['1','0'];
            for(const i of axes)if(t.powers[i])v=this.complexProduct(v,power(i,t.powers[i]));
          }
          monomials.set(key,v);
        }
        re=this.add(re,this.mul(v[0],t.coefficient));
        im=this.add(im,this.mul(v[1],t.coefficient));
      }
      return [re,im];
    };
  }
}

export const basis=axes.map(i=>axes.map(j=>i===j?'1':'0'));
export const polynomial=(e:Equation):Form=>new Map(e.terms.map(t=>[t.powers.join(),t]));
export function equation(form:Form,degree:number,frame?:Equation['frame']):Equation{
  const terms=[...form.values()].sort((a,b)=>{
    for(const i of axes)if(a.powers[i]!==b.powers[i])return b.powers[i]-a.powers[i];
    return 0;
  });
  return {degree,terms,...(frame&&{frame})};
}
export function exactSurface(v:GeometryValue){
  if(v.approximate||v.precision&&v.precision.tier!=='exact'||v.parameterMap)
    throw new Error('需要精确隐式曲面');
  return equationOf(v,true);
}
export function localCoordinates(kernel:KernelPort,point:HomogeneousInput,frame?:Equation['frame']){
  const request=frame?{protocolVersion:1,op:'construct',tool:'FrameCoordinates',points:[...frame,point]} as const:
    {protocolVersion:1,op:'point',point} as const;
  return (compute(kernel,request) as {coordinates:HomogeneousInput}).coordinates;
}
