import {mathLimits} from '@projective3d/contracts';
import type {CoefficientField} from './equations.ts';
import {Ring,univariate} from './ideal.ts';
import type {Polynomial as P,Rational as Q} from './polynomial.ts';
import {squareFree} from './research-interval.ts';
import {add,common,compare,divide,divRem,negate,one,quotient,rootTest,scale,selectedSign,trim,valueAt,
  type Interval,type Poly} from './roots.ts';
import {algebraicQuotient,residueProduct} from './selected-quotient.ts';

const limit=mathLimits.extendedIsolatedDegreeLimit;
type Generator=Pick<CoefficientField,'f'|'interval'>;

// Coefficients of t^j are residues in Q[a]. Remove any unrelated
// component of the modulus on which the entire restriction vanishes.
// For M(a^h),F(a^h,t) the full resultant is the h-th power of the
// compressed one. Only the support is needed for candidate isolation.
export function selectedNorm(field:Generator,coefficients:Poly[]){
  if(coefficients.length>limit+1||coefficients.some(p=>p.length>limit+1)||field.f.length<2||field.f.length>limit+1)
    throw new Error('系数范数输入超出次数预算');
  const removed=coefficients.reduce((g,p)=>g.length===1?g:common(g,p),field.f);
  if(removed.length>1&&rootTest(removed)(field.interval))throw new Error('所选嵌入的限制恒为零');
  const modulus=quotient(field.f,removed);
  const rows=coefficients.map(p=>divRem(p,modulus).r);
  let step=modulus.length-1;
  for(const p of [modulus,...rows])for(let i=1;i<p.length;i++)if(p[i][0]){
    let j=i;
    while(j)[step,j]=[j,step%j];
  }
  const r=new Ring(['a','t'],'matrix');
  const left:P=new Map(),right:P=new Map();
  modulus.forEach((q,i)=>{if(q[0])r.append(left,[i/step,0],q);});
  rows.forEach((p,j)=>p.forEach((q,i)=>{if(q[0])r.append(right,[i/step,j],q);}));
  const norm=univariate(r.resultant(left,right),1);
  if(!norm.length)throw new Error('系数范数恒为零');
  const support=squareFree(norm);
  if(support.length>limit+1)throw new Error('系数范数的无重部分超出 '+limit+' 次隔离预算');
  return support;
}

export function normMeter(){
  let fuel=8_000_000;
  return (n:number)=>{
    if((fuel-=n+1)<0)throw new Error('代数根回代计算超出预算');
  };
}

// rows[k](t) is the coefficient of a^k in the original F(a,t).
// Euclid over the selected Q(t) embedding finds the divisor of M(a)
// on which F vanishes. At a simple isolated root of M a sign change
// of that divisor is necessary and sufficient. A constant gcd rejects
// extraneous conjugates, including those introduced by leading zeros.
export function certifyAlgebraic(field:Generator,rows:Poly[],modulus:Poly,interval:Interval,spend=normMeter()){
  if(modulus.length<2||modulus.length>limit+1||field.f.length<2||field.f.length>limit+1||
    rows.length>limit+1||rows.some(p=>p.length>limit+1))
    throw new Error('代数根回代次数超出预算');
  const bound=1n<<16384n;
  function checked(p:Poly){
    if(p.some(c=>c.some(n=>n>=bound||n<=-bound)))throw new Error('代数根回代系数超出预算');
    return p;
  }
  const rational=!compare(...interval);
  const sign=(p:Poly)=>p.length<2?p[0]?.[0]??0n:rational?valueAt(p,interval[0])[0]:selectedSign(modulus,interval,p);
  function vanishes(p:Poly){
    if(p.length<2||rational)return !sign(p);
    spend(p.length*modulus.length);
    return rootTest(common(modulus,p))(interval);
  }
  function mul(x:Poly,y:Poly){
    spend(x.length*y.length);
    return checked(residueProduct(modulus,x,y));
  }
  function clean(p:Poly[]){
    while(p.length&&vanishes(p.at(-1)!))p.pop();
    return p;
  }
  const [l,h]=field.interval;
  let a=field.f.map(x=>trim([x])),b=clean(rows.map(p=>checked(divRem(p,modulus).r)));
  while(b.length){
    if(b.length===1)return false;
    const lead=b.at(-1)!;
    spend(lead.length*modulus.length);
    const inverse=lead.length===1?[divide(one,lead[0])]:
      checked(algebraicQuotient(modulus,interval,[one],lead).residue);
    if(b.length===2){
      // For a linear remainder, recover the unique candidate a(t)
      // and verify it by substitution before checking its embedding.
      const x=mul(b[0].map(negate),inverse);
      const residual=a.reduceRight<Poly>((p,c)=>checked(add(mul(p,x),c)),[]);
      if(!vanishes(residual))return false;
      const at=(q:Q)=>sign(add(x,[negate(q)]));
      return compare(l,h)===0n?!at(l):at(l)>0n&&at(h)<0n;
    }
    const r=a.slice();
    while(r.length>=b.length){
      const n=r.length-b.length,c=mul(r.pop()!,inverse);
      for(let i=0;i<b.length-1;i++)if(b[i].length)
        r[i+n]=checked(add(r[i+n],mul(c,b[i]).map(negate)));
      clean(r);
    }
    [a,b]=[b,r];
  }
  const at=(q:Q)=>sign(a.reduceRight<Poly>((p,c)=>checked(add(scale(p,q),c)),[]));
  return compare(l,h)===0n?!at(l):at(l)*at(h)<0n;
}
