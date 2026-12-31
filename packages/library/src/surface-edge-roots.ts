import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {coefficient,gcd,fraction} from './polynomial.ts';
import {decompose} from './roots.ts';

type Direction=-1|0|1;
type Root={readonly lo:number;readonly hi:number;readonly t:number;readonly multiplicity:number;readonly direction:Direction};
export type SurfaceEdgeResult={kind:'roots';roots:readonly Root[]}|{kind:'zero'|'limited'|'unsupported'};
type Query=(a:readonly number[],b:readonly number[])=>SurfaceEdgeResult;
const unsupported:SurfaceEdgeResult={kind:'unsupported'},limited:SurfaceEdgeResult={kind:'limited'};
const resolution=2**50;

function powers(value:bigint,n:number){
  const p=[1n];
  for(let k=1;k<=n;k++)p.push(p[k-1]*value);
  return p;
}

// Clear denominators once. In the affine world chart w=1, so a single
// positive scale works for every site, including nonuniform subdivisions.
function compile(e:Equation,radius:number,divisions:number){
  const [r,d]=boxRadius(radius);
  const [a,b]=fraction(2n*r,d*BigInt(divisions));
  const num=powers(a,e.degree),den=powers(b,e.degree);
  let lcm=1n;
  const terms=[];
  for(const {powers:p,coefficient:c} of e.terms){
    const [n,q]=coefficient(c);
    lcm=lcm/gcd(lcm,q)*q;
    if(lcm>1n<<2048n)return;
    const k=p[0]+p[1]+p[2];
    terms.push({p,n:n*num[k]*den[e.degree-k],q});
  }
  return terms.map(({p,n,q})=>({p,c:n*(lcm/q)}));
}

// Ascending coefficients of F(start+width*t), 0 <= t <= 1.
function restrict(terms:NonNullable<ReturnType<typeof compile>>,degree:number,axis:number,start:readonly number[],width:number){
  const u=(axis+1)%3,v=(axis+2)%3;
  const U=powers(BigInt(start[u]),degree),V=powers(BigInt(start[v]),degree);
  const p=Array<bigint>(degree+1).fill(0n);
  for(const {p:q,c} of terms)p[q[axis]]+=c*U[q[u]]*V[q[v]];
  while(p.length&&!p.at(-1))p.pop();
  const a=BigInt(start[axis]),w=BigInt(width);
  for(let i=p.length-2;i>=0;i--){
    for(let j=i;j<p.length-1;j++)p[j]+=a*p[j+1];
  }
  let scale=1n;
  for(let i=1;i<p.length;i++){scale*=w;p[i]*=scale;}
  return p;
}

// Bernstein coefficients multiplied by n!. The initial forward
// differences are k!(n-k)! times the corresponding power coefficients.
function bernstein(p:bigint[]){
  const n=p.length-1,factorial=[1n];
  for(let i=1;i<=n;i++)factorial.push(factorial[i-1]*BigInt(i));
  const b=p.map((c,i)=>c*factorial[i]*factorial[n-i]);
  for(let i=1;i<=n;i++)for(let j=n;j>=i;j--)b[j]+=b[j-1];
  return b;
}

function root(lo:number,hi:number,multiplicity:number,after:bigint):Root{
  return {lo,hi,t:(lo+hi)/2,multiplicity,direction:multiplicity%2===0?0:after>0n?1:-1};
}

function finish(roots:Root[]):SurfaceEdgeResult{
  // Never round two distinct roots onto one slot, including at an endpoint.
  for(let i=1;i<roots.length;i++)if(roots[i-1].hi>=roots[i].lo)return limited;
  return {kind:'roots',roots};
}

