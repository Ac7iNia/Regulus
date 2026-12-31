import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {formEquation,formPolynomial} from './common-surface.ts';
import {oversizedCoefficient} from './ideal.ts';
import {multiply,numeric,plus,times,type Polynomial,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,negate,one,zero} from './roots.ts';
import {positiveRoot} from './selected-field.ts';

const integer=(v:number):Q=>[BigInt(v),1n];
const square=(x:Q)=>times(x,x);
const numberOf=(x:Q)=>numeric(encode(x));
const close='相邻分量的间距未能分离';
function bounded(x:Q){
  if(oversizedCoefficient(x))throw new Error('偏心分量超过换基预算');
  return x;
}
function power([a,b]:Q,d:number):Q{
  if(Math.max(a.toString(2).length,b.toString(2).length)*d>4096)throw new Error('偏心分量超过幂次预算');
  return [a**BigInt(d),b**BigInt(d)];
}

// Coefficients of (x-c)^n in descending order. On an axis only the
// constant changes when the other variables are set to zero.
function binomials(n:number,c:Q,limit=n){
  const values=[one];
  for(let i=1;i<=limit;i++)
    values.push(bounded(times(times(values[i-1],c),[BigInt(i-n-1),BigInt(i)])));
  return values;
}

type Shell={poly:Polynomial;level:Q;center:Q[];multiplicity:number};
function shell(d:number,axes:number[],weights:Q[],center:Q[],constant:Q,multiplicity:number):Shell{
  const poly:Polynomial=new Map();
  let level=negate(constant);
  if(constant[0])poly.set([0,0,0,d].join(),{powers:[0,0,0,d],value:constant});
  for(const [i,axis] of axes.entries()){
    const row=binomials(d,center[i]);
    for(let k=0;k<d;k++)if(row[k][0]){
      const powers=[0,0,0,k];powers[axis]=d-k;
      poly.set(powers.join(),{powers,value:bounded(times(row[k],weights[i]))});
    }
    level=bounded(plus(level,times(weights[i],row[d])));
  }
  return {poly,level,center,multiplicity};
}

// Seek F = s A^p B^q, with A,B translates of the same weighted sum
// of even powers (including unequal levels). This is a proposal only.
// Compare every coefficient of the product, including the omitted ones.
function recover(e:Equation,axes:number[]){
  // The numerator and denominator may each use the whole 4096-bit
  // coefficient budget. The exact check is in formPolynomial.
  const textLimit=2*Math.ceil(4096*Math.log10(2))+2;
  if(e.degree>128||e.terms.some(t=>t.coefficient.length>textLimit))return;
  const top=e.terms.filter(t=>!t.powers[3]),D=e.degree;
  const d=Math.min(...top.flatMap(t=>t.powers.filter(Boolean))),m=D/d;
  if(d<4||d>64||d%2||!Number.isInteger(m)||m<2||m>8||
    top.length!==(axes.length===2?m+1:(m+1)*(m+2)/2))return;
  const f=formPolynomial(e);
  function entry(i:number,k:number,j=i,l=0){
    const powers=[0,0,0,D-k-l];powers[i]=k;powers[j]+=l;
    return f.get(powers.join())?.value??zero;
  }
  const scale=entry(axes[0],D);
  if(!scale[0])return;
  const weights=axes.map((i,j)=>j?bounded(divide(entry(axes[0],D-d,i,d),times(scale,integer(m)))):one);
  if(weights.some(w=>w[0]<=0n))return;
  // Since d>2, the first two axis coefficients are independent of
  // both levels. Newton sums give S=p a+q b and T=p q (a-b)^2.
  const moments=axes.map(i=>{
    const lead=entry(i,D);
    const row=(k:number)=>bounded(divide(entry(i,D-k),lead));
    const first=row(1),second=row(2),S=divide(negate(first),integer(d));
    const R=divide(difference(square(first),times(integer(2),second)),integer(d));
    return {row,first,S,T:bounded(difference(times(integer(m),R),square(S)))};
  });
  const pivot=moments.findIndex(t=>t.T[0]>0n);
  if(pivot<0||moments.some(t=>t.T[0]<0n))return;
  let budget=100000;
  function verify(a:Shell,b:Shell){
    let product:Polynomial=new Map([['0,0,0,0',{powers:[0,0,0,0],value:scale}]]);
    for(const s of [a,b])for(let k=0;k<s.multiplicity;k++){
      if((budget-=product.size*s.poly.size)<0)throw new Error('偏心分量超过乘回预算');
      product=multiply(product,s.poly,D);
      for(const [key,t] of product)if(!bounded(t.value)[0])product.delete(key);
      if(product.size>8192)return false;
    }
    return product.size===f.size&&[...f].every(([key,t])=>!compare(t.value,product.get(key)?.value??zero));
  }
  for(let p=1;p<=m/2;p++){
    const q=m-p;
    const deltas=moments.map(t=>t.T[0]?positiveRoot(bounded(divide(t.T,integer(p*q)))):zero);
    if(deltas.some(t=>!t))continue;
    // Select the signs jointly. Exchanging both factors at equal
    // multiplicity leaves the polynomial unchanged.
    const active=axes.map((_,i)=>i).filter(i=>deltas[i]![0]&&(p!==q||i!==pivot));
    for(let mask=0;mask<2**active.length;mask++){
      const delta=deltas.map((t,i)=>{
        const j=active.indexOf(i);
        return j>=0&&(mask&(1<<j))?negate(t!):t!;
      });
      const a=moments.map(({S},i)=>divide(plus(S,times(integer(q),delta[i])),integer(m)));
      const b=a.map((x,i)=>difference(x,delta[i]));
      const r=binomials(d*p,a[pivot],d+1),s=binomials(d*q,b[pivot],d+1);
      const {row,first}=moments[pivot];
      // The first two coefficients left after subtracting the pure
      // powers are linear in the two unknown constant shifts.
      function residual(k:number){
        let value=row(k);
        for(let i=0;i<=k;i++)value=difference(value,times(r[i],s[k-i]));
        return bounded(value);
      }
      const u=residual(d),v=divide(difference(residual(d+1),times(u,first)),integer(d));
      const constant=(x:Q,c:Q,k:number)=>bounded(times(weights[pivot],
        plus(power(x,d),divide(c,times(integer(k),delta[pivot])))));
      const left=shell(d,axes,weights,a,constant(a[pivot],difference(v,times(u,b[pivot])),p),p);
      const right=shell(d,axes,weights,b,constant(b[pivot],difference(times(u,a[pivot]),v),q),q);
      if(verify(left,right))return {shells:[left,right],d,weights,scale};
    }
  }
}

