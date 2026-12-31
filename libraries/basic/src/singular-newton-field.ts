import type {GeometryValue} from '@projective3d/contracts';
import type {Ring,univariate as u,Polynomial} from '@projective3d/library';
import {edgeLength,newtonVertices,resolveBranches} from './singular-branches.ts';
import {key,power,shifted} from './singular-standard.ts';

type C=[u.Poly,u.Poly];
type Form=Map<number,C>;
type Classification=NonNullable<GeometryValue['singularity']>;
type Arithmetic={
  add:(x:C,y:C)=>C;mul:(x:C,y:C)=>C;inverse:(x:C)=>C;neg:(x:C)=>C;
  sign:(x:C)=>bigint;accumulate:(row:Form,k:number,c:C)=>void;
};
const nonzero=([x,y]:C)=>x.length||y.length;
const scalar=(n:number,d=1):C=>n?[[[BigInt(n),BigInt(d)]],[]]:[[],[]];
const exponents=(k:number)=>[power(k,0),power(k,1)];

// Sturm's signed remainders work over the ordered, selected real field.
// At a nonreal center we only test square-freeness, in K[i]. No conjugate
// root is ever substituted for the chosen center.
function faceRoots(face:C[],a:Arithmetic,real:boolean){
  const n=face.length-1;
  if(face.slice(1,-1).every(c=>!nonzero(c))){
    if(!real)return 0;
    return n%2?1:a.sign(face[0])*a.sign(face[n])<0n?2:0;
  }
  let p=face,q=face.slice(1).map((c,i)=>a.mul(c,scalar(i+1)));
  let count=0;
  while(q.length){
    if(real){
      const diff=a.sign(p.at(-1)!)*a.sign(q.at(-1)!)<0n;
      if((p.length-q.length)%2)count+=diff?-1:1;
    }
    if(q.length===1)return count;
    const rest=p.slice(),inv=a.inverse(q.at(-1)!);
    while(rest.length>=q.length){
      const m=rest.length-q.length,c=a.mul(rest.pop()!,inv);
      for(let i=0;i<q.length-1;i++)rest[m+i]=a.add(rest[m+i],a.neg(a.mul(c,q[i])));
      while(rest.length&&!nonzero(rest.at(-1)!))rest.pop();
    }
    [p,q]=[q,rest.map(a.neg)];
  }
}

// Only an exactly verified pure power permits recentering a repeated
// face without adjoining its roots. The new variable is X-s*Y^k (or
// its transpose), an invertible analytic change preserving intersections.
function shift(r:Ring,form:Form,a:Arithmetic,face:C[],axis:number,h:number){
  const n=face.length-1;
  const root=a.neg(a.mul(face[n-1],a.inverse(a.mul(face[n],scalar(n)))));
  if(!nonzero(root))return;
  for(let j=n;j>0;j--){
    const term=a.mul(a.mul(face[j],root),scalar(j,n+1-j));
    if(nonzero(a.add(term,face[j-1])))return;
  }
  const s=axis?a.inverse(root):root;
  const result:Form=new Map();
  for(const [k,v] of form){
    const m=power(k,axis),o=power(k,1-axis);
    r.spend(m+1);
    let c=v;
    for(let j=m;j>=0;j--){
      const index=shifted(j*key(axis),(o+h*(m-j))*key(1-axis));
      a.accumulate(result,index,c);
      if(j)c=a.mul(a.mul(c,s),scalar(j,m+1-j));
    }
  }
  return result;
}

type Group={x:number;y:number;n:number};
function polygon(r:Ring,form:Form,a:Arithmetic,real:boolean,out:Classification,after=0):void{
  const vertices=newtonVertices([...form.keys()].map(exponents));
  if(!vertices.length)return;
  const sx=vertices[0][0],sy=vertices.at(-1)![1];
  if(sx>1||sy>1)return;
  const groups:Group[]=[];
  if(sx)groups.push({x:Infinity,y:1,n:1});
  if(sy)groups.push({x:1,y:Infinity,n:1});
  let realCount=sx+sy;
  for(let i=1;i<vertices.length;i++){
    const [x,y]=vertices[i-1],[s,t]=vertices[i];
    const n=edgeLength(s-x,y-t),p=(s-x)/n,q=(y-t)/n;
    r.spend(n+1);
    const face=Array.from({length:n+1},(_,j)=>form.get((x+j*p)*key(0)+(y-j*q)*key(1))??scalar(0));
    const count=faceRoots(face,a,real);
    if(count===undefined){
      const h=Math.max(p,q);
      if(h<=after||Math.min(p,q)!==1)return;
      const shifted=shift(r,form,a,face,p===1?0:1,h);
      if(shifted)polygon(r,shifted,a,real,out,h);
      return;
    }
    if(count<0||count>n||real&&(n-count)%2)throw new Error('切向实根数未通过奇偶核验');
    realCount+=count;
    groups.push({x:q,y:p,n});
  }
  // Each primitive edge gives n irreducible branches with valuations
  // (q,p). Roots are simple, so two branches meet with intersection
  // min(q_i*p_j,q_j*p_i), including unequal roots on a single face.
  let branches=0,mu=1;
  const counts=new Map<number,number>();
  for(const [i,g] of groups.entries()){
    branches+=g.n;
    mu-=g.n;
    if(Number.isFinite(g.x+g.y))mu+=g.n*(g.x-1)*(g.y-1);
    r.spend(i+1);
    for(let j=0;j<=i;j++){
      const h=groups[j],pairs=i===j?g.n*(g.n-1)/2:g.n*h.n;
      if(!pairs)continue;
      const order=Math.min(g.x*h.y,g.y*h.x);
      counts.set(order,(counts.get(order)??0)+pairs);
      mu+=2*pairs*order;
    }
  }
  if(!branches||!Number.isSafeInteger(mu)||mu<1||out.milnor!==undefined&&mu!==out.milnor)return;
  const contacts=[...counts].sort(([a],[b])=>a-b).map(([order,pairs])=>({order,pairs}));
  out.milnor=mu;
  out.contacts=contacts;
  out.branches=branches;
  if(real)out.realBranches=realCount;
  if(contacts.length===1&&contacts[0].order>1&&groups.every(g=>Math.min(g.x,g.y)===1))
    out.contactOrder=contacts[0].order;
  out.subtype=real&&!realCount?'isolated-real':branches===1?'cusp':
    out.contactOrder===2&&branches===2?'tacnode':out.contactOrder?'tangent-branches':'multiple';
  if(vertices.length===2){
    const [[x,y],[s,t]]=vertices;
    if([...form.keys()].every(k=>(power(k,0)-x)*(y-t)+(power(k,1)-y)*(s-x)===0))out.tjurina??=mu;
  }
}

export function embeddedBranches(r:Ring,form:Form,a:Arithmetic,real:boolean,out:Classification,m:number,budget:number){
  polygon(r,form,a,real,out);
  if(!real||m>budget)return;
  // Translation may have canceled every nonrational coefficient exactly.
  // In that case the ordinary resolution also supplies the trace.
  const f:Polynomial=new Map();
  for(const [k,[x,y]] of form){
    if(y.length||x.length!==1)return;
    const powers=exponents(k);
    f.set(powers.join(),{powers,value:x[0]});
  }
  resolveBranches(r,f,out);
}
