import type {Equation,SampledMap} from '@projective3d/contracts';
import {integerPullback} from './form-factors-integer.ts';
import {oversizedCoefficient} from './ideal.ts';
import {rationalWords} from './numeric/binary-source.ts';
import {coefficient,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,negate,one,zero} from './roots.ts';
import {reducedPowerSupport} from './sparse-support.ts';
import {binaryWindowCoordinate} from './window-extrema.ts';

const axes=[0,1,2];
const abs=(x:Q)=>x[0]<0n?negate(x):x;
const precision='局部曲面超出显示精度';
type Term={p:readonly number[];k:number;c:Q};
export type Star={
  orientation:number;origin:Q[];scales:Q[];
  position:(u:number[])=>number[];
  gradient:(t:number[],direction:number[],bounds:number[])=>number[];
  exact:(x:Q[])=>number[];
};

// Apply the signed derivative to the actual vertex only when
// cancellation in the fast gradient can affect the world direction.
export function exactNormal(terms:{p:readonly number[];c:Q}[],x:Q[]){
  const g=[zero,zero,zero];
  for(const {p,c} of terms)for(const j of axes)if(p[j]){
    let value=times(c,[BigInt(p[j]),1n]);
    for(const i of axes)for(let k=Number(i===j);k<p[i]&&value[0];k++){
      value=times(value,x[i]);
      if(oversizedCoefficient(value))throw new Error(precision);
    }
    g[j]=plus(g[j],value);
    if(oversizedCoefficient(g[j]))throw new Error(precision);
  }
  const m=g.map(abs).reduce((a,b)=>compare(a,b)>0n?a:b);
  if(!m[0])throw new Error(precision);
  const v=g.map(a=>word(divide(a,m))),length=Math.hypot(...v);
  if(!(length>=1&&Number.isFinite(length)))throw new Error(precision);
  return v.map(t=>t/length);
}

// The coefficient immediately below a maximal axis exponent suggests
// a center. A cross term may spoil that guess. Translate the *entire*
// polynomial exactly, then prove the inequalities in those coordinates.
function translate(e:Equation){
  if(!e.terms.some(t=>axes.filter(i=>t.powers[i]).length>1))return;
  const top=axes.map(i=>e.terms.reduce((a,b)=>a.powers[i]>b.powers[i]||
    a.powers[i]===b.powers[i]&&a.powers[3]<=b.powers[3]?a:b));
  if(top.some((t,i)=>!t.powers[i]||t.powers[i]%2))return;
  const values=new Map(e.terms.map(t=>[t.powers.join(),coefficient(t.coefficient)]));
  if(values.size!==e.terms.length)return;
  const origin=top.map(({powers},i)=>{
    const next=powers.slice();
    next[i]--;next[3]++;
    return divide(negate(values.get(next.join())??zero),times(values.get(powers.join())!,[BigInt(powers[i]),1n]));
  });
  if(origin.some(oversizedCoefficient))return;
  if(!origin.some(x=>x[0]))return {origin,local:e};
  const rows=axes.map(i=>[...axes.map(j=>i===j?one:zero),origin[i]]);
  const local=integerPullback(e,[...rows,[zero,zero,zero,one]],{left:8192,maxTerms:455});
  return {origin,local};
}

// Allocate |c| p_i/k of the coefficient of x_i^k to every possibly
// negative mixed monomial c x^p, by weighted AM-GM. The unused pure
// powers must dominate every coordinate. Each whole homogeneous layer
// is then nonnegative, with strict radial growth off the origin.
function certificate(e:Equation){
  const terms:Term[]=[],pure=axes.map(()=>new Map<number,Q>());
  let constant=zero,orientation=0,mixed=false;
  for(const {powers:p,coefficient:text} of e.terms){
    const k=e.degree-p[3],c=coefficient(text);
    if(!c[0]||oversizedCoefficient(c)||k%2)return;
    if(!k){constant=c;continue;}
    const i=p.indexOf(k);
    if(i>=0&&i<3){
      const sign=c[0]>0n?1:-1;
      if(orientation&&orientation!==sign)return;
      orientation=sign;
      pure[i].set(k,abs(c));
    }else mixed=true;
    terms.push({p,k,c});
  }
  if(!mixed||pure.some(row=>!row.size)||terms.length>64)return;
  const orient=(q:Q)=>orientation<0?negate(q):q;
  for(const {p,k,c} of terms){
    if(orient(c)[0]>0n&&axes.every(i=>!(p[i]%2)))continue;
    for(const i of axes)if(p[i]){
      const a=pure[i].get(k);
      if(!a)return;
      const rest=difference(a,times(abs(c),[BigInt(p[i]),BigInt(k)]));
      if(rest[0]<=0n||oversizedCoefficient(rest))return;
      pure[i].set(k,rest);
    }
  }
  return {terms,pure,orientation,level:negate(orient(constant))};
}
type Chart=NonNullable<ReturnType<typeof certificate>>;
function recover(e:Equation){
  const change=translate(e);
  if(!change)return;
  const {origin,local}=change;
  let chart=certificate(local);
  if(!chart&&local.degree%4===0){
    // Only the exact, fully multiplied-back root may replace a repeated
    // equation for drawing. Never write it into the defining value.
    const support=reducedPowerSupport(local);
    if(support)chart=certificate(support);
  }
  if(chart)return {origin,...chart};
}

