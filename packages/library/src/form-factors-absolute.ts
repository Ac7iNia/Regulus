import {unitOrbits} from './cyclotomic.ts';
import {intersectIdeals} from './ag-closure.ts';
import {validRingPolynomial} from './ag-basis.ts';
import {factorForm} from './form-factors.ts';
import {closedForms} from './form-factors-log.ts';
import {gradientPencil,orbitNorm,orbitProduct} from './form-factors-orbit-norm.ts';
import {multiplicityLayers,orbitProjectors,sparsePoint} from './form-factors-orbits.ts';
import {sectionProjectors} from './form-factors-section.ts';
import {conicPencil,powerPencil,primitiveLinear} from './form-factors-power-pencil.ts';
import {shear} from './form-factors-shear.ts';
import {residueField} from './form-factors-residue.ts';
import {rationalOrbits} from './selected-factor.ts';
import {constant,oversizedCoefficient,type Ring} from './ideal.ts';
import {coefficient,gcd,PolynomialBudgetError,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {common,divide,divRem,encode,integerRoot,negate,one,quotient,scale,zero,type Poly} from './roots.ts';

// Every root a of the separable irreducible modulus gives one absolute
// factor sum_i coefficients[i]*a^i. Its field norm is the Q-factor row.
type Orbit={row:P;modulus:Poly;coefficients:P[];multiplicity:number};
type Result={complete:true;scalar:Q;factors:Orbit[]}|{complete:false;remainder:P;reason:string};
const degree=(p:P)=>Math.max(...[...p.values()].map(t=>t.powers.reduce((s,k)=>s+k,0)));
const empty=(n:number):P[]=>Array.from({length:n},()=>new Map());
const degreeLimit=64;

function translate(r:Ring,p:P,base:Q[]){
  if(!base.some(q=>q[0]))return p;
  const powers=base.map((q,i)=>[r.scalar(),r.sum(r.variable(i),r.scalar(q))]);
  // Binary summation avoids copying the entire growing polynomial once
  // per input term when shifting a dense homogeneous component.
  const levels:(P|undefined)[]=[];
  for(const {powers:h,value} of p.values()){
    let term=r.scalar(value);
    for(const [i,k] of h.entries())if(k){
      const row=powers[i];
      while(row.length<=k)row.push(r.mul(row.at(-1)!,row[1]));
      term=r.mul(term,row[k]);
    }
    let k=0;
    while(levels[k]){
      term=r.sum(levels[k]!,term);
      levels[k++]=undefined;
    }
    levels[k]=term;
  }
  let result:P=new Map();
  for(const row of levels.reverse())if(row)result=r.sum(result,row);
  return result;
}

function sparseBase(r:Ring,p:P){
  if(p.has(r.names.map(()=>0).join()))return r.names.map(()=>zero);
  return sparsePoint(r,p).map((k):Q=>[BigInt(k),1n]);
}
function layers(p:P,n:number){
  const rows=empty(n+1);
  for(const [key,t] of p)rows[t.powers.reduce((s,k)=>s+k,0)]?.set(key,t);
  return rows;
}

// Only the first k homogeneous layers of F(X+base) enter the Euler
// recurrence. Translating a high power in full may expand thousands of
// terms which provably cannot contribute to an orbit of small factors.
function translatedLayers(r:Ring,p:P,base:Q[],limit:number){
  if(!base.some(x=>x[0]))return layers(p,limit);
  const rows=empty(limit+1),cache=base.map(()=>[one]);
  for(const {powers,value} of p.values()){
    r.spend(powers.length);
    const h=powers.slice(),axes:number[]=[];
    let fixed=0;
    for(const [i,m] of powers.entries())if(m){
      if(!base[i][0])fixed+=m;else axes.push(i);
    }
    if(fixed>limit)continue;
    function append(j:number,k:number,c:Q){
      if(j===axes.length){r.append(rows[k],h.slice(),c);return;}
      const i=axes[j],m=powers[i],table=cache[i];
      while(table.length<=m){
        r.spend(1);
        table.push(times(table.at(-1)!,base[i]));
      }
      let choose=1n;
      for(let a=0;a<=Math.min(m,limit-k);a++){
        r.spend(1);
        h[i]=a;
        const next=times(c,times(table[m-a],[choose,1n]));
        if(oversizedCoefficient(next))throw new Error('局部因子展开超出位长预算');
        append(j+1,k+a,next);
        choose=choose*BigInt(m-a)/BigInt(a+1);
      }
    }
    append(0,fixed,value);
  }
  return rows;
}

// For monic p integral at l, Eisenstein at T=c is equivalent to
// p(T)=(T-c)^d mod l and p(c) nonzero mod l^2. Keep the denominator
// a unit, avoiding large translated coefficients in the test.
function shiftedPrime(r:Ring,p:Poly){
  const d=p.length-1;
  for(const l of [2n,3n,5n,7n,11n,13n,17n,19n,23n,29n,31n]){
    r.spend(p.length);
    if(p.some(([,b])=>b%l===0n))continue;
    shift:for(const c of [0n,1n,-1n]){
      r.spend(p.length);
      let choose=1n,power=1n,numerator=0n,denominator=1n;
      for(let i=d;i>=0;i--){
        const [a,b]=p[i];
        if((a-b*choose*power)%l!==0n)continue shift;
        numerator=(numerator*c*b+denominator*a)%(l*l);
        denominator=denominator*b%(l*l);
        power*=-c;
        choose=choose*BigInt(i)/BigInt(d-i+1);
      }
      if(numerator)return true;
    }
  }
  return false;
}

// A monic rational divisor remains monic and integral at every prime
// where the monic input is integral (Gauss's lemma). Its degree must
// therefore be a subset sum of the irreducible degrees at EACH good
// prime. Retain both zero and full degree only implicitly. A failed
// finite-field split or a bad reduction gives no exclusion at all.
function degreeProof(r:Ring,p:Poly){
  const d=p.length-1;
  if(d<2)return d===1;
  let possible=(1n<<BigInt(1+(d>>1)))-2n;
  const exhausted=Symbol();
  let remaining=55000;
  const work={
    get left(){return remaining;},
    set left(n:number){
      if(n<0)throw exhausted;
      r.spend(remaining-n);
      remaining=n;
    }
  };
  try{
    for(const prime of [3,5,7,11,13,17,19,23,29,31,37,41,43,47]){
      // residueField.factors uses odd characteristic, and its
      // square-free test requires an untrimmed derivative of degree d-1.
      if(d%prime===0)continue;
      work.left-=p.length;
      const field=residueField(prime,work),q:number[]=[];
      for(const value of p){
        const c=field.residue(value);
        if(c===undefined)break;
        q.push(c);
      }
      if(q.length!==p.length||q[d]!==1)continue;
      const parts=field.factors(q);
      if(!parts||parts.reduce((s,f)=>s+f.length-1,0)!==d)continue;
      let sums=1n;
      for(const f of parts)sums|=sums<<BigInt(f.length-1);
      possible&=sums;
      if(!possible)return true;
    }
  }catch(error){if(error!==exhausted)throw error;}
  return false;
}

// A divisor of T^n-1 is a product of the irreducible cyclotomic
// polynomials Phi_h for h | n. For T^n+1 the corresponding indices
// are 2h, with h | n and n/h odd. Compute these by exact division
// in ascending order. Some Phi_h have no irreducible reduction at
// any prime, so degree intersections alone cannot certify this family.
function cyclotomic(r:Ring,p:Poly){
  const d=p.length-1,sign=p[0][0];
  if(d<2||sign!==1n&&sign!==-1n||
      p.some(([a,b],i)=>b!==1n||a!==sign*p[d-i][0]))return;
  // Test T^k = +/-1 modulo the monic p within the input degree limit.
  // A reciprocal polynomial need not have any root of unity.
  const powers=Array<bigint>(d).fill(0n);
  powers[d-1]=1n;
  for(let k=d;k<=degreeLimit;k++){
    r.spend(2*d);
    const leading=powers.pop()!;
    powers.unshift(0n);
    for(let i=0;i<d;i++){
      powers[i]-=leading*p[i][0];
      if(oversizedCoefficient([powers[i],1n]))return;
    }
    if(powers[0]!==1n&&powers[0]!==-1n||powers.some((a,i)=>i&&a))continue;
    let rest=p;
    const fields:Poly[]=[];
    for(const f of unitOrbits(k,powers[0]===1n,n=>r.spend(n))){
      if(f.length>rest.length)continue;
      r.spend((rest.length-f.length+1)*f.length);
      const division=divRem(rest,f);
      if(!division.r.length){
        fields.push(f);
        rest=division.q;
      }
    }
    if(rest.length!==1||rest[0][0]!==rest[0][1])throw new Error('分圆因子整除校验失败');
    return fields;
  }
}

function preferredModuli(r:Ring,p:Poly):Poly[]|undefined{
  const d=p.length-1;
  const roots=cyclotomic(r,p);
  if(roots)return roots;
  // In X^d-c all roots have the same modulus. A monic Q-divisor of
  // degree m has |constant|^d=|c|^m, hence d divides m if the tested
  // valuations of c together with d have gcd one.
  if(p[0][0]&&!p.slice(1,-1).some(q=>q[0])){
    let [a,b]=p[0],shared=BigInt(d);
    for(const prime of [2n,3n,5n,7n,11n,13n,17n,19n]){
      let v=0n;
      while(!(a%prime)){r.spend(1);a/=prime;v++;}
      while(!(b%prime)){r.spend(1);b/=prime;v--;}
      shared=gcd(shared,v);
      if(shared===1n)return [p];
    }
    // If d/gcd(d,valuations)=d/2, the only possible proper degree
    // is d/2. It cannot be odd when all roots are nonreal.
    if(shared===2n&&d%4===2&&p[0][0]>0n)return [p];
    if(d%2===0&&p[0][0]<0n){
      r.spend(32+d);
      const [x,y]=negate(p[0]),u=integerRoot(x),v=integerRoot(y);
      if(u*u===x&&v*v===y){
        const middle=Array<Q>(d/2-1).fill(zero);
        const left=moduli(r,[[-u,v],...middle,one]);
        const right=left&&moduli(r,[[u,v],...middle,one]);
        return left&&right?[...left,...right]:undefined;
      }
    }
  }
  if(shiftedPrime(r,p))return [p];
  if(d>=8){
    const full=rationalOrbits(p,cost=>r.spend(cost),240000);
    if(full)return full;
  }
  const data=factorForm({degree:d,terms:p.flatMap((q,i)=>q[0]?[{coefficient:encode(q),powers:[i,d-i,0,0]}]:[])});
  if(data.factors.some(t=>t.multiplicity!==1))return;
  const fields=data.factors.map(({equation})=>{
    const f=Array<Q>(equation.degree+1).fill(zero);
    for(const t of equation.terms){
      if(t.powers[0]+t.powers[1]!==equation.degree)throw new Error('分离残数含多余变量');
      f[t.powers[0]]=coefficient(t.coefficient);
    }
    return scale(f,divide(one,f.at(-1)!));
  });
  if(!data.complete){
    // A partial rational split still supplies useful exact candidates.
    // Check each candidate and the whole product before trusting it.
    let rest=p;
    for(const f of fields){
      if(f.length>rest.length||!degreeProof(r,f))return;
      r.spend(rest.length*f.length);
      rest=quotient(rest,f);
    }
    if(rest.length!==1||rest[0][0]!==rest[0][1])return;
  }
  return fields;
}

function moduli(r:Ring,p:Poly):Poly[]|undefined{
  const known=preferredModuli(r,p);
  if(known)return known;
  // A fixed set of images may all be bad, and the local partition
  // algorithm may run out of random probes. The deterministic tail
  // uses the same Mignotte bound and exact subset reconstruction.
  const full=rationalOrbits(p,n=>r.spend(n),550000,true);
  if(!full)throw new Error('一元残数的有理分解超过预算');
  return full;
}

// Yun's characteristic-zero decomposition in the primitive parameter
// preserves the multiplicities even for a nonprimitive initial step.
function parameters(r:Ring,f:Poly){
  const d=f.length-1,fields:{modulus:Poly;multiplicity:number}[]=[];
  if(!f[0][0]||f.some(oversizedCoefficient))return;
  r.spend(2*d*d);
  let repeated=common(f,f.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n])));
  let g=quotient(f,repeated);
  for(let m=1;g.length>1;m++){
    r.spend(3*g.length*repeated.length);
    if(repeated.some(oversizedCoefficient)||g.some(oversizedCoefficient))return;
    const next=common(g,repeated),layer=quotient(g,next);
    repeated=quotient(repeated,next);g=next;
    if(layer.length===1)continue;
    if(layer.some(oversizedCoefficient))return;
    const parts=moduli(r,layer);
    if(!parts)return;
    for(const modulus of parts){
      if(!modulus[0][0]||modulus.some(oversizedCoefficient))return;
      fields.push({modulus,multiplicity:m});
    }
  }
  return fields;
}

