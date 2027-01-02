import {oversizedCoefficient,Ring,ringBudgetActive} from './ideal.ts';
import {gcd,PolynomialBudgetError,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {common,compare,divide,negate,one,scale,zero,type Poly} from './roots.ts';
import {residueField} from './form-factors-residue.ts';
import {irreducibleSectionImage} from './form-factors-section.ts';
import {imagePrimes} from './form-factors-specialize.ts';
import {rationalOrbits} from './selected-factor.ts';

type Term={powers:number[];value:Q};
const total=(h:number[])=>h.reduce((s,k)=>s+k,0);
const degree=(p:P)=>Math.max(...[...p.values()].map(t=>total(t.powers)));

// If one variable appears in just one term, linearly, its coefficient
// is a monomial. The constant part is coprime to this coefficient iff
// no coordinate divides every term. Gauss then proves irreducibility
// over the algebraic closure. The rows are independent field coordinates
// so their support union cannot cancel.
export function primitiveLinear(r:Ring,rows:P[]){
  const support=new Map<string,number[]>();
  for(const q of rows){
    r.spend(1+q.size*r.names.length);
    for(const [key,t] of q)support.set(key,t.powers);
  }
  if(support.size<2)return false;
  let linear=false;
  for(const i of r.names.keys()){
    let count=0,degree=0;
    for(const h of support.values())if(h[i]){
      count++;degree=h[i];
    }
    if(count===support.size)return false;
    if(count===1&&degree===1)linear=true;
  }
  return linear;
}

function power(r:Ring,p:P,n:number){
  let out=r.scalar();
  for(;n;n>>=1){
    if(n&1)out=r.mul(out,p);
    if(n>1)p=r.mul(p,p);
  }
  return out;
}

// An exposed vertex v of the Newton polytope maximizes v.X when
// v has maximal Euclidean norm. Break ties lexicographically. We only
// use this monomial order to propose the two members of a pencil.
const norm=(h:number[])=>h.reduce((s,k)=>s+k*k,0);
function root(r:Ring,p:P,n:number,limit:number,seed?:Term){
  r.spend(p.size*r.names.length);
  let vertex=seed,best=-1;
  if(!seed)for(const t of p.values()){
    const weight=norm(t.powers);
    if(weight>best){best=weight;vertex=t;}
  }
  if(!vertex||vertex.powers.some(k=>k%n))return;
  const {powers:v,value:scalar}=vertex;
  const head=v.map(k=>k/n),delta=head.map(k=>(n-1)*k);
  const score=(h:number[])=>h.reduce((s,k,i)=>s+k*v[i],0),top=score(head);
  // A correction U of weight >=0 contributes in weights >=(n-1)top.
  // Drop larger weight deficits after each multiplication. This also
  // works when the full n-th power of a trial root exceeds 1200 terms.
  const truncate=(q:P,m:number):P=>{
    r.spend(q.size*v.length);
    return new Map([...q].filter(([,t])=>score(t.powers)>=(m-1)*top));
  };
  const high=truncate(p,n);
  let row=r.term(head);
  for(;;){
    let product=row;
    for(let j=2;j<=n;j++)product=truncate(r.mul(product,row),j);
    const rest=r.sub(high,r.scale(product,scalar));
    if(!rest.size)return {row,scalar,head};
    let lead:Term|undefined,weight=-1;
    r.spend(rest.size*r.names.length);
    for(const t of rest.values()){
      const w=score(t.powers);
      if(w<weight)continue;
      if(w===weight){
        const h=lead!.powers,i=h.findIndex((k,j)=>t.powers[j]!==k);
        if(t.powers[i]<h[i])continue;
      }
      lead=t;weight=w;
    }
    // The next term U of the root has contribution n X^delta U.
    // Stop when the leading remainder can no longer arise this way.
    const powers=lead!.powers.map((k,i)=>k-delta[i]);
    if(powers.some(k=>k<0)||total(powers)>limit||row.has(powers.join()))return {row,scalar,head};
    const c=divide(divide(lead!.value,scalar),[BigInt(n),1n]);
    if(oversizedCoefficient(c))return;
    row=r.sum(row,r.term(powers,c));
  }
}

// Distinct leading monomials of A and B give n+1 distinct leading
// monomials for A^i B^(n-i). Recover the outer form by exact triangular
// elimination. A speculative approximate root is never a certificate.
function binary(r:Ring,p:P,n:number,a:P,b:P){
  const x=r.leading(a).powers,y=r.leading(b).powers,j=x.findIndex((k,i)=>k!==y[i]);
  if(j<0)return;
  const raw=Array<Q>(n+1).fill(zero);
  while(p.size){
    r.spend(p.size);
    const {powers:h,value}=r.leading(p),i=(h[j]-n*y[j])/(x[j]-y[j]);
    if(!Number.isInteger(i)||i<0||i>n||raw[i][0]||h.some((k,t)=>k!==i*x[t]+(n-i)*y[t]))return;
    raw[i]=value;
    p=r.sub(p,r.scale(r.mul(power(r,a,i),power(r,b,n-i)),value));
  }
  if(!raw[0][0]||!raw[n][0])return;
  return {a,b,scalar:raw[n],f:scale(raw,divide(one,raw[n]))};
}

function recover(r:Ring,p:P,n:number,limit:number){
  const left=root(r,p,n,limit);
  if(!left)return;
  // With mixed outer terms the two approximate roots may each contain
  // a multiple of the other. Eliminate the two distinguished monomials
  // before solving for the coefficients of the whole pencil.
  const key=left.head.join(),length=norm(left.head)*n*n;
  for(const seed of p.values()){
    if(norm(seed.powers)!==length||seed.powers.some(k=>k%n))continue;
    const other=seed.powers.map(k=>k/n).join();
    if(key===other)continue;
    const next=root(r,p,n,limit,seed);
    if(!next)continue;
    const c=next.row.get(key)?.value,h=left.row.get(other)?.value;
    const a=h?r.sub(left.row,r.scale(next.row,h)):left.row;
    const b=c?r.sub(next.row,r.scale(left.row,c)):next.row;
    if(!a.size||!b.size)continue;
    const candidate=binary(r,p,n,r.monic(a),r.monic(b));
    if(candidate)return candidate;
  }
  const rest=r.sub(p,r.scale(power(r,left.row,n),left.scalar));
  if(!rest.size)return;
  // A univariate composition is a pencil with second member 1.
  if(degree(rest)<limit*n){
    const candidate=binary(r,p,n,r.monic(left.row),r.scalar());
    if(candidate)return candidate;
  }
  const right=root(r,rest,n,limit);
  if(!right||r.sub(rest,r.scale(power(r,right.row,n),right.scalar)).size)return;
  const a=left.row,b=right.row;
  if(!r.sub(r.monic(a),r.monic(b)).size)return;
  const c=divide(right.scalar,left.scalar);
  return {a,b,scalar:left.scalar,f:[c,...Array<Q>(n-1).fill(zero),one]};
}

// A degree-one place of the *certified irreducible* monic modulus
// specializes A-aB. Preserve the full total degree. Gauss's lemma over
// an extension of the place then preserves the degree of every possible
// absolute factor, so an irreducible image proves irreducibility for
// every conjugate in characteristic zero.
function certify(r:Ring,a:P,b:P,d:number,f:Poly,translate:(p:P)=>P){
  if(d===1)return true;
  if(primitiveLinear(r,f.length===2?[r.sum(a,r.scale(b,f[0]))]:[a,b]))return true;
  for(const p of imagePrimes){
    if(p<=d+1)continue;
    const field=residueField(p,{left:0});
    r.spend(f.length+a.size+b.size);
    const g=f.map(field.residue);
    if(g.some(x=>x===undefined)||[...a.values(),...b.values()].some(t=>t.value[1]%BigInt(p)===0n))continue;
    for(let i=0;i<p;i++){
      r.spend(f.length);
      let value=0;
      for(let j=g.length-1;j>=0;j--)value=(value*i+g[j]!)%p;
      if(value)continue;
      const image=r.sub(a,r.scale(b,[BigInt(i),1n]));
      if(degree(image)===d&&irreducibleSectionImage(r,translate(image),d,p))return true;
    }
  }
  return false;
}

type Split=(r:Ring,f:Poly)=>{modulus:Poly;multiplicity:number}[]|undefined;
const directPencilDegree=12;

// A full degree, simple restriction of B^n f(A/B) has at least n
// distinct factors over the algebraic closure, provided deg A,B <= d/n.
// Every one of the n members has full degree on that line. A repeated
// member, a common divisor or a repeated factor would contradict the
// simple restriction. This is a lower bound, never an irreducibility
// certificate. Retain the original line and the original residue basis.
export function conicPencil(r:Ring,p:P,d:number,reserve:number){
  // For fewer than four conics recovering the pencil costs more than
  // the saved rank constraints. Higher degrees already try the direct pencil before the section.
  if(d<8||d>=directPencilDegree||d%2||r.names.length!==2)return;
  const n=d/2;
  try{
    return r.optional(reserve,()=>{
      r.spend(2*p.size);
      for(const i of [0,1])if(Math.max(...[...p.values()].map(t=>t.powers[i]))%n)return;
      const q=recover(r,p,n,2);
      if(q&&q.f.length===n+1&&degree(q.a)<=2&&degree(q.b)<=2)return q;
    });
  }catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
  }
}

