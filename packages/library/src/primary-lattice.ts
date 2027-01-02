import type {Ring} from './ideal.ts';
import {principalSaturation} from './ideal-relations.ts';
import type {Polynomial as P} from './polynomial.ts';

const limit=1n<<4095n;
const abs=(a:bigint)=>a<0n?-a:a;

// Integral row operations preserve the lattice. Integral column operations
// change the ambient basis. We only need a diagonal form, not divisibility
// between successive diagonal entries. Each nonunit would give torsion.
function primitive(r:Ring,a:bigint[][],rank:number){
  const m=a.length,n=a[0]?.length??0;
  if(rank<0||rank>m||rank>n)return false;
  for(let k=0;k<=rank;k++){
    let row=-1,col=-1,best=limit;
    r.spend((m-k)*(n-k));
    for(let i=k;i<m;i++)for(let j=k;j<n;j++){
      const x=abs(a[i][j]);
      if(x&&x<best){row=i;col=j;best=x;}
    }
    if(k===rank)return row<0;
    if(row<0)return false;
    [a[k],a[row]]=[a[row],a[k]];
    const swap=(j:number)=>{
      for(let i=k;i<m;i++)[a[i][k],a[i][j]]=[a[i][j],a[i][k]];
    };
    swap(col);
    // On every restart a nonzero Euclidean remainder strictly reduces
    // the pivot. Clear the column first. Then subtracting multiples of
    // that column from other columns changes only the pivot row.
    reduce:for(;;){
      r.spend(m+n);
      for(let i=k+1;i<m;i++)if(a[i][k]){
        const q=a[i][k]/a[k][k];
        r.spend(n-k);
        for(let j=k;j<n;j++){
          a[i][j]-=q*a[k][j];
          if(abs(a[i][j])>=limit)return false;
        }
        if(a[i][k]){
          [a[i],a[k]]=[a[k],a[i]];
          continue reduce;
        }
      }
      // With a unit pivot the remaining pivot-row entries clear by
      // column subtraction without modifying the trailing submatrix.
      if(abs(a[k][k])===1n)break;
      for(let j=k+1;j<n;j++){
        a[k][j]%=a[k][k];
        if(a[k][j]){swap(j);continue reduce;}
      }
      return false;
    }
  }
  return false;
}

// For X^u=c write chi(u)=c. Adjoin columns of prime valuations of c.
// If the graph (u,v(chi(u))) is primitive, the Laurent quotient is a
// domain even with torsion in the original lattice quotient:
//
// Extend chi to the saturated row lattice by taking complex roots in
// Smith coordinates. For a class t of order m>1 its image a satisfies
// a^m=chi(mt). A rational factor of degree k of T^m-chi(mt) would have
// signed constant b with b^m=chi(mt)^k. Hence (kt,v(b)) is integral and
// in the rational span of the graph. Primitivity forces kt into the
// original row lattice, so m divides k. Thus a has degree m and trace
// zero. Images of distinct torsion classes are Q-linearly independent:
// divide a relation by each image in turn and take the field trace.
// Free directions are independent Laurent variables. The argument works
// for either sign, and any subset of verified primes suffices for proof.
function characterPrime(r:Ring,matrix:bigint[][],rank:number,basis:P[]){
  if(primitive(r,matrix.map(row=>row.slice()),rank))return true;
  const rows=basis.filter(p=>p.size===2);
  if(rows.every(p=>Array.from(p.values()).every(t=>abs(t.value[0])===t.value[1])))return false;
  try{return r.optional(300000,()=>{
    for(const p of [2n,3n,5n,7n,11n,13n,17n,19n,23n,29n,31n]){
      const order=(x:bigint)=>{
        let n=0n;
        while(x&&x%p===0n){r.spend(1);x/=p;n++;}
        return n;
      };
      r.spend(4*rows.length);
      const column=rows.map(row=>{
        const [a,b]=row.values();
        return order(b.value[0])-order(b.value[1])-order(a.value[0])+order(a.value[1]);
      });
      if(column.some(Boolean))column.forEach((x,i)=>matrix[i].push(x));
    }
    return matrix[0].length>r.names.length&&primitive(r,matrix,rank);
  });}catch(error){
    if(!(error instanceof Error)||error.constructor!==Error)throw error;
    return false;
  }
}

// In a binomial M=c*N, regularity of all the factors of M implies
// regularity of every factor of N. The empty product is a unit.
function propagate(r:Ring,regular:boolean[],pairs:number[][][]){
  let changed=true;
  while(changed){
    changed=false;
    for(const [a,b] of pairs){
      r.spend(1+a.length+b.length);
      const left=a.every(i=>regular[i]),right=b.every(i=>regular[i]);
      if(left===right)continue;
      for(const i of left?b:a)regular[i]=true;
      changed=true;
    }
  }
}

// Input is a proper reduced Groebner basis. Variable generators are
// eliminated first. For all surviving axes require I:x_i^infinity=I,
// including for non-complete intersections with embedded components.
export function latticePrime(r:Ring,basis:P[],height:number):boolean{
  if(!basis.length||basis.some(p=>!p.size||p.size>2))return false;
  const killed=new Set<number>(),regular=r.names.map(()=>true);
  const matrix:bigint[][]=[],pairs:number[][][]=[];
  for(const p of basis){
    const [a,b]=p.values();
    if(!b){
      if(a.powers.reduce((s,k)=>s+k,0)!==1)return false;
      killed.add(a.powers.indexOf(1));
      continue;
    }
    if(a.powers.some((k,i)=>k&&b.powers[i]))return false;
    r.spend(1+r.names.length);
    const head=r.leading(p).powers;
    for(let i=0;i<head.length;i++)if(head[i])regular[i]=false;
    pairs.push([a,b].map(t=>t.powers.flatMap((k,i)=>k?[i]:[])));
    matrix.push(a.powers.map((k,i)=>BigInt(k)-BigInt(b.powers[i])));
  }
  if(killed.size&&pairs.some(pair=>pair.some(side=>side.some(i=>killed.has(i)))))return false;
  if(!characterPrime(r,matrix,height-killed.size,basis))return false;

  // An axis absent from all leading terms takes standard monomials to
  // distinct standard monomials. Test only guards not implied by these
  // initial injections or by guards already selected.
  propagate(r,regular,pairs);
  const guard=r.names.map(()=>0);
  for(let i=0;i<regular.length;i++)if(!regular[i]){
    guard[i]=1;
    regular[i]=true;
    propagate(r,regular,pairs);
  }
  if(guard.some(Boolean)){
    try{
      const injective=r.optional(200000,()=>{
        const contracted=principalSaturation(r,basis,r.term(guard));
        return contracted.every(p=>!r.divide(p,basis).r.size);
      });
      if(!injective)return false;
    }catch(error){
      if(!(error instanceof Error)||error.constructor!==Error)throw error;
      return false;
    }
  }
  // The proper quotient now injects into its nonzero Laurent localization.
  // Therefore every integral dependency of exponent rows gives scalar 1.
  // Thus the coefficient character is well defined. By the graph test
  // the localization is a domain, as is the original subring.
  return true;
}
