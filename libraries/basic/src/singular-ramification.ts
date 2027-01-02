import {mathLimits,type GeometryValue} from '@projective3d/contracts';
import {encode,plus,times,univariate as u,type Ring} from '@projective3d/library';
import {countReal,equalImages} from './singular-resolution.ts';
import {orbitLevels} from './singular-orbits.ts';
import {directionRing} from './singular-directions.ts';

type Poly=u.Poly;
export type Sheets={f:Poly;jets:Poly[][];parameters:Poly[];base?:Poly};
export type SpaceEmbedding={modulus:Poly;polynomial:Poly;interval:u.Interval;parameter:Poly;imaginary?:Poly};
type Group={f:Poly;stabilizer:number;periods:number[]};
const size=(p:Poly)=>p.length-1;
function gcd(a:number,b:number):number{return b?gcd(b,a%b):a;}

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
      const split=zero.length>1&&zero.length<group.f.length;
      if(split)next.push({f:zero,stabilizer:group.stabilizer,periods:[...group.periods,e/group.stabilizer]});
      if(zero.length<group.f.length){
        if(split)group.f=u.quotient(group.f,zero);
        group.stabilizer=d;
      }
      group.periods.push(e/group.stabilizer);
      next.push(group);
    }
    groups=next;
  }
  return groups.map(g=>{
    const ramification=e/g.stabilizer,count=size(g.f)/ramification;
    if(!Number.isSafeInteger(count))throw new Error('参数片未组成完整轨道');
    return {...g,ramification,count};
  });
}

// Power sums in Q[T]/f recover the characteristic polynomial of p(T).
// The root-wise multiplicities are precisely the preimage counts.
// This avoids forming tall inverses in a product of conjugate fields.
function imageLayers(r:Ring,f:Poly,p:Poly){
  const n=size(f),a=directionRing(r,f),trace:Poly=[[BigInt(n),1n]];
  r.spend(3*n*n);
  for(let k=1;k<n;k++){
    let c=times([BigInt(k),1n],f[n-k]);
    for(let i=1;i<k;i++)c=plus(c,times(trace[i],f[n-k+i]));
    trace.push(u.negate(c));
  }
  const q=a.reduce(p),moments:Poly=[],coefficients:Poly=[u.one];
  let power:Poly=[u.one];
  for(let k=1;k<=n;k++){
    power=a.mul(power,q);
    moments.push(power.reduce((s,c,i)=>plus(s,times(c,trace[i])),u.zero));
    const value=coefficients.reduce((s,c,i)=>plus(s,times(c,moments[k-i-1])),u.zero);
    coefficients.push(times(value,[-1n,BigInt(k)]));
  }
  let h=coefficients.reverse();
  if(a.substitute(h,q).length)throw new Error('分支前缀特征式未通过回代');
  const layers:Poly[]=[];
  while(h.length>1){
    r.spend(h.length*h.length);
    const repeated=u.common(h,h.slice(1).map((v,i)=>times(v,[BigInt(i+1),1n])));
    layers.push(u.quotient(h,repeated));
    h=repeated;
  }
  return layers;
}

function coincident(r:Ring,a:Poly,b:Poly,p:Poly){
  if(p.length<2)return size(a)*size(b);
  if(p.length===2)return a===b?size(a):0;
  if(size(a)+size(b)>12){
    const left=imageLayers(r,a,p),right=a===b?left:imageLayers(r,b,p);
    let pairs=0;
    for(const x of left)for(const y of right){
      r.spend(x.length*y.length);
      pairs+=size(x===y?x:u.common(x,y));
    }
    return pairs;
  }
  return equalImages(r,a,u.divRem(p,a).r,b,u.divRem(p,b).r);
}

