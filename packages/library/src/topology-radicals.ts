import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {checkProfile} from './profile-branches.ts';
import {gcd,numeric,type Rational as Q} from './polynomial.ts';
import {common,compare,decompose,encode,midpoint,negate,one,rootTest,valueAt,zero,type Poly} from './roots.ts';

export type Point=[number,number,number];
export type Radical={d:number;h:Poly};
export type RadicalChart={
  roots:[Radical]|[Radical,Radical];
  // Optional world coordinate that is exactly the first signed radical.
  transverse?:number;
  within:(extent:Q,bounds:Q[],radius:Q)=>boolean;
  section:(t:Q,x:number)=>(a:number,b:number)=>Point;
};
const abs=(q:Q)=>q[0]<0n?negate(q):q;
export const envelope=(p:Poly,bound:Q)=>valueAt(p.map(abs),bound);
const real=(q:Q)=>{
  const a=Number(q[0]),b=Number(q[1]);
  const result=Number.isFinite(a)&&Number.isFinite(b)?a/b:numeric(encode(q));
  if(!Number.isFinite(result)||!result&&q[0])throw new RangeError('分支数值超出显示范围');
  return result;
};
// For large fractions independent rounding of numerator and denominator
// can reverse adjacent abscissae. Round their ratio on the binary grid of
// its own exponent. A subnormal label cannot certify a separate station.
function parameter(t:Q){
  const x=real(t);
  if(t[1]<1n<<53n&&t[0]>-(1n<<53n)&&t[0]<1n<<53n||!x)return x;
  let shift=52-Math.floor(Math.log2(Math.abs(x)));
  let a=abs(t)[0]<<BigInt(Math.max(0,shift)),b=t[1]<<BigInt(Math.max(0,-shift));
  if(a<(b<<52n)){a*=2n;shift++;}
  if(a>=(b<<53n)){b*=2n;shift--;}
  if(shift>1074)throw new RangeError('分支参数过小');
  return Math.sign(x)*Number((2n*a+b)/(2n*b))*2**-shift;
}
function upper({h,d}:Radical,extent:Q):Q{
  const m=envelope(h,extent),k=BigInt(d);
  // A floating proposal only. Prove its upper bound over Q.
  const x=BigInt(Math.ceil(real(m)**(1/d)*4096));
  const bound=4096n**k;
  for(const y of [x,x+1n])if(y**k*m[1]>=m[0]*bound)return [y,4096n];
  throw new RangeError('幂根界超出预算');
}

// Use the homogeneous integer form when a shift or a high contact
// cancels the ordinary evaluation. Neither evaluation decides topology.
export const evaluator=(p:Poly)=>rootEvaluator(p,1);
function rootEvaluator(p:Poly,degree:number){
  if(!p.length)return ()=>0;
  const c=p.map(real);
  const root=(v:number)=>{
    if(degree===1)return v;
    if(degree===3)return Math.cbrt(v);
    const y=Math.abs(v);
    return Math.sign(v)*(degree===2?Math.sqrt(y):y**(1/degree));
  };
  if(c.length===1)return ()=>root(c[0]);
  const d=p.reduce((a,[,b])=>a/gcd(a,b)*b,1n);
  if(d>=1n<<4096n)throw new RangeError('分支系数超出预算');
  const row=p.map(([a,b])=>a*(d/b));
  return (t:Q,x:number)=>{
    let v=c.at(-1)!,b=Math.abs(v);
    for(let i=c.length-2;i>=0;i--){
      v=v*x+c[i];
      b=b*Math.abs(x)+Math.abs(c[i]);
    }
    if(Math.abs(v)>.005*b&&Math.abs(v)>2**-950)return root(v);
    const [s,w]=t;
    let value=row.at(-1)!,power=1n;
    for(let i=row.length-2;i>=0;i--){power*=w;value=value*s+row[i]*power;}
    const den=d*power;
    if(degree===1||!value)return real([value,den]);
    if(value>-(1n<<1000n)&&value<1n<<1000n&&den<1n<<950n)return root(Number(value)/Number(den));
    // h can underflow while its real d-th root is a normal number.
    // Extract a power 2^(k*d) before converting the mantissa to f64.
    const a=value<0n?-value:value,k=Math.floor((a.toString(2).length-den.toString(2).length)/degree);
    const scaled:Q=k<0?[a<<BigInt(-k*degree),den]:[a,den<<BigInt(k*degree)];
    return (value<0n?-1:1)*root(real(scaled))*2**k;
  };
}

