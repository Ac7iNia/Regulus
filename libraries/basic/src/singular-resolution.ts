import {mathLimits} from '@projective3d/contracts';
import {univariate as u,type Polynomial,type Ring} from '@projective3d/library';
import {directionRing,SplitLayer} from './singular-directions.ts';

type P=u.Poly;
type Term={x:number;y:number;c:P};
type Step={slope:P;vertical:boolean;multiplicity:number;layer:{size:number};parameter:P;split?:boolean};
type Branch={g:P;steps:Step[];x:number;y:number};
type Resolution={mu:number;leaves:Branch[]};
const {zero,one,encode}=u;
const id=[zero,one];

// (x,y)=(u,u(v+s)) or (uv,u), dividing by the full exceptional
// multiplicity. Coefficients and all preceding directions are expressed
// at the same root of the new separating polynomial.
function transform(r:Ring,f:Term[],m:number,g:P,base:P,s:P,vertical:boolean){
  const a=directionRing(r,g),groups=new Map<number,Map<number,P>>();
  for(const {x,y,c} of f){
    if(!Number.isSafeInteger(x+y))throw new Error('严格变换指数超出安全整数范围');
    const i=x+y-m,n=vertical?x:y;
    const row=groups.get(i)??new Map<number,P>();
    groups.set(i,row);
    let v=a.substitute(c,base);
    r.spend((s.length?n:0)+1);
    for(let j=n;j>=0;j--){
      row.set(j,a.reduce(u.add(row.get(j)??[],v)));
      if(!s.length||!j)break;
      v=u.scale(a.mul(v,s),[BigInt(j),BigInt(n-j+1)]);
    }
  }
  const result:Term[]=[];
  for(const [x,row] of groups)for(const [y,c] of row)if(c.length)result.push({x,y,c});
  return result;
}

function remap(steps:Step[],apply:(p:P)=>P){
  return steps.map(s=>({...s,slope:apply(s.slope),parameter:apply(s.parameter)}));
}

function visit(r:Ring,f:Term[],g:P,steps:Step[]):Resolution{
  const a=directionRing(r,g);
  r.spend(f.length+steps.length);
  let m=Infinity;
  for(const t of f)m=Math.min(m,t.x+t.y);
  if(!Number.isSafeInteger(m)||!m||steps.length>=1024)throw new Error('分支严格变换未能分离');
  if(f.every(t=>t.x>1)||f.every(t=>t.y>1))throw new Error('严格变换包含非约化轴分量');
  try{
    if(m===1){
      // At a smooth terminal point the orders of x and y are the
      // intersections with their zero axes. The value +infinity means
      // the strict transform itself is that axis. Unequal orders across
      // conjugate fibers require another exact split.
      const axis=(axis:'x'|'y')=>{
        let first:Term|undefined;
        for(const t of f)if(!t[axis]&&(!first||t.x+t.y<first.x+first.y))first=t;
        if(!first)return Infinity;
        a.inverse(first.c);
        return first.x+first.y;
      };
      return {mu:0,leaves:[{g,steps,x:axis('x'),y:axis('y')}]};
    }
    r.spend(m*m);
    const tangent=Array.from({length:m+1},():P=>[]);
    for(const {x,y,c} of f)if(x+y===m)tangent[y]=c;
    while(!tangent.at(-1)!.length)tangent.pop();
    const infinity=m+1-tangent.length;
    const layers=a.layers(tangent);
    // mu=m(m-1)+1+sum(mu_child-1), once per point of the base.
    const result:Resolution={mu:(g.length-1)*(m*(m-1)+1),leaves:[]};
    function lift(h:P[],multiplicity:number,vertical=false){
      const {g:next,base,slope}=a.extend(h);
      const b=directionRing(r,next);
      const path=remap(steps,p=>b.substitute(p,base));
      path.push({slope,vertical,multiplicity,layer:{size:next.length-1},parameter:b.reduce(id)});
      result.mu-=next.length-1;
      // A simple direction gives one smooth branch. Non-axis directions
      // have order one on both coordinates, so no jet expansion is needed.
      if(multiplicity===1&&(!steps.length||slope.length)){
        result.leaves.push({g:next,steps:path,x:1,y:1});
        return;
      }
      const child=visit(r,transform(r,f,m,next,base,slope,vertical),next,path);
      result.mu+=child.mu;
      for(const branch of child.leaves){
        const {x,y}=branch;
        // x here is the order of the exceptional parameter on this
        // individual strict branch, not the whole tangent factor.
        branch.steps[steps.length].multiplicity=x;
        const other=slope.length?x:x+y;
        branch.x=vertical?other:x;
        branch.y=vertical?x:other;
        result.leaves.push(branch);
      }
    }
    if(infinity)lift([[],[one]],infinity,true);
    for(const {h,multiplicity} of layers){
      // Keep the zero slope separate for the pullback of axis orders.
      if(!h[0].length){
        lift([[],[one]],multiplicity);
        if(h.length>2)lift(h.slice(1),multiplicity);
      }else{
        a.inverse(h[0]);
        lift(h,multiplicity);
      }
    }
    return result;
  }catch(error){
    if(!(error instanceof SplitLayer))throw error;
    const p=error.factor;
    if(p.length<2||p.length>=g.length)throw new Error('吹起方向无法分层');
    function restrict(h:P){
      const {reduce}=directionRing(r,h);
      const terms=f.map(t=>({...t,c:reduce(t.c)})).filter(t=>t.c.length);
      return visit(r,terms,h,remap(steps,reduce).map(s=>({...s,split:true})));
    }
    const l=restrict(p),q=restrict(u.quotient(g,p));
    return {mu:l.mu+q.mu,leaves:l.leaves.concat(q.leaves)};
  }
}

