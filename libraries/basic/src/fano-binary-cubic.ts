import type {Equation,ExactComplexInput as Z,KernelPort} from '@projective3d/contracts';
import {coefficient,times,univariate as poly} from '@projective3d/library';
import {FormArithmetic,pair} from './singular-polynomial.ts';
import {phaseRoots} from './fano-diagonal.ts';
import type {SurfaceLine} from './classic-lines.ts';

// For a binary cubic A and B=f y³+g w³, recover A=P(s+p t)³+Q(s+q t)³
// by the two-term recurrence of its divided coefficients m_i=P p^i+Q q^i.
// Both real cube roots can live over one degree-nine generator plus a
// square root. Isolating the roots independently loses this shared field.
export function cubicGraphs(kernel:KernelPort,e:Equation,i:number,j:number,k:number,l:number){
  const {zero,one,divide,encode,negate,difference}=poly;
  const terms=e.terms.filter(t=>!t.powers[i]&&!t.powers[j]);
  const f0=terms.find(t=>t.powers[k]===3),g0=terms.find(t=>t.powers[l]===3);
  if(terms.length!==2||!f0||!g0)return;
  const f=coefficient(f0.coefficient),g=coefficient(g0.coefficient);
  const scale=poly.rationalRoots([negate(divide(f,g)),zero,zero,one])[0];
  if(!scale)return;
  const m=[zero,zero,zero,zero];
  for(const {powers,coefficient:c} of e.terms)if(!powers[k]&&!powers[l]){
    const n=powers[j];
    m[n]=divide(coefficient(c),[n===1||n===2?3n:1n,1n]);
  }
  const [a,b,c,d]=m,two=[2n,1n] as const,four=[4n,1n] as const;
  const det=difference(times(a,c),times(b,b));
  if(!a[0]||!det[0])return;
  const sum=divide(difference(times(a,d),times(b,c)),det);
  const product=divide(difference(times(b,d),times(c,c)),det);
  const disc=difference(times(sum,sum),times(four,product));
  const h=difference(times(two,b),times(a,sum));
  if(disc[0]<=0n||!h[0])return;
  const pq=divide(difference(times(a,a),divide(times(h,h),disc)),four);
  if(!pq[0])return;
  // alpha³=-P/f and beta³=-Q/f. The real u=alpha+beta satisfies
  // (u³+a/f)³=27(PQ/f²)u³. Then alpha*beta=(u³+a/f)/(3u) and
  // alpha-beta=(alpha³-beta³)/(u²-alpha*beta).
  const r=divide(a,f),r2=times(r,r),three=[3n,1n] as const;
  const lift=difference(times(three,r2),times([27n,1n],divide(pq,times(f,f))));
  const {roots,factors}=poly.decompose([times(r,r2),zero,zero,lift,zero,zero,times(three,r),zero,zero,one]);
  if(roots.length!==1)return;
  const [lo,hi]=roots[0].interval.map(encode);
  const u=lo===hi?lo:poly.isolatedCoordinates(factors,[[zero,one]])(1,lo,hi)?.[0];
  if(!u)return;
  const field=new FormArithmetic(kernel),radical='sqrt('+encode(disc)+')';
  const p=field.real('('+encode(sum)+'+'+radical+')/2'),q=field.real('('+encode(sum)+'-'+radical+')/2');
  const gamma=field.real('(('+u+')^3+('+encode(r)+'))/(3*('+u+'))');
  const delta=field.real('('+encode(negate(divide(h,f)))+')/('+radical+'*(('+u+')^2-('+gamma+')))');
  const alpha=field.real('('+u+'+('+delta+'))/2'),beta=field.real('('+u+'-('+delta+'))/2');
  const phases=phaseRoots(kernel,3)(one),lines:SurfaceLine[]=[];
  const mul=(r:string,z:Z)=>field.complexProduct([r,'0'],pair(z));
  // The nine joins of binary roots must use the very same embedding as
  // the eighteen graphs. Pair alpha(s+pt) with omega beta(s+qt) and
  // the other two variables with each other. Re-isolating the roots of
  // A would force a spurious compositum in the Klein incidence test.
  for(const x of phases)for(const y of phases){
    const [re,im]=mul(beta,x);
    const u:[Z,Z,Z,Z]=['0','0','0','0'],v:[Z,Z,Z,Z]=['0','0','0','0'];
    u[i]=mul('-1',[field.add(field.mul(alpha,p),field.mul(re,q)),field.mul(im,q)]);
    u[j]=[field.add(alpha,re),im];
    v[k]=mul('-1',y);v[l]=encode(scale);
    lines.push({u,v});
  }
  for(const x of phases)for(const y of phases)for(const swap of [false,true]){
    const left=mul(alpha,x),right=mul(beta,y);
    const u:[Z,Z,Z,Z]=['0','0','0','0'],v:[Z,Z,Z,Z]=['0','0','0','0'];
    u[i]='1';v[j]='1';
    u[k]=swap?right:left;u[l]=mul(encode(scale),swap?left:right);
    v[k]=mul(swap?q:p,u[k]);v[l]=mul(swap?p:q,u[l]);
    lines.push({u,v});
  }
  return lines;
}
