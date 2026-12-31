import {Ring,leading} from './ideal.ts';
import {linearFactors} from './linear-factors.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,common,divide,one,product,rationalRoots,scale,trim,zero,type Poly} from './roots.ts';
import {polynomialSquareRoot} from './rational-form.ts';

export function quadricProducts(input:P){
  const r=new Ring(['x','y','z','w']);
  const direct=proportionalPair(input,r);
  if(direct)return direct;
  const chart=quarticChart(input,r);
  if(!chart)return;
  const pair=depressedPair(chart.form,r,chart.axis)?.map(chart.restore);
  if(pair&&!r.sub(r.monic(input),r.monic(r.mul(pair[0],pair[1]??pair[0]))).size)return pair;
}

// A pair defined over a quadratic extension can be written as
// center +/- sqrt(k) shift after normalizing on a rational axis. Only
// publish the norm when it multiplies back in the original coordinates.
type Norm={center:P;shift:P;k:Q};
export function quadricNorm(input:P){
  const r=new Ring(['x','y','z','w']),chart=quarticChart(input,r);
  if(!chart)return;
  let norm:Norm|undefined;
  depressedPair(chart.form,r,chart.axis,(a,b,k)=>{
    if(norm||!b.size||!k[0])return;
    const center=chart.restore(a),shift=chart.restore(b);
    const check=r.sub(r.mul(center,center),r.scale(r.mul(shift,shift),k));
    if(check.size&&!r.sub(r.monic(input),r.monic(check)).size)norm={center,shift,k};
  });
  return norm;
}

function quarticChart(input:P,r:Ring){
  const terms=[...input.values()];
  const support=terms.map(t=>t.powers.flatMap((k,i)=>k?[i]:[])).sort((a,b)=>a.length-b.length)[0];
  const [axis,...others]=support;
  if(!others.length)return {axis,form:input,restore:(p:P)=>p};
  // There is no pure fourth power. Restrict to a minimal coordinate
  // support. Every term there contains every variable, so after removing
  // their product the residual degree is 4-support.length (at most 2).
  // With the first variable set to 1, a tiny positive grid suffices.
  const v=[0n,0n,0n,0n];
  v[axis]=1n;
  function direction(i:number):boolean{
    if(i===others.length)return terms.reduce((s,{powers,value})=>plus(s,times(value,
      [powers.reduce((a,k,j)=>a*v[j]**BigInt(k),1n),1n])),zero)[0]!==0n;
    for(let a=1;a<=5-support.length;a++){
      v[others[i]]=BigInt(a);
      if(direction(i+1))return true;
    }
    return false;
  }
  if(!direction(0))return;
  // Shear the axis to v, and undo it on each recovered factor. Verify
  // again in the original coordinates before exposing a preview split.
  function shear(p:P,sign:bigint){
    const x=r.variable(axis);
    const vars=v.map((a,i)=>i===axis?x:r.sum(r.variable(i),r.scale(x,[sign*a,1n])));
    let out:P=new Map();
    for(const {powers,value} of p.values()){
      let term=r.scalar(value);
      for(let j=0;j<4;j++)for(let k=0;k<powers[j];k++)term=r.mul(term,vars[j]);
      out=r.sum(out,term);
    }
    return out;
  }
  return {axis,form:shear(input,1n),restore:(p:P)=>shear(p,-1n)};
}

// Recognize two quadrics with proportional restrictions to W=0, including
// translated spheres and their plane sections. If F = (U+D)(U-D), then
// D is divisible by W. F mod W² determines U except for its W² coefficient.
function* squareCompletions(input:P,r:Ring){
  const homogeneous=(p:P,k:number):P=>new Map([...p].filter(([,t])=>t.powers[3]===k));
  const infinity=homogeneous(input,0);
  if(!infinity.size)return;
  const f=r.scale(input,divide(one,leading(infinity).value));
  const u=polynomialSquareRoot(homogeneous(f,0),r);
  if(!u?.size)return;
  const {q:[v],r:residue}=r.divide(homogeneous(f,1),[r.scale(u,[2n,1n])]);
  if(residue.size)return;
  const w2=r.term([0,0,0,2]);
  const a=r.sub(r.mul(v,v),homogeneous(f,2)),b=r.scale(r.mul(u,w2),[2n,1n]);
  // Coefficients of x_i x_j W² in D² are linear in the missing coefficient.
  // A square of a linear form has all its 2 by 2 minors zero.
  function entry(i:number,j:number):Poly{
    const k=[0,0,0,2];k[i]++;k[j]++;
    return trim([a.get(k.join())?.value??zero,b.get(k.join())?.value??zero]);
  }
  for(let i=0;i<3;i++)for(let j=0;j<i;j++){
    const ij=entry(i,j);
    const minor=add(product(ij,ij),scale(product(entry(i,i),entry(j,j)),[-4n,1n]));
    if(!minor.length)continue;
    for(const c of rationalRoots(minor)){
      const h=r.sum(r.sum(u,v),r.scale(w2,c));
      yield {h,f,delta:r.sub(r.mul(h,h),f)};
    }
    return;
  }
}

function proportionalPair(input:P,r:Ring){
  for(const {h,f,delta} of squareCompletions(input,r)){
    const d=polynomialSquareRoot(delta,r);
    if(!d)continue;
    const p=r.sum(h,d),q=r.sub(h,d);
    if(!r.sub(f,r.mul(p,q)).size)return d.size?[p,q]:[p];
  }
}

