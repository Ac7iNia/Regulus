import type {DisplayVector3,Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {coefficient,gcd,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,decompose,difference,divide,encode,midpoint,negate,one,selectedSign,trim,valueAt,zero,
  type Interval,type Poly} from './roots.ts';

const minus=negate(one);
const abs=(v:Q)=>v[0]<0n?negate(v):v;
const max=(x:Q,y:Q)=>compare(x,y)>0n?x:y;
const min=(x:Q,y:Q)=>compare(x,y)<0n?x:y;
const sum=(a:Q[])=>a.reduce(plus,zero);
const bits=(x:bigint)=>x.toString(2).length;
type Spend=(cost:number)=>void;
type Site={x:Q;value:Q;error:Q;root?:{f:Poly;interval:Interval}};
type Axis={p:Poly;sites:Site[];monomial:boolean};

function axis(p:Poly):Axis{
  let left=zero,right=zero,count=0;
  for(let k=1;k<p.length;k++)if(p[k][0]){
    count++;
    left=plus(left,k%2?negate(p[k]):p[k]);
    right=plus(right,p[k]);
  }
  const sites=[{x:minus,value:left,error:zero},{x:one,value:right,error:zero}];
  return {p,sites,monomial:count===1};
}

// Reserve all three derivative chains before starting root isolation.
// Charge the cleared integer height, including unrelated denominators.
function reserve({p,monomial}:Axis,spend:Spend){
  const d=p.length-1;
  if(d<=2||monomial)return;
  const denominator=p.reduce((s,[,b])=>s/gcd(s,b)*b,1n);
  const height=p.reduce((h,[a,b])=>Math.max(h,bits(a*(denominator/b))),0);
  spend(d*d*(d+height));
}

// Work on [-1,1]. At a stationary point alpha, |p(mid)-p(alpha)|
// is bounded by ||p''|| * width^2 / 8. This interval only proposes
// heights. Exact equality at an irrational site is checked below.
function stationary({p,sites,monomial}:Axis,spend:Spend){
  const d=p.length-1;
  if(d===1)return;
  if(monomial){
    sites.push({x:zero,value:zero,error:zero});
    return;
  }
  if(d===2){
    const x=divide(negate(p[1]),plus(p[2],p[2]));
    if(compare(abs(x),one)<0n)sites.push({x,value:valueAt(p,x),error:zero});
    return;
  }
  let second=zero;
  for(let i=1;i<=d;i++)if(p[i][0])
    second=plus(second,times(abs(p[i]),[BigInt(i*(i-1)),1n]));
  const derivative=p.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]));
  const {factors,roots}=decompose(derivative);
  const support=new Map(factors.map(l=>[l.multiplicity,l.coefficients.map(coefficient)]));
  for(const {interval,multiplicity} of roots){
    const [a,b]=interval;
    if(compare(b,minus)<=0n||compare(a,one)>=0n)continue;
    const widthBits=Math.max(bits(a[1]),bits(b[1]));
    if(d*widthBits>8192)throw new Error('驻点区间超出位长预算');
    spend(d*(2*widthBits+d));
    if(!compare(a,b)){
      sites.push({x:a,value:valueAt(p,a),error:zero});
      continue;
    }
    const f=support.get(multiplicity)!;
    if(compare(a,minus)<=0n&&selectedSign(f,interval,[one,one])<=0n||
       compare(b,one)>=0n&&selectedSign(f,interval,[minus,one])>=0n)continue;
    const lo=max(a,minus),hi=min(b,one),x=midpoint(lo,hi),width=difference(hi,lo);
    const error=times(times(second,times(width,width)),[1n,8n]);
    sites.push({x,value:valueAt(p,x),error,root:{f,interval}});
  }
}

// Try a short rational height in the joint enclosure. An inconclusive
// reconstruction never proves that the window is empty or in contact.
function propose(lo:Q,hi:Q,spend:Spend){
  if(!compare(lo,hi))return lo;
  const mid=midpoint(lo,hi);
  let [a,b]=abs(mid),x=0n,y=1n,u=1n,v=0n;
  for(let i=0;i<64&&b;i++){
    spend(1+bits(b));
    const k=a/b;
    [a,b]=[b,a%b];[x,u]=[u,x+k*u];[y,v]=[v,y+k*v];
    const q:Q=[mid[0]<0n?-u:u,v];
    if(compare(lo,q)<=0n&&compare(q,hi)<=0n)return q;
  }
}

// Recover exactly what the renderer receives, including subnormals.
// Formatting a double to a shortest decimal would hide its displacement.
const view=new DataView(new ArrayBuffer(8));
export function binaryWindowCoordinate(t:number):Q{
  if(!t)return zero;
  view.setFloat64(0,Math.abs(t));
  const word=view.getBigUint64(0),e=word>>52n;
  const m=(word%(1n<<52n)+(e?1n<<52n:0n))*(t<0?-1n:1n);
  const k=e?e-1075n:-1074n;
  return k<0n?[m,1n<<-k]:[m<<k,1n];
}

