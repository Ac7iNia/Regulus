import {mathLimits,type GeometryValue} from '@projective3d/contracts';
import {encode,univariate as u,type Ring} from '@projective3d/library';
import {countReal,equalImages} from './singular-resolution.ts';

type Poly=u.Poly;
export type Sheets={f:Poly;jets:Poly[][];parameters:Poly[]};
type Group={f:Poly;stabilizer:number;periods:number[]};
const size=(p:Poly)=>p.length-1;
function gcd(a:number,b:number):number{return b?gcd(b,a%b):a;}

// A branch of multiplicity r uses r sheets over the base parameter.
// The least common multiple of all such r is bounded via knapsack on
// their sum m. The geometric degree budget bounds the change s=t^e.
export function covers(m:number,limit:number){
  const cost=Array<number>(limit+1).fill(Infinity);
  cost[1]=0;
  for(let n=1;n<=limit;n++)if(cost[n]<m)for(let r=2;r<=Math.min(m-cost[n],limit);r++){
    const e=n/gcd(n,r)*r;
    if(e<=limit)cost[e]=Math.min(cost[e],cost[n]+r);
  }
  return cost.flatMap((v,e)=>e>1&&v<=m?[e]:[]);
}

// The stabilizer under t -> zeta*t of a prefix is the gcd of e and
// the nonzero coefficient orders. A gcd with the separating polynomial
// splits whole conjugate sets whenever vanishing differs across roots.
function signatures(r:Ring,{f,jets}:Sheets,e:number){
  let groups:Group[]=[{f,stabilizer:e,periods:[]}];
  for(const [i,row] of jets.entries()){
    const next:Group[]=[];
    for(const group of groups){
      const d=gcd(group.stabilizer,i+1);
      let zero=group.f;
      if(d!==group.stabilizer)for(const p of row)if(p.length&&zero.length>1){
        r.spend(zero.length*p.length);
        zero=u.common(zero,p);
      }
      const add=(g:Poly,s:number)=>next.push({f:g,stabilizer:s,periods:[...group.periods,e/s]});
      if(zero.length>1)add(zero,group.stabilizer);
      if(zero.length<group.f.length)add(u.quotient(group.f,zero),d);
    }
    groups=next;
  }
  return groups.map(g=>{
    const ramification=e/g.stabilizer,count=size(g.f)/ramification;
    if(!Number.isSafeInteger(count))throw new Error('参数片未组成完整轨道');
    return {...g,ramification,count};
  });
}

function coincident(r:Ring,a:Poly,b:Poly,p:Poly){
  if(p.length<2)return size(a)*size(b);
  if(p.length===2)return a===b?size(a):0;
  return equalImages(r,a,u.divRem(p,a).r,b,u.divRem(p,b).r);
}

// A generic plane projection preserves the first nonzero difference
// of every pair of sheets. For two branches the projected intersection
// is the sum over their ordered sheet pairs of ord_t(delta)/e. At a
// common prefix with orbit size l exactly r1*r2/l pairs still coincide.
function projected(r:Ring,sheets:Sheets,e:number,mu:number){
  const {f,parameters}=sheets,m=size(f),groups=signatures(r,sheets,e);
  const counts=new Map<number,number>();
  let branches=0,pairs=0,individual=0,intersection=0;
  for(const [i,a] of groups.entries()){
    branches+=a.count;
    let conductor=0;
    for(let k=0;k<parameters.length;k++){
      const l=k?a.periods[k-1]:1;
      conductor+=a.ramification*(a.ramification/l-1);
    }
    const local=conductor/e-a.ramification+1;
    if(!Number.isSafeInteger(local)||local<0||local%2)throw new Error('投影分支的导子未通过核验');
    individual+=a.count*local;
    for(let j=0;j<=i;j++){
      const b=groups[j],product=a.ramification*b.ramification;
      let order=0,remaining=i===j?a.count*(a.count-1)/2:a.count*b.count;
      for(let k=0;remaining&&k<parameters.length;k++){
        const l=k?a.periods[k-1]:1;
        order+=product/l;
        let next=0;
        if(a.periods[k]===b.periods[k]){
          const same=coincident(r,a.f,b.f,parameters[k])*a.periods[k]/product;
          next=i===j?(same-a.count)/2:same;
        }
        if(!Number.isSafeInteger(next)||next<0||next>remaining)throw new Error('分歧轨道前缀不一致');
        if(remaining>next){
          const contact=order/e;
          if(!Number.isSafeInteger(contact))throw new Error('投影交数不是整数');
          counts.set(contact,(counts.get(contact)??0)+remaining-next);
          pairs+=remaining-next;
          intersection+=(remaining-next)*contact;
        }
        remaining=next;
      }
    }
  }
  // Check the orbit calculation against all sheets at once, and
  // delta(space) <= delta(projection) with the same normalization.
  let total=0;
  for(let k=0;k<parameters.length;k++)total+=(k?coincident(r,f,f,parameters[k-1]):m*m)-m;
  const projectedMilnor=total/e-m+1;
  if(pairs!==branches*(branches-1)/2||projectedMilnor!==individual+2*intersection-branches+1||
    projectedMilnor<mu||(projectedMilnor-mu)%2)throw new Error('空间与平面投影的局部数不相容');
  const projectedContacts=[...counts].sort(([a],[b])=>a-b).map(([order,pairs])=>({order,pairs}));
  return {branches,projectedContacts,projectedMilnor};
}

export function ramifiedBranches(r:Ring,axis:number[],m:number,limit:number,
  resolve:(e:number,sign:number)=>Sheets|undefined,out:NonNullable<GeometryValue['singularity']>){
  if(out.milnor===undefined)return;
  for(const e of covers(m,limit)){
    const positive=resolve(e,1);
    if(!positive)continue;
    const {f,jets}=positive,real=countReal(f);
    const {branches,projectedMilnor,projectedContacts}=projected(r,positive,e,out.milnor);
    // Conjugation reverses each cyclic orbit. For odd e every stable
    // orbit has a single fixed sheet. For even e the two reflection
    // classes correspond to the two signs of the real parameter.
    let realBranches=real;
    if(!(e%2)){
      const negative=resolve(e,-1);
      if(!negative)return;
      realBranches=(real+countReal(negative.f))/2;
    }
    if(!Number.isSafeInteger(realBranches)||realBranches>branches||(branches-realBranches)%2)
      throw new Error('分歧支的实共轭计数不一致');
    out.branches=branches;
    out.realBranches=realBranches;
    out.subtype=realBranches?'space':'isolated-real';
    let remaining:number=mathLimits.scalar;
    const text=(p:Poly)=>{
      if(remaining<0)return [];
      const values=p.map(encode);
      remaining-=8;
      for(const s of values)remaining-=s.length+3;
      return values;
    };
    const trace={axis,polynomial:text(f),real,jets:jets.map(row=>row.map(text)),
      ramification:e,projectedMilnor,projectedContacts};
    if(remaining>=0)out.ramifiedTrace=trace;
    return true;
  }
}
