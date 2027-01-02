import type {Equation} from '@projective3d/contracts';
import {CoefficientField} from './equations.ts';
import {normPower} from './form-factors-field.ts';
import {residueField} from './form-factors-residue.ts';
import {add,negate,one,zero,type Poly} from './roots.ts';
import {rationalOrbits} from './selected-factor.ts';
import {atom,RadicalField,rational} from './selected-field.ts';

type Work={left:number};
export type PrimeImage={kind:'radical'|'simple';roots:number[];minimalPrime?:number};
export const imagePrimes=Array.from({length:499},(_,i)=>i+5).filter(p=>{
  for(let q=2;q*q<=p;q++)if(p%q===0)return false;
  return true;
});
function spend(work:Work,n:number){
  if((work.left-=n)<0)throw new Error('系数域良约化超过预算');
}

function readField(e:Equation,work:Work){
  if(!Number.isSafeInteger(e.degree)||e.degree<2||e.degree>256||!e.terms.length||e.terms.length>8192)return;
  const sources=new Set<string>();
  const n=e.terms[0].powers.length;
  if(n!==3&&n!==4)return;
  for(const {coefficient:s,powers} of e.terms){
    if(s.length>2500||powers.length!==n||Array.from(powers).some(k=>!Number.isSafeInteger(k)||k<0)||
      powers.reduce((a,b)=>a+b,0)!==e.degree)return;
    spend(work,s.length);
    for(const [key] of s.matchAll(atom))sources.add(key);
    if(sources.size>20)return;
  }
  if(!sources.size)return;
  // Use independent square classes even for two generators, where the
  // minimal polynomial of a primitive element need not stay irreducible
  // at any prime.
  const field=[...sources].every(s=>s.startsWith('sqrt('))?
    new RadicalField(sources):new CoefficientField(e.terms.map(t=>t.coefficient));
  if(field.dimension>64||field.dimension*e.terms.length>65536)return;
  const rows=e.terms.map(t=>field.read(t.coefficient));
  return {field,rows};
}

// A one-factor decomposition must keep the same monic and scalar
// conventions as the other factor paths. Check them in the original
// embedding, before making any finite-field substitutions.
export function monicForReduction(e:Equation,work:Work){
  const input=readField(e,work);
  if(!input)return;
  const {field,rows}=input;
  const byKey=new Set<string>();
  const terms=e.terms.map((t,i)=>({powers:t.powers,value:rows[i]})).filter(t=>!field.zero(t.value));
  if(!terms.length)return;
  terms.sort((a,b)=>{
    for(let i=0;i<a.powers.length;i++)if(a.powers[i]!==b.powers[i])return b.powers[i]-a.powers[i];
    return 0;
  });
  const lead=terms[0].value;
  const normalized:Equation['terms'][number][]=[];
  for(const {powers,value} of terms){
    const key=powers.join();
    if(byKey.has(key))return;
    byKey.add(key);
    spend(work,field.dimension**2);
    const q=field.div(value,lead);
    if(!field.zero(add(value,field.mul(lead,q).map(negate))))return;
    normalized.push({powers:[...powers],coefficient:field.encode(q)});
  }
  return {equation:{degree:e.degree,terms:normalized},scalar:field.encode(lead)};
}

// Reuse the exact leading-term reconstruction, including its full
// multiplication check. A power identity says nothing about the root's
// irreducibility. Its own specialization must prove that separately.
export function* reducedPowers(e:Equation,work:Work){
  if(e.degree<8||e.terms.length>256)return;
  const input=readField(e,work);
  if(!input)return;
  for(let m=2;m<=e.degree/4&&m<e.terms.length;m++){
    if(e.degree%m||e.terms[0].powers.some(k=>k%m))continue;
    spend(work,200000);
    const root=normPower(e,m,input.field);
    if(root)yield {equation:root,multiplicity:m};
  }
}

function residues(q:Poly,field:ReturnType<typeof residueField>){
  const row=[];
  for(const x of q){
    const c=field.residue(x);
    if(c===undefined)return;
    row.push(c);
  }
  return row;
}

// A root of an arbitrary reducible certificate modulo p might lie on
// a different characteristic-zero component. Prove the defining
// polynomial irreducible over Q first. A primitive element of a
// biquadratic field has no irreducible prime image. In that case a
// full-degree square-free image permits exact rational recombination,
// which the verifier repeats when there is no single witness prime.
function minimalModulus(f:Poly,work:Work){
  let squareFree=false;
  for(const p of imagePrimes.slice(0,14)){
    const field=residueField(p,work);
    const row=residues(f,field);
    if(!row?.at(-1))continue;
    const factors=field.factors(row);
    if(factors?.length===1&&factors[0].length===row.length)return {prime:p};
    if(factors)squareFree=true;
  }
  if(squareFree&&rationalOrbits(f,n=>spend(work,n),Math.min(work.left,200000))?.length===1)
    return {prime:undefined};
}

// Specialize an order localized at the denominators in the input.
// A nonzero homogeneous reduction retains the degree of every factor:
// after extending the place to an algebraic closure, scale each factor
// to have unit content; the product still has unit content by Gauss.
export function coefficientImages(e:Equation,work:Work){
  const input=readField(e,work);
  if(!input||e.terms.every(t=>rational.test(t.coefficient)))return;
  const {field,rows}=input;
  const squares:Poly[]=[];
  let minimalPrime:number|undefined;
  if(field instanceof RadicalField){
    for(let i=1;i<field.dimension;i*=2){
      const basis=[...Array(i).fill(zero),one];
      const q=field.mul(basis,basis);
      if(q.length!==1)return;
      squares.push(q);
    }
  }else{
    const minimal=minimalModulus(field.f,work);
    if(!minimal)return;
    minimalPrime=minimal.prime;
  }
  return (p:number)=>{
    if(!imagePrimes.includes(p))return;
    const target=residueField(p,work),basis=[1],roots:number[]=[];
    let image:PrimeImage;
    if(field instanceof RadicalField){
      for(const [q] of squares){
        const c=target.residue(q);
        if(!c)return;
        let root=1;
        while(root<p&&root*root%p!==c)root++;
        if(root===p)return;
        roots.push(root);
        basis.push(...basis.map(x=>x*root%p));
      }
      image={kind:'radical',roots};
    }else{
      const modulus=residues(field.f,target);
      if(!modulus?.at(-1))return;
      spend(work,p*modulus.length);
      let root=0;
      while(root<p&&modulus.reduceRight((v,c)=>(v*root+c)%p,0))root++;
      if(root===p)return;
      for(let k=1;k<field.dimension;k++)basis.push(basis[k-1]*root%p);
      image={kind:'simple',minimalPrime,roots:[root]};
    }
    const terms:Equation['terms'][number][]=[];
    spend(work,rows.length*field.dimension);
    for(const [i,row] of rows.entries()){
      const q=residues(row,target);
      if(!q||q.length>basis.length)return;
      const c=q.reduce((s,v,j)=>(s+v*basis[j])%p,0);
      if(c)terms.push({powers:e.terms[i].powers,coefficient:String(c)});
    }
    if(terms.length)return {equation:{degree:e.degree,terms},image};
  };
}
