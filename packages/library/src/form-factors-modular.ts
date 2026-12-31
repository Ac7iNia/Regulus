import type {Equation} from '@projective3d/contracts';
import {formEquation,formPolynomial,formQuotient,pullback} from './common-surface.ts';
import {coefficient,fraction,type Rational as Q} from './polynomial.ts';
import {encode} from './roots.ts';
import {index,primes,residueField,type Grid} from './form-factors-residue.ts';

type Work={left:number};
type Split=[Equation,Equation];
type Image={modulus:bigint;values:bigint[]};

function reconstruct(c:bigint,p:bigint){
  let a=p,b=c,x=0n,y=1n;
  while(2n*b*b>p){
    const k=a/b;
    [a,b]=[b,a-k*b];[x,y]=[y,x-k*y];
  }
  return fraction(b,y);
}

// Undo the unimodular change of basis before reconstructing small rational
// coefficients. Neither bounded reconstruction nor a modular split by
// itself certifies a factor over Q. Exact division in the input basis does.
function recover(f:Equation,g:Grid,reverse:Q[][],field:ReturnType<typeof residueField>,
  work:Work,images:Map<string,Image[]>):Split|undefined{
  const d=g[0].length-1,terms:{powers:number[];coefficient:string}[]=[];
  for(let a=0;a<=d;a++)for(let b=0;b<=d-a;b++)
    g[index(a,b)].forEach((c,i)=>{if(c)terms.push({powers:[i,a,b,d-a-b-i],coefficient:String(c)});});
  const original=pullback({degree:d,terms},reverse,work);
  const values=original.terms.map(t=>({powers:t.powers,c:field.residue(coefficient(t.coefficient))!})).filter(t=>t.c);
  const p=BigInt(field.p),data=values.map(t=>BigInt(t.c));
  function verify(coefficients:Q[]):Split|undefined{
    const candidate={degree:d,terms:values.map(({powers},i)=>({powers,coefficient:encode(coefficients[i])}))};
    const h=formEquation(formPolynomial(candidate),true);
    const q=formQuotient(f,h,work);
    if(q)return [h,q];
  }
  const direct=verify(data.map(c=>reconstruct(c,p)))??verify(data.map(c=>fraction(c>p/2n?c-p:c)));
  if(direct)return direct;

  // Different primes can use different coordinate changes. Match supports
  // only after normalizing in the original basis. A wrong correspondence
  // merely produces a candidate that fails exact division.
  const key=values.map(t=>t.powers.join()).join('|');
  const prior=images.get(key)??[],scale=BigInt(field.inverse(values[0].c));
  const normalized=data.map(c=>c*scale%p);
  const additions:Image[]=[{values:normalized,modulus:p}];
  for(const image of prior){
    const m=image.modulus;
    if(m%p===0n)continue;
    const inverse=BigInt(field.inverse(Number(m%p)));
    const combined=image.values.map((c,i)=>c+m*((normalized[i]-c%p+p)*inverse%p));
    const result=verify(combined.map(c=>reconstruct(c,m*p)));
    if(result)return result;
    additions.push({values:combined,modulus:m*p});
  }
  images.set(key,[...prior,...additions].slice(0,32));
}

// A unit leading coefficient in t ensures that every rational factor
// retains its degree on the line and after reduction modulo p (Gauss).
// All partitions of a square-free line factorization must therefore be
// considered. Only impossible lifts can rule out a rational partition.
export function modularSplit(f:Equation,work:Work):Split|null|undefined{
  if(f.degree>36)return;
  const pure=f.terms.find(t=>t.powers.includes(f.degree));
  const pivot=pure?.powers.indexOf(f.degree)??0;
  const [i,j,k]=[0,1,2,3].filter(x=>x!==pivot);
  const axes=[pivot,i,j,k];
  const choices=[[1,1,1,2,-1],[2,-1,0,1,3],[3,2,-1,-2,3]];
  // For large powers prefer the prime with fewer small divisors of p+1,
  // to avoid many short Frobenius orbits on the same section.
  const orderPrimes=f.degree>12?[primes[1],primes[0],primes[2]]:primes;
  const images=new Map<string,Image[]>();
  for(const [trial,[a,b,c,u,v]] of choices.entries()){
    const field=residueField(orderPrimes[trial],work);
    const [x,y,z]=pure?[0,0,0]:[a,b,c];
    const rational=(row:number[])=>row.map(n=>fraction(BigInt(n)));
    const rows=[[1,0,0,0],[x,1,0,u],[y,0,1,v],[z,0,0,1]];
    const inverse=[[1,0,0,0],[u*z-x,1,0,-u],[v*z-y,0,1,-v],[-z,0,0,1]];
    const order=[0,1,2,3].map(t=>axes.indexOf(t));
    const section=pullback(f,order.map(t=>rational(rows[t])),work);
    const image=field.grid(section);
    if(!image)continue;
    const base=field.factors(image[0]);
    // Budget the partition search by the number of factors, not just
    // the section degree. Never truncate a partition mask and claim
    // irreducibility from a partial search.
    if(!base||base.length>14)continue;
    const weights=base.length>=5?field.traceWeights(image,base):undefined;
    const reverse=inverse.map(row=>rational(order.map(t=>row[t])));
    let possible=false;
    // Fix one factor on the other side, to avoid complementary duplicates.
    // First try a single local factor, including the complementary one.
    const sums=[0],single:number[]=[],subsets:number[]=[];
    const full=(1<<(base.length-1))-1;
    for(let mask=1;mask<=full;mask++){
      const previous=mask&(mask-1);
      if(weights){
        const bit=31-Math.clz32(mask^previous);
        sums[mask]=(sums[previous]+weights[bit])%field.p;
        if(sums[mask])continue;
      }
      if(!previous||mask===full)single.push(mask);
      else subsets.push(mask);
    }
    for(const mask of single.concat(subsets)){
      let g=[1],h=[1];
      for(let r=0;r<base.length;r++){
        if(mask&(1<<r))g=field.mul(g,base[r]);
        else h=field.mul(h,base[r]);
      }
      if(g.length>h.length)[g,h]=[h,g];
      const pair=field.lift(image,g,h);
      if(!pair)continue;
      possible=true;
      for(const part of pair){
        const result=recover(f,part,reverse,field,work,images);
        if(result)return result;
      }
    }
    if(!possible)return null;
  }
}