const dyadic=(k:number):Q=>k<0?[1n,1n<<BigInt(-k)]:[1n<<BigInt(k),1n];
// Smallest binary cap 2^h with a (2^h)^k >= level, in Q.
function cap(a:Q,level:Q,k:number){
  const q=divide(level,a);
  let h=Math.ceil((q[0].toString(2).length-q[1].toString(2).length)/k);
  if(compare(dyadic(h*k),q)<0n)h++;
  return h;
}
const word=([a,b]:Q)=>rationalWords(a,b,false).hi;

function shell({terms,pure,level,orientation}:Chart,origin:Q[],r:Q,n:number):Star|undefined{
  if(n*n*terms.length>200000)return;
  const exponents=pure.map(row=>Math.min(...Array.from(row,([k,a])=>cap(a,level,k))));
  if(exponents.some(k=>k< -1074||k>1023))throw new Error(precision);
  if(axes.some(i=>compare(plus(abs(origin[i]),dyadic(exponents[i])),r)>=0n))return;
  const scales=exponents.map(k=>dyadic(2*k));
  const q=terms.map(({p,k,c})=>{
    const shift=axes.reduce((s,i)=>s+p[i]*exponents[i],0);
    if(Math.abs(shift)>8192)throw new Error(precision);
    const value=orientation*word(times(divide(c,level),dyadic(shift)));
    if(!value||!Number.isFinite(value))throw new Error(precision);
    return {x:p[0],y:p[1],z:p[2],k,value};
  });
  const coefficients=new Float64Array(q.length);
  function position(u:number[]){
    const scale=Math.max(...u.map(Math.abs)),x=u[0]/scale,y=u[1]/scale,z=u[2]/scale;
    let t=1;
    for(const [i,a] of q.entries()){
      const v=coefficients[i]=a.value*x**a.x*y**a.y*z**a.z;
      if(v>1)t=Math.min(t,v**(-1/a.k));
    }
    let lo=0,hi=1;
    for(let step=0;step<56;step++){
      let f=-1,radial=0;
      for(let i=0;i<q.length;i++){
        const v=coefficients[i]*t**q[i].k;
        f+=v;radial+=q[i].k*v;
      }
      if(Math.abs(f)<1e-13)break;
      if(f<0)lo=t;else hi=t;
      const next=t-t*f/radial;
      t=next>lo&&next<hi?next:(lo+hi)/2;
    }
    return [x*t,y*t,z*t];
  }
  function gradient([x,y,z]:number[],_:number[],bounds:number[]){
    const g=[0,0,0];
    let f=-1,size=1;
    function add(i:number,t:number){g[i]+=t;bounds[i]+=Math.abs(t);}
    for(const a of q){
      const v=a.value*x**a.x*y**a.y*z**a.z;
      f+=v;size+=Math.abs(v);
      if(a.x)add(0,a.value*a.x*x**(a.x-1)*y**a.y*z**a.z);
      if(a.y)add(1,a.value*a.y*x**a.x*y**(a.y-1)*z**a.z);
      if(a.z)add(2,a.value*a.z*x**a.x*y**a.y*z**(a.z-1));
    }
    if(!(Math.abs(f)+size*512*Number.EPSILON<1e-7&&g[0]*x+g[1]*y+g[2]*z>0))throw new Error(precision);
    return g;
  }
  const exact=(x:Q[])=>exactNormal(terms,x.map((a,i)=>difference(a,origin[i])));
  return {orientation,origin,scales,position,gradient,exact};
}

export function definitePreview(e:Equation,r:Q,n:number):Star|SampledMap|undefined{
  let chart;
  try{chart=recover(e);}catch{return;}
  if(!chart)return;
  const {origin,level}=chart;
  if(level[0]<0n)throw new Error('当前仿射片内没有实点');
  if(level[0])return shell(chart,origin,r,n);
  if(origin.some(x=>compare(abs(x),r)>0n))throw new Error('孤立实点位于显示范围外');
  const point=origin.map(word) as [number,number,number];
  if(origin.some((x,i)=>x[0]&&!point[i]))throw new Error(precision);
  // A representable center is not enough: even a half-ulp displacement
  // can be magnified by a steep axis. Enclose the actual height error
  // using the exact dyadic coordinates that will cross the worker wire.
  const delta=point.map((x,i)=>abs(difference(binaryWindowCoordinate(x),origin[i])));
  const unit=chart.terms.map(t=>abs(t.c)).reduce((a,b)=>compare(a,b)<0n?a:b);
  let error=zero;
  for(const {c,p} of chart.terms){
    let value=abs(c);
    for(const i of axes)for(let j=0;j<p[i]&&value[0];j++){
      value=times(value,delta[i]);
      if(oversizedCoefficient(value))throw new Error(precision);
    }
    error=plus(error,value);
    if(oversizedCoefficient(error)||compare(error,times(unit,[1n,1n<<36n]))>0n)throw new Error(precision);
  }
  return {vertices:[],normals:[],indices:[],isolated:[point],coverage:{status:'verified',unresolved:0}};
}