// A pair of conjugate levels need not admit rational quadric factors.
// Retain the rational identity F = H² - k W⁴ up to overall scale. Only
// the affine preview will use sqrt(k); no rounded factor is exported.
export function conjugateLevels(input:P){
  const r=new Ring(['x','y','z','w']);
  for(const {h,f,delta} of squareCompletions(input,r)){
    const k=delta.get('0,0,0,4')?.value;
    if(delta.size!==1||!k||k[0]<=0n||polynomialSquareRoot(delta,r))continue;
    const check=r.sub(r.mul(h,h),r.scale(r.term([0,0,0,4]),k));
    if(!r.sub(check,f).size)return {h,k,sign:leading(input).value[0]>0n?1:-1};
  }
}

// For one *given* quartic, certify F up to scale as H²+k(WL)², k>0.
// Only in the real W=1 chart may this be displayed as H=L=0.
// Never substitute this identity for a complex intersection problem.
export function realQuarticSection(input:P){
  const r=new Ring(['x','y','z','w']);
  for(const {h,f,delta} of squareCompletions(input,r)){
    if(!delta.size)continue;
    const c=leading(delta).value;
    if(c[0]>=0n)continue;
    const d=polynomialSquareRoot(r.scale(delta,divide(one,c)),r);
    if(!d)continue;
    const {q:[plane],r:rest}=r.divide(d,[r.variable(3)]);
    if(rest.size||!plane.size)continue;
    const wl=r.mul(r.variable(3),plane);
    const check=r.sub(r.mul(h,h),r.scale(r.mul(wl,wl),c));
    if(!r.sub(check,f).size)return {plane,quadric:h};
  }
}

// Depress the monic quartic along an axis with nonzero fourth power:
// t^4 + A t² + B t + C = (t² + Dt + E)(t² - Dt + G).
// D is linear, E and G quadratic in the other homogeneous coordinates.
// No proportionality of the two forms on the ideal plane is required.
function depressedPair(input:P,r:Ring,axis:number,record?:(center:P,shift:P,k:Q)=>void){
  const rows:P[]=Array.from({length:5},()=>new Map());
  for(const term of input.values()){
    const powers=term.powers.slice(),k=powers[axis];
    powers[axis]=0;
    rows[k].set(powers.join(),{powers,value:term.value});
  }
  const lead=leading(rows[4]).value;
  const [c0,c1,c2,c3]=rows.slice(0,4).map(row=>r.scale(row,divide(one,lead)));
  const sq=(x:P)=>r.mul(x,x),twice=(x:P)=>r.scale(x,[2n,1n]),half=(x:P)=>r.scale(x,[1n,2n]);
  const h=r.scale(c3,[1n,4n]),h2=sq(h),t=r.sum(r.variable(axis),h),t2=sq(t);
  const a=r.sub(c2,r.scale(h2,[6n,1n]));
  const b=r.sub(c1,r.mul(twice(h),r.sum(a,twice(h2))));
  const c=r.sub(c0,r.sum(r.mul(h,b),r.mul(h2,r.sum(a,h2))));
  const discriminant=r.sub(sq(a),r.scale(c,[4n,1n]));
  // E+G=A+D², G-E=delta. Verify in the original variables and scale.
  function verify(d:P,delta:P){
    const center=r.sum(t2,half(r.sum(a,sq(d))));
    const shift=r.sub(r.mul(t,d),half(delta));
    const p=r.sum(center,shift),q=r.sub(center,shift);
    if(!r.sub(input,r.scale(r.mul(p,q),lead)).size)return shift.size?[p,q]:[p];
  }
  if(!b.size){
    const delta=polynomialSquareRoot(discriminant,r);
    if(delta)return verify(new Map(),delta);
    if(record&&discriminant.size){
      const k=leading(discriminant).value;
      const u=polynomialSquareRoot(r.scale(discriminant,divide(one,k)),r);
      if(u)record(r.sum(t2,half(a)),half(u),k);
    }
    // If D is nonzero, E=G must be one of the square roots of C.
    const root=polynomialSquareRoot(c,r);
    if(root)for(const e of [root,r.scale(root,[-1n,1n])]){
      const d2=r.sub(twice(e),a),d=polynomialSquareRoot(d2,r);
      if(d)return verify(d,new Map());
      if(record&&d2.size){
        const k=leading(d2).value;
        const l=polynomialSquareRoot(r.scale(d2,divide(one,k)),r);
        if(l)record(r.sum(t2,e),r.mul(t,l),k);
      }
    }
    return;
  }
  // B=D(G-E). For each rational linear factor L try D²=k L².
  // (B/L)² = k(A²-4C) + 2k² A L² + k³ L^4. Taking the gcd of the
  // coefficient equations usually reduces the scalar search to degree one.
  for(const {polynomial:l} of linearFactors(b).factors){
    const l2=sq(l),{q:[u]}=r.divide(b,[l]);
    const forms=[r.scale(sq(u),[-1n,1n]),discriminant,twice(r.mul(a,l2)),sq(l2)];
    let condition:Poly=[];
    for(const key of new Set(forms.flatMap(p=>[...p.keys()]))){
      const row=trim(forms.map(p=>p.get(key)?.value??zero));
      condition=common(condition,row);
      if(condition.length===1)break;
    }
    for(const k of rationalRoots(condition)){
      if(record&&k[0]){
        const center=r.sum(t2,half(r.sum(a,r.scale(l2,k))));
        const shift=r.sub(r.mul(t,l),half(r.scale(u,divide(one,k))));
        record(center,shift,k);
      }
      if(k[0]<=0n)continue;
      const d=polynomialSquareRoot(r.scale(l2,k),r);
      if(!d)continue;
      const {q:[delta],r:rest}=r.divide(b,[d]);
      const pair=!rest.size&&verify(d,delta);
      if(pair)return pair;
    }
  }
}
