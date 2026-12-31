import {constant,leading,type Ring} from './ideal.ts';
import {times,type Polynomial as P} from './polynomial.ts';
import {decompose,divide,negate,one,zero,type Poly} from './roots.ts';
import {realCertificate} from './research-positivity.ts';
import {normalForm} from './research-quadratic.ts';
import {pullback} from './research-section.ts';

const degree=(powers:number[])=>powers.reduce((a,b)=>a+b,0);

// For F_d + F_(d-1) + ... find a rational centre c by cancelling
// F_(d-1) + c . grad(F_d). A candidate is useful only after exact
// substitution in the ENTIRE polynomial.
function translate(r:Ring,p:P,d:number){
  const rows=new Map<string,P>(),n=r.names.length;
  for(const {powers,value} of p.values()){
    const k=degree(powers);
    if(k===d-1)rows.set(powers.join(),r.sum(rows.get(powers.join())??new Map(),r.scalar(value)));
    if(k!==d)continue;
    for(let i=0;i<n;i++)if(powers[i]){
      const rest=powers.slice();rest[i]--;
      const key=rest.join(),row=rows.get(key)??new Map();
      rows.set(key,r.sum(row,r.scale(r.variable(i),times(value,[BigInt(powers[i]),1n]))));
    }
  }
  const basis=r.basis([...rows.values()]);
  if(basis.some(constant))return;
  const map=r.names.map((_,i)=>r.variable(i)),origin=Array(n).fill(0).join();
  let changed=false;
  for(const row of basis){
    const v=row.get(origin)?.value;
    if(!v)continue;
    const i=leading(row).powers.indexOf(1);
    map[i]=r.sum(map[i],r.scalar(negate(v)));
    changed=true;
  }
  if(changed)return pullback({ring:r,map},[{p,op:'='}])[0].p;
}

// Positive even monomials plus a strictly positive affine quadratic.
// Congruence of the latter also handles mixed terms after translation.
function positive(r:Ring,p:P){
  const low:P=new Map();
  for(const [key,t] of p){
    if(degree(t.powers)<=2)low.set(key,t);
    else if(t.value[0]<0n||t.powers.some(k=>k%2))return false;
  }
  return normalForm(r.names.length,low).signs.every(s=>s===1n);
}

// Remove the next-to-leading power in one coordinate by an affine
// shear. Its coefficient is independent of that coordinate, hence the
// substitution is invertible on the entire real domain.
function shear(r:Ring,p:P,d:number,i:number){
  const map=r.names.map((_,j)=>r.variable(j));
  const top=p.get(r.names.map((_,j)=>i===j?d:0).join())?.value;
  if(!top)return;
  const offset:P=new Map();
  for(const {powers,value} of p.values())if(powers[i]===d-1){
    const row=powers.slice();row[i]=0;
    offset.set(row.join(),{powers:row,value});
  }
  if(!offset.size)return;
  map[i]=r.sub(map[i],r.scale(offset,divide(one,times(top,[BigInt(d),1n]))));
  return pullback({ring:r,map},[{p,op:'='}])[0].p;
}

// One exact root on a coordinate axis suffices. A failed section never
// excludes roots away from that axis.
function axisRoot(r:Ring,p:P){
  const axes:Poly[]=r.names.map(()=>[]);
  for(const {powers,value} of p.values()){
    const i=powers.findIndex(Boolean);
    if(i<0||powers.some((k,j)=>k&&i!==j))continue;
    const row=axes[i];
    while(row.length<=powers[i])row.push(zero);
    row[powers[i]]=value;
  }
  const c=p.get(Array(axes.length).fill(0).join())?.value??zero;
  for(const row of axes)if(row.length){
    row[0]=c;
    if(row.every((v,j)=>v[0]>=0n&&(!v[0]||!(j%2))))continue;
    r.spend(row.length**3);
    if(decompose(row).roots.length)return true;
  }
  return false;
}

// Input is monic in lex order. Such a nonconstant polynomial takes a
// positive value on a sufficiently large weighted monomial ray (weights
// are successive powers of degree+1). One nonpositive value then proves
// existence by continuity, but ONLY in the absence of any other tests.
export function centreDecision(r:Ring,p:P,alone:boolean){
  const terms=[...p.values()],d=Math.max(...terms.map(t=>degree(t.powers)));
  if(d<2||d>12||d%2||p.size>48||r.names.length>8||
    terms.some(t=>t.value.some(x=>x.toString(2).length>96)))return;
  const origin=Array(r.names.length).fill(0).join();
  const attained=(q:P)=>alone&&(q.get(origin)?.value??zero)[0]<=0n;
  if(attained(p))return true;
  if(positive(r,p))return false;
  const shifted=translate(r,p,d);
  if(shifted){
    if(attained(shifted))return true;
    if(positive(r,shifted))return false;
  }
  function inspect(q:P){
    if(q.size>48||[...q.values()].some(t=>t.value.some(x=>x.toString(2).length>128)))return;
    if(alone&&(attained(q)||axisRoot(r,q)))return true;
    // Reconstruct the square identity and check strictness. Failure
    // to find one gives no information on existence.
    r.spend(100+q.size*q.size);
    if(realCertificate(r,[],{p:q,op:'>'}))return false;
  }
  const centred=shifted??p;
  const direct=inspect(centred);
  if(direct!==undefined)return direct;
  if(d<=6)for(let i=0;i<r.names.length;i++){
    const q=shear(r,centred,d,i);
    if(!q)continue;
    const result=inspect(q);
    if(result!==undefined)return result;
  }
}
