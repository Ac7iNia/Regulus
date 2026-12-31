import {CoefficientField,extensionPolynomials} from './equations.ts';
import {univariate} from './ideal.ts';
import {ProjectionRing,type Meter} from './section-elimination.ts';
import {gcd,numeric,plus,type Rational as Q,type Polynomial} from './polynomial.ts';
import {signAtRoot} from './research-finite.ts';
import {squareFree} from './research-interval.ts';
import {add,compare,decompose,divRem,encode,extendedPrefix,midpoint,negate,one,rootTest,scale,trim,valueAt,zero,
  type Interval,type Poly} from './roots.ts';

type Cut={lo:Q;hi:Q;source:Poly};
const real=(q:Q)=>numeric(encode(q));
const at=(rows:Poly[],t:Q)=>trim(rows.map(p=>valueAt(p,t)));
const derivative=(p:Poly[])=>p.slice(1).map((q,i)=>scale(q,[BigInt(i+1),1n]));

// The denominator is positive and common to the whole coefficient
// matrix. Clear it once, then evaluate by homogeneous integer Horner.
function integerRows(rows:Poly[]){
  const den=rows.flat().reduce((d,[,b])=>d/gcd(d,b)*b,1n);
  return rows.map(row=>row.map(([n,d])=>n*(den/d)));
}
function horner(a:bigint[],[x,y]:Q){
  let p=0n,d=1n;
  for(let i=a.length-1;i>=0;i--){p=p*x+a[i]*d;d*=y;}
  return p;
}

// This is strictly a proposal for roots on an open regular interval.
// It can miss a near-double root. Accept only if the exact root count
// is reached with disjoint rational brackets and opposite endpoint
// signs in every bracket. Otherwise use a complete Sturm isolation.
function proposals(c:number[]):number[]{
  const degree=c.length-1,lead=c[degree];
  if(degree===1)return [-c[0]/lead];
  const radius=2*Math.max(1,...c.slice(0,-1).map((x,i)=>Math.abs(x/lead)**(1/(degree-i))));
  if(!Number.isFinite(radius))return [];
  const points=[-radius,...proposals(c.slice(1).map((x,i)=>x*(i+1))).filter(x=>Math.abs(x)<radius),radius];
  const result:number[]=[];
  const value=(x:number)=>c.reduceRight((s,a)=>s*x+a,0);
  for(let k=1;k<points.length;k++){
    let l=points[k-1],h=points[k];
    const left=Math.sign(value(l)),right=Math.sign(value(h));
    if(left*right!==-1)continue;
    for(let j=0;j<88;j++){
      const m=(l+h)*.5;
      if(m===l||m===h)break;
      const sign=Math.sign(value(m));
      if(!sign){l=h=m;break;}
      if(sign===left)l=m;else h=m;
    }
    result.push((l+h)*.5);
  }
  return result;
}
function regularSamples(rows:Poly[]){
  const n=Math.max(...rows.map(row=>row.length));
  const matrix=integerRows(rows.map(row=>Array.from({length:n},(_,i)=>row[i]??zero)));
  return (t:Q,count:number)=>{
    const a=matrix.map(row=>horner(row,t));
    const max=a.reduce((m,x)=>x>m?x:-x>m?-x:m,0n);
    if(!max||!a.at(-1))return;
    const bits=BigInt(Math.max(0,max.toString(2).length-60));
    const c=a.map(x=>Number(x<0n?-(-x>>bits):x>>bits));
    if(!c.at(-1))return;
    const roots=proposals(c);
    if(roots.length!==count)return;
    let previous:Q|undefined;
    const derivative=a.slice(1).map((v,i)=>v*BigInt(i+1));
    for(const [i,x] of roots.entries()){
      if(!Number.isFinite(x)||Math.abs(x)>2**40)return;
      const den=1n<<BigInt(49-Math.max(0,Math.ceil(Math.log2(Math.abs(x)))));
      let y=BigInt(Math.round(x*Number(den)));
      // Near a fold the floating residual can lose all significant
      // digits. The two homogeneous evaluations differ by exactly one
      // power of den, so their integer quotient is a lattice step.
      for(let k=0;k<4;k++){
        const slope=horner(derivative,[y,den]);
        if(!slope)return;
        const delta=horner(a,[y,den])/slope;
        if(!delta)break;
        y-=delta;
      }
      const l:Q=[y-3n,den],h:Q=[y+3n,den];
      if(previous&&compare(previous,l)>=0n||horner(a,l)*horner(a,h)>=0n)return;
      roots[i]=Number(y)/Number(den);
      previous=h;
    }
    return roots;
  };
}