// Count pairs of roots a,b with p(a)=q(b) after a nonuniform splitting
// of the two fibers. Over each root of g this is the degree of the gcd
// of h(Y) and q(Y)-p(a). A change of gcd degree splits g exactly.
export function equalImages(r:Ring,g:P,p:P,h:P,q:P):number{
  const a=directionRing(r,g);
  const scalar=(c:typeof one):P=>c[0]?[c]:[];
  const diff=q.map(scalar);
  diff[0]=u.add(diff[0]??[],p.map(u.negate));
  try{return (g.length-1)*a.commonDegree(h.map(scalar),diff);}
  catch(error){
    if(!(error instanceof SplitLayer))throw error;
    const d=error.factor;
    if(d.length<2||d.length>=g.length)throw new Error('分支轨迹无法分层');
    return [d,u.quotient(g,d)].reduce((s,t)=>s+equalImages(r,t,u.divRem(p,t).r,h,q),0);
  }
}

// Noether's formula sums m_i(B)*m_i(C) over the common infinitely near
// points, including the original point. The primitive parameter at step
// i identifies the whole prefix. Never infer identity from a root index.
function contacts(r:Ring,leaves:Branch[],branches:number,mu:number){
  const counts=new Map<number,number>();
  let pairs=0,individual=0,intersection=0;
  for(const [i,a] of leaves.entries()){
    const n=a.g.length-1;
    for(const {multiplicity:m} of a.steps)individual+=n*m*(m-1);
    for(let j=0;j<=i;j++){
      const b=leaves[j],m=b.g.length-1;
      let remaining=i===j?n*(n-1)/2:n*m,order=0;
      for(let k=0;remaining&&k<Math.min(a.steps.length,b.steps.length);k++){
        const x=a.steps[k],y=b.steps[k];
        r.spend(1);
        order+=x.multiplicity*y.multiplicity;
        let next=0;
        if(x.layer===y.layer){
          // Until both projections split, at least one still has the
          // same number of preimages above every point of the layer.
          const equal=x.split&&y.split?equalImages(r,a.g,x.parameter,b.g,y.parameter):n*m/x.layer.size;
          next=i===j?(equal-n)/2:equal;
        }
        if(!Number.isSafeInteger(next)||next<0||next>remaining)throw new Error('分支投影数不一致');
        if(remaining>next){
          counts.set(order,(counts.get(order)??0)+remaining-next);
          pairs+=remaining-next;
          intersection+=(remaining-next)*order;
        }
        remaining=next;
      }
    }
  }
  if(pairs!==branches*(branches-1)/2||individual+2*intersection-branches+1!==mu)
    throw new Error('分支交数与 Milnor 数不一致');
  return [...counts].sort(([a],[b])=>a-b).map(([order,pairs])=>({order,pairs}));
}

// A square-free monic layer only needs a root count. The Sturm-Tarski
// query for q=1 on a strict Cauchy enclosure avoids isolating each root.
export function countReal(g:P){
  if(g.length===2)return 1;
  let bound=2n;
  for(const [a,b] of g){
    const q=(a<0n?-a:a)/b+2n;
    if(q>bound)bound=q;
  }
  return Number(u.selectedSign(g,[[-bound,1n],[bound,1n]],[one]));
}

export function resolvePlane(r:Ring,f:Polynomial){
  const terms=[...f.values()].map(({powers:[x,y],value})=>({x,y,c:[value]}));
  const {leaves,mu}=visit(r,terms,id,[]);
  let branches=0,real=0,total=0,remaining:number=mathLimits.scalar;
  // The trace is optional. Bound its retained size separately and never
  // expose an incomplete collection of slopes as a complete certificate.
  function coefficients(p:P){
    if(remaining<0)return [];
    const values=p.map(encode);
    for(const value of values)remaining-=value.length+3;
    return values;
  }
  const traces=leaves.map(({g,steps})=>{
    const reals=countReal(g);
    branches+=g.length-1;
    total+=(g.length-1)*steps[0].multiplicity;
    real+=reals;
    remaining-=64*(steps.length+1);
    return {polynomial:coefficients(g),real:reals,steps:steps.map(s=>({
      vertical:s.vertical,slope:coefficients(s.slope),multiplicity:s.multiplicity
    }))};
  });
  if(total!==terms.reduce((m,t)=>Math.min(m,t.x+t.y),Infinity))throw new Error('分支重数和未通过核验');
  return {mu,branches,real,traces:remaining>=0?traces:undefined,smooth:branches===total,contacts:contacts(r,leaves,branches,mu)};
}