type Cut={lo:Q;hi:Q;order:number[]};
function events(roots:Radical[],circle:boolean){
  const list:Cut[]=[];
  for(const [i,{h}] of roots.entries()){
    if(!h.length||h.length>37||h.some(q=>q.some(n=>n.toString(2).length>512)))
      throw new RangeError('空间曲线事件超出预算');
    for(const {interval:[lo,hi],multiplicity} of decompose(h).roots){
      if(!Number.isSafeInteger(multiplicity)||multiplicity<1)throw new Error('分支重数未确认');
      const order=[0,0];order[i]=multiplicity;
      list.push({lo,hi,order});
    }
  }
  if(circle)for(const t of [negate(one),one])list.push({lo:t,hi:t,order:[0,0]});
  const cuts:Cut[]=[];
  let shared:ReturnType<typeof rootTest>|undefined;
  for(const cut of list.sort((a,b)=>Number(compare(a.lo,b.lo)))){
    const p=cuts.at(-1);
    if(!p||compare(p.hi,cut.lo)<0n){cuts.push(cut);continue;}
    const hi=compare(p.hi,cut.hi)<0n?p.hi:cut.hi;
    // Roots of different polynomials are identified only by a common
    // factor in the intersection of their isolating intervals. A seam
    // must itself be isolated as the exact rational -1 or +1.
    if(!cut.order.some(Boolean)||!p.order.some(Boolean)){
      if(compare(p.lo,p.hi)||compare(cut.lo,cut.hi))throw new Error('接缝事件未分离');
    }else{
      shared??=rootTest(common(roots[0].h,roots[1].h));
      if(p.order.some((k,i)=>k&&cut.order[i])||!shared([cut.lo,hi]))throw new Error('相邻分支事件未分离');
    }
    p.lo=cut.lo;p.hi=hi;
    cut.order.forEach((k,i)=>p.order[i]+=k);
  }
  return cuts;
}

// On an open interval a bit records the sign of the centered radical.
// At a zero of order k_i choose the least e with d_i | e*k_i for all i.
// In t-a = +/- s^e, each radical is s^(e*k_i/d_i) times a nonzero
// analytic unit. Reversing s exchanges exactly its odd exponents. An
// even e returns on the same side, with at least one sign exchanged.
function transition(roots:Radical[],order:number[]){
  let e=1,mask=0,flip=0,spacing=1;
  roots.forEach(({d},i)=>{
    const k=order[i];
    if(k){
      mask|=1<<i;
      e*=d/Number(gcd(BigInt(d),BigInt(e*k)));
      spacing=Math.max(spacing,Math.ceil(d/k));
    }
  });
  roots.forEach(({d},i)=>{if(e*order[i]/d%2)flip|=1<<i;});
  return {mask,flip,spacing,fold:e%2===0};
}
type Station=ReturnType<typeof transition>&{
  labels:number[];before?:Arc;after?:Arc;
};
type End=Cut&{t:Q;node:Station};
type Arc={left:End;right:End;negative:number;labels:number[]};
type NodeSample={points:Point[];ids:number[]};
function partition(chart:RadicalChart,circle:boolean){
  const {roots}=chart;
  let negative=0;
  roots.forEach(({h},i)=>{if((h.at(-1)![0]<0n)!==(h.length%2===0))negative|=1<<i;});
  function labels(mask:number){
    return (roots.length===1?[0,1]:[0,1,2,3]).filter(s=>roots.every(({d},i)=>{
      const bit=1<<i;
      if(mask&bit)return !(s&bit);
      return d%2?!((s^negative)&bit):!(negative&bit);
    }));
  }
  if(!circle&&labels(0).length)throw new Error('左端存在无界分支');
  const ends:End[]=[],arcs:Arc[]=[];
  let extent=zero;
  for(const cut of events(roots,circle)){
    if(!circle||compare(cut.lo,negate(one))>=0n&&compare(cut.hi,one)<=0n){
      const trans=transition(roots,cut.order);
      const node:Station={...trans,labels:labels(trans.mask)};
      const end={...cut,t:midpoint(cut.lo,cut.hi),node},left=ends.at(-1);
      const signs=labels(0);
      if(left&&signs.length){
        if(!node.labels.length||!left.node.labels.length)throw new Error('缺少单侧极限');
        arcs.push({left,right:end,negative,labels:signs});
      }
      if(node.labels.length)for(const q of [cut.lo,cut.hi])if(compare(abs(q),extent)>0n)extent=abs(q);
      ends.push(end);
    }
    cut.order.forEach((k,i)=>{if(k%2)negative^=1<<i;});
  }
  if(!circle&&labels(0).length)throw new Error('右端存在无界分支');
  return {chart,ends,arcs,extent,values:roots.map(({h,d})=>rootEvaluator(h,d))};
}
type Partition=ReturnType<typeof partition>;

function seam(a:End,b:End){
  if(a.order.some((k,i)=>k!==b.order[i])||a.node.labels.join()!==b.node.labels.join())
    throw new Error('两图接缝分支不一致');
  b.node=a.node;
}

