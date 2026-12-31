import type {Equation} from '@projective3d/contracts';
import {coefficient} from './polynomial.ts';
import {residueField} from './form-factors-residue.ts';
import {coefficientImages,imagePrimes,monicForReduction,reducedPowers,type PrimeImage} from './form-factors-specialize.ts';
import {rational} from './selected-field.ts';

type Work={left:number};
type Probe={line:number[];degrees:number[]};
export type ReductionProof={prime:number;lines:Probe[];absolute:boolean;image?:PrimeImage};
const primes=[5,7,11,13],attempts=12;
export const proofBudget=()=>({left:80_000_000});
function spend(work:Work,n:number){
  if((work.left-=n)<0)throw new Error('不可约证书计算超出预算');
}

// No equal-degree splitting is needed. After removing all degrees < j,
// gcd(f,T^(p^j)-T) consists exactly of degree-j irreducibles. If less
// than twice the next degree remains, there is at most one factor left.
function spectrum(field:ReturnType<typeof residueField>,q:number[],work:Work){
  if(!field.squareFree(q))return;
  const {p,div,gcd}=field,n=q.length-1,degrees:number[]=[];
  const columns=[[1]],shift=Array<number>(p).fill(0);
  // The small characteristics make successive T^p shifts inexpensive.
  // Reduce columns by the original q throughout, also after f shrinks.
  function frobenius(x:number[]){
    const v=Array<number>(n).fill(0);
    for(let i=0;i<x.length;i++)if(x[i]){
      while(columns.length<=i)columns.push(div(shift.concat(columns.at(-1)!),q).r);
      const col=columns[i];
      spend(work,col.length);
      for(let k=0;k<col.length;k++)v[k]+=x[i]*col[k];
    }
    // Every dot product is bounded by 256 * (503-1)^2.
    for(let k=0;k<n;k++)v[k]%=p;
    while(v.length&&!v.at(-1))v.pop();
    return v;
  }
  let f=q,x=[0,1];
  for(let j=1;2*j<f.length;j++){
    x=frobenius(x);
    const delta=x.slice();
    while(delta.length<2)delta.push(0);
    delta[1]=(delta[1]+p-1)%p;
    while(delta.length&&!delta.at(-1))delta.pop();
    const g=gcd(f,delta);
    if(g.length===1)continue;
    if((g.length-1)%j)throw new Error('切片因子次数不一致');
    for(let i=1;i<g.length;i+=j)degrees.push(j);
    f=div(f,g).q;
    if(f.length>1)x=div(x,f).r;
  }
  if(f.length>1)degrees.push(f.length-1);
  return degrees;
}

// Encode each coordinate by c, c*T or c*(T+1), with code c+p*k.
// Group terms by powers of T and (T+1) and evaluate the latter by
// Horner. This also handles forms singular at every coordinate point.
function reduction(e:Equation,p:number,work:Work){
  const d=e.degree;
  if(!imagePrimes.includes(p)||!Number.isSafeInteger(d)||d<2||d>256||!e.terms.length||e.terms.length>65536)return;
  spend(work,e.terms.length);
  const field=residueField(p,work),terms:{powers:readonly number[];c:number}[]=[];
  const n=e.terms[0].powers.length,active=Array<boolean>(4).fill(false);
  if(n!==3&&n!==4)return;
  for(const {powers,coefficient:s} of e.terms){
    if(powers.length!==n||s.length>2500||!rational.test(s))return;
    let degree=0;
    for(let i=0;i<n;i++){
      const k=powers[i];
      if(!Number.isSafeInteger(k)||k<0)return;
      degree+=k;
    }
    if(degree!==d)return;
    const c=field.residue(coefficient(s));
    if(c===undefined)return;
    if(c){
      terms.push({powers,c});
      powers.forEach((k,i)=>{if(k)active[i]=true;});
    }
  }
  const axes=[0,1,2,3].filter(i=>active[i]);
  if(axes.length<3)return;
  function probe(line:number[]){
    if(!Array.isArray(line)||line.length!==4||!Array.from(line).every(x=>Number.isInteger(x)&&x>=0&&x<3*p))return;
    spend(work,terms.length*n+2*d*d);
    const powers=line.map(x=>{
      const a=[1];
      for(let i=1;i<=d;i++)a.push(a[i-1]*x%p);
      return a;
    });
    const rows=Array.from({length:d+1},(_,i)=>Array<number>(d-i+1).fill(0));
    for(const term of terms){
      let u=0,v=0,c=term.c;
      for(let i=0;i<n;i++){
        const k=term.powers[i];
        if(line[i]>=2*p)v+=k;else if(line[i]>=p)u+=k;
        c*=powers[i][k];
      }
      // At most five factors, each below 503, stay below 2^45.
      rows[v][u]=(rows[v][u]+c)%p;
    }
    const f=Array<number>(d+1).fill(0);
    for(let i=d;i>=0;i--)for(let j=d-i;j>=0;j--)
      f[j]=(rows[i][j]+f[j]+(j?f[j-1]:0))%p;
    if(f[d])return spectrum(field,f,work);
  }
  return {axes,probe};
}

