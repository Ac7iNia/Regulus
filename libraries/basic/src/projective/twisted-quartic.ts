import type {KernelPort,MatrixValue} from '@projective3d/contracts';
import {axes,equation,FormArithmetic,pair,type Form} from '../singular-polynomial.ts';

type ComplexForm=[Form,Form];

// In the primal coordinates the discriminant is that of the quadratic
// annihilating the Hankel matrix. In plane coordinates it is that of
// the binary cubic obtained by restricting a hyperplane to the curve.
export function twistedQuartic(k:KernelPort,m:MatrixValue['entries'],dual:boolean){
  const ops=new FormArithmetic(k);
  const forms=m.map(row=>{
    const p:ComplexForm=[new Map(),new Map()];
    for(const i of axes){
      const exponents=axes.map(j=>Number(i===j));
      const [a,b]=pair(row[i]);
      ops.accumulate(p[0],exponents,a);
      ops.accumulate(p[1],exponents,b);
    }
    return p;
  });
  function sub(p:ComplexForm,q:ComplexForm):ComplexForm{
    return [ops.combine(p[0],q[0].values(),'-1'),ops.combine(p[1],q[1].values(),'-1')];
  }
  function mul([a,b]:ComplexForm,[c,d]:ComplexForm):ComplexForm{
    return [ops.combine(ops.multiply(a,c),ops.multiply(b,d).values(),'-1'),
      ops.combine(ops.multiply(a,d),ops.multiply(b,c).values())];
  }
  const [a,b,c,d]=forms;
  const re:Form=new Map(),im:Form=new Map();
  function term(scale:string,...factors:ComplexForm[]){
    const [u,v]=factors.reduce(mul);
    ops.combine(re,u.values(),scale);
    ops.combine(im,v.values(),scale);
  }
  if(dual){
    term('1',b,b,c,c);term('-4',a,c,c,c);term('-4',b,b,b,d);
    term('-27',a,a,d,d);term('18',a,b,c,d);
  }else{
    const x=sub(mul(a,c),mul(b,b)),y=sub(mul(a,d),mul(b,c)),z=sub(mul(b,d),mul(c,c));
    term('1',y,y);term('-4',x,z);
  }
  if(!im.size)return equation(re,4);
  // A common complex scale does not change the real support. Multiply
  // by the conjugate of one coefficient before checking every imaginary
  // component. Never use a sum of squares to encode a complex surface.
  const first=im.keys().next().value!;
  const u=re.get(first)?.coefficient??'0',v=im.get(first)!.coefficient;
  const imaginary=ops.combine(ops.combine(new Map(),im.values(),u),re.values(),ops.mul('-1',v));
  if(imaginary.size)return;
  return equation(ops.combine(ops.combine(new Map(),re.values(),u),im.values(),v),4);
}