// Follow the signed arcs *before* sampling. Retain a shared vertex for
// a singular point even when the normalization has several circles.
function circuits(arcs:Arc[]){
  for(const arc of arcs){arc.left.node.after=arc;arc.right.node.before=arc;}
  type Step={arc:Arc;label:number;back:boolean};
  const cycles:Step[][]=[],visited=new Map<Arc,number>();
  for(const first of arcs)for(const sign of first.labels){
    if((visited.get(first)??0)&(1<<sign))continue;
    const cycle:Step[]=[];
    let arc=first,label=sign,back=false;
    do{
      const used=visited.get(arc)??0;
      if(used&(1<<label)||!arc.labels.includes(label))throw new Error('分支重复或拼接错误');
      visited.set(arc,used|(1<<label));
      cycle.push({arc,label,back});
      const node=back?arc.left.node:arc.right.node;
      if(node.fold)back=!back;
      label^=node.flip;
      const next=back?node.before:node.after;
      if(!next)throw new Error('分支未闭合');
      arc=next;
    }while(arc!==first||label!==sign||back);
    cycles.push(cycle);
  }
  return cycles;
}

function section(part:Partition,t:Q,labels:number[],mask:number,negative?:number){
  const {chart,values}=part,x=parameter(t),lift=chart.section(t,x);
  const heights=chart.roots.map(({d},i)=>{
    const bit=1<<i;
    if(mask&bit)return 0;
    const h=values[i](t,x);
    if(!h||!Number.isFinite(h)||d%2===0&&h<0||negative!==undefined&&(h<0)!==!!(negative&bit))
      throw new RangeError('实片符号超出显示精度');
    return Math.abs(h);
  });
  const points:Point[]=[];
  for(const sign of labels){
    const p=lift(sign&1?-heights[0]:heights[0],sign&2?-heights[1]:heights[1]??0);
    for(const q of points)if(q&&p[0]===q[0]&&p[1]===q[1]&&p[2]===q[2])
      throw new RangeError('相邻实片超出显示精度');
    points[sign]=p;
  }
  return points;
}

const distance=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
function sag(a:Point,b:Point,m:Point){
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
  const t=((m[0]-a[0])*x+(m[1]-a[1])*y+(m[2]-a[2])*z)/(x*x+y*y+z*z);
  const s=Math.max(0,Math.min(1,t));
  return Math.hypot(m[0]-a[0]-s*x,m[1]-a[1]-s*y,m[2]-a[2]-s*z);
}

// A single ordered partition for every sign in a cell keeps the
// transverse ordering along whole chords, including at shared nodes.
function sample(part:Partition,arc:Arc,n:number,vertex:(p:Point)=>number,spend:()=>void,nodes:Map<Station,NodeSample>){
  const {left:l,right:r,labels}=arc,paths:number[][]=[];
  const endpoint=(e:End)=>{
    const row:Point[]=[];
    for(const s of labels)row[s]=nodes.get(e.node)!.points[s&~e.node.mask];
    return row;
  };
  const a=endpoint(l),b=endpoint(r);
  for(const s of labels)paths[s]=[nodes.get(l.node)!.ids[s&~l.node.mask]];
  const k=BigInt(l.node.spacing),j=BigInt(r.node.spacing);
  const degree=k>j?k:j;
  const [x,u]=l.t,[y,v]=r.t;
  const mid=section(part,midpoint(l.t,r.t),labels,0,arc.negative);
  let size=0;
  for(const s of labels)size=Math.max(size,distance(a[s],mid[s]),distance(b[s],mid[s]));
  const tol=.024*Math.min(1,size)/(n*n);
  if(!(tol>0&&Number.isFinite(tol)))throw new RangeError('实片细分超出显示精度');
  const steps=Math.max(8,...part.chart.roots.map(({h})=>h.length));
  const low=parameter(l.hi),high=parameter(r.lo),axis=part.chart.transverse;
  let trend=0;
  function segment(i:number,d:number,start:Point[],end:Point[],lo:number,hi:number,last=false){
    spend();
    const den=BigInt(2*d);
    const p=BigInt(2*i+1)**k*den**(degree-k),q=BigInt(2*d-2*i-1)**j*den**(degree-j);
    const t:Q=[x*v*q+y*u*p,u*v*(p+q)],z=parameter(t);
    // With unequal endpoint orders the middle graded parameter is not
    // the arithmetic midpoint. Its abscissa must match both children.
    const m=d===1&&k===j?mid:section(part,t,labels,0,arc.negative);
    if(d<steps||labels.some(s=>distance(start[s],end[s])>18/n||!(sag(start[s],end[s],m[s])<=tol))){
      if(d>=2**22||z<lo||z>hi||(z===lo||z===hi)&&
          (axis===undefined||compare(t,l.hi)<=0n||compare(t,r.lo)>=0n))
        throw new RangeError('分支细分未分离');
      segment(i*2,d*2,start,m,lo,z);
      segment(i*2+1,d*2,m,end,z,hi,last);
    }else{
      // On a run of identical displayed t, require a second projection
      // with strictly monotone |u|. Opposite u signs are disjoint, and
      // for a fixed u sign both v signs have the same u subdivision.
      // Never accept a run straddling a node with a second occupied side.
      if(lo===hi){
        if(axis===undefined||lo===low&&(l.node.before||compare(l.lo,l.hi))||
          hi===high&&(r.node.after||compare(r.lo,r.hi)))throw new RangeError('接触处参数未分离');
        for(const s of labels){
          const direction=Math.sign(Math.abs(end[s][axis])-Math.abs(start[s][axis]));
          if(!direction||trend&&direction!==trend)throw new RangeError('横向实片未分离');
          trend=direction;
        }
      }else trend=0;
      for(const s of labels)paths[s].push(last?nodes.get(r.node)!.ids[s&~r.node.mask]:vertex(end[s]));
    }
  }
  segment(0,1,a,b,low,high,true);
  return paths;
}