// For each full-degree section every proper factor over F_p contributes
// a subset of the section factors with its own degree. Intersect the
// subset sums for one prime only. Once F is irreducible over F_p, its
// absolute components form one Frobenius orbit of size h. A simple point
// on a section belongs to exactly one component, so its field degree is
// divisible by h. Orbit lengths of gcd 1 imply absolute irreducibility.
// Homogeneity and good reduction then give the characteristic-zero claim.
function obstruction(degree:number){
  let possible=(1n<<BigInt(1+(degree>>1)))-2n,h=degree;
  return (degrees:number[])=>{
    let sums=1n;
    for(let n of degrees){
      sums|=sums<<BigInt(n);
      while(n)[h,n]=[n,h%n];
    }
    possible&=sums;
    return !possible?{absolute:h===1}:undefined;
  };
}

function tryPrimes(e:Equation,work:Work,choices:number[]):ReductionProof|undefined{
  let fallback:ReductionProof|undefined;
  try{
    for(const prime of choices){
      const trial=reduction(e,prime,work);
      if(!trial)continue;
      const lines:Probe[]=[],seen=new Set<string>(),add=obstruction(e.degree);
      let seed=37;
      for(let k=0;k<attempts;k++){
        const line=[0,0,0,0];
        trial.axes.forEach((axis,i)=>{
          seed=seed*16807%2147483647;
          line[axis]=((i+k)%3)*prime+1+seed%(prime-1);
        });
        const key=line.join();
        if(seen.has(key))continue;
        seen.add(key);
        const degrees=trial.probe(line);
        if(!degrees)continue;
        lines.push({line,degrees});
        const proved=add(degrees);
        if(proved?.absolute)return {prime,lines,absolute:true};
        if(proved)fallback??={prime,lines:lines.slice(),absolute:false};
      }
    }
  }catch{/* An exhausted probe excludes no further degree. */}
  return fallback;
}

export function certifyReduction(e:Equation,work=proofBudget()){
  return tryPrimes(e,work,primes);
}

export function certifyAlgebraicForm(e:Equation,work:Work){
  function prove(f:Equation){
    const reduce=coefficientImages(f,work);
    if(!reduce)return;
    let tried=0;
    for(const p of imagePrimes){
      const trial=reduce(p);
      if(!trial)continue;
      const proof=tryPrimes(trial.equation,work,[p]);
      if(proof?.absolute)return {...proof,image:trial.image};
      if(++tried===4)break;
    }
  }
  try{
    const normalized=monicForReduction(e,work);
    if(!normalized)return;
    const direct=prove(normalized.equation);
    if(direct)return {...normalized,multiplicity:1,proof:direct};
    for(const item of reducedPowers(normalized.equation,work)){
      const proof=prove(item.equation);
      if(proof)return {...item,scalar:normalized.scalar,proof};
    }
  }catch{/* Keep the original field factorization route on any failed proof. */}
}

export function verifyReduction(e:Equation,proof:ReductionProof){
  try{
    if(!Array.isArray(proof.lines)||!proof.lines.length||proof.lines.length>attempts)return false;
    const work=proofBudget();
    if(proof.image){
      const projected=coefficientImages(e,work)?.(proof.prime);
      if(!projected||proof.image.kind!==projected.image.kind||proof.image.minimalPrime!==projected.image.minimalPrime||
        !Array.isArray(proof.image.roots)||proof.image.roots.length!==projected.image.roots.length||
        projected.image.roots.some((x,i)=>x!==proof.image!.roots[i]))return false;
      e=projected.equation;
    }
    const trial=reduction(e,proof.prime,work);
    if(!trial)return false;
    const add=obstruction(e.degree);
    let status;
    for(const {line,degrees} of proof.lines){
      const computed=trial.probe(line);
      if(!computed||!Array.isArray(degrees)||computed.length!==degrees.length||computed.some((x,i)=>x!==degrees[i]))return false;
      status=add(computed);
    }
    return !!status&&status.absolute===proof.absolute;
  }catch{return false;}
}