// A generic plane projection preserves the first nonzero difference
// of every pair of sheets. For two branches the projected intersection
// is the sum over their ordered sheet pairs of ord_t(delta)/e. At a
// common prefix with orbit size l exactly r1*r2/l pairs still coincide.
function projected(r:Ring,sheets:Sheets,e:number,mu:number|undefined,degree:number){
  const {f,parameters}=sheets,m=size(f),groups=signatures(r,sheets,e);
  // Over a certified irreducible base the conjugate fibers are
  // isomorphic. Count only pairs over the SAME embedding. Every
  // prefix parameter includes its base, even across inserted zero jets.
  const perFiber=(total:number)=>{
    if(!Number.isSafeInteger(total)||total%degree)throw new Error('分支计数未通过嵌入次数核验');
    return total/degree;
  };
  const counts=new Map<number,number>();
  let branches=0,pairs=0,individual=0,intersection=0;
  for(const [i,a] of groups.entries()){
    branches+=perFiber(a.count);
    let conductor=0;
    for(let k=0;k<parameters.length;k++){
      const l=k?a.periods[k-1]:1;
      conductor+=a.ramification*(a.ramification/l-1);
    }
    const local=conductor/e-a.ramification+1;
    if(!Number.isSafeInteger(local)||local<0||local%2)throw new Error('投影分支的导子未通过核验');
    individual+=perFiber(a.count)*local;
    for(let j=0;j<=i;j++){
      const b=groups[j],product=a.ramification*b.ramification;
      const n=perFiber(a.count);
      let order=0,remaining=i===j?n*(n-1)/2:n*perFiber(b.count);
      for(let k=0;remaining&&k<parameters.length;k++){
        const l=k?a.periods[k-1]:1;
        order+=product/l;
        let next=0;
        if(a.periods[k]===b.periods[k]){
          const same=perFiber(coincident(r,a.f,b.f,parameters[k])*a.periods[k]/product);
          next=i===j?(same-n)/2:same;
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
  let total=0,previous=m*perFiber(m);
  const levels=orbitLevels(r,f,sheets.jets,e,branches*degree,parameters,sheets.base).map(level=>({...level,sheetPairs:0}));
  let index=0;
  for(let k=0;k<parameters.length;k++){
    total+=previous-m;
    if(levels[index]?.power!==k+1)continue;
    const next=coincident(r,f,f,parameters[k]),pairs=(previous-next)/2;
    if(!Number.isSafeInteger(pairs)||pairs<=0)throw new Error('分歧片接触序列不一致');
    levels[index++].sheetPairs=perFiber(pairs);
    previous=next;
  }
  const projectedMilnor=perFiber(total/e-m)+1;
  if(previous!==m||pairs!==branches*(branches-1)/2||projectedMilnor!==individual+2*intersection-branches+1||
    mu!==undefined&&(projectedMilnor<mu||(projectedMilnor-mu)%2))throw new Error('空间与平面投影的局部数不相容');
  const projectedContacts=[...counts].sort(([a],[b])=>a-b).map(([order,pairs])=>({order,pairs}));
  return {branches,projectedContacts,projectedMilnor,levels};
}

// The difference of the two Tarski queries selects exactly the real
// roots whose base coordinate is inside the chosen isolating interval.
function realAt(f:Poly,base?:Poly,embedding?:SpaceEmbedding){
  if(!embedding||embedding.modulus.length===2)return countReal(f);
  if(embedding.imaginary)return 0;
  if(!base)throw new Error('缺少分支基点嵌入');
  let bound=2n;
  for(const [n,d] of f){
    const b=(n<0n?-n:n)/d+2n;
    if(b>bound)bound=b;
  }
  const [left,right]=embedding.interval.map(q=>u.selectedSign(f,[[-bound,1n],[bound,1n]],u.add(base,[u.negate(q)])));
  const count=Number(left-right)/2;
  if(!Number.isSafeInteger(count)||count<0||count>size(f)/size(embedding.modulus))
    throw new Error('实分支的嵌入计数不一致');
  return count;
}

export function ramifiedBranches(r:Ring,axis:number[],sheets:Sheets,e:number,out:NonNullable<GeometryValue['singularity']>,embedding?:SpaceEmbedding){
  const {f,jets,base}=sheets,real=realAt(f,base,embedding);
  const {branches,projectedMilnor,projectedContacts,levels}=projected(r,sheets,e,out.milnor,embedding?size(embedding.modulus):1);
  const last=levels.at(-1)!,realBranches=realAt(last.polynomial,last.base,embedding);
  if(!embedding?.imaginary&&(realBranches>branches||(branches-realBranches)%2||e%2&&real!==realBranches))
    throw new Error('分歧支的实共轭计数不一致');
  out.branches=branches;
  if(!embedding?.imaginary)out.realBranches=realBranches;
  out.subtype=embedding?.imaginary||realBranches?'space':'isolated-real';
  if(e===1){
    out.contacts=projectedContacts;
    if(projectedContacts.length===1&&projectedContacts[0].order>1)out.contactOrder=projectedContacts[0].order;
  }
  let remaining:number=mathLimits.scalar-96*levels.length;
  const text=(p:Poly)=>{
    if(remaining<0)return [];
    const values=p.map(encode);
    remaining-=8;
    for(const s of values)remaining-=s.length+3;
    return values;
  };
  const trace={axis,polynomial:text(f),real,jets:jets.map(row=>row.map(text)),
    ramification:e,projectedMilnor,projectedContacts,
    levels:levels.map(({power,sheetPairs,polynomial,parameter})=>({
      power,sheetPairs,polynomial:text(polynomial),parameter:text(parameter)
    }))};
  if(embedding){
    const a=directionRing(r,f),read=(p:Poly)=>a.substitute(p,base!);
    if(read(embedding.modulus).length)throw new Error('分支参数与基点嵌入不一致');
    const center={polynomial:text(embedding.polynomial),interval:text([...embedding.interval]),
      parameter:text(read(embedding.parameter)),
      ...(embedding.imaginary&&{imaginary:text(read(embedding.imaginary))})};
    if(remaining>=0)out.ramifiedTrace={...trace,embedding:center};
  }else if(remaining>=0)out.ramifiedTrace=trace;
  return true;
}