// A support on one affine lattice line has the form M B^d g(A/B).
// Split off the coordinate monomial M. A and B have disjoint support
// and their exponent difference is primitive, hence extends to a basis
// of Z^n. The corresponding Laurent change sends A/B-a to Y_1-a.
// Thus A-aB is absolutely irreducible for each nonzero root a, since
// there is no coordinate factor to restore on leaving the torus.
function lattice(r:Ring,p:P){
  if(p.size>degree(p)+1)return;
  const terms=[...p.values()],origin=terms[0].powers;
  r.spend(p.size*origin.length);
  const factors:Orbit[]=[];
  function coordinates(powers:number[]){
    for(const [i,multiplicity] of powers.entries())if(multiplicity){
      const row=r.variable(i);
      factors.push({row,coefficients:[row],modulus:[zero,one],multiplicity});
    }
  }
  if(terms.length===1){
    coordinates(origin);
    return {scalar:terms[0].value,factors};
  }
  const delta=terms[1].powers.map((k,i)=>k-origin[i]);
  const axis=delta.findIndex(Boolean);
  const stride=Math.sign(delta[axis])*Number(delta.reduce((a,k)=>gcd(a,BigInt(k)),0n));
  const v=delta.map(k=>k/stride),positions:number[]=[];
  for(const {powers} of terms){
    const s=(powers[axis]-origin[axis])/v[axis];
    if(!Number.isInteger(s)||powers.some((k,i)=>k!==origin[i]+s*v[i]))return;
    positions.push(s);
  }
  const lo=Math.min(...positions),hi=Math.max(...positions),d=hi-lo;
  coordinates(origin.map((k,i)=>k+(v[i]>=0?lo:hi)*v[i]));
  const a=r.term(v.map(k=>Math.max(k,0))),b=r.term(v.map(k=>Math.max(-k,0)));
  const raw=Array<Q>(d+1).fill(zero);
  terms.forEach(({value},i)=>{raw[positions[i]-lo]=value;});
  const scalar=raw[d],f=scale(raw,divide(one,scalar));
  const fields=parameters(r,f);
  if(!fields)return;
  for(const {modulus,multiplicity} of fields){
    const n=modulus.length-1,coefficients=empty(n);
    if(n===1)coefficients[0]=r.sum(a,r.scale(b,modulus[0]));
    else {coefficients[0]=a;coefficients[1]=r.scale(b,negate(one));}
    const row=orbitNorm(r,coefficients,modulus);
    factors.push({modulus,coefficients,row,multiplicity});
  }
  return {scalar,factors};
}

