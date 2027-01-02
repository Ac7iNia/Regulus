import type {Equation,SampledMap} from '@projective3d/contracts';
import {boxRadius,displayPosition} from './affine-trace.ts';
import {inverseFrame} from './coordinate-frame.ts';
import {unitShell} from './ellipsoid-preview.ts';
import {isAlgebraicEquation} from './equations.ts';
import {integerPullback} from './form-factors-integer.ts';
import {oversizedCoefficient} from './ideal.ts';
import {checkedPoint} from './support-residual.ts';
import {coefficient,gcd,multiply,plus,times,type Polynomial,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,negate,one,zero} from './roots.ts';
import {definitePreview,exactNormal,type Star} from './surface-definite.ts';

const axes=[0,1,2];
// C(12+3,3) covers every ordinary homogeneous layer. Higher degrees
// must reduce to the same work envelope before attempting completion.
const compactTerms=455;
const sign=(q:Q)=>q[0]<0n?-1:1;
const abs=(q:Q)=>q[0]<0n?negate(q):q;
const square=(q:Q)=>times(q,q);
const precision='局部曲面超出显示精度';
type Row={axis:number;weight:Q;offset:Polynomial};
type Chart={level:Q;rows:Row[]};

// Binomial shifts have many powers of the same denominator. Reduce once
// per output coefficient instead of once per pair in the convolution.
function numerator(offset:Polynomial){
  let d=1n;
  if(offset.size>=8)for(const {value:[,b]} of offset.values()){
    d=d/gcd(d,b)*b;
    if(d>=1n<<2048n)return {p:offset,denominator:one};
  }
  if(d===1n)return {p:offset,denominator:one};
  const p:Polynomial=new Map();
  for(const [key,{powers,value:[a,b]}] of offset)p.set(key,{powers,value:[a*(d/b),1n]});
  return {p,denominator:[d*d,1n] as Q};
}

// Peel off a*(x_i-P_i)^2, where a must be a nonzero constant and P_i
// depends only on the remaining axes. The complete remainder, including
// any small mixed terms, has to pass the same test. At most six orders.
function complete(f:Polynomial,free:number[],degree:number,rows:Row[]):Chart|undefined{
  if(!free.length){
    if(f.size===0||f.size===1&&f.has('0,0,0'))return {level:negate(f.get('0,0,0')?.value??zero),rows};
    return;
  }
  next:for(const axis of free){
    const weight=f.get(axes.map(i=>i===axis?2:0).join())?.value;
    if(!weight||rows.length&&sign(weight)!==sign(rows[0].weight))continue;
    const offset:Polynomial=new Map(),rest:Polynomial=new Map();
    for(const [key,t] of f){
      const k=t.powers[axis];
      if(!k)rest.set(key,t);
      else if(k===1){
        const powers=t.powers.slice();
        powers[axis]=0;
        if(powers[0]+powers[1]+powers[2]>degree/2)continue next;
        const value=divide(negate(t.value),plus(weight,weight));
        if(oversizedCoefficient(value))continue next;
        offset.set(powers.join(),{powers,value});
      }else if(k!==2||t.powers.some((v,i)=>v&&i!==axis))continue next;
    }
    if(offset.size>40)continue;
    const {p,denominator}=numerator(offset);
    const factor=divide(weight,denominator);
    for(const [key,t] of multiply(p,p,degree)){
      const value=difference(rest.get(key)?.value??zero,times(factor,t.value));
      if(oversizedCoefficient(value))continue next;
      if(value[0])rest.set(key,{powers:t.powers,value});
      else rest.delete(key);
    }
    const found=complete(rest,free.filter(i=>i!==axis),degree,[{axis,offset,weight},...rows]);
    if(found)return found;
  }
}

function compact(input:Equation){
  // A high-degree lift can have thousands of terms or be deliberately
  // deferred. The caller first tries the standard compact world chart.
  if(input.degree>12&&input.frame)return;
  // A tiny rational level is added to a unit coefficient during a
  // barycentric lift. Bound the numerator and denominator separately.
  if(input.terms.length>compactTerms||isAlgebraicEquation(input)||
    input.terms.some(t=>t.coefficient.length>1024&&t.coefficient.split('/').some(x=>x.length>1024)))return;
  // A bounded integer shear avoids expanding products of four rational
  // linear forms for interactive low-degree tetrahedral previews.
  return input.frame?integerPullback(input,inverseFrame(input.frame),{left:8192,maxTerms:compactTerms}):input;
}
function recover(e:Equation){
  // Avoid even the rational conversion on generic world forms.
  if(!axes.some(i=>e.terms.some(t=>t.powers[i]===2)&&e.terms.every(t=>
    t.powers[i]<2||t.powers[i]===2&&t.powers[3]===e.degree-2)))return;
  const f:Polynomial=new Map();
  for(const t of e.terms){
    const powers=t.powers.slice(0,3),key=powers.join(),value=coefficient(t.coefficient);
    if(f.has(key)||!value[0]||oversizedCoefficient(value))return;
    f.set(key,{powers,value});
  }
  return complete(f,axes,e.degree,[]);
}

