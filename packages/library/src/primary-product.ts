import {mathLimits} from '@projective3d/contracts';
import {absoluteFactors} from './form-factors-absolute.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {gcd,plus,times,type Polynomial as P} from './polynomial.ts';
import {common,trim,zero,type Poly} from './roots.ts';

type Term=P extends Map<string,infer T>?T:never;
type Row={axes:number[];terms:Term[]};
type Cover={y:number;n:number;tail:Term[]};

// A primitive lattice direction extends to a Laurent monomial basis.
// In that basis a polynomial on its segment is a univariate times a
// unit. Require zero coordinate minima before contracting: otherwise
// the unit might hide a coordinate component in the original ring.
export function segmentProjection(r:Ring,terms:Term[],axes:number[]){
  if(axes.length<2||terms.length<2)return;
  const axis=axes[0];
  r.spend(terms.length*(1+r.names.length));
  let lo=terms[0].powers,hi=lo;
  for(const {powers:h} of terms){
    if(h[axis]<lo[axis])lo=h;
    if(h[axis]>hi[axis])hi=h;
  }
  if(lo[axis]===hi[axis]||lo.some((a,i)=>a&&hi[i]))return;
  const n=Number(hi.reduce((d,b,i)=>gcd(d,BigInt(b-lo[i])),0n));
  if(n>256)return;
  const left=lo.map(a=>a/n),right=hi.map(b=>b/n);
  const point=(k:number,d:number)=>left.map((a,i)=>a*(d-k)+right[i]*k);
  const uni=r.fork(['t']).sparseBasisRing(),row:P=new Map();
  for(const {powers:h,value} of terms){
    const k=h[axis]/right[axis];
    if(!Number.isSafeInteger(k)||k<0||k>n||point(k,n).some((e,i)=>e!==h[i]))return;
    uni.append(row,[k],value);
  }
  function lift(q:P){
    const d=uni.leading(q).powers[0],p:P=new Map();
    if(!d||d>n||!q.has('0'))throw new Error('支撑直线上的因子丢失端点');
    for(const {powers:[k],value} of q.values())r.append(p,point(k,d),value);
    return p;
  }
  return {uni,row,lift};
}

// Over the fraction field of the parameters a single Newton edge of
// coprime width and height proves irreducibility. For a non-monic
// equation this descends only after checking content: a monomial at
// either end forces any common divisor to divide that monomial.
export function primitiveEdge(r:Ring,terms:Term[],axes:number[]){
  if(axes.length<2||terms.length<2)return false;
  r.spend(terms.length*axes.length);
  if(axes.some(i=>terms.every(t=>t.powers[i])))return false;
  for(const x of axes){
    r.spend(terms.length);
    const n=Math.max(...terms.map(t=>t.powers[x]));
    const lo=terms.filter(t=>!t.powers[x]),hi=terms.filter(t=>t.powers[x]===n);
    if(lo.length!==1&&hi.length!==1)continue;
    if(n===1)return true;
    for(const y of axes)if(y!==x)for(const sign of [1,-1]){
      r.spend(terms.length);
      const order=(t:Term)=>sign*t.powers[y];
      const a=BigInt(Math.min(...lo.map(order))),b=BigInt(Math.min(...hi.map(order)));
      const width=BigInt(n),rise=b-a;
      if(gcd(width,rise)!==1n)continue;
      if(terms.every(t=>width*(BigInt(order(t))-a)>=rise*BigInt(t.powers[x])))return true;
    }
  }
  return false;
}

// A private variable with a scalar leading coefficient makes the quotient
// free over the previous ring. Irreducibility over its fraction field alone
// would not exclude torsion on a bad fibre.
function monic(row:Row,count:number[]){
  const choices:Cover[]=[];
  for(const y of row.axes)if(count[y]===1){
    const n=Math.max(...row.terms.map(t=>t.powers[y]));
    const top=row.terms.filter(t=>t.powers[y]===n);
    if(top.length===1&&top[0].powers.every((e,i)=>!e||i===y))
      choices.push({y,n,tail:row.terms.filter(t=>t!==top[0])});
  }
  return choices;
}

// X and Y do not occur in the remaining equations. Test the two endpoint
// coefficients in the original quotient, which is a quotient of the base
// after adjoining X,Y. A nonzero normal form suffices in either ring.
function privateEdge(r:Ring,basis:P[],{y,n,tail}:Cover,x:number){
  const bottom=tail.filter(t=>!t.powers[y]);
  if(!bottom.length)return false;
  const orders=bottom.map(t=>t.powers[x]);
  const survives=(m:number)=>{
    const p:P=new Map();
    for(const {powers,value} of bottom)if(powers[x]===m){
      const h=powers.slice();h[x]=0;
      p.set(h.join(),{powers:h,value});
    }
    return p.size===1&&r.leading(p).powers.every(e=>!e)||!!r.divide(p,basis).r.size;
  };
  const lo=Math.min(...orders),hi=Math.max(...orders);
  if(!hi)return false;
  // Newton polygon at X=0 or infinity: one segment of coprime
  // horizontal and vertical lengths cannot split over the valued field.
  for(const m of [hi,lo]){
    if(!m||gcd(BigInt(n),BigInt(m))!==1n)continue;
    const side=({powers:h}:Term)=>BigInt(n)*BigInt(h[x])-BigInt(m)*BigInt(n-h[y]);
    if((m===hi&&tail.every(t=>side(t)<=0n)||m===lo&&tail.every(t=>side(t)>=0n))&&survives(m))return true;
  }
  // In characteristic zero a X^d + b has simple roots for nonzero a,b.
  // Any such root gives Eisenstein, including for very large even powers.
  return bottom.length===tail.length&&!lo&&orders.every(m=>!m||m===hi)&&survives(hi)&&survives(0);
}

