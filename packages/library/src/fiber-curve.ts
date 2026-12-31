import {mathLimits,type DisplayVector3 as V,type Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {criticalPencil} from './critical-fiber.ts';
import {criticalSection} from './critical-section.ts';
import type {Meter} from './section-elimination.ts';
import {chordTube,pairIntervals} from './chord-tube.ts';
import {gcd,numeric,times,type Rational as Q} from './polynomial.ts';
import {squareFree} from './research-interval.ts';
import {add,common,compare,decompose,encode,extensionProduct,midpoint,negate,one,quotient,rootTest,scale,zero,type Poly} from './roots.ts';

// P(t,s) = O(t)/W(t) + D*s, Exclude all poles of W at cuts.
// The two charts of a closed conic identify their endpoints by seam.
// All equations and cuts here concern only the finite display copy.
export type FiberChart={
  O:Poly[];W:Poly;D:Q[];rows:Poly[];bound:Q;closed:boolean;
};
type Cut={t:Q;lo:Q;hi:Q;source:Poly;zeros:Set<Poly>};
// The face equations and cubic discriminant are auxiliary univariate
// data. Bound the work for the entire section, including cancellations.
function auxiliaryProducts(meter?:Meter){
  let remaining=550000;
  const bound=1n<<4096n;
  function product(a:Poly,b:Poly){
    if(!a.length||!b.length)return [];
    const degree=a.length+b.length-2,cost=a.length*b.length;
    if(degree>mathLimits.extendedIsolatedDegreeLimit||(remaining-=cost)<0)
      throw new Error('纤维辅助多项式超出消元预算');
    meter?.(cost,degree);
    const q=extensionProduct(a,b);
    if(q.some(c=>c.some(n=>n>=bound||n<=-bound)))throw new Error('纤维辅助系数超出预算');
    return q;
  }
  return {product,sq:(p:Poly)=>product(p,p)};
}
const real=([a,b]:Q)=>{
  const x=Number(a),y=Number(b),v=Number.isFinite(x)&&Number.isFinite(y)?x/y:numeric(encode([a,b]));
  if(!Number.isFinite(v)||a&&!v)throw new Error('纤维数值超出显示精度');
  return v;
};

// On |t| <= bound, pair each even term with the following odd
// term. An exact common sign and a strict constant exclude a cut.
function excludes(p:Poly,bound:Q){
  if(!p[0][0])return false;
  const sign=p[0][0]<0n?-1n:1n;
  for(let i=0;i<p.length;i+=2){
    const u=p[i],v=p[i+1];
    if(u[0]*sign<0n)return false;
    if(!v)continue;
    const balance=compare(u,times(bound,v[0]*sign<0n?negate(v):v))*sign;
    if(balance<0n||(!i&&!balance))return false;
  }
  return true;
}

// A single isolated root of the square-free support changes sign. Once
// isolated, one exact homogeneous evaluation per split replaces another
// traversal of the entire Sturm chain at both endpoints.
function supportSign(source:Poly){
  const p=squareFree(source);
  let d=1n;
  for(const [,b] of p){
    d=d/gcd(d,b)*b;
    if(d>=1n<<8192n)throw new Error('纤维事件公分母超出预算');
  }
  const row=p.map(([n,b])=>n*(d/b));
  return ([x,y]:Q)=>{
    let r=row.at(-1)!,power=1n;
    for(let i=row.length-2;i>=0;i--){power*=y;r=r*x+power*row[i];}
    return r<0n?-1:r>0n?1:0;
  };
}

// Refine distinct cuts separately to avoid multiplying six face resultants
// into the discriminant. Merge only after a gcd verifies a shared root.
export function fiberPartition(polys:Poly[],bound:Q,bits:number){
  const list:Cut[]=[];
  let work=8_000_000;
  if(!Number.isSafeInteger(bits)||bits<0||bits>4096)throw new Error('纤维事件精度超出预算');
  for(const source of [[bound,one],[negate(bound),one],...polys]){
    if(source.length<2)continue;
    if(source.length>mathLimits.extendedIsolatedDegreeLimit+1||source.some(q=>q.some(c=>c.toString(2).length>512)))
      throw new Error('纤维事件超出预算');
    if(excludes(source,bound))continue;
    if((work-=source.length**2)<0)throw new Error('纤维事件隔离超出预算');
    const sign=supportSign(source);
    for(const {interval} of decompose(source).roots){
      let [lo,hi]=interval;
      if(compare(hi,negate(bound))<0n||compare(lo,bound)>0n)continue;
      if(compare(lo,hi)){
        if((work-=(bits+2)*source.length)<0)throw new Error('纤维事件细化超出预算');
        const left=sign(lo);
        if(left*sign(hi)!==-1)throw new Error('纤维事件端点未分离');
        for(let k=0;k<bits;k++){
          const m=midpoint(lo,hi),mid=sign(m);
          if(!mid){lo=hi=m;break;}
          if(mid===left)lo=m;else hi=m;
        }
      }
      list.push({lo,hi,t:midpoint(lo,hi),zeros:new Set([source]),source});
    }
  }
  const cuts:Cut[]=[];
  for(const cut of list.sort((a,b)=>Number(compare(a.t,b.t)))){
    const last=cuts.at(-1);
    if(last&&compare(cut.lo,last.hi)<=0n){
      if(!rootTest(common(cut.source,last.source))([cut.lo,cut.hi]))throw new Error('纤维事件未分离');
      last.zeros.add(cut.source);
    }else cuts.push(cut);
  }
  return cuts;
}

// Homogeneous integer Horner prevents cancellation inside tiny intervals.
// At a certified cut, force only those polynomials which vanish there.
function prepare(p:Poly){
  const den=p.reduce((d,[,b])=>d/gcd(d,b)*b,1n);
  const a=p.map(([n,d])=>n*(den/d));
  const coeff=p.map(real);
  return ([x,y]:Q,cut?:Cut)=>{
    if(!a.length||cut?.zeros.has(p))return 0;
    if(!cut){
      const t=real([x,y]);
      let value=coeff.at(-1)!,size=Math.abs(value);
      for(let i=a.length-2;i>=0;i--){
        value=value*t+coeff[i];
        size=size*Math.abs(t)+Math.abs(coeff[i]);
      }
      if(Math.abs(value)>size*.01)return value;
    }
    let r=a.at(-1)!,power=1n;
    for(let i=a.length-2;i>=0;i--){power*=y;r=r*x+power*a[i];}
    return real([r,den*power]);
  };
}

// For a cubic d*s^3+a*s²+b*s+c, h=3*d*s+a solves
// h³ - 3*P*h + Q = 0. Compute its critical polynomial before rounding.
// The simple root survives on the one-root side of a double contact.
function cubic(c:Poly,b:Poly,a:Poly,d:Poly,{product,sq}:ReturnType<typeof auxiliaryProducts>){
  const p=add(sq(a),scale(product(b,d),[-3n,1n]));
  const q=add(scale(product(a,sq(a)),[2n,1n]),
    add(scale(product(product(a,b),d),[-9n,1n]),scale(product(c,sq(d)),[27n,1n])));
  const disc=add(sq(q),scale(product(sq(p),p),[-4n,1n]));
  const P=prepare(p),Q=prepare(q),delta=prepare(disc),D=prepare(d);
  return {disc,p,q,d,D,solve(t:Q,a:number,b:number,c:number,cut?:Cut){
    const d=D(t,cut),p=P(t,cut),q=Q(t,cut),f=delta(t,cut);

    // Newton polish repairs cancellation when a finite root is the
    // difference of two large Cardano terms near a leading zero.
    const polish=(x:number)=>{
      for(let i=0;i<3;i++){
        const r=((d*x+a)*x+b)*x+c,derivative=(3*d*x+2*a)*x+b;
        if(!derivative||!r)break;
        const y=x-r/derivative;
        if(!(Math.abs(((d*y+a)*y+b)*y+c)<Math.abs(r)))break;
        x=y;
      }
      return x;
    };
    const root=(h:number)=>(h-a)/(3*d);
    if(f>0){
      const u=Math.cbrt(-(q+Math.sign(q||1)*Math.sqrt(f))/2);
      return {roots:[polish(root(u+p/u))],simple:0};
    }
    if(!f){
      if(!p)return {roots:[root(0)],simple:0};
      const h=-q/(2*p),s=root(2*h),r=root(-h);
      return s<r?{roots:[s,r],simple:0}:{roots:[r,s],simple:1};
    }
    const angle=Math.atan2(Math.sqrt(-f),-q)/3;
    const roots=[0,1,-1].map(k=>root(2*Math.sqrt(p)*Math.cos(angle+k*2*Math.PI/3))).sort((x,y)=>x-y);
    // The escaping root carries the well-conditioned significant bits.
    // Recover the other two using their product and sum from Vieta.
    const k=Math.abs(roots[0])>Math.abs(roots[2])?0:2;
    const large=polish(roots[k]);
    if(Math.abs(large)>8*Math.max(Math.abs(roots[2-k]),Math.abs(roots[1]))){
      const product=-c/(d*large),sum=(b/d-product)/large;
      const disc=sum*sum-4*product;
      if(disc>0){
        const r=(sum+(sum<0?-1:1)*Math.sqrt(disc))/2;
        return {roots:[large,polish(r),polish(product/r)].sort((x,y)=>x-y),simple:0};
      }
    }
    return {roots:roots.map(polish),simple:0};
  }};
}

export function fiberSection({O,W,D,rows}:FiberChart,radius:number,meter?:Meter){
  const r=boxRadius(radius);
  const {product,sq}=auxiliaryProducts(meter);
  const content=rows.reduce((g,p)=>common(g,p));
  if(!content.length)throw new Error('截面恒零');
  let reduced=rows.map(p=>content.length>1?quotient(p,content):p);
  // For F(t,s)=G(t,s^k), keep both levels of the covering. All
  // original face cuts are evaluated before taking the inverse powers.
  const full=reduced;
  const d=full.length-1;
  const mixed=d>3&&full.some((p,k)=>p.length&&k!==0&&k!==d&&k!==d/2);
  const pencil=mixed?(()=>{
    try{return criticalPencil<Cut>(full,prepare);}
    catch{return criticalSection(full,meter);}
  })():undefined;
  const exponent=d<=3||pencil?1:d%2===0&&full[d/2].length?d/2:d;
  if(pencil)reduced=[full[0],full[d]];
  if(exponent>1){
    if(full.some((p,k)=>p.length&&k%exponent))throw new Error('纤维幂未分离');
    reduced=full.filter((_,k)=>k%exponent===0);
  }
  let third=reduced.length===4?cubic(reduced[0],reduced[1],reduced[2],reduced[3],{product,sq}):undefined;
  if(third&&!third.disc.length){
    // The cubic is a cube or has a repeated linear factor over Q(t).
    // In the latter case its two h values are q/(2p) and -q/p.
    // Remove the denominators' content separately before multiplying.
    const {p,q,d}=third,a=reduced[2],s=scale(d,[3n,1n]);
    const primitive=(u:Poly,v:Poly)=>{
      const g=common(u,v);
      return [quotient(u,g),quotient(v,g)];
    };
    if(!p.length)reduced=primitive(a,s);
    else{
      const ap=product(a,p),sp=product(s,p);
      const [u,v]=primitive(add(ap,scale(q,[-1n,2n])),sp);
      const [w,x]=primitive(add(ap,q),sp);
      reduced=[product(u,w),add(product(u,x),product(v,w)),product(v,x)];
    }
    third=undefined;
  }
  let [c,b=[],a=[]]=reduced;
  const lower=add(sq(b),scale(product(a,c),[-4n,1n]));
  const disc=third?.disc??lower;
  if(a.length&&!disc.length){
    // A double section contributes a single stroke. Its vertical factors
    // were removed first, so no simultaneous zeros of a,b,c remain.
    reduced=[b,scale(a,[2n,1n])];
    [c,b,a=[]]=reduced;
    const g=common(c,b);
    if(g.length>1)reduced=[c=quotient(c,g),b=quotient(b,g)];
  }
  const events=pencil?[...pencil.events,content]:third?[third.d,third.p,third.q,disc,content]:[a.length?a:b,disc,content];
  // At a zero of d, the quadratic discriminant determines the finite
  // levels. Partition by a,b as well to fix both one-sided Vieta signs.
  if(third&&third.d.length>1)events.push(a,b,lower);
  events.push(W);
  if(exponent>1)events.push(c);
  for(let k=0;k<3;k++)for(const face of [negate(r),r]){
    let u=add(scale(W,face),scale(O[k],negate(one))),v=scale(W,D[k]);
    if(!v.length)events.push(u);
    else{
      // Eliminate s between v*s=u and the restricted equation.
      // A common denominator is nonzero here since W is positive.
      const g=common(u,v);
      if(g.length>1){u=quotient(u,g);v=quotient(v,g);}
      if(v.length>1&&exponent>1){
        // The original kth coefficient is divisible by W^k. Cancel
        // before multiplying to keep moving-center cuts at low degree.
        let f=rows.at(-1)!;
        for(let j=rows.length-2;j>=0;j--)f=add(product(quotient(f,v),u),rows[j]);
        events.push(f);
        continue;
      }
      let f=full.at(-1)!,power=[one];
      for(let j=full.length-2;j>=0;j--){
        power=product(power,v);
        f=add(product(f,u),product(full[j],power));
      }
      events.push(f);
    }
  }
  const bits=pencil?64:exponent===1?32:32+12*exponent;
  const origin=O.map(prepare),weight=prepare(W),direction=D.map(real);
  const A=prepare(a),B=prepare(b),C=prepare(c),delta=prepare(lower);
  function fiber(t:Q,cut?:Cut,count?:number){
    const w=weight(t),base=origin.map(f=>f(t,cut)/w);
    const x=A(t,cut),y=B(t,cut),z=C(t,cut);
    const roots:number[]=[];
    let simple=0;
    const leading=third?.D(t,cut);
    const critical=pencil&&'mixed' in pencil?pencil.fiber(t,cut,count):pencil?.fiber(t,cut);
    if(critical)roots.push(...critical.roots);
    else if(third&&leading){
      const solution=third.solve(t,x,y,z,cut);
      simple=solution.simple;
      roots.push(...solution.roots);
    }else if(x){
      const d=delta(t,cut);
      if(d===0)roots.push(-y/(2*x));
      if(d>0){
        const q=-(y+(y<0?-1:1)*Math.sqrt(d))/2;
        roots.push(q/x,z/q);
        roots.sort((p,q)=>p-q);
        if(!(roots[0]<roots[1]))throw new Error('重叠纤维超出精度');
      }
    }else if(y)roots.push(-z/y);
    else if(!z)throw new Error('未分离垂直分量');
    const levels=roots.slice(),branches:{index:number;sign:number}[]=[];
    function push(index:number,sign:number){
      const s=levels[index];
      const root=exponent===1?s:Math.sign(s)*Math.abs(s)**(1/exponent);
      if(exponent>1){
        const f=root**exponent;
        if(!(Math.abs(f-s)<=128*Number.EPSILON*Math.abs(s)))throw new Error('幂提升残差超限');
      }
      roots.push(sign*root);branches.push({index,sign});
    }
    roots.length=0;
    if(exponent%2===0){
      for(let i=levels.length-1;i>=0;i--)if(levels[i]>0)push(i,-1);
      for(let i=0;i<levels.length;i++)if(levels[i]>=0)push(i,1);
    }else for(let i=0;i<levels.length;i++)push(i,1);
    const point=(s:number)=>base.map((x,k)=>x+direction[k]*s) as [number,number,number];
    const points=roots.map(point);
    if(points.some(p=>!p.every(Number.isFinite)))throw new Error('提升坐标超出范围');
    for(let i=1;i<points.length;i++)if(!distance(points[i-1],points[i]))throw new Error('空间层间距超出精度');
    const order=third?3:exponent>1&&c.length&&levels.includes(0)?exponent*(x&&delta(t,cut)===0?2:1):2;
    return {roots,levels,branches,point,points,base,x,y,leading,simple,t,order:critical?.order??order,
      links:critical&&'links' in critical?critical.links:undefined,
      adjacent:critical&&'adjacent' in critical?critical.adjacent:undefined};
  }
  function branchAt(f:ReturnType<typeof fiber>,mid:ReturnType<typeof fiber>,j:number){
    if(f.adjacent)return f.adjacent(mid.t,mid.roots.length,j);
    if(f.links&&mid.links){
      const [cell]=mid.links[j];
      const branch=f.links.findIndex(cells=>cells.includes(cell));
      if(branch<0)throw new Error('高次临界纤维缺少单侧邻接');
      return branch;
    }
    // At degree loss only the sheet with the finite limit -c/b
    // survives. Its sorted side follows from the sign of -b/a.
    const {index:parent,sign}=mid.branches[j];
    j=parent;
    if(third&&!f.leading){
      // For d -> 0 with nonzero a, one root escapes as -a/d.
      // With a -> 0 as well, two roots escape. Their product has
      // sign b/d and their sum follows -a/d if both have one sign.
      if(!mid.leading||!f.levels.length)throw new Error('无有限三次极限');
      if(f.x){
        if(mid.levels.length!==3)throw new Error('三次曲线在退化处未找到匹配的实分支');
        const bounded=j-(mid.x*mid.leading>0?1:0);
        if(bounded<0||bounded>1)throw new Error('无界三次支');
        j=f.levels.length===1?0:bounded;
      }else{
        const finite=mid.levels.length===1?0:mid.y*mid.leading<0?1:mid.x*mid.leading>0?2:0;
        if(j!==finite)throw new Error('无界三次支');
        j=0;
      }
    }else if(third&&f.levels.length===1)j=0;
    else if(third&&f.levels.length===2){
      if(mid.levels.length===1)j=f.simple;
      else if(mid.levels.length===3)j=j===f.simple*2?f.simple:1-f.simple;
      else throw new Error('三次纤维未分离');
    }else if(f.levels.length===1&&mid.levels.length===2){
      if(!f.x&&j!==(mid.x*f.y>0?1:0))throw new Error('首项消失处有无界支');
      j=0;
    }else if(f.levels.length!==mid.levels.length)throw new Error('未分离折返');
    const branch=f.branches.findIndex(b=>b.index===j&&(b.sign===sign||f.levels[j]===0));
    if(branch<0)throw new Error('无可连接的实幂分支');
    return branch;
  }
  // On an affine plane split at the extrema of B(t) too. With A
  // constant, Q(s)=-B(t)/A is then monotone on each open arc. This
  // also gives a diameter fallback at a rank-deficient endpoint.
  let diameter=0;
  if(pencil&&full.slice(1).every(p=>p.length<=1)&&full[d].length===1&&W.length===1&&O.every(x=>x.length<=2)){
    const slope=O.map(p=>real(p[1]??zero)/real(W[0]));
    const anchor=Math.max(...slope.map((v,k)=>direction[k]?0:Math.abs(v)));
    if(anchor){
      events.push(full[0].slice(1).map((x,k)=>times(x,[BigInt(k+1),1n])));
      // |dt| <= |chord|/anchor. The lifted s displacement is bounded
      // by |chord| + |slope|*|dt|, even at a vertical fold.
      diameter=1+2*Math.hypot(...slope)/anchor;
    }
  }
  return {fiber,branchAt,events,bits,content,direction,diameter};
}
type Fiber=ReturnType<ReturnType<typeof fiberSection>['fiber']>;
type Seam={ids:Map<number,number>;p:V[]};
const distance=(a:V,b:V)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

export function traceFibers(charts:FiberChart[],radius:number,n:number,world?:Equation[],meter?:Meter){
  const vertices:number[]=[],indices:number[]=[],isolated:V[]=[];
  const seams=new Map<number,Seam>(),all=new Set<Seam>();
  let remaining=32768;
  const inside=(p:V)=>p.every(x=>Math.abs(x)<=radius);
  const snap=(p:V)=>p.map(x=>Math.abs(Math.abs(x)-radius)<=128*Number.EPSILON*radius?
    Math.sign(x)*radius:x) as [number,number,number];
  const vertex=(point:V)=>{
    const p=snap(point);
    if(!inside(p))throw new Error('纤维跨越裁剪面');
    vertices.push(...p);
    return vertices.length/3-1;
  };
  for(const chart of charts){
    const {fiber,branchAt,events,bits,content,direction,diameter}=fiberSection(chart,radius,meter);
    const tube=diameter&&world&&pairIntervals(world)?chordTube(world):undefined;
    const cuts=fiberPartition(events,chart.bound,bits);
    const ends=cuts.map((cut,i)=>{
      // coprime rational projection: W=0 has no finite preimage.
      // The preceding face event necessarily clips every escaping root.
      if(cut.zeros.has(chart.W))return ():never=>{throw new Error('有理截线跨越极点');};
      const f=fiber(cut.t,cut);
      const key=chart.closed&&(i===0||i===cuts.length-1)?(i===0?-1:1):0;
      const existing=key?seams.get(key):undefined;
      const seam:Seam=existing??{ids:new Map(),p:f.points.map(snap)};
      if(key)seams.set(key,seam);
      all.add(seam);
      const index=(j:number)=>{
        if(!seam.ids.has(j))seam.ids.set(j,vertex(seam.p[j]));
        return seam.ids.get(j)!;
      };
      // Retain the entire clipped generator once. Split it at every
      // incident root of the primitive part, preserving node incidence.
      if(cut.zeros.has(content)&&!existing){
        let l=-Infinity,h=Infinity;
        for(let k=0;k<3;k++){
          const d=direction[k],o=f.base[k];
          if(!d){if(Math.abs(o)>radius)h=-Infinity;continue;}
          const a=(-radius-o)/d,b=(radius-o)/d;
          l=Math.max(l,Math.min(a,b));h=Math.min(h,Math.max(a,b));
        }
        if(l<h){
          const ids=f.roots.flatMap((_,j)=>inside(seam.p[j])?[index(j)]:[]);
          if(!ids.length||!seam.p.some((p,j)=>seam.ids.get(j)===ids[0]&&!distance(p,snap(f.point(l)))))ids.unshift(vertex(f.point(l)));
          if(!ids.length||!seam.p.some((p,j)=>seam.ids.get(j)===ids.at(-1)&&!distance(p,snap(f.point(h)))))ids.push(vertex(f.point(h)));
          for(let j=1;j<ids.length;j++)indices.push(ids[j-1],ids[j]);
        }
      }
      return (j:number,mid:Fiber)=>{
        const branch=branchAt(f,mid,j);
        return {p:seam.p[branch],id:index(branch),order:f.order};
      };
    });
    for(let i=1;i<cuts.length;i++){
      const a=cuts[i-1].t,b=cuts[i].t;
      const mid=fiber(midpoint(a,b));
      for(const [j,p] of mid.points.entries()){
        if(!inside(p))continue;
        const l=ends[i-1](j,mid),r=ends[i](j,mid);
        const span=Math.max(distance(l.p,p),distance(r.p,p));
        const tol=.04*Math.min(1,span)/(n*n);
        if(!(tol>64*Number.EPSILON*Math.max(1,...p.map(Math.abs))))throw new Error('纤维段超出显示精度');
        // A zero base can introduce a kth root on top of a fold.
        // Only apply its spacing where the base actually reaches zero.
        const leftOrder=BigInt(l.order),rightOrder=BigInt(r.order);
        function sample(k:number,count:number){
          if(--remaining<0)throw new Error('截线细分超出预算');
          const x=BigInt(k),y=BigInt(count-k);
          const degree=leftOrder>rightOrder?leftOrder:rightOrder;
          const l=x**leftOrder*BigInt(count)**(degree-leftOrder);
          const r=y**rightOrder*BigInt(count)**(degree-rightOrder);
          const f=fiber([a[0]*b[1]*r+b[0]*a[1]*l,a[1]*b[1]*(l+r)],undefined,mid.points.length);
          if(f.points.length!==mid.points.length)throw new Error('截线中有未隔离临界点');
          return f.points[j];
        }
        // Rational endpoint spacing regularizes simple folds. Keep the
        // same sheet until the next isolated critical or clipping event.
        function link(k:number,count:number,x:V,y:V,left:number,end?:number):number{
          const m=sample(2*k+1,2*count);
          if(distance(m,[(x[0]+y[0])/2,(x[1]+y[1])/2,(x[2]+y[2])/2])>tol||
            tube&&distance(x,y)*diameter>tol&&!tube(x,y,tol)){
            if(count>=2**22)throw new Error('截线细分过深');
            const middle=link(2*k,2*count,x,m,left);
            return link(2*k+1,2*count,m,y,middle,end);
          }
          const next=end??vertex(y);
          indices.push(left,next);
          return next;
        }
        const steps=Math.max(8,Math.ceil(n/3),...chart.rows.map(p=>p.length));
        let prev=l.p,id=l.id;
        for(let k=1;k<=steps;k++){
          const q=k===steps?r.p:sample(k,steps);
          id=link(k-1,steps,prev,q,id,k===steps?r.id:undefined);
          prev=q;
        }
      }
    }
  }
  for(const {ids,p} of all)for(const [j,q] of p.entries())if(!ids.has(j)&&inside(q))isolated.push(q);
  return {vertices,indices,normals:[] as number[],...isolated.length&&{isolated}};
}