// Exact dyadic bounds for (a/b)^(1/d) in [0,1]. All three lengths
// below are compared relative to the longest, without subtracting
// nearly equal floating-point radii.
function interval([a,b]:Q,d:number,unit:bigint){
  if(!a)return [0n,0n];
  if(a===b)return [unit,unit];
  // floor((a U^d / b)^(1/d)) is unchanged by taking the inner
  // floor first. Divide once. All trial powers then fit in U^d.
  const n=BigInt(d),value=a*unit**n,scaled=value/b;
  let lo=0n,hi=unit;
  while(hi-lo>1n){
    const mid=(hi+lo)>>1n;
    if(mid**n<=scaled)lo=mid;else hi=mid;
  }
  return [lo,lo**n*b===value?lo:hi];
}

// The triangle inequality in the weighted l^d norm proves either
// strict containment or disjoint balls. In the former case the outer
// factor has negative sign on the inner shell, including at an isolated
// centre. Never certify intersecting or indistinguishable shells.
function separate(shells:Shell[],weights:Q[],d:number){
  const [a,b]=shells;
  const gap=weights.reduce((v,w,i)=>bounded(plus(v,times(w,power(difference(a.center[i],b.center[i]),d)))),zero);
  const lengths=[a.level,b.level,gap];
  const largest=lengths.reduce((j,v,i)=>compare(v,lengths[j])>0n?i:j,0);
  const ratios=lengths.filter((_,i)=>i!==largest).map(q=>divide(q,lengths[largest]));
  // A ratio of two bounded lengths uses at most 8192 bits. The
  // transient product with U^d needs at most 4096 further bits.
  // Keep this independent of the digits spent on the input itself.
  const cap=Math.floor(4095/d);
  // Exact separation and representability are different questions.
  // If the first dyadic enclosure straddles a tangency, refine within
  // the integer bit budget before making any claim about layer count.
  let bits=Math.min(64,cap),margin=0;
  while(bits>0){
    const unit=1n<<BigInt(bits);
    const [[l,h],[u,v]]=ratios.map(q=>interval(q,d,unit));
    if(l+u>unit){
      if(bits>64)throw new Error(close);
      return;
    }
    if(h+v<unit){
      margin=Number(unit-h-v)/Number(unit);
      break;
    }
    if(bits===cap||l===h&&u===v)break;
    bits=Math.min(cap,bits*2);
  }
  if(!margin)throw new Error(close);
  const scale=numberOf(lengths[largest])**(1/d);
  const width=scale/Math.min(...weights.map(numberOf))**(1/d);
  const altitude=scale/numberOf(weights.reduce(plus,zero))**(1/d);
  const size=Math.max(width,...shells.flatMap(t=>t.center.map(q=>Math.abs(numberOf(q)))));
  return {outer:largest,limited:!(margin*altitude>128*Number.EPSILON*size)};
}

// Exact extrema of the weighted norm on the coordinate box. The two
// active axes of a plane chart give an enclosing rectangle, hence also
// a safe exclusion test when its lifted third coordinate is clipped.
function inWindow(s:Shell,weights:Q[],d:number,radius:number){
  if(s.level[0]<0n)return false;
  try{
    const r=boxRadius(radius);
    let low=zero,high=zero;
    for(const [i,w] of weights.entries()){
      const c=s.center[i][0]<0n?negate(s.center[i]):s.center[i];
      if(compare(c,r)>0n)low=bounded(plus(low,times(w,power(difference(c,r),d))));
      high=bounded(plus(high,times(w,power(plus(c,r),d))));
    }
    return compare(low,s.level)<=0n&&compare(high,s.level)>=0n;
  }catch{return true;}
}

export function offsetShells(e:Equation,radius:number,axis?:number){
  let result;
  try{result=recover(e,[0,1,2].filter(i=>i!==axis));}catch{return;}
  if(!result)return;
  const {shells,d,weights,scale}=result;
  const visible=shells.filter(s=>s.level[0]>=0n);
  let outer=2,limited=false;
  if(visible.length===2){
    const relation=separate(shells,weights,d);
    if(relation===undefined)return;
    ({outer,limited}=relation);
  }
  const layers=visible.filter(s=>inWindow(s,weights,d,radius)).map(s=>{
    const negative=outer<2&&s!==shells[outer]&&shells[outer].multiplicity%2===1;
    if(negative!==(scale[0]<0n))for(const t of s.poly.values())t.value=negate(t.value);
    return {equation:formEquation(s.poly),multiplicity:s.multiplicity,point:!s.level[0]};
  });
  return {layers,limited:limited&&layers.length>1};
}