// Only a persistently ambiguous interval needs square-free decomposition.
// Bound the rare Sturm work separately and round rational bounds outwards.
function repeated(p:bigint[],budget:{sturm:number}):SurfaceEdgeResult{
  if(p.length>13||budget.sturm<=0)return limited;
  const content=p.reduce(gcd,0n);
  if(content>1n)p=p.map(c=>c/content);
  const bits=Math.max(...p.map(c=>(c<0n?-c:c).toString(2).length));
  // A degree-4, 32-bit restriction costs one unit. A cap on calls
  // alone would let one dense, large-coefficient input stall the worker.
  const cost=Math.ceil((((p.length-1)/4)**2*bits/32)**2);
  if(cost>budget.sturm)return limited;
  budget.sturm-=cost;
  const roots:Root[]=[];
  let after=p.find(c=>c!==0n)!;
  const unit=BigInt(resolution);
  try{
    for(const {interval:[[a,b],[c,d]],multiplicity:m} of decompose(p.map(x=>[x,1n])).roots){
      if(c<0n||a>b)continue;
      if(a<0n||c>d||!m)return limited;
      const lo=Number(a*unit/b)/resolution,hi=Number((c*unit+d-1n)/d)/resolution;
      if((lo===0&&c!==0n)||(hi===1&&a!==b))return limited;
      if(c!==0n&&m%2)after=-after;
      roots.push(root(lo,hi,m,after));
    }
  }catch{return limited;}
  return finish(roots);
}

function isolate(p:bigint[],budget:{work:number;sturm:number}):SurfaceEdgeResult{
  if(!p.length)return {kind:'zero'};
  if(p.length===1)return {kind:'roots',roots:[]};
  const n=p.length-1,b=bernstein(p),roots:Root[]=[];
  // Predict only inside a Bernstein interval already known to contain
  // ONE simple root. The last two de Casteljau ordinates give both the
  // value and the derivative without a global monomial cancellation.
  // Overflow or a step outside the interval keeps the original bisection.
  function predict(row:bigint[],width:number){
    if(n>12||width<64)return;
    const values=row.map(Number),work=values.slice();
    let t=.5;
    for(let i=0;i<12;i++){
      for(let j=0;j<=n;j++)work[j]=values[j];
      for(let k=n;k>1;k--)for(let j=0;j<k;j++)work[j]=(1-t)*work[j]+t*work[j+1];
      const step=((1-t)*work[0]+t*work[1])/(n*(work[1]-work[0]));
      t-=step;
      if(!(t>0&&t<1))return;
      if(Math.abs(step)*width<.25)return Math.round(t*width);
    }
  }
  let fixed:bigint[]|undefined;
  function value(site:number){
    fixed??=p.map((c,i)=>c<<BigInt(50*(n-i)));
    const x=BigInt(site);
    let f=p[n];
    for(let j=n-1;j>=0;j--)f=f*x+fixed[j];
    return f;
  }
  function endpoint(row:bigint[],t:number,first:boolean){
    let m=0;
    while(!row[first?m:n-m])m++;
    if(m)roots.push(root(t,t,m,first?row[m]:-row[n-m]));
  }
  // Descartes' rule in Bernstein form counts sign changes on the open
  // interval. Endpoints belong to the parent and are recorded only once.
  function visit(row:bigint[],lo:number,hi:number):boolean{
    let changes=0,previous=0n;
    for(const c of row)if(c){
      if(previous&&(previous>0n)!==(c>0n))changes++;
      previous=c;
    }
    if(!changes)return true;
    if(changes===1){
      // Exactly one simple root. Use integer Horner signs instead of
      // constructing both halves of a Bernstein table at every step.
      budget.work-=50*n;
      if(budget.work<0)return false;
      // Accept the candidate and its neighbour only after exact Horner
      // signs certify the very same dyadic interval. The original endpoints
      // may themselves be other roots, so never test them as candidates.
      const guess=predict(row,hi-lo);
      if(guess!==undefined){
        const i=lo+guess;
        if(i>lo&&i<hi){
          const f=value(i);
          if(!f)lo=hi=i;
          else{
            const right=(f>0n)===(previous>0n),j=i+(right?-1:1);
            if(j>lo&&j<hi){
              const g=value(j);
              if(!g)lo=hi=j;
              else if((g>0n)!==(f>0n)){lo=Math.min(i,j);hi=Math.max(i,j);}
            }
          }
        }
      }
      while(hi-lo>1){
        const mid=(lo+hi)/2,f=value(mid);
        if(!f){lo=hi=mid;break;}
        if((f>0n)===(previous>0n))hi=mid;else lo=mid;
      }
      if(lo!==hi&&(lo===0||hi===resolution))return false;
      roots.push(root(lo/resolution,hi/resolution,1,previous));
      return true;
    }
    if(hi-lo<=1)return false;
    budget.work-=n*n;
    if(budget.work<0)return false;
    // Exact midpoint de Casteljau. Multiply both children by 2^n.
    const left=[],right=[],work=row.slice();
    for(let i=0;i<=n;i++){
      const shift=BigInt(n-i);
      left[i]=work[0]<<shift;
      right[n-i]=work[n-i]<<shift;
      for(let j=0;j<n-i;j++)work[j]+=work[j+1];
    }
    const mid=(lo+hi)/2;
    if(!visit(left,lo,mid))return false;
    endpoint(right,mid/resolution,true);
    return visit(right,mid,hi);
  }
  endpoint(b,0,true);
  if(!visit(b,0,resolution))return budget.work<0?limited:repeated(p,budget);
  endpoint(b,1,false);
  return finish(roots);
}

