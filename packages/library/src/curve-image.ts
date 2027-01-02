import type {ParameterTerm} from '@projective3d/contracts';
import {coefficient,times,type Polynomial} from './polynomial.ts';
import {add,common,difference,divide,negate,one,quotient,scale,trim,zero,type Poly} from './roots.ts';
import {commonBaseFactor,type BivariateBudgetLimits} from './bivariate-gcd.ts';

// Work on a copy: cancelling base factors here must never extend the domain
// of the original parametrization. A change of projective frame preserves
// both the span and the degree of the image.
export function curveImage(polynomials:readonly (readonly ParameterTerm[])[],meter?:BivariateBudgetLimits['meter'],minimum=4){
  if(!polynomials.some(p=>p.some(t=>t.powers[0]>=minimum)))return;
  // A caller's cancellation or hard limit must escape the optional
  // classification fallback, unlike the classifier's own soft limits.
  let interrupt=false;
  const charge=meter&&((ops:number,degree:number)=>{
    interrupt=true;
    meter(ops,degree);
    interrupt=false;
  });
  try{
    const rows=polynomials.map(terms=>{
      const row:Poly=Array(Math.max(0,...terms.map(t=>t.powers[0]+1))).fill(zero);
      for(const {coefficient:c,powers:[i]} of terms)row[i]=coefficient(c);
      return trim(row);
    });
    if(rows.length===3)rows.push([one]);
    const base=rows.reduce(common);
    if(!base.length)return;
    const basis=new Map<number,Poly>();
    for(const row of rows){
      let p=quotient(row,base);
      while(p.length){
        const degree=p.length-1,existing=basis.get(degree);
        if(!existing){basis.set(degree,scale(p,divide(one,p[degree])));break;}
        p=add(p,scale(existing,negate(p[degree])));
      }
    }
    if(basis.size===2&&minimum===1)return {curveImage:{degree:1,planar:true}};
    if(basis.size<3)return;
    const d=Math.max(...basis.keys());
    if(d<minimum)return;

    // A general hyperplane pulls back to d points counted with multiplicity.
    // The generic number of parameters per image point is the degree in s
    // of gcd_i(P_i(s)P_0(t) - P_0(s)P_i(t)). No sampling of real branches.
    const [a,...others]=[...basis.values()].sort((p,q)=>p.length-q.length);
    const minors=others.map(b=>{
      const minor:Polynomial=new Map();
      charge?.(2*b.length*b.length,0);
      for(let i=0;i<b.length;i++)for(let j=0;j<b.length;j++){
        const value=difference(times(b[i],a[j]??zero),times(a[i]??zero,b[j]));
        if(value[0])minor.set(i+','+j,{powers:[i,j],value});
      }
      return minor;
    });
    const fiber=commonBaseFactor(minors,charge?{meter:charge}:undefined);
    if(!fiber)return;
    const count=Math.max(...Array.from(fiber.values(),t=>t.powers[0]));
    if(count>0&&d%count===0&&d/count>=minimum)return {curveImage:{degree:d/count,planar:basis.size===3}};
  }catch(error){
    if(interrupt)throw error;
    // A classification budget failure must not invalidate a usable curve.
    return;
  }
}