function search(r:Ring,p:P,d:number,split:Split,translate:(p:P)=>P){
  r.spend(p.size*r.names.length);
  const degrees=r.names.map((_,i)=>Math.max(...[...p.values()].map(t=>t.powers[i])));
  // Every partial degree of a product of n conjugates is divisible
  // by n. This filter never certifies a factorization.
  for(let n=Math.floor(d/2);n>=2;n--){
    if(d%n||degrees.some(k=>k%n))continue;
    const limit=d/n,candidate=recover(r,p,n,limit);
    if(!candidate)continue;
    const {a,b,f,scalar}=candidate,fields=split(r,f);
    if(!fields||fields.reduce((s,h)=>s+(h.modulus.length-1)*h.multiplicity,0)!==n)continue;
    const factors=[];
    for(const {modulus,multiplicity} of fields){
      if(modulus.some(oversizedCoefficient)||!certify(r,a,b,limit,modulus,translate))return;
      // For m=deg h, product_{h(alpha)=0}(A-alpha B) = B^m h(A/B).
      // This polynomial evaluation is valid even where B vanishes.
      const m=modulus.length-1,coefficients:P[]=Array.from({length:m},()=>new Map());
      if(m===1)coefficients[0]=r.sum(a,r.scale(b,modulus[0]));
      else {coefficients[0]=a;coefficients[1]=r.scale(b,negate(one));}
      let row:P=new Map();
      for(const [i,q] of modulus.entries())if(q[0])
        row=r.sum(row,r.scale(r.mul(power(r,a,i),power(r,b,m-i)),q));
      if(degree(row)!==m*limit)return;
      factors.push({row,modulus,coefficients,multiplicity});
    }
    return {scalar,factors};
  }
}