// One unbounded parameter with two excluded tails, or a rational conic
// covered by two oppositely parametrized copies of [-1,1].
export function prepareRadicalCurve(charts:RadicalChart[]){
  const circle=charts.length===2;
  const parts=charts.map(chart=>partition(chart,circle));
  if(circle){
    const [a,b]=parts;
    seam(a.ends.at(-1)!,b.ends[0]);seam(b.ends.at(-1)!,a.ends[0]);
  }
  const cycles=circuits(parts.flatMap(p=>p.arcs));
  // The event graph depends only on the equations. Keep no caller-owned
  // arrays or sampled coordinates here. A smaller box still needs its
  // own proof of containment, including the strict boundary check.
  let smallest:Q|undefined;
  return (world:Equation[],radius:number,n:number)=>{
    const bound=boxRadius(radius);
    if(!smallest||compare(bound,smallest)<0n){
      for(const {chart,extent} of parts){
        const t=circle?one:extent;
        if(!chart.within(t,chart.roots.map(root=>upper(root,t)),bound))return;
      }
      smallest=bound;
    }
    return sampleGraph(world,radius,n,parts,cycles);
  };
}

export function radicalCurve(world:Equation[],charts:RadicalChart[],radius:number,n:number){
  return prepareRadicalCurve(charts)(world,radius,n);
}

function sampleGraph(world:Equation[],radius:number,n:number,parts:Partition[],cycles:ReturnType<typeof circuits>){
  const nodes=new Map<Station,NodeSample>(),paths=new Map<Arc,number[][]>();
  const vertices:number[]=[],indices:number[]=[],isolated:Point[]=[],spans:{start:number;count:number}[]=[];
  let fuel=32768;
  function spend(){if(--fuel<0)throw new RangeError('空间曲线细分超出预算');}
  const vertex=(p:Point)=>{
    if(!p.every(x=>Math.abs(x)<radius))throw new RangeError('实片超出显示窗口');
    vertices.push(...p);
    return vertices.length/3-1;
  };
  for(const part of parts){
    let previous:number|undefined;
    for(const {node,t} of part.ends)if(node.labels.length){
      const x=parameter(t);
      if(previous!==undefined&&!(previous<x))throw new RangeError('事件超出显示精度');
      previous=x;
      if(nodes.has(node))continue;
      const points=section(part,t,node.labels,node.mask),ids:number[]=[];
      nodes.set(node,{points,ids});
      for(const s of node.labels){
        const p=points[s];
        if(node.before||node.after)ids[s]=vertex(p);
        else{
          if(!p.every(x=>Math.abs(x)<radius))return;
          isolated.push(p);
        }
      }
    }
  }
  for(const part of parts)for(const arc of part.arcs)paths.set(arc,sample(part,arc,n,vertex,spend,nodes));
  for(const cycle of cycles){
    const start=indices.length;
    for(const {arc,label,back} of cycle){
      const path=paths.get(arc)![label];
      if(back)path.reverse();
      if(indices.length!==start&&indices.at(-1)!==path[0])return;
      for(let j=1;j<path.length;j++)indices.push(path[j-1],path[j]);
    }
    if(indices.at(-1)!==indices[start])return;
    spans.push({start,count:indices.length-start});
  }
  if(!indices.length&&!isolated.length||!checkProfile(world,vertices,isolated))return;
  return {vertices,indices,normals:[] as number[],parts:spans,...isolated.length&&{isolated},
    preserveVertexPrecision:true as const,coverage:{status:'verified' as const,unresolved:0}};
}