function squareFree(r:Ring,f:P,plane=false){
  const d=degree(f);
  // Small supports are cheaper in the sparse global kernel. Reserve
  // enough of the shared meter to try that path on a bad section.
  if(d>=4&&d*f.size>=120){
    // Exhaust the original traversal first: changing a successful
    // section could permute tied branches. Retry a failed line search
    // only for small plane projections and leave fuel for the fallback.
    // Multiplying one full orbit by its scalar and subtracting the
    // input costs four traversals and two scalar/empty-row charges.
    const verify=4*(f.size+1)+2;
    const pencil=conicPencil(r,f,d,verify);
    let retry=false;
    for(const extended of [false,true]){
      if(extended&&!retry)break;
      try{
        const result=r.optional(pencil?verify:extended?65000:105000,()=>{
          const base=sparseBase(r,f),shifted=translate(r,f,base);
          retry=plane&&d<=12;
          const section=sectionProjectors(r,shifted,d,extended,pencil?pencil.f.length-1:1,
            shifted===f?pencil:undefined);
          if(!section)return;
          retry=false;
          if(section==='irreducible')return irreducible(f);
          return reconstruct(r,f,d,base,section.polynomial,section.projectors,section.lift,section.degrees,
            plane?section.planeLift:undefined);
        });
        if(result)return result;
      }catch(error){
        if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
      }
    }
  }
  const projection=orbitProjectors(r,f,d,()=>closedForms(r,f));
  if(!projection)return;
  const {base,polynomial,projectors,forms}=projection;
  if(forms.length===1)return irreducible(f);
  return reconstruct(r,f,d,base,polynomial,projectors,depth=>forms.map(row=>{
    const result=empty(depth+1);
    for(const [i,g] of row.entries())if(g.size){
      const x=r.variable(i),parts=translatedLayers(r,g,base,depth-1);
      for(let k=0;k<depth;k++)if(parts[k].size)result[k+1]=r.sum(result[k+1],r.mul(x,parts[k]));
    }
    return result;
  }));
}