// Work in t_j=(x_j-c_j)/s_j where c is the exact image of zero and
// s_j^2=level/weight_j. The inverse map is u_i=t_i-H_i(t_previous).
// A triangular map with unit diagonal has a global polynomial inverse.
// Thus level/weight > 0 gives one whole sphere and zero gives one point.
type Term={powers:readonly number[];factor:Q};
function translate(chart:Chart,degree:number){
  const center=[zero,zero,zero],offsets:Term[][]=[[],[],[]];
  const work={left:8192,maxTerms:128};
  for(const {axis,offset} of chart.rows){
    if(!offset.size)continue;
    let e:Equation={degree,terms:[...offset.values()].map(({powers,value})=>({
      powers:[...powers,degree-powers[0]-powers[1]-powers[2]],coefficient:encode(value),
    }))};
    if(center.some(x=>x[0])){
      const rows=axes.map(i=>[...axes.map(j=>i===j?one:zero),center[i]]);
      e=integerPullback(e,[...rows,[zero,zero,zero,one]],work);
    }
    for(const t of e.terms){
      const factor=coefficient(t.coefficient);
      if(oversizedCoefficient(factor))throw new Error('局部换元超出系数预算');
      if(t.powers[3]===degree)center[axis]=factor;
      else offsets[axis].push({powers:t.powers.slice(0,3),factor});
    }
  }
  return {center,offsets};
}

// Bound each |H_i| by a sum of monomial bounds. A dyadic upper bound
// on the square root suffices. Only accept a strictly interior shell.
function upperRoot([a,b]:Q):Q{
  const k=BigInt(Math.ceil((a.toString(2).length-b.toString(2).length)/2));
  const bound:Q=k<0n?[1n,1n<<-k]:[1n<<k,1n];
  return compare(square(bound),[a,b])<0n?plus(bound,bound):bound;
}
function root([a,b]:Q){
  const shift=(n:bigint)=>Math.max(0,n.toString(2).length-53);
  const left=shift(a),right=shift(b);
  return Math.sqrt(Number(a>>BigInt(left))/Number(b>>BigInt(right)))*2**((left-right)/2);
}
type Shift={p:number;q:number;r:number;value:number};
function normalized(chart:Chart,center:Q[],offsets:Term[][],radius:Q){
  const bounds=[one,one,one],scales=[one,one,one],terms:Shift[][]=[[],[],[]];
  let variation=zero;
  for(const {axis,weight} of chart.rows){
    scales[axis]=divide(chart.level,weight);
    let slope=zero;
    for(const {powers,factor} of offsets[axis]){
      // The square of each normalized coefficient remains rational.
      let ratio=divide(square(factor),scales[axis]),bound=one;
      for(const j of axes)for(let k=0;k<powers[j];k++){
        ratio=times(ratio,scales[j]);
        bound=times(bound,bounds[j]);
        if(oversizedCoefficient(ratio)||oversizedCoefficient(bound))return;
      }
      bound=times(bound,upperRoot(ratio));
      bounds[axis]=plus(bounds[axis],bound);
      if(oversizedCoefficient(bounds[axis]))return;
      const [p,q,r]=powers;
      slope=plus(slope,times([BigInt(p+q+r-1),1n],bound));
      terms[axis].push({p,q,r,value:sign(factor)*root(ratio)});
    }
    // On |u|=1, the radial derivative of |t-H(t)|^2/2 equals
    // 1-u·sum_{d>=2}(d-1)H_d(t). A strictly positive lower bound
    // proves one crossing per ray. Stronger folds keep the grid path.
    variation=plus(variation,square(slope));
    if(compare(variation,one)>=0n)return;
    const gap=difference(radius,abs(center[axis]));
    if(gap[0]<=0n||compare(square(gap),times(square(bounds[axis]),scales[axis]))<=0n)return;
  }
  return {terms,scales};
}

