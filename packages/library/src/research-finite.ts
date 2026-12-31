import {Ring} from './ideal.ts';
import {coefficient,type Rational as Q,type Polynomial as P} from './polynomial.ts';
import {add,certificateParts,common,compare,divRem,extensionProduct,midpoint,one,rootTest,selectedSign,trim,valueAt,type Interval,type Poly} from './roots.ts';
import {evaluatePolynomial,solveIdeal} from './solutions.ts';
import {squareFree} from './research-interval.ts';
import {checkedPoint} from './research-affine.ts';
import {accepts,type Constraint} from './research-domain.ts';
import type {Decision} from './research-real.ts';

// At a selected real root of a square-free polynomial f, first test exact
// vanishing by gcd. Otherwise refine its interval until no distinct root
// of the residue can affect the sign. Endpoints alone are insufficient.
export function signAtRoot(f:Poly,I:Interval,residue:Poly){
  if(!residue.length)return 0n;
  if(compare(I[0],I[1])===0n)return valueAt(residue,I[0])[0];
  if(rootTest(common(f,residue))(I))return 0n;
  const root=rootTest(f),crossing=rootTest(squareFree(residue));
  let [lo,hi]=I;
  for(let i=0;i<16;i++){
    const b=valueAt(residue,hi)[0];
    if(b&&!crossing([lo,hi]))return b;
    const m=midpoint(lo,hi);
    if(!valueAt(f,m)[0])return valueAt(residue,m)[0];
    if(root([lo,m]))hi=m;else lo=m;
  }
  return selectedSign(f,[lo,hi],residue);
}

function atEmbedding(exact:string[],interval:[string,string],charge:(n:number)=>void){
  let modulus:Poly|undefined,signature:string|undefined;
  const coordinates=exact.map(s=>{
    if(!s.startsWith('alg('))return trim([coefficient(s)]);
    const [f,lo,hi,q]=certificateParts(s);
    if((signature!==undefined&&signature!==f)||lo!==interval[0]||hi!==interval[1])
      throw new Error('代数坐标不在同一隔离实根上');
    signature=f;modulus=f.split(',').map(coefficient);
    return trim(q.split(',').map(coefficient));
  });
  if(!modulus)return;
  const f:Poly=modulus,root:Interval=[coefficient(interval[0]),coefficient(interval[1])];
  if(!rootTest(f)(root))throw new Error('无法核对实代数根');
  const reduced=(p:Poly)=>{
    const q=divRem(p,f).r;
    if(q.some(c=>c.some(v=>v.toString(2).length>8192)))throw new Error('代数回代系数过大');
    return q;
  };
  const mul=(a:Poly,b:Poly)=>{charge(a.length*b.length+1);return reduced(extensionProduct(a,b));};
  const powers=coordinates.map(q=>[[one],q]);
  return (p:P)=>{
    let residue:Poly=[];
    for(const {powers:ex,value} of p.values()){
      let term=[value];
      for(const [i,k] of ex.entries())if(k){
        const list=powers[i];
        while(list.length<=k)list.push(mul(list.at(-1)!,list[1]));
        term=mul(term,list[k]);
      }
      residue=reduced(add(residue,term));
    }
    return signAtRoot(f,root,residue);
  };
}

export function finiteFeasibility(r:Ring,rows:Constraint[]):Decision|undefined{
  const equations=rows.filter(row=>row.op==='='&&row.p.size).map(row=>row.p);
  if(!equations.length)return;
  const result=solveIdeal(new Ring(r.names),equations);
  if(result.status==='empty')return {kind:'excluded',lines:['等式没有公共解']};
  if(result.status!=='finite')return;
  let fuel=240000;
  const charge=(n:number)=>{fuel-=n;if(fuel<0)throw new Error('有限解逐项判号超出预算');};
  let missing=false;
  for(const candidate of result.roots){
    const {exact,interval}=candidate;
    if(!exact){missing=true;continue;}
    const sign=atEmbedding(exact,interval,charge);
    if(!sign){
      const x:Q[]=exact.map(coefficient);
      if(!equations.every(p=>evaluatePolynomial(p,x)[0]===0n))throw new Error('有限解回代等式失败');
      if(rows.some(({op,p})=>op!=='='&&!accepts(op,evaluatePolynomial(p,x)[0])))continue;
      return checkedPoint(r,rows,x);
    }
    const signs=rows.map(({p})=>sign(p));
    if(rows.some(({op},i)=>op==='='&&signs[i]!==0n))throw new Error('有限解回代等式失败');
    if(rows.some(({op},i)=>!accepts(op,signs[i])))continue;
    const witness=[result.polynomial+' = 0','α ∈ ['+interval.join(', ')+']',
      '('+r.names.join(', ')+') = ('+result.coordinates!.join(', ')+')'];
    return {kind:'example',witness,lines:witness,signs};
  }
  if(!missing)return {kind:'excluded',lines:[result.polynomial+' = 0',
    result.roots.length?'全部实代数解均不满足附加条件':'分离参数没有实根']};
  return;
}