function irreducible(f:P){
  return {scalar:one,factors:[{row:f,modulus:[zero,one],coefficients:[f],multiplicity:1}]};
}

function reconstruct(r:Ring,f:P,d:number,base:Q[],polynomial:Poly,projectors:Poly[],
  lift:(depth:number)=>P[][],degrees?:Poly,planeLift?:(fields:Poly[],limits:number[])=>P[]|undefined){
  const s=projectors.length;
  const fields=moduli(r,polynomial);
  if(!fields)throw new Error('分离残数的有理因子尚未认证');
  if(fields.reduce((n,h)=>n+h.length-1,0)!==s)throw new Error('分离残数的总次数不符');
  // Each of the other s-n absolute factors has degree at least one.
  // Thus the n conjugates have individual degree at most (d-s+n)/n.
  const limits=fields.map(h=>{
    const max=1+Math.floor((d-s)/(h.length-1));
    if(!degrees)return max;
    const part=divRem(degrees,h).r;
    if(part.length!==1||part[0][1]!==1n||part[0][0]<1n||part[0][0]>BigInt(max))
      throw new Error('截面残数未给出有效的因子次数');
    return Number(part[0][0]);
  });
  const depth=Math.max(...limits);
  if(degrees&&fields.reduce((sum,h,i)=>sum+(h.length-1)*limits[i],0)!==d)
    throw new Error('截面残数总次数不一致');
  const translated=translatedLayers(r,f,base,depth),scalar=translated[0].values().next().value!.value;
  // Same square-free line, same logarithmic rank upper bound, same
  // ordered linear moduli. Only the reconstruction method changes.
  if(planeLift&&degrees&&fields.every(q=>q.length===2)){
    try{
      const rows=r.optional(12000,()=>planeLift(fields,limits));
      if(rows&&rows.length===s){
        const factors=rows.map((p,i)=>{
          const row=translate(r,p,base.map(negate));
          if(degree(row)!==limits[i])throw new Error('投影提升次数不一致');
          return {row,modulus:fields[i],coefficients:[row],multiplicity:1};
        });
        return {scalar,factors};
      }
    }catch(error){
      if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
    }
  }
  const euler=lift(depth);
  const factors:Orbit[]=[];
  let check=r.scalar(scalar),count=0;
  for(const [index,modulus] of fields.entries()){
    const n=modulus.length-1,limit=limits[index];
    count+=n;
    const b=Array.from({length:limit+1},()=>empty(n));
    projectors.forEach((q,i)=>{
      divRem(q,modulus).r.forEach((v,j)=>{
        if(v[0])for(let k=1;k<=limit;k++)if(euler[i][k].size)
          b[k][j]=r.sum(b[k][j],r.scale(euler[i][k],v));
      });
    });
    // At the regular base point set H(0)=1. Euler differentiation
    // gives F E(H)=B H. In homogeneous degree k this determines H_k
    // by a single division by k F(0), in the same selected orbit.
    const h=[empty(n)];
    h[0][0]=r.scalar();
    for(let k=1;k<=limit;k++){
      const layer=empty(n);
      for(let j=1;j<=k;j++){
        const v=b[j].slice();
        if(j<k&&translated[j].size)v[0]=r.sub(v[0],r.scale(translated[j],[BigInt(k-j),1n]));
        // H_0 is the multiplicative identity in every residue field.
        const part=j===k?v:orbitProduct(r,h[k-j],v,modulus);
        part.forEach((p,i)=>{if(p.size)layer[i]=r.sum(layer[i],p);});
      }
      const scale=divide(one,times([BigInt(k),1n],scalar));
      h.push(layer.map(p=>p.size?r.scale(p,scale):p));
    }
    const coefficients=h[0].map((_,i)=>translate(r,h.reduce<P>((p,q)=>r.sum(p,q[i]),new Map()),base.map(negate)));
    const row=orbitNorm(r,coefficients,modulus);
    if(degree(row)<1||degree(row)!==n*Math.max(...coefficients.map(degree))||
      degrees&&degree(row)!==n*limit)throw new Error('共轭因子次数不一致');
    factors.push({row,modulus,coefficients,multiplicity:1});
    check=r.mul(check,row);
  }
  // The line certificate excludes repeated factors. Hence the s
  // nonconstant factors in the verified product exhaust the upper bound
  // from closed forms, proving every conjugate absolutely irreducible.
  if(count!==s||r.sub(check,f).size)throw new Error('绝对因子乘回不一致');
  return {scalar,factors};
}