function binary(x:number):Q{
  if(!x)return zero;
  const bits=new DataView(new ArrayBuffer(8));
  bits.setFloat64(0,Math.abs(x));
  const word=bits.getBigUint64(0),e=word>>52n;
  const m=word%(1n<<52n)+(e?1n<<52n:0n),k=e?e-1075n:-1074n;
  const rounded:Q=k<0n?[m,1n<<-k]:[m<<k,1n];
  return x<0?negate(rounded):rounded;
}

// Retain a normal mantissa and an exact power of two. A rounded
// subnormal radius cannot serve as its own substitution witness.
function axisScale([a,b]:Q){
  let exponent=Math.floor((a.toString(2).length-b.toString(2).length)/2);
  if(exponent<0?(a<<BigInt(-2*exponent))<b:a<(b<<BigInt(2*exponent)))exponent--;
  const unit=2**exponent;
  if(!unit||!Number.isFinite(unit))throw new Error(precision);
  const ratio:Q=exponent<0?[a<<BigInt(-2*exponent),b]:[a,b<<BigInt(2*exponent)];
  const mantissa=root(ratio);
  if(compare(abs(difference(square(binary(mantissa)),ratio)),times(ratio,[1n,1n<<49n]))>0n)
    throw new Error(precision);
  return {exponent,unit,mantissa};
}
type Axis=ReturnType<typeof axisScale>;

// Both gradients and oriented area vectors transform by the inverse
// transpose up to a positive scalar. Choose the largest *active* component
// of g_i/s_i before rounding, even on an equator with g_thin=0.
function worldDirection(g:number[],scale:Axis[]){
  const exponents=g.map((x,i)=>x?Math.min(1023,Math.floor(Math.log2(Math.abs(x))))-scale[i].exponent:-Infinity);
  const top=Math.max(...exponents);
  if(!Number.isFinite(top))throw new Error(precision);
  for(const j of axes)if(g[j]){
    const m=g[j]/2**(exponents[j]+scale[j].exponent)/scale[j].mantissa;
    g[j]=m*2**(exponents[j]-top);
  }
  const length=Math.hypot(...g);
  for(const j of axes)g[j]/=length;
  if(!(Math.abs(Math.hypot(...g)-1)<8*Number.EPSILON))throw new Error(precision);
  return g;
}

function value(terms:Shift[],[x,y,z]:number[]){
  let total=0;
  for(const t of terms)total+=t.value*x**t.p*y**t.q*z**t.r;
  return total;
}
function triangular(input:Equation,rows:Row[],origin:Q[],terms:Shift[][],scales:Q[]):Star{
  if(terms.some(row=>row.some(t=>!Number.isFinite(t.value)||!t.value)))throw new Error(precision);
  function position(direction:number[]){
    const t=[0,0,0];
    for(const {axis} of rows)t[axis]=direction[axis]+value(terms[axis],t);
    return t;
  }
  function gradient(t:number[],direction:number[],bounds:number[]){
    const u=t.map((x,i)=>x-value(terms[i],t));
    if(!(Math.abs(u[0]**2+u[1]**2+u[2]**2-1)<1e-7-32*Number.EPSILON)||u.some((x,i)=>Math.abs(x-direction[i])>5e-8))
      throw new Error(precision);
    // The original gradient is a positive multiple of
    // sign(level)*diag(1/s)*(I-DH)^T*u.
    const g=u.slice(),[x,y,z]=t;
    const magnitude=t.map((v,i)=>terms[i].reduce((s,a)=>s+Math.abs(a.value*x**a.p*y**a.q*z**a.r),Math.abs(v)));
    for(const i of axes)bounds[i]=magnitude[i];
    function add(i:number,j:number,d:number){
      g[j]-=u[i]*d;
      bounds[j]+=magnitude[i]*Math.abs(d);
    }
    for(const i of axes)for(const {p,q,r,value:a} of terms[i]){
      if(p)add(i,0,a*p*x**(p-1)*y**q*z**r);
      if(q)add(i,1,a*q*x**p*y**(q-1)*z**r);
      if(r)add(i,2,a*r*x**p*y**q*z**(r-1));
    }
    return g;
  }
  let raw:{p:readonly number[];c:Q}[]|undefined;
  function exact(x:Q[]){
    raw??=input.terms.map(t=>({p:t.powers,c:coefficient(t.coefficient)}));
    return exactNormal(raw,x);
  }
  return {origin,scales,orientation:sign(rows[0].weight),position,gradient,exact};
}

