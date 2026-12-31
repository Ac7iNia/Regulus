import type {Polynomial as P} from './polynomial.ts';
import {Ring,univariate} from './ideal.ts';
import {decompose} from './roots.ts';
import {formalExpression} from './formal-expression.ts';
import {rationalParts} from './rational-form.ts';
import {solveIdeal} from './solutions.ts';

export function withGuards(r:Ring,eqs:P[],guards:P[]){
  if(!guards.length)return {ring:r,system:eqs,skip:0};
  let name='_open';
  while(r.names.includes(name))name+='_';
  const ring=new Ring([name,...r.names]);
  const lift=(p:P):P=>new Map([...p.values()].map(t=>{
    const powers=[0,...t.powers];return [powers.join(),{...t,powers}];
  }));
  // One inverse variable cuts out the open set. Its elimination returns
  // the closure of the projection, which may include excluded limits.
  const product=guards.map(lift).reduce((p,q)=>ring.mul(p,q),ring.variable(0));
  return {ring,system:[...eqs.map(lift),ring.sub(product,ring.scalar())],skip:1};
}

// Clear a rational equality only on its original domain. Guard every inner
// quotient as well: 1/(x/y) requires both y != 0 and x != 0.
export function condition(r:Ring,line:string){
  const [left,right='0',extra]=line.split('=');
  if(extra!==undefined)throw new Error('每行只接受一个等式');
  const side=(s:string)=>formalExpression(s,id=>{
    if(!r.names.includes(id))throw new Error('未声明变量 '+id+', 乘法请用 *');
    return {tree:{op:'symbol',id},dimension:0};
  }).tree;
  const {n,d,poles}=rationalParts({op:'binary',operator:'-',a:side(left),b:side(right)},r.names);
  if(poles.length>64||[n,d,...poles].reduce((total,p)=>total+p.size,0)>4096)
    throw new Error('清分母超过预算, 请分段研究');
  return {numerator:n,denominator:d,poles};
}

export type Relation='='|'!='|'<'|'>'|'<='|'>=';
export type Constraint={p:P;op:Relation};
export function accepts(op:Relation,sign:bigint){
  switch(op){
    case '=':return sign===0n;
    case '!=':return sign!==0n;
    case '<':return sign<0n;
    case '>':return sign>0n;
    case '<=':return sign<=0n;
    case '>=':return sign>=0n;
  }
}
export function readConstraint(r:Ring,line:string){
  const [left,op='=',right='0',extra]=line.split(/(!=|<=|>=|[=<>])/);
  if(extra!==undefined)throw new Error('每行只接受一个关系, 请拆开连续比较');
  const {numerator,denominator,poles}=condition(r,left+'='+right);
  // A quotient n/d has the sign of n*d wherever every original denominator
  // exists. A cleared equality needs only its numerator.
  const p=op==='='||op==='!='?numerator:r.mul(numerator,denominator);
  return {row:{p,op:op as Relation},poles};
}
export function constraints(r:Ring,lines:string[]){
  const rows:Constraint[]=[],poles=new Map<string,P>();
  for(const line of lines){
    const c=readConstraint(r,line);rows.push(c.row);
    for(const p of c.poles)poles.set(r.print(p),p);
    if(rows.length+poles.size>80)throw new Error('附加条件超出预算, 请分段研究');
  }
  for(const p of poles.values())rows.push({op:'!=',p});
  return {rows,excluded:[...poles.keys()].map(s=>s+' ≠ 0')};
}

export type RealCheck={kind:'example'|'excluded'|'unknown';lines:string[]};
// A real point in the enlarged ring projects to one in the open set, and
// conversely its inverse variable must be real. Hide only that variable.
export function realCheck(r:Ring,basis:P[],skip:number):RealCheck{
  try{
    for(const p of basis){
      const terms=[...p.values()];
      const sign=terms[0]?.value[0];
      if(terms.some(t=>t.powers.every(k=>k===0))&&terms.every(t=>
        t.value[0]*sign>0n&&t.powers.every(k=>k%2===0))){
        return {kind:'excluded',lines:[r.print(p)+' = 0','常数项非零, 各项同号或为零']};
      }
      const axis=terms.flatMap(t=>t.powers.map((n,i)=>n?i:-1)).find(i=>i>=0);
      if(axis===undefined||terms.some(t=>t.powers.some((n,i)=>n&&i!==axis)))continue;
      const poly=univariate(p,axis);
      if(poly.length<=19&&!decompose(poly).roots.length)
        return {kind:'excluded',lines:[r.print(p)+' = 0','该一元方程没有实根']};
    }
    const solution=solveIdeal(new Ring(r.names),basis);
    if(solution.status==='finite'){
      const root=solution.roots[0];
      if(!root)return {kind:'excluded',lines:[solution.polynomial+' = 0','分离参数没有实根']};
      if(root.exact&&root.interval[0]===root.interval[1]){
        return {kind:'example',lines:r.names.slice(skip).map((k,i)=>k+' = '+root.exact![i+skip])};
      }
      return {kind:'example',lines:[solution.polynomial+' = 0','α ∈ ['+root.interval.join(', ')+']',
        '('+r.names.slice(skip).join(', ')+') = ('+solution.coordinates!.slice(skip).join(', ')+')']};
    }
  }catch{/* A real certificate is optional. Keep a proven complex conclusion. */}
  return {kind:'unknown',lines:[]};
}