// Isolate in the selected real embedding. Taking the norm back to Q
// would add conjugate fibers and can multiply the degree by deg(disc).
function algebraicRoots(rows:Poly[],{lo,hi,source}:Cut){
  const support=squareFree(source);
  const prefix=support.length>37?extendedPrefix:'';
  const field=new CoefficientField(['alg('+prefix+support.map(encode).join()+';'+encode(lo)+';'+encode(hi)+';0,1)']);
  const f=field.f;
  // A field product is quadratic in the dimension. The Euclidean
  // divisions and sign table use at most a cubic number of row pairs.
  if(field.dimension**2*rows.length**3>8_000_000)throw new Error('临界纤维所选数域运算超出预算');
  const arithmetic=extensionPolynomials(field);
  const p=arithmetic.trim(rows.map(row=>divRem(row,f).r));
  if(!p.length)throw new Error('临界纤维恒为零');
  if(p.length===1)return [];
  const reduced=arithmetic.quotient(p,arithmetic.gcd(p,derivative(p)));
  const chain=[reduced,derivative(reduced)];
  while(chain.at(-1)!.length>1){
    const {r}=arithmetic.div(chain.at(-2)!,chain.at(-1)!);
    if(!r.length)throw new Error('临界纤维含未分离重根');
    chain.push(r.map(q=>q.map(negate)));
  }
  // Horner enclosure over [lo,hi] usually decides a sign directly.
  // At an exact zero or a close cancellation, use gcd and refinement.
  const L=lo[0]*hi[1],H=hi[0]*lo[1],D=lo[1]*hi[1];
  const signs=chain.map(row=>{
    const matrix=integerRows(Array.from({length:Math.max(...row.map(p=>p.length))},
      (_,i)=>row.map(p=>p[i]??zero)));
    return (x:Q|null)=>{
      const coeff=matrix.map(a=>x?horner(a,x):a.at(-1)!);
      let l=0n,h=0n,d=1n;
      for(let i=coeff.length-1;i>=0;i--){
        const a=l*(l<0n?H:L),b=h*(h<0n?H:L);
        const c=l*(l<0n?L:H),e=h*(h<0n?L:H);
        l=(a<b?a:b)+coeff[i]*d;
        h=(c>e?c:e)+coeff[i]*d;
        d*=D;
      }
      if(l>0n)return 1;
      if(h<0n)return -1;
      const value=signAtRoot(f,[lo,hi],trim(coeff.map(n=>[n,1n])));
      return value>0n?1:value<0n?-1:0;
    };
  });
  function variations(x:Q|null,negative=false){
    let v=0,prev=0;
    for(let k=0;k<chain.length;k++){
      const value=signs[k](x)*(negative&&chain[k].length%2===0?-1:1);
      if(!value)continue;
      if(prev&&value!==prev)v++;
      prev=value;
    }
    return v;
  }
  const left=variations(null,true),right=variations(null);
  let h:Q=[2n,1n];
  while(variations(negate(h))!==left||variations(h)!==right){
    if(h[0]>=1n<<64n)throw new Error('临界纤维范围超限');
    h=[h[0]*2n,1n];
  }
  const roots:Interval[]=[];
  function split(a:Q,b:Q,va:number,vb:number,depth:number){
    if(va===vb)return;
    if(depth>160)throw new Error('代数临界纤维未分离');
    if(va===vb+1&&compare(plus(b,negate(a)),[1n,1n<<64n])<=0n){
      const exact=!signs[0](b);
      roots.push([exact?b:a,b]);return;
    }
    const m=midpoint(a,b),v=variations(m);
    split(a,m,va,v,depth+1);split(m,b,v,vb,depth+1);
  }
  split(negate(h),h,left,right,0);
  return roots;
}