// If F=F(0) H^m and H(0)=1, m F E(H)=E(F) H determines each
// homogeneous layer of H. No polynomial division or extraction of
// rational m-th roots of the scalar is necessary.
function powerRoot(r:Ring,source:P[],m:number){
  const scalar=source[0].values().next().value?.value;
  if(!scalar)return;
  const h=[r.scalar()];
  let row=h[0];
  for(let k=1;k<source.length;k++){
    if(m===1){
      row=r.sum(row,r.scale(source[k],divide(one,scalar)));
      continue;
    }
    let sum:P=new Map();
    for(let i=1;i<=k;i++){
      const c=i-m*(k-i);
      if(c&&source[i].size&&h[k-i].size)
        sum=r.sum(sum,r.scale(r.mul(source[i],h[k-i]),[BigInt(c),1n]));
    }
    const part=r.scale(sum,divide(one,times([BigInt(k*m),1n],scalar)));
    h.push(part);
    row=r.sum(row,part);
  }
  return {scalar,layers:[{row,m}]};
}
// All factors have nonzero constant terms in the translated chart.
// For F=G*Q the identity g_0 q_k=f_k-sum_{i>0} g_i q_{k-i}
// determines the quotient through order n without a dense division.
// These are exactly the orders needed by the Euler recurrence for
// an m-th root of degree n. The untruncated product is checked below.
function lastLayer(r:Ring,p:P,n:number,m:number,others:{row:P;m:number}[]){
  r.spend(p.size+n);
  const parts=layers(p,n);
  for(const {row,m:count} of others){
    const g=layers(row,n),c=g[0].values().next().value?.value;
    if(!c)return;
    const rec=divide(one,c);
    for(let j=0;j<count;j++)for(let k=0;k<=n;k++){
      r.spend(k+1);
      let h=parts[k];
      for(let i=1;i<=k;i++)if(g[i].size&&parts[k-i].size)
        h=r.sub(h,r.mul(g[i],parts[k-i]));
      parts[k]=r.scale(h,rec);
    }
  }
  return powerRoot(r,parts,m)?.layers[0].row;
}