/**
 * One PreviewOnly cache per world equation and sampling job. Pass integer
 * lattice sites, not world positions. Each site equals 2*radius/divisions
 * world units. Reversing an edge returns the same object. lo, hi and t are
 * relative to the increasing axis, with direction +1 for negative to
 * positive, -1 for positive to negative and 0 for an even contact.
 * 'zero' means the entire edge vanishes. Only 'roots' with [] proves empty.
 */
export function surfaceEdgeRoots(e:Equation,radius:number,divisions:number,maxEdges=2048):Query{
  const valid=(x:number)=>Number.isSafeInteger(x)&&Math.abs(x)<=2**48;
  if(e.frame||!Number.isSafeInteger(e.degree)||e.degree<0||e.degree>32||e.terms.length>256||
    !valid(divisions)||divisions<=0||!Number.isSafeInteger(maxEdges)||maxEdges<0||
    e.terms.some(({powers:p,coefficient:c})=>p.length<3||p.length>4||
      !p.every(k=>Number.isInteger(k)&&k>=0)||p.reduce((a,b)=>a+b,0)>e.degree||
      c.length>256||!/^[-+]?\d+(?:\/[1-9]\d*)?$/.test(c)))return ()=>unsupported;
  let terms;
  try{terms=compile(e,radius,divisions);}catch{return ()=>unsupported;}
  if(!terms)return ()=>limited;
  const table=terms;
  const budget={work:Math.max(2_000_000,Math.min(16384,maxEdges)*512),sturm:64};
  const cache=new Map<string,SurfaceEdgeResult>();
  return (a,b)=>{
    if(a.length!==3||b.length!==3||!a.every(valid)||!b.every(valid))return unsupported;
    let axis=-1;
    for(let k=0;k<3;k++)if(a[k]!==b[k]){
      if(axis>=0)return unsupported;
      axis=k;
    }
    if(axis<0)return unsupported;
    if(a[axis]>b[axis])[a,b]=[b,a];
    const key=axis+':'+a.join()+':'+b[axis];
    const found=cache.get(key);
    if(found)return found;
    if(cache.size>=Math.min(maxEdges,65536))return limited;
    budget.work-=table.length+e.degree*(e.degree+3);
    if(budget.work<0)return limited;
    const result=isolate(restrict(table,e.degree,axis,a,b[axis]-a[axis]),budget);
    cache.set(key,result);
    return result;
  };
}

// Test both the constant and linear term on all three coordinate
// lines with a common integer scale. A near saddle is never moved to
// the centre of a face merely because a floating residual is small.
export function singularLatticePoint(e:Equation,radius:number,divisions:number){
  if(!Number.isSafeInteger(divisions)||divisions<=0||divisions>2**48||
      e.frame||e.degree>12||e.terms.length>128)return ()=>false;
  let terms;
  try{terms=compile(e,radius,divisions);}catch{return ()=>false;}
  if(!terms)return ()=>false;
  const table=terms;
  let remaining=64;
  return (site:number[])=>{
    if(--remaining<0||!site.every(Number.isSafeInteger))return false;
    for(let k=0;k<3;k++){
      const p=restrict(table,e.degree,k,site,1);
      if(p[0]||p[1])return false;
    }
    return true;
  };
}