function rationalRoots(rows:Poly[],t:Q){
  const p=at(rows,t);
  if(!p.length)throw new Error('纤维恒为零');
  return decompose(p).roots.map(({interval})=>interval);
}

// Place rational horizontal separators between every two event roots.
// Before using the ordered roots of an adjacent regular fiber, prove no
// separator intersects P anywhere between the two parameters. Exterior
// separators detect roots escaping to infinity at a degree drop.
function adjacency(rows:Poly[],roots:Interval[],cut:Cut){
  if(!roots.length)return ():never=>{throw new Error('无有限临界纤维');};
  const barriers=[plus(roots[0][0],negate(one)),
    ...roots.slice(1).map(([l],i)=>midpoint(roots[i][1],l)),plus(roots.at(-1)![1],one)];
  const tests=barriers.map(b=>{
    const q=rows.reduceRight<Poly>((s,c)=>add(scale(s,b),c),[]);
    if(!q.length||!valueAt(q,cut.lo)[0]||!valueAt(q,cut.hi)[0])throw new Error('临界纤维隔板穿过根');
    const test=rootTest(squareFree(q));
    return (interval:Interval)=>!valueAt(q,interval[0])[0]||test(interval);
  });
  const cache=new Map<Q,number[]>();
  return (t:Q,count:number,index:number)=>{
    let map=cache.get(t);
    if(!map){
      const left=compare(t,cut.lo)<0n;
      let sample=t;
      for(let j=0;;j++){
        if(j>80)throw new Error('单侧邻接隔离超出预算');
        const range:Interval=left?[sample,cut.hi]:[cut.lo,sample];
        if(!tests.some(check=>check(range)))break;
        sample=midpoint(sample,left?cut.lo:cut.hi);
      }
      const adjacent=rationalRoots(rows,sample);
      if(adjacent.length!==count)throw new Error('单侧根数不匹配');
      map=adjacent.map(([a,b])=>{
        const i=barriers.findIndex(x=>compare(x,b)>0n);
        if(i<=0)return -1;
        if(compare(barriers[i-1],a)>=0n)throw new Error('单侧根与隔板未分离');
        return i-1;
      });
      cache.set(t,map);
    }
    const result=map[index];
    if(result<0)throw new Error('临界纤维有无界支');
    return result;
  };
}

export function criticalSection(rows:Poly[],meter?:Meter){
  if(rows.length>13||rows.some(p=>p.length>25))throw new Error('混合纤维次数超限');
  const ring=new ProjectionRing(['t','s'],meter),form:Polynomial=new Map();
  rows.forEach((p,j)=>p.forEach((c,i)=>ring.append(form,[i,j],c)));
  if(form.size>12)throw new Error('混合纤维支撑超出预算');
  const disc=univariate(ring.resultant(form,ring.derivative(form,1),1),0);
  if(!disc.length)throw new Error('混合纤维含未分离重支');
  if(disc.some(q=>q.some(n=>n.toString(2).length>384)))throw new Error('混合判别式超出预算');
  const events=[rows.at(-1)!,squareFree(disc)];
  const sample=regularSamples(rows);
  let fullIsolations=0;
  function fiber(t:Q,cut?:Cut,count?:number){
    const fast=!cut&&count!==undefined?sample(t,count):undefined;
    if(fast)return {roots:fast,order:2};
    if(count!==undefined&&++fullIsolations>12)throw new Error('混合纤维回退隔离超出预算');
    const intervals=cut&&compare(cut.lo,cut.hi)?algebraicRoots(rows,cut):rationalRoots(rows,t);
    const roots=intervals.map(pair=>real(midpoint(...pair)));
    const adjacent=cut?adjacency(rows,intervals,cut):undefined;
    return {roots,adjacent,order:2};
  }
  return {events,fiber,mixed:true as const};
}