function repeated(r:Ring,p:P){
  const d=degree(p);
  if(d<2)return;
  const base=sparseBase(r,p);
  const q=translate(r,p,base);
  if(!q.has(r.names.map(()=>0).join()))return;
  for(const data of multiplicityLayers(r,q,d,(n,m,others)=>lastLayer(r,q,n,m,others))){
    if(data.power!==undefined&&d%data.power)continue;
    const split=data.power!==undefined?powerRoot(r,layers(q,d/data.power),data.power):data;
    if(!split)continue;
    let scalar=split.scalar,check=r.scalar(scalar);
    const rows=split.layers.map(({row,m})=>({row:translate(r,row,base.map(negate)),m}));
    for(const {row,m} of rows)for(let i=0;i<m;i++)check=r.mul(check,row);
    if(r.sub(check,p).size)continue;
    const factors:Orbit[]=[];
    for(const {row,m} of rows){
      const part=squareFree(r,row);
      if(!part)return;
      for(let i=0;i<m;i++)scalar=times(scalar,part.scalar);
      for(const factor of part.factors)factors.push({...factor,multiplicity:m});
    }
    return {scalar,factors};
  }
}

// For D=partial_i F the generator of (F) intersect (D) is lcm(F,D).
// Dividing by D retains exactly one copy of each factor involving x_i.
// The chosen axis may miss entire factors. Only strip verified divisors
// and recurse on the remaining polynomial with strictly smaller degree.
function decompose(r:Ring,p:P,plane=false):{scalar:Q;factors:Orbit[]}{
  const sparse=lattice(r,p);
  if(sparse)return sparse;
  if(primitiveLinear(r,[p]))return irreducible(p);
  const reduced=gradientPencil(r,p)??shear(r,p,degree(p));
  if(reduced){
    const {scalar,factors}=decompose(r,reduced.source);
    return {scalar,factors:factors.map(({row,coefficients,modulus,multiplicity})=>{
      // The rational inverse substitution commutes with the norm.
      // Lifting the product directly avoids a second norm computation.
      return {row:reduced.lift(row),modulus,coefficients:coefficients.map(reduced.lift),multiplicity};
    })};
  }
  const direct=powerPencil(r,p,degree(p),parameters,q=>translate(r,q,sparseBase(r,q)))??repeated(r,p)??squareFree(r,p,plane);
  if(direct)return direct;
  const derivatives=r.names.map((_,i)=>r.derivative(p,i)).filter(q=>q.size).sort((a,b)=>a.size-b.size);
  for(const derivative of derivatives){
    const lcm=intersectIdeals(r,[p],[derivative],undefined,'large');
    if(lcm.length!==1)continue;
    const {q:[support],r:rem}=r.divide(lcm[0],[derivative]);
    if(rem.size||constant(support)||degree(support)>=degree(p))continue;
    const part=squareFree(r,support);
    if(!part)continue;
    let rest=p;
    for(const factor of part.factors){
      let m=0;
      while(!constant(rest)){
        const {q:[next],r:remainder}=r.divide(rest,[factor.row]);
        if(remainder.size)break;
        rest=next;m++;
      }
      if(!m)throw new Error('重因子整除验证未通过');
      factor.multiplicity=m;
    }
    const data=constant(rest)?{scalar:r.leading(rest).value,factors:[]}:decompose(r,rest);
    return {scalar:data.scalar,factors:[...part.factors,...data.factors]};
  }
  throw new Error('未认证无重截线或完整重因子');
}