export function powerPencil(r:Ring,p:P,d:number,split:Split,translate:(p:P)=>P){
  if(d<directPencilDegree)return;
  try{return r.optional(365000,()=>search(r,p,d,split,translate));}
  catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
  }
}

// A *single* orbit of distinct absolute factors proves irreducibility
// over Q only. A rational divisor must contain a Galois-stable subset
// of the orbit. The two independent pencil members ensure different
// roots yield nonproportional factors. Do not mark this proof absolute.
export function singlePencilOrbit(p:P,d:number){
  if(!Number.isSafeInteger(d)||d<8||d>36||p.size<6||p.size>128||ringBudgetActive())return false;
  const sums=[0,0,0,0],max=[0,0,0,0];
  for(const {powers,value} of p.values()){
    if(powers.length!==4||powers.some(k=>!Number.isSafeInteger(k)||k<0)||total(powers)!==d||
        !value[0]||value[1]<=0n||oversizedCoefficient(value))return false;
    for(const [i,k] of powers.entries()){
      sums[i]+=k;
      max[i]=Math.max(max[i],k);
    }
  }
  const axes=[0,1,2,3].filter(i=>max[i]);
  if(axes.length!==3||max.reduce((a,k)=>gcd(a,BigInt(k)),BigInt(d))===1n)return false;
  // Removing the axis with most powers produces a small affine chart.
  // Demand a pure power on a retained axis. This cheap sufficient
  // condition prevents elimination of a pivot dividing the input.
  const [,i,j]=axes.sort((a,b)=>sums[b]-sums[a]);
  if(![i,j].some(k=>max[k]===d))return false;
  const r=new Ring(['u','v']);
  const single:Split=(r,f)=>{
    const n=f.length-1;
    r.spend(n*n);
    if(common(f,f.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]))).length!==1)return;
    const fields=rationalOrbits(f,k=>r.spend(k),12000);
    if(fields?.length===1&&fields[0].length===f.length&&fields[0].every((q,i)=>!compare(q,f[i])))
      return [{modulus:f,multiplicity:1}];
  };
  try{
    return r.optional(530000,()=>{
      const q:P=new Map();
      for(const {powers,value} of p.values())r.append(q,[powers[i],powers[j]],value);
      if(degree(q)!==d||q.size!==p.size)return false;
      const orbit=search(r,q,d,single,row=>row);
      if(!orbit||orbit.factors.length!==1)return false;
      const h=orbit.factors[0];
      return h.multiplicity===1&&h.modulus.length>=3&&!r.sub(q,r.scale(h.row,orbit.scalar)).size;
    });
  }catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
    return false;
  }
}
