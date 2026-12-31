import type {GeometryValue} from '@projective3d/contracts';
import {changeVariables,coefficient,divide,univariate,zero,type Polynomial as P,type Ring} from '@projective3d/library';
import {resolvePlane} from './singular-resolution.ts';

type Exponent=number[];
const turn=(a:Exponent,b:Exponent,c:Exponent)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
export function newtonVertices(terms:Exponent[]){
  terms.sort(([x,y],[u,v])=>x-u||y-v);
  const vertices:Exponent[]=[];
  for(const t of terms){
    if(vertices.length&&vertices.at(-1)![1]<=t[1])continue;
    while(vertices.length>1&&turn(vertices.at(-2)!,vertices.at(-1)!,t)<=0)vertices.pop();
    vertices.push(t);
  }
  return vertices;
}
export function edgeLength(a:number,b:number):number{return b?edgeLength(b,a%b):a;}

export function resolveBranches(r:Ring,f:P,out:NonNullable<GeometryValue['singularity']>){
  const result=resolvePlane(r,f);
  if(out.branches!==undefined&&(out.branches!==result.branches||
    out.realBranches!==undefined&&out.realBranches!==result.real||
    out.milnor!==undefined&&out.milnor!==result.mu))throw new Error('分支与局部数未通过交叉核验');
  out.branches=result.branches;
  out.realBranches=result.real;
  out.milnor=result.mu;
  out.branchTraces=result.traces;
  out.contacts=result.contacts;
  if(result.contacts.length===1&&result.contacts[0].order>1&&result.smooth)
    out.contactOrder=result.contacts[0].order;
  out.subtype??=!result.real?'isolated-real':result.branches===1?'cusp':out.contactOrder?'tangent-branches':'multiple';
}

// Each primitive Newton edge step (p,-q) gives one branch per distinct
// nonzero root of its face polynomial in x^p/y^q. For a multiple root we
// can recenter a rational power series section only when a step is 1.
// Other multiple roots are handled by point blow-ups on exact input.
export function newtonBranches(r:Ring,f:P,exact:boolean,limit:number,
  out:NonNullable<GeometryValue['singularity']>,after=0):void{
  const vertices=newtonVertices([...f.values()].map(t=>t.powers));
  if(vertices.length<2)return;
  const [sx,y]=vertices[0],[x,sy]=vertices.at(-1)!;
  if(sx>1||sy>1||!exact&&(sx||sy||x>limit||y>limit))return;
  let branches=sx+sy,real=branches,area=0,contact:number|undefined;
  for(let i=1;i<vertices.length;i++){
    const [u,v]=vertices[i-1],[s,t]=vertices[i],n=edgeLength(s-u,v-t);
    const p=(s-u)/n,q=(v-t)/n;
    const face=Array.from({length:n+1},(_,j)=>f.get([u+j*p,v-j*q].join())?.value??zero);
    const {roots,factors}=univariate.decompose(face);
    if(factors.some(a=>a.multiplicity>1)){
      const h=Math.max(p,q);
      if(h<=after||Math.min(p,q)!==1||factors.length!==1||factors[0].multiplicity!==n)return;
      const [a,b]=factors[0].coefficients.map(coefficient);
      const scale=univariate.negate(p===1?divide(a,b):divide(b,a));
      const variables=[r.variable(0),r.variable(1)],axis=p===1?0:1;
      variables[axis]=r.sum(variables[axis],r.term(axis===0?[0,h]:[h,0],scale));
      const shifted=changeVariables(r,[f],r,variables)[0];
      return newtonBranches(r,shifted,exact,limit,out,h);
    }
    branches+=n;
    real+=roots.length;
    area+=(v-sy)*(s-sx)-(u-sx)*(t-sy);
    if(vertices.length===2&&!sx&&!sy&&n>1&&Math.min(p,q)===1&&p!==q)contact=Math.max(p,q);
  }
  // Newton's area formula for the convenient residual, then restore the
  // extracted axes via mu(fg)=mu(f)+mu(g)+2 I(f,g)-1.
  const a=x-sx,b=y-sy;
  out.milnor=area-a-b+1+2*(sx*b+sy*a+sx*sy)-sx-sy;
  if(exact&&vertices.length===2&&[...f.values()].every(t=>!turn(vertices[0],vertices[1],t.powers)))
    out.tjurina=out.milnor;
  out.branches=branches;
  out.realBranches=real;
  out.subtype=!real?'isolated-real':branches===1?'cusp':contact?'tangent-branches':'multiple';
  if(contact)out.contactOrder=contact;
}