function mesh({origin,orientation,scales,position,gradient,exact}:Star,radius:number,n:number):SampledMap|undefined{
  const center=displayPosition(origin);
  const scale=scales.map(axisScale);
  if(axes.some(j=>!(scale[j].unit*scale[j].mantissa>32*Number.EPSILON*Math.abs(center[j]))))throw new Error(precision);
  const delta=center.map((x,i)=>{
    const d=difference(binary(x),origin[i]);
    return d[0]?sign(d)*root(divide(square(d),scales[i])):0;
  });
  const local=(x:number,j:number)=>x/scale[j].unit/scale[j].mantissa;
  const vertices:number[]=[],normals:number[]=[];
  let remaining=256;
  const {indices}=unitShell(n,false,orientation,direction=>{
    const t=position(direction);
    const index=vertices.length/3;
    for(const j of axes){
      const x=center[j]+scale[j].unit*(scale[j].mantissa*(t[j]-delta[j]));
      if(!(Math.abs(x)<=radius))throw new Error(precision);
      vertices.push(x);
      t[j]=local(x-center[j],j)+delta[j];
    }
    const bounds=[0,0,0],g=gradient(t,direction,bounds);
    // Compare the absolute summands and the result in world units.
    // Cancellation on a thin axis may dominate the entire direction.
    // A structurally zero thin component does not count against it.
    if(bounds.some((v,i)=>v>2**18*Math.abs(g[i]))){
      const peak=(v:number[])=>Math.max(...v.map((x,i)=>Math.log2(Math.abs(x))-scale[i].exponent));
      if(peak(bounds)>peak(g)+18){
        if(--remaining<0)throw new Error(precision);
        normals.push(...exact(vertices.slice(-3).map(binary)));
        return index;
      }
    }
    for(const v of worldDirection(g,scale))normals.push(orientation*v);
    return index;
  });
  // Reject inverted chords even when all vertices pass substitution.
  // Divide the edge coordinates by their scales before the cross product
  // so a shell with representable radius and underflowing area still works.
  for(let k=0;k<indices.length;k+=3){
    const a=indices[k]*3,b=indices[k+1]*3,c=indices[k+2]*3;
    const edge=(i:number,j:number)=>local(vertices[i+j]-vertices[a+j],j);
    const x=edge(b,0),y=edge(b,1),z=edge(b,2),u=edge(c,0),v=edge(c,1),w=edge(c,2);
    const X=y*w-z*v,Y=z*u-x*w,Z=x*v-y*u;
    const radial=(j:number)=>local(vertices[a+j]-center[j],j)+delta[j];
    if(!(orientation*(X*radial(0)+Y*radial(1)+Z*radial(2))>0))return;
    const normal=(j:number)=>normals[a+j]+normals[b+j]+normals[c+j];
    const face=worldDirection([X,Y,Z],scale);
    if(!(face[0]*normal(0)+face[1]*normal(1)+face[2]*normal(2)>0)){
      // The exact derivative resolved a different side of the thin
      // shell. A coarser grid cannot repair the rounded positions.
      if(remaining<256)throw new Error(precision);
      return;
    }
  }
  return {vertices,indices,normals,preserveVertexPrecision:true,coverage:{status:'verified',unresolved:0}};
}

export function triangularPreview(e:Equation,radius:number,n:number):SampledMap|undefined{
  if(e.degree<4||e.degree%2||e.degree>64||!Number.isSafeInteger(n)||n<2||n>(e.degree>12?160:256))return;
  let chart,local,r,input;
  try{
    input=compact(e);
    if(!input)return;
    chart=recover(input);
    if(chart)local=translate(chart,e.degree/2);
    r=boxRadius(radius);
  }catch{return;}
  if(!chart||!local){
    const result=definitePreview(input,r,n);
    return result&&'position' in result?mesh(result,radius,n):result;
  }
  const {center,offsets}=local;
  if(!chart.level[0]){
    if(center.some(x=>compare(abs(x),r)>0n))throw new Error('孤立实点位于显示范围外');
    const point=checkedPoint(input,center,chart.rows.map(t=>t.weight));
    return {vertices:[],normals:[],indices:[],isolated:[point],coverage:{status:'verified',unresolved:0}};
  }
  if(sign(chart.level)!==sign(chart.rows[0].weight))throw new Error('当前仿射片内没有实点');
  if(n*n*offsets.reduce((s,row)=>s+row.length,0)>1_000_000)return;
  const shell=normalized(chart,center,offsets,r);
  if(shell)return mesh(triangular(input,chart.rows,center,shell.terms,shell.scales),radius,n);
}