export function absoluteFactors(r:Ring,p:P):Result{
  return checkedFactors(r,p,false);
}

export function projectedAbsoluteFactors(r:Ring,p:P):Result{
  return checkedFactors(r,p,r.names.length===2);
}

function checkedFactors(r:Ring,p:P,plane:boolean):Result{
  try{
    // A ring constructed before withRingBudget must join this request.
    r=r.fork(r.names);
    if(!validRingPolynomial(r,p,degreeLimit)||constant(p))
      throw new Error('绝对分解需要预算内的有效非常数多项式');
    const result=decompose(r,p,plane);
    let check=r.scalar(result.scalar);
    for(const {row,multiplicity,modulus,coefficients} of result.factors){
      if(!Number.isSafeInteger(multiplicity)||multiplicity<1||degree(row)<1||
          coefficients.length!==modulus.length-1||degree(row)!==coefficients.length*Math.max(...coefficients.map(degree)))
        throw new Error('共轭因子次数不一致');
      for(let k=0;k<multiplicity;k++)check=r.mul(check,row);
    }
    if(r.sub(check,p).size)throw new Error('原多项式和共轭因子乘积不符');
    return {complete:true,...result};
  }catch(error){
    if(!(error instanceof PolynomialBudgetError)&&
      (!(error instanceof Error)||error.constructor!==Error||error.name!=='Error'))throw error;
    return {complete:false,remainder:p,reason:error.message};
  }
}
