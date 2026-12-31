import type {SymbolicTerm} from '@projective3d/contracts';
import {formalChain,formalExpression} from './formal-expression.ts';
import {constant,type Ring} from './ideal.ts';
import {coefficient,type Polynomial as P} from './polynomial.ts';
import {divide,one} from './roots.ts';

type Fraction={n:P;d:P};

// Clear equality denominators on the original open set. The research
// grammar preserves the syntax tree, but its general rational simplifier
// uses a separate budget and different conventions for nonpositive powers.
export function idealGenerator(r:Ring,input:string):{form:P;guards:P[]}{
  if(!input.includes('/'))return {form:r.parse(input),guards:[]};
  const [left,right,extra]=input.split('=');
  if(extra!==undefined)throw new Error('每行只接受一个等式');
  const guards=new Map<string,P>(),unit=r.scalar();
  let terms=0;
  function exclude(p:P){
    if(!p.size)throw new Error('原式分母恒等于零');
    if(constant(p))return;
    const q=r.monic(p),key=r.print(q);
    if(guards.has(key))return;
    terms+=q.size;
    if(guards.size>=64||terms>4096)throw new Error('清分母超过预算, 请分段输入');
    guards.set(key,q);
  }
  const polynomial=(n:P):Fraction=>({n,d:unit});
  const mul=(p:P,q:P)=>p===unit?q:q===unit?p:r.mul(p,q);
  function normalize(n:P,d:P):Fraction{
    if(d===unit||!n.size)return polynomial(n);
    if(constant(d))return polynomial(r.scale(n,divide(one,r.leading(d).value)));
    // Only cancel a whole denominator if division proves it exact.
    // Residual common factors are removed by saturation on the saved guards.
    const {q,r:remainder}=r.divide(n,[d]);
    return remainder.size?{n,d}:polynomial(q[0]);
  }
  function combine(a:Fraction,op:string,b:Fraction):Fraction{
    if(op==='/'){
      exclude(b.n);
      return normalize(mul(a.n,b.d),mul(a.d,b.n));
    }
    if(op==='*')return normalize(mul(a.n,b.n),mul(a.d,b.d));
    const first=mul(a.n,b.d),second=mul(b.n,a.d);
    return normalize(op==='+'?r.sum(first,second):r.sub(first,second),mul(a.d,b.d));
  }
  function evaluate(t:SymbolicTerm):Fraction{
    r.spend(1);
    if(t.op==='symbol')return polynomial(r.variable(r.names.indexOf(t.id)));
    if(t.op==='number')return polynomial(r.scale(unit,coefficient(t.value.exact!)));
    if(t.op==='binary'){
      const {first,terms}=formalChain(t);
      let result=evaluate(first);
      for(const term of terms)result=combine(result,term.operator,evaluate(term.b));
      return result;
    }
    const a=evaluate(t.a);
    if(t.op==='unary')return t.operator==='-'?{n:r.scale(a.n,[-1n,1n]),d:a.d}:a;
    if(t.exponent<0||Object.is(t.exponent,-0))throw new Error('多项式不允许负指数');
    let n=unit,d=unit;
    for(let i=0;i<t.exponent;i++){
      n=mul(n,a.n);
      d=mul(d,a.d);
    }
    return {n,d};
  }
  const side=(source:string)=>evaluate(formalExpression(source,id=>{
    if(!r.names.includes(id))throw new Error('未声明变量 '+id+', 乘法请用 *');
    return {tree:{op:'symbol',id},dimension:0};
  }).tree);
  const a=side(left);
  const result=right===undefined?a:combine(a,'-',side(right));
  if(!guards.size)return {form:r.parse(input),guards:[]};
  if(terms+result.n.size+result.d.size>4096)throw new Error('清分母超过预算, 请分段输入');
  return {form:result.n,guards:[...guards.values()]};
}
