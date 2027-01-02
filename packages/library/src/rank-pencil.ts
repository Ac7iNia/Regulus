import {mathLimits} from '@projective3d/contracts';
import {fraction,gcd,type Rational as Q} from './polynomial.ts';
import {common,one,quotient,trim,type Poly} from './roots.ts';
import {regularLevels} from './rank-repeated.ts';
import {certify,relation} from './dense-orbit.ts';

const maximum=1n<<4096n;
function checked(x:bigint){
  if(x>=maximum||x<=-maximum)throw new Error('矩阵铅笔的精确系数过大');
  return x;
}
function clear(row:Poly[],width:number){
  const result=Array<bigint>(width*2).fill(0n);
  let d=1n;
  for(let j=0;j<width;j++)for(const [,q] of row[j])d=checked(d/gcd(d,q)*q);
  for(let j=0;j<width;j++)row[j].forEach(([v,q],k)=>{result[j+(1-k)*width]=checked(v*(d/q));});
  return result;
}

// Integer Gauss-Jordan with Bareiss denominators on [A | B]. Every row
// operation is constant and invertible. The first pass gives rank(A)
// (the point at infinity), then pivot on B to remove common row relations.
function reduce(rows:bigint[][],width:number){
  const size=2*width;
  let previous=1n,k=0;
  const pivots:number[]=[];
  for(let j=0;j<size&&k<rows.length;j++){
    const r=rows.findIndex((row,i)=>i>=k&&row[j]!==0n);
    if(r<0)continue;
    [rows[k],rows[r]]=[rows[r],rows[k]];
    const pivot=rows[k],d=pivot[j];
    for(let i=0;i<rows.length;i++)if(i!==k){
      const row=rows[i],c=row[j];
      if(!c&&d===previous)continue;
      for(let h=0;h<size;h++)if(row[h]||c&&pivot[h]){
        row[h]=checked((d*row[h]-c*pivot[h])/previous);
      }
    }
    previous=d;pivots.push(j);k++;
  }
  rows.length=k;
  return pivots.filter(j=>j<width).length;
}

// A regular n by n pencil has determinant of degree at most n.
// Reconstruct it from n+1 exact integer values by forward differences.
// Include repeated roots by computing ranks over the reduced quotient.
function regularDet(rows:bigint[][]){
  const n=rows.length;
  function value(x:bigint){
    const a=rows.map(row=>row.slice(n).map((b,j)=>b+x*row[j]));
    let d=1n,sign=1n;
    for(let k=0;k<n-1;k++){
      const r=a.findIndex((row,i)=>i>=k&&row[k]!==0n);
      if(r<0)return 0n;
      if(r!==k){[a[r],a[k]]=[a[k],a[r]];sign=-sign;}
      const pivot=a[k],h=pivot[k];
      for(let i=k+1;i<n;i++){
        const row=a[i],f=row[k];
        for(let j=k+1;j<n;j++)row[j]=(h*row[j]-f*pivot[j])/d;
      }
      d=h;
    }
    return sign*a[n-1][n-1];
  }
  const values=Array.from({length:n+1},(_,i)=>value(BigInt(i)));
  const coeff=Array<bigint>(n+1).fill(0n),basis=[1n];
  let factorial=1n;
  for(let k=0;k<=n;k++){
    const q=values[0]/factorial;
    for(let j=0;j<=k;j++)coeff[j]+=q*basis[j];
    if(k===n)break;
    for(let j=0;j<n-k;j++)values[j]=values[j+1]-values[j];
    for(let j=k+1;j>=0;j--)basis[j]=(basis[j-1]??0n)-BigInt(k)*(basis[j]??0n);
    factorial*=BigInt(k+1);
  }
  const det=trim(coeff.map((x):Q=>[checked(x),1n]));
  if(!det.length)return;
  return regularLevels(rows,det);
}

// After constant reduction, a full leading block is d*I. For a
// square-free annihilator K is diagonalizable over C. In that case
// each root loses exactly its characteristic multiplicity. For a
// defective matrix the old quotient-ring calculation is still needed.
function orbitLevels(work:bigint[][],n:number){
  const d=work[0][0];
  if(!d||work.some((row,i)=>row[i]!==d))return;
  const c=work.reduce((s,row)=>row.slice(n).reduce(gcd,s),d),h=d/c;
  const k=work.map(row=>row.slice(n).map(x=>-x/c));
  let bits=1;
  for(const row of k)for(const x of row)if(x)bits=Math.max(bits,x.toString(2).length);
  const max=Math.floor(mathLimits.matrixExtendedWorkLimit/(n**3*Math.ceil(bits/128)))-2;
  if(max<1||h.toString(2).length*n>4096)return;
  const p=relation(k,Math.min(max,n));
  if(!p)return;
  const poly=(q:bigint[]):Poly=>q.map((v,j)=>fraction(v,h**BigInt(j))).reverse();
  const annihilator=poly(p);
  const derivative=annihilator.slice(1).map(([a,b],i)=>fraction(a*BigInt(i+1),b));
  if(common(annihilator,derivative).length>1)return;
  const unit=work.map((_,i)=>work.map((_,j)=>BigInt(i===j)));
  const cert=certify(unit,k,unit,1n,p,false);
  if(!cert)return;
  const levels=Array<Poly>(n).fill([one]);
  let f=poly(cert.character),part=annihilator;
  for(let j=n-1;j>=0&&f.length>1;j--){
    if(part.length<=1)return;
    levels[j]=part;
    f=quotient(f,part);
    if(f.length>1)part=common(f,part);
  }
  return levels;
}

export function preparePencil(rows:Poly[][],width:number){
  const m=rows.length;
  if(Math.min(m,width)<6||m*width*Math.min(m,width)>2_100_000)return;
  let entries=0;
  for(const row of rows)for(let j=0;j<width;j++){
    if(row[j].length>2)return;
    if(row[j].length)entries++;
  }
  if(entries<4*Math.min(m,width))return;
  const input=rows.map(row=>clear(row,width)),work=input.map(row=>row.slice());
  const infinity=reduce(work,width);
  let levels=m===width&&m>=12&&infinity===m&&
    work.reduce((s,row)=>s+row.filter(Boolean).length,0)>6*m?orbitLevels(work,m):undefined;
  // The bound also bounds all intermediate minors of the sampled integer
  // matrices by Hadamard's inequality. Avoid interpolation on sparse forms.
  if(!levels&&m===width&&m<=64&&input.every(row=>row.every(x=>x>-(1n<<36n)&&x<1n<<36n))&&
    work.reduce((s,row)=>s+row.filter(Boolean).length,0)>6*m)levels=regularDet(input);
  const reduced=work.map(row=>{
    const content=row.reduce(gcd,0n);
    return Array.from({length:width},(_,j)=>trim([[row[width+j]/content,1n],[row[j]/content,1n]]));
  });
  return {reduced,infinity,levels};
}
