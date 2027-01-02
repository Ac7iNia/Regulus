import {mathLimits} from '@projective3d/contracts';
import {fraction,gcd,type Polynomial as P} from './polynomial.ts';
import type {PolynomialMatrix} from './polynomial-matrix.ts';
import {binaryBasis} from './rank-binary.ts';
import {relation,certify} from './dense-orbit.ts';

const bound=1n<<4095n;
const large=(v:bigint)=>v>=bound||v<=-bound;
const identity=(n:number)=>Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>BigInt(i===j)));
type Sample=(rows:bigint[][],n:number,inverse:boolean)=>{det:bigint;adj:bigint[]}|undefined;

// Write M^-1 (-N) = K/h with K integral. The columns on the right are
// solved together, retaining det(M) and adj(M), including row swaps.
function normalize(m:bigint[][],a:bigint[][],sample:Sample){
  const n=m.length,unit=identity(n);
  let det:bigint,adj:bigint[][],k:bigint[][];
  if(m.every((row,i)=>row[i]&&row.every((x,j)=>i===j||!x))){
    det=m.reduce((s,row,i)=>s*row[i],1n);
    adj=unit.map((row,i)=>row.map(x=>x*(det/m[i][i])));
    k=a.map((row,i)=>row.map(x=>-x*adj[i][i]));
  }else{
    const out=sample(m.map((row,i)=>[...row,...a[i],...unit[i]]),n,true);
    if(!out)return;
    det=out.det;
    adj=m.map((_,i)=>out.adj.slice((2*i+1)*n,(2*i+2)*n));
    k=m.map((_,i)=>out.adj.slice(2*i*n,(2*i+1)*n).map(x=>-x));
  }
  const c=k.reduce((d,row)=>d===1n?d:row.reduce(gcd,d),det);
  if(c!==1n)for(const row of k)for(let i=0;i<n;i++)row[i]/=c;
  return {det,k,h:det/c,adj};
}

// For A=D^-1(M U+N V), reconstruct det(A) and A^-1 B as binary forms.
// Never divide by V: V=0 is an ordinary specialization. The full matrix
// identity, not a set of numerical samples, certifies every coefficient.
export function densePencil(matrix:PolynomialMatrix,sample:Sample){
  const {rows,n,rhs,ring}=matrix;
  if(!ring||n<12||n>160)return;
  const entries:P[]=[];
  for(const [i,row] of rows.entries())for(const [j,[x,y]] of row){
    if(y.size||j>=n&&j!==n+i)return;
    if(j<n)entries.push(x);
  }
  if(entries.length<4*n)return;
  const basis=binaryBasis(entries,ring);
  if(!basis?.v.size)return;
  const {first,second}=basis;
  const scales:bigint[]=[];
  let bits=0,product=1n;
  for(const row of rows){
    let d=1n;
    for(const [j,[p]] of row)if(j<n){
      for(const key of [first,second]){
        const q=p.get(key)?.value[1]??1n;
        d=d/gcd(d,q)*q;
        if(large(d))return;
      }
    }
    scales.push(d);
    product*=d;
    if(large(product))return;
  }
  function plane(key:string){
    let count=0;
    const value=rows.map((row,i)=>Array.from({length:n},(_,j)=>{
      const q=row.get(j)?.[0].get(key)?.value;
      if(!q)return 0n;
      count++;
      return q[0]*(scales[i]/q[1]);
    }));
    return {count,value};
  }
  const x=plane(first),y=plane(second);
  for(let i=0;i<n;i++){
    let max=1;
    for(const row of [x.value[i],y.value[i]])for(const z of row)if(z)max=Math.max(max,z.toString(2).length);
    bits+=max;
  }
  // Hadamard bound for every minor used in the constant elimination.
  if(bits+n*Math.ceil(Math.log2(n)/2)>4095)return;
  let budget=mathLimits.matrixExtendedWorkLimit;
  const pairs=[[x,y,basis.u,basis.v],[y,x,basis.v,basis.u]] as const;
  for(const [{value:m},{value:a},u,v] of x.count<=y.count?pairs:[pairs[1],pairs[0]]){
    if((budget-=3*n**3)<0)return;
    const normalized=normalize(m,a,sample);
    if(!normalized)continue;
    const {det,k,h,adj}=normalized;
    let max=1;
    for(const row of k)for(const z of row)if(z)max=Math.max(max,z.toString(2).length);
    const limit=Math.min(n,Math.floor(budget/(n**3*Math.ceil(max/128))));
    if(limit<1||large(h**BigInt(n)))return;
    const p=relation(k,limit);
    if(!p||rhs&&(p.length-1)*n*n*32>mathLimits.matrixExtendedBytes)return;
    const cert=certify(m,k,adj,det,p,!!rhs);
    if(!cert)return;
    const hp=[1n];
    for(let i=1;i<=n;i++)hp.push(hp[i-1]*h);
    const characteristic=cert.character.map((c,i)=>fraction(det*c,product*hp[i]));
    const denominator=p.map((c,i)=>fraction(c,hp[i]));
    function numerator(i:number,j:number){
      return cert!.columns.map((b,l)=>fraction(b[i][j]*scales[j],det*hp[l]));
    }
    return {u,v,characteristic,denominator,numerator};
  }
}