function contacts(rows:Axis[],constant:Q,flip:boolean,r:Q,radius:number,spend:Spend){
  const orient=(q:Q)=>flip?negate(q):q;
  const target=negate(orient(constant));
  const low=rows.map(({sites})=>sites.map(t=>orient(t.value)).reduce(max));
  const high=rows.map(({sites})=>sites.map(t=>plus(orient(t.value),t.error)).reduce(max));
  const excess=difference(sum(high),target),missing=difference(target,sum(low));
  if(excess[0]<0n||missing[0]<0n)return;
  const heights:Q[]=[];
  for(let j=0;j<3;j++){
    const h=propose(max(low[j],difference(high[j],excess)),min(high[j],plus(low[j],missing)),spend);
    if(!h)return;
    heights.push(h);
  }
  if(compare(sum(heights),target))return;
  // Bound each axis error separately, relative to the smallest nonzero
  // normalized term or extremal height. A large cancelling coefficient
  // in another term must not hide a missed contact on a steep axis.
  const scale=rows.flatMap(row=>row.p).concat(heights).filter(q=>q[0]).map(abs).reduce(min);
  const tolerance=times(scale,[1n,1n<<36n]);
  const coords:number[][]=[];
  let boundary=false,count=1;
  for(const [j,{p,sites}] of rows.entries()){
    const points:number[]=[],h=heights[j];
    for(const {x,value,error,root} of sites){
      if(compare(plus(orient(value),error),h)<0n)continue;
      let sign=compare(orient(value),h);
      if(root){
        spend((root.f.length**2+bits(h[0])+bits(h[1]))*p.length);
        const q=p.map(orient);
        q[0]=difference(q[0],h);
        sign=selectedSign(root.f,root.interval,q);
      }
      if(sign>0n)return;
      if(sign<0n)continue;
      const end=!compare(abs(x),one);
      if(root&&compare(difference(root.interval[1],root.interval[0]),times(abs(x),[1n,1n<<40n]))>0n)return;
      const t=end?(x[0]<0n?-radius:radius):numeric(encode(times(x,r)));
      if((!end&&Math.abs(t)>=radius)||(!t&&x[0])||points.includes(t))return;
      const actual=divide(binaryWindowCoordinate(t),r);
      if(compare(abs(difference(actual,x)),times(abs(x),[1n,1n<<36n]))>0n)return;
      if(root||compare(actual,x)){
        const cost=(p.length-1)*Math.max(bits(actual[0]),bits(actual[1]));
        if(cost>16384)return;
        spend(cost);
        if(compare(abs(difference(orient(valueAt(p,actual)),h)),tolerance)>0n)return;
      }
      points.push(t);
      boundary||=end;
    }
    count*=points.length;
    if(!count||count>512)return;
    coords.push(points);
  }
  if(!boundary)return;
  const points:DisplayVector3[]=[];
  for(const x of coords[0])for(const y of coords[1])for(const z of coords[2])points.push([x,y,z]);
  return points;
}

// For C + sum p_i(x_i), the box maximum is C + sum max p_i and its
// entire equality locus is the Cartesian product of the three argmax
// sets. Check both signs when even the cheap samples all vanish.
export function windowExtrema(e:Equation,radius:number){
  const r=boxRadius(radius),polys:Poly[]=[[],[],[]];
  let remaining=240000,denominator=1n,constant=zero;
  const spend=(n:number)=>{if((remaining-=n)<0)throw new Error('窗口驻点核验超出预算');};
  for(const t of e.terms){
    const axes=t.powers.slice(0,3),i=axes.findIndex(k=>k>0);
    if(i>=0&&axes.some((k,j)=>j!==i&&k))return;
    const c=coefficient(t.coefficient);
    if(c[1]<=0n)return;
    const k=i<0?0:axes[i];
    spend(k+t.coefficient.length);
    if(k*Math.max(bits(r[0]),bits(r[1]))>4096)return;
    const q=times(c,[r[0]**BigInt(k),r[1]**BigInt(k)]);
    denominator=denominator/gcd(denominator,q[1])*q[1];
    if(bits(denominator)>4096||bits(q[0])>4096)return;
    if(i<0){constant=plus(constant,q);continue;}
    const p=polys[i];
    while(p.length<=k)p.push(zero);
    p[k]=plus(p[k],q);
  }
  if(polys.some(p=>trim(p).length<2))return;
  const rows=polys.map(axis);
  const bound=(select:typeof max)=>plus(constant,sum(rows.map(row=>row.sites.map(t=>t.value).reduce(select,zero))))[0];
  const low=bound(min),high=bound(max);
  if(low<0n&&high>0n)return;
  for(const row of rows)reserve(row,spend);
  for(const row of rows)stationary(row,spend);
  if(high<=0n){
    const points=contacts(rows,constant,false,r,radius,spend);
    if(points)return points;
  }
  if(low>=0n)return contacts(rows,constant,true,r,radius,spend);
}
