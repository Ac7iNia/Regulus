import type {Polynomial,Ring} from '@projective3d/library';

type Term={powers:number[];value:number};

// In degree n(m-1)+1 the homogeneous multiples of a regular sequence
// of n forms of degree m span the whole space. Only the sufficient
// implication is needed: full row span puts every pure power in the
// ideal, including after extension to the algebraic closure.
function fullSpan(r:Ring,rows:Term[][],prime:number,m:number){
  const n=rows.length,cut=n*(m-1)+1;
  let count=1;
  for(let i=1;i<n;i++)count=count*(cut+i)/i;
  if(!Number.isSafeInteger(count)||count*count>550000)return;
  const key=(powers:number[])=>powers.slice(1).reduce((s,k)=>s*(cut+1)+k,0);
  const entries=rows.map(row=>row.map(({powers,value})=>[key(powers),value]));
  const pivots=new Map<number,Map<number,number>>();
  function insert(shift:number,terms:number[][]){
    r.spend(terms.length+1);
    const row=new Map(terms.map(([k,v])=>[k+shift,v]));
    while(row.size){
      r.spend(row.size);
      const i=Math.min(...row.keys()),a=row.get(i)!,pivot=pivots.get(i);
      if(!pivot){
        let inv=1;
        while((inv*a)%prime!==1)inv++;
        r.spend(inv+row.size);
        for(const [k,v] of row)row.set(k,(v*inv)%prime);
        pivots.set(i,row);
        return;
      }
      r.spend(pivot.size);
      for(const [k,v] of pivot){
        const w=((row.get(k)??0)+(prime-a)*v)%prime;
        if(w)row.set(k,w);
        else row.delete(k);
      }
    }
  }
  function visit(i:number,left:number,shift:number){
    if(i===n){
      for(const terms of entries)insert(shift,terms);
      return;
    }
    for(let k=0;k<=left&&pivots.size<count;k++)visit(i+1,left-k,shift*(cut+1)+k);
  }
  visit(1,cut-m,0);
  if(pivots.size===count)return count;
}

// In small characteristic the surviving gradient terms often lie on
// a much coarser lattice (e.g. sums of powers by Frobenius). Verify
// each exponent separately. The coordinate power map is surjective
// over the algebraic closure and has no projective base point.
export function compressedReduction(r:Ring,f:Polynomial,d:number){
  const n=r.names.length;
  if(n<3||n>4||!Number.isSafeInteger(d)||d<=1)return;
  for(const prime of [61,59,53,47,43,41,37,31,29,23,19,17,13,11,7,5,3,2]){
    if((d-1)%prime)continue;
    const rows:Term[][]=Array.from({length:n},()=>[]);
    let compression=d-1,good=true;
    for(const {powers,value:[a,b]} of f.values()){
      r.spend(n+1);
      if(powers.length!==n||powers.some(k=>k<0||!Number.isSafeInteger(k))||
        powers.reduce((s,k)=>s+k,0)!==d)return;
      const denominator=Number(b%BigInt(prime));
      if(denominator<=0){good=false;break;}
      const numerator=Number(a%BigInt(prime));
      if(!numerator)continue;
      let inv=1;
      while((inv*denominator)%prime!==1)inv++;
      r.spend(inv);
      const c=((numerator+prime)*inv)%prime;
      for(let i=0;i<n;i++){
        const value=(c*(powers[i]%prime))%prime;
        if(!value)continue;
        const p=powers.slice();
        p[i]--;
        for(let k of p)while(k)[compression,k]=[k,compression%k];
        if(compression===1)break;
        rows[i].push({powers:p,value});
      }
      if(compression===1)break;
    }
    if(!good||compression===1||rows.some(row=>!row.length))continue;
    for(const row of rows)for(const t of row)t.powers=t.powers.map(k=>k/compression);
    const rank=fullSpan(r,rows,prime,(d-1)/compression);
    if(rank)return {prime,compression,rank};
  }
}
