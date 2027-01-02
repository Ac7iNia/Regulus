import {mathLimits} from '@projective3d/contracts';
import {fraction,type Rational} from '@projective3d/library';
import {one,zero,type Scalar} from './scalar.ts';

type Gaussian=readonly [bigint,bigint];
const wide=1n<<255n,limit=1n<<BigInt(4*mathLimits.matrixCoefficientBits);
export const wideEntries=(a:Gaussian[][])=>a.some(r=>r.some(([x,y])=>x<=-wide||x>=wide||y<=-wide||y>=wide));
function gcd(x:bigint,y:bigint){
  while(y)[x,y]=[y,x%y];
  return x<0n?-x:x;
}

// For [A | B] = D [C | E] diag(c_1,...,c_n,1/s_1,...,1/s_k)
// the reduced coefficient of column j in pivot row p is scaled by c_j/c_p
// or 1/(s_j c_p). Clear only the rows which occur in each RHS column.
export function removeContent(a:Gaussian[][],n:number){
  const width=a[0].length,c=Array<bigint>(width).fill(1n);
  for(let j=0;j<n;j++){
    let d=0n;
    for(const row of a){
      const [x,y]=row[j];
      d=gcd(gcd(d,x),y);
      if(d===1n)break;
    }
    if(d>1n){
      c[j]=d;
      for(const row of a)row[j]=[row[j][0]/d,row[j][1]/d];
    }
  }
  const factors=a.map(row=>{
    let d=0n;
    for(let j=0;j<n&&d!==1n;j++)d=gcd(gcd(d,row[j][0]),row[j][1]);
    return d||1n;
  });
  if(factors.every(d=>d===1n))return c;
  const s=c.slice();
  for(let j=n;j<width;j++){
    for(let i=0;i<a.length;i++)if(a[i][j][0]||a[i][j][1]){
      s[j]*=factors[i]/gcd(s[j],factors[i]);
      if(s[j]>=limit)return c;
    }
    for(let i=0;i<a.length;i++){
      const m=s[j]/factors[i];
      if(a[i][j].some(v=>v*m>=limit||v*m<=-limit))return c;
    }
  }
  a.forEach((row,i)=>{
    for(let j=0;j<width;j++){
      const [x,y]=row[j];
      if(j<n)row[j]=[x/factors[i],y/factors[i]];
      else if(x||y){
        const m=s[j]/factors[i];
        row[j]=[x*m,y*m];
      }
    }
  });
  return s;
}

// 2^19-1 is prime and is 3 mod 4. Hence i^2+1 has no linear factor,
// so a nonzero pivot in this image certifies an independent column.
// Each difference of products uses fewer than 41 significant bits.
const p=524287,prime=BigInt(p);
function inverse(n:number){
  let a=p,b=(n+p)%p,r=0,s=1;
  while(b){
    const k=Math.floor(a/b);
    [a,b]=[b,a-k*b];
    [r,s]=[s,r-k*s];
  }
  return r;
}
function recover(x:number):Rational|undefined{
  let a=p,b=(x+p)%p,r=0,s=1;
  while(b>511){
    const k=Math.floor(a/b);
    [a,b]=[b,a-k*b];
    [r,s]=[s,r-k*s];
  }
  if(Math.abs(s)<=511)return fraction(BigInt(b),BigInt(s));
}
type Multiply=((a:Gaussian,b:Gaussian)=>Gaussian)&{charge:(cost:number)=>void};
type Clear=(r:Scalar[])=>{cells:Gaussian[];denominator:bigint};

// Only a lower bound follows from the image. For every nonpivot and RHS
// column independently reconstruct a short candidate and verify it over
// the original Gaussian integers. Any failed identity is inconclusive.
export function shortRelations(a:Gaussian[][],n:number,rankOnly:boolean,mul:Multiply,clear:Clear){
  const width=a[0].length,m=a.length;
  const image=a.map(row=>{
    const v=new Float64Array(width*2);
    for(let j=0;j<width;j++){
      v[2*j]=Number(row[j][0]%prime);
      v[2*j+1]=Number(row[j][1]%prime);
    }
    return v;
  });
  const pivots:number[]=[];
  for(let j=0;j<n&&pivots.length<m;j++){
    const k=pivots.length;
    let t=k;
    while(t<m&&!image[t][2*j]&&!image[t][2*j+1])t++;
    if(t===m)continue;
    [image[t],image[k]]=[image[k],image[t]];
    const row=image[k],x=row[2*j],y=row[2*j+1];
    const d=inverse((x*x+y*y)%p),u=x*d%p,v=-y*d%p;
    mul.charge(2*(width-j));
    for(let l=2*j;l<2*width;l+=2){
      const re=row[l],im=row[l+1];
      row[l]=(u*re-v*im)%p;
      row[l+1]=(u*im+v*re)%p;
    }
    for(let i=0;i<m;i++)if(i!==k){
      const target=image[i],s=target[2*j],t=target[2*j+1];
      if(!s&&!t)continue;
      mul.charge(2*(width-j));
      for(let l=2*j;l<2*width;l+=2){
        target[l]=(target[l]-s*row[l]+t*row[l+1])%p;
        target[l+1]=(target[l+1]-s*row[l+1]-t*row[l])%p;
      }
    }
    pivots.push(j);
  }
  const rank=pivots.length;
  if(rankOnly&&rank===Math.min(m,n))return {pivots};
  const result=a.map(()=>Array<Scalar>(width).fill(zero));
  pivots.forEach((j,i)=>result[i][j]=one);
  for(let j=0;j<width;j++)if(!pivots.includes(j)){
    const q:Scalar[]=[];
    for(let i=0;i<rank;i++){
      const re=recover(image[i][2*j]),im=recover(image[i][2*j+1]);
      if(!re||!im)return;
      q.push([re,im]);
      result[i][j]=[re,im];
    }
    const {cells,denominator}=clear(q);
    for(const row of a){
      const [x,y]=mul(row[j],[denominator,0n]);
      let re=0n,im=0n;
      for(let i=0;i<rank;i++){
        const [r,s]=mul(row[pivots[i]],cells[i]);
        re+=r;
        im+=s;
      }
      if(re!==x||im!==y)return;
    }
  }
  return {pivots,result};
}