// Specialize other parameters only to prove *upper* bounds on gcd
// degrees. If the degree of the target is retained, a common factor over
// Q(parameters)[X] cannot lose degree (Gauss's lemma).
function image(r:Ring,terms:Term[],x:number,at:number,step:number){
  const d=Math.max(0,...terms.map(t=>t.powers[x]))/step;
  if(d>mathLimits.extendedIsolatedDegreeLimit)return;
  r.spend(d+terms.length+1);
  const p:Poly=Array(d+1).fill(zero);
  for(const {powers:h,value} of terms){
    if(!at&&h.some((e,i)=>e&&i!==x))continue;
    const i=h[x]/step;
    p[i]=plus(p[i],value);
    if(oversizedCoefficient(p[i]))return;
  }
  if(p[d][0])return p;
}

function exclusive(r:Ring,rows:Cover[],target:Cover,x:number,at:number,step:number){
  const p=image(r,target.tail,x,at,step);
  if(!p||p.length<2)return false;
  function overlap(a:Poly,b:Poly){
    r.spend(a.length*b.length);
    return common(a,b).length-1;
  }
  // A root of multiplicity m>=2 costs m <= 2(m-1) degrees. A simple
  // root shared with another row costs at most its gcd contribution.
  const dp=trim(p.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n])));
  let free=p.length-1-2*overlap(p,dp);
  // X -> X^step is unramified away from zero.
  if(step>1&&!p[0][0])free--;
  for(const peer of rows)if(peer!==target){
    if(free<=0)return false;
    const q=image(r,peer.tail,x,at,step);
    if(!q)return false;
    if(q.length>1)free-=overlap(p,q);
  }
  return free>0;
}

// All rows now have the form Y_i^n_i = P_i(free variables) up to a
// scalar. At a private simple zero of P_i all earlier covers are etale:
// their roots lift as ordinary power series over an algebraic closure of
// the residue field. The valuation stays normalized and Y_i^n_i-P_i is
// still Eisenstein. Induction gives a field at the generic point.
function independent(r:Ring,rows:Cover[][]){
  const covers:Cover[]=[];
  for(const choices of rows){
    const c=choices.find(({y,tail})=>tail.length&&tail.every(t=>!t.powers[y]));
    if(!c)return false;
    covers.push(c);
  }
  const steps=r.names.map(()=>0n);
  for(const {tail} of covers){
    r.spend(tail.length*steps.length);
    for(const {powers} of tail)powers.forEach((e,x)=>{if(e)steps[x]=gcd(steps[x],BigInt(e));});
  }
  return covers.every(c=>steps.some((step,x)=>step&&c.tail.some(t=>t.powers[x])&&
    (exclusive(r,covers,c,x,0,Number(step))||exclusive(r,covers,c,x,1,Number(step)))));
}

// A genuinely disjoint block can be tensored with any preceding domain
// when it is geometrically integral. A single rational orbit with multiple
// conjugates is insufficient. Keep this optional fallback off large inputs.
function absolute(r:Ring,row:Row){
  if(row.axes.length!==2||row.terms.some(t=>t.powers.reduce((a,b)=>a+b,0)>64))return false;
  const local=r.fork(row.axes.map(i=>r.names[i]));
  const p:P=new Map();
  for(const t of row.terms){
    const powers=row.axes.map(i=>t.powers[i]);
    p.set(powers.join(),{powers,value:t.value});
  }
  const data=absoluteFactors(local,p);
  return data.complete&&data.factors.length===1&&data.factors[0].multiplicity===1&&data.factors[0].modulus.length===2;
}

// Caller supplies a reduced grevlex basis. Strip the LAST equation of
// a triangular presentation at each step. Unused variables stay free.
export function productPrime(r:Ring,basis:P[],height:number):boolean{
  if(!height||basis.length!==height||height>r.names.length)return false;
  const count=r.names.map(()=>0);
  const rows=basis.map(p=>{
    const terms=[...p.values()];
    r.spend(1+terms.length*r.names.length);
    const axes=r.names.flatMap((_,i)=>terms.some(t=>t.powers[i])?[i]:[]);
    for(const i of axes)count[i]++;
    return {terms,axes};
  });
  while(rows.length){
    const choices=rows.map(row=>{
      r.spend(1+row.terms.length*row.axes.length);
      return monic(row,count);
    });
    let index=rows.findIndex((row,i)=>choices[i].some(c=>c.n===1||
      row.axes.some(x=>x!==c.y&&count[x]===1&&privateEdge(r,basis,c,x))));
    if(index<0){
      // Reserve fuel for decomposition when these optional proofs fail.
      try{
        if(r.optional(250000,()=>independent(r,choices)))return true;
        index=r.optional(250000,()=>rows.findIndex(row=>row.axes.every(i=>count[i]===1)&&absolute(r,row)));
      }catch(error){
        if(!(error instanceof Error)||error.constructor!==Error)throw error;
        return false;
      }
      if(index<0)return false;
    }
    for(const i of rows.splice(index,1)[0].axes)count[i]--;
  }
  return true;
}
