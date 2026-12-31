import type {DisplayMap,DisplayVector3} from '@projective3d/contracts';
import {integers,primitive} from './publicationPlanes.ts';

type Field=NonNullable<DisplayMap['polynomial']>;
const bits=68,unit=1n<<BigInt(bits);

// The restriction is formed from the original display doubles, before
// rounding the coefficients of the univariate polynomial. The parameter
// is t=shift+radius*(2u-1), 0<=u<=1. This is never a construction value.
function restriction(terms:Field,o:readonly number[],d:DisplayVector3,shift:number,radius:number,level:number){
  if(terms.length>455||!terms.every(({c,powers:p})=>Number.isFinite(c)&&
    p.slice(0,3).every(i=>Number.isInteger(i)&&i>=0)&&p[0]+p[1]+p[2]<=12))return;
  const n=Math.max(0,...terms.map(({powers:p})=>p[0]+p[1]+p[2]));
  const data=primitive(integers([...o,...d,shift,radius,1]));
  const [s,r,q]=data.slice(6),den=q*q;
  if(den>1n<<512n)return;
  const base=o.map((_,k)=>data[k]*q+(s-r)*data[k+3]),step=d.map((_,k)=>2n*r*data[k+3]);
  const coeff=integers([...terms.map(t=>t.c),-level]);
  const p=Array<bigint>(n+1).fill(0n);
  p[0]=coeff[terms.length]*den**BigInt(n);
  for(const [i,{powers:a}] of terms.entries()){
    const row=[coeff[i]*den**BigInt(n-a[0]-a[1]-a[2])];
    for(let k=0;k<3;k++)for(let j=0;j<a[k];j++){
      row.push(0n);
      for(let h=row.length-1;h>0;h--)row[h]=row[h]*base[k]+row[h-1]*step[k];
      row[0]*=base[k];
    }
    for(let k=0;k<row.length;k++)p[k]+=row[k];
  }
  while(p.length&&!p.at(-1))p.pop();
  return p;
}

// Only persistent multiple contacts require a primitive remainder
// sequence. Bound its coefficient growth independently of subdivision.
function squareFree(p:bigint[]){
  const fits=(a:bigint[])=>a.every(x=>x>-(1n<<2048n)&&x<1n<<2048n);
  const input=primitive(p);
  let a=input.slice(),b=a.slice(1).map((c,i)=>c*BigInt(i+1));
  while(b.length>1){
    if(!fits(a)||!fits(b))return;
    while(a.length>=b.length){
      const h=a.length-b.length,c=a.at(-1)!,d=b.at(-1)!;
      for(let j=0;j<a.length;j++)a[j]=a[j]*d-(j<h?0n:c*b[j-h]);
      while(a.length&&!a.at(-1))a.pop();
      a=primitive(a);
      if(!fits(a))return;
    }
    if(!a.length)break;
    [a,b]=[b,a];
  }
  if(b.length<=1)return;
  const gcd=primitive(b),rem=input.slice(),out=Array<bigint>(p.length-gcd.length+1);
  for(let i=out.length-1;i>=0;i--){
    out[i]=rem.at(-1)!/gcd.at(-1)!;
    for(let j=0;j<gcd.length;j++)rem[i+j]-=out[i]*gcd[j];
    if(rem.pop())return;
  }
  if(!rem.some(Boolean))return out;
}

function isolate(p:bigint[]){
  const n=p.length-1,f=[1n];
  for(let i=1;i<=n;i++)f.push(f[i-1]*BigInt(i));
  // Exact Bernstein ordinates times n!. Count signs on open intervals
  // and record a zero at a shared subdivision endpoint only once.
  const row=p.map((c,i)=>c*f[i]*f[n-i]);
  for(let i=1;i<=n;i++)for(let j=n;j>=i;j--)row[j]+=row[j-1];
  const fixed=p.map((c,i)=>c<<BigInt(bits*(n-i)));
  const sites:bigint[]=[];
  function visit(v:bigint[],lo:bigint,hi:bigint):boolean{
    let previous=0n,changes=0;
    for(const c of v)if(c){
      if(previous&&(c>0n)!==(previous>0n))changes++;
      previous=c;
    }
    if(!changes)return true;
    if(changes===1){
      while(hi-lo>1n){
        const mid=(lo+hi)>>1n;
        let y=fixed[n];
        for(let j=n-1;j>=0;j--)y=y*mid+fixed[j];
        if(!y){lo=hi=mid;break;}
        if((y>0n)===(previous>0n))hi=mid;else lo=mid;
      }
      sites.push(lo+hi-unit);
      return true;
    }
    if(hi-lo<=1n)return false;
    const left=[],right=[],mid=(lo+hi)>>1n;
    for(let i=0;i<=n;i++){
      const k=n-i;
      left[i]=v[0]<<BigInt(k);right[k]=v[k]<<BigInt(k);
      for(let j=0;j<k;j++)v[j]+=v[j+1];
    }
    if(!visit(left,lo,mid))return false;
    if(!right[0])sites.push(2n*mid-unit);
    return visit(right,mid,hi);
  }
  if(!row[0])sites.push(-unit);
  const end=!row[n];
  if(!visit(row,0n,unit))return;
  if(end)sites.push(unit);
  return sites;
}

export function pickRayRoots(terms:Field,o:readonly number[],d:DisplayVector3,shift:number,lo:number,hi:number,level=0){
  const radius=2**Math.ceil(Math.log2(Math.max(-lo,hi)));
  if(!(radius>0)||![...o,...d,shift,radius,level].every(Number.isFinite))return;
  const p=restriction(terms,o,d,shift,radius,level);
  if(!p?.length)return;
  let sites=isolate(p);
  if(!sites){
    const reduced=squareFree(p);
    if(!reduced)return;
    sites=isolate(reduced);
  }
  // Site units are half a subdivision tick. No two isolating intervals
  // may touch, including a multiple contact exactly on a dyadic split.
  if(!sites||sites.some((k,i)=>i>0&&k-sites[i-1]<=2n))return;
  const roots=sites.map(k=>Number(k)/Number(unit)*radius).filter(t=>t>=lo&&t<=hi);
  if(roots.every((t,i)=>!i||shift+t>shift+roots[i-1]))return roots;
}
