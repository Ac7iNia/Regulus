import {displayRayLimits,type DisplayMap,type DisplayVector3} from '@projective3d/contracts';
import {integers,primitive} from './publicationPlanes.ts';
import {rayWidth,type RayError} from './rational-ray.ts';

type Field=NonNullable<DisplayMap['polynomial']>;
type Meter={left:number;chart?:{base:bigint[];step:bigint[];den:bigint;n:number}};
const bits=68,unit=1n<<BigInt(bits);

// Compute den^n F((base+step*t)/den) by three nested Horner sweeps.
// Prefixes shared by many monomials are multiplied only once. Keep
// this sparse: neither the ambient dense cube nor its expansion is
// allocated, even when the exponents have long gaps.
function grouped(terms:Field,coeff:readonly bigint[],base:bigint[],step:bigint[],den:bigint,n:number,work:Meter){
  if((work.left-=terms.length*4+n)<0)return;
  const weights=[1n];
  for(let i=1;i<=n;i++)weights.push(weights[i-1]*den);
  const counts=[0,1,2].map(i=>new Set(terms.map(t=>t.powers[i])).size);
  const axes=[0,1,2].sort((a,b)=>counts[a]-counts[b]);
  function visit(rows:number[],level:number):bigint[]|undefined{
    if(level===3){
      let sum=0n;
      for(const i of rows){
        const [a,b,c]=terms[i].powers;
        sum+=coeff[i]*weights[n-a-b-c];
      }
      return [sum];
    }
    const axis=axes[level],s=step[axis],b=base[axis],parts=new Map<number,number[]>();
    for(const i of rows){
      const k=terms[i].powers[axis];
      if(k&&!b&&!s)continue;
      const group=parts.get(k);
      if(group)group.push(i);else parts.set(k,[i]);
    }
    const out:bigint[]=[];
    let prev=0;
    const exponents=[...parts.keys()].sort((a,b)=>b-a);
    if(!parts.has(0))exponents.push(0);
    for(const k of exponents){
      for(let e=prev;e>k;e--){
        if((work.left-=out.length+1)<0)return;
        if(!out.length)break;
        if(s)out.push(0n);
        for(let j=out.length-1;j>0;j--)out[j]=out[j]*b+out[j-1]*s;
        out[0]*=b;
      }
      prev=k;
      const block=parts.get(k);
      if(!block)continue;
      const add=visit(block,level+1);
      if(!add||(work.left-=add.length)<0)return;
      for(let j=0;j<add.length;j++)out[j]=(out[j]??0n)+add[j];
      while(out.length&&!out.at(-1))out.pop();
    }
    return out;
  }
  return visit(terms.map((_,i)=>i),0);
}

// The restriction is formed from the original display doubles, before
// rounding the coefficients of the univariate polynomial. The parameter
// is t=shift+radius*(2u-1), 0<=u<=1. This is never a construction value.
function restriction(terms:Field,o:readonly number[],d:DisplayVector3,shift:number,radius:number,level:number,work:Meter,exact?:readonly bigint[]){
  if(!exact&&(terms.length>455||!terms.every(({c,powers:p})=>Number.isFinite(c)&&
    p.slice(0,3).every(i=>Number.isInteger(i)&&i>=0)&&p[0]+p[1]+p[2]<=12)))return;
  const n=Math.max(0,...terms.map(({powers:p})=>p[0]+p[1]+p[2]));
  if(exact&&(level||exact.length!==terms.length||n>displayRayLimits.degree||terms.length>displayRayLimits.rows))return;
  const data=primitive(integers([...o,...d,shift,radius,1]));
  const [s,r,q]=data.slice(6);
  let den=q*q;
  if(den>1n<<512n)return;
  let base=o.map((_,k)=>data[k]*q+(s-r)*data[k+3]),step=d.map((_,k)=>2n*r*data[k+3]);
  if(exact){
    const affine=primitive([...base,...step,den]);
    base=affine.slice(0,3);step=affine.slice(3,6);den=affine[6];
    const width=rayWidth(n,affine);
    if(!width)return;
    work.left=Math.floor(work.left/width.blocks);
    work.chart={base,step,den,n};
  }
  const coeff=exact??integers([...terms.map(t=>t.c),-level]);
  const p=Array<bigint>(n+1).fill(0n);
  if(!exact)p[0]=coeff[terms.length]*den**BigInt(n);
  // In axial views combine equal powers before translating the one
  // moving coordinate. There is no rounding between these operations.
  const axis=exact&&step.filter(Boolean).length===1?step.findIndex(Boolean):-1;
  if(axis>=0){
    if((work.left-=4*terms.length+5*n+n*(n+1)/2)<0)return;
    const j=(axis+1)%3,k=(axis+2)%3;
    const [a,b,w]=[base[j],base[k],den].map(x=>{
      const powers=[1n];
      for(let i=0;i<n;i++)powers.push(powers[i]*x);
      return powers;
    });
    for(const [i,{powers:u}] of terms.entries())
      p[u[axis]]+=coeff[i]*a[u[j]]*b[u[k]]*w[n-u[0]-u[1]-u[2]];
    for(let i=0;i<n;i++)for(let h=n-1;h>=i;h--)p[h]+=p[h+1]*base[axis];
    let factor=1n;
    for(let i=1;i<=n;i++)p[i]*=(factor*=step[axis]);
  }else if(exact)return grouped(terms,exact,base,step,den,n,work);
  else for(const [i,{powers:a}] of terms.entries()){
    const row=[coeff[i]*den**BigInt(n-a[0]-a[1]-a[2])];
    for(let k=0;k<3;k++){
      if(!step[k]){
        const factor=base[k]**BigInt(a[k]);
        for(let i=0;i<row.length;i++)row[i]*=factor;
        continue;
      }
      for(let j=0;j<a[k];j++){
        row.push(0n);
        for(let h=row.length-1;h>0;h--)row[h]=row[h]*base[k]+row[h-1]*step[k];
        row[0]*=base[k];
      }
    }
    for(let k=0;k<row.length;k++)p[k]+=row[k];
  }
  while(p.length&&!p.at(-1))p.pop();
  return p;
}

// Only persistent multiple contacts require a primitive remainder
// sequence. Bound its coefficient growth independently of subdivision.
function squareFree(p:bigint[],work:Meter){
  const fits=(a:bigint[])=>a.every(x=>x>-(1n<<2048n)&&x<1n<<2048n);
  const input=primitive(p);
  let a=input.slice(),b=a.slice(1).map((c,i)=>c*BigInt(i+1));
  while(b.length>1){
    if(!fits(a)||!fits(b))return;
    while(a.length>=b.length){
      if((work.left-=a.length)<0)return;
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
  if((work.left-=out.length*gcd.length)<0)return;
  for(let i=out.length-1;i>=0;i--){
    out[i]=rem.at(-1)!/gcd.at(-1)!;
    for(let j=0;j<gcd.length;j++)rem[i+j]-=out[i]*gcd[j];
    if(rem.pop())return;
  }
  if(!rem.some(Boolean))return out;
}

function isolate(p:bigint[],work:Meter){
  const n=p.length-1,f=[1n];
  if((work.left-=n*(n+1)/2+3*p.length)<0)return;
  for(let i=1;i<=n;i++)f.push(f[i-1]*BigInt(i));
  // Exact Bernstein ordinates times n!. Count signs on open intervals
  // and record a zero at a shared subdivision endpoint only once.
  const row=p.map((c,i)=>c*f[i]*f[n-i]);
  for(let i=1;i<=n;i++)for(let j=n;j>=i;j--)row[j]+=row[j-1];
  const fixed=p.map((c,i)=>c<<BigInt(bits*(n-i)));
  const sites:bigint[]=[];
  function visit(v:bigint[],lo:bigint,hi:bigint):boolean{
    if((work.left-=v.length)<0)return false;
    let previous=0n,changes=0;
    for(const c of v)if(c){
      if(previous&&(c>0n)!==(previous>0n))changes++;
      previous=c;
    }
    if(!changes)return true;
    if(changes===1){
      while(hi-lo>1n){
        if((work.left-=n)<0)return false;
        const mid=(lo+hi)>>1n;
        let y=fixed[n];
        for(let j=n-1;j>=0;j--)y=y*mid+fixed[j];
        if(!y){lo=hi=mid;break;}
        if((y>0n)===(previous>0n))hi=mid;else lo=mid;
      }
      sites.push(lo+hi-unit);
      return true;
    }
    if(hi-lo<=1n||(work.left-=n*(n+1)/2+2*v.length)<0)return false;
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

// Evaluate the original derivative at a split, or bound it on the
// original isolating interval if a common factor had to be removed.
// A unit interval in h maps to u=(site+unit+h)/(2*unit).
function stationary(p:bigint[],site:bigint,reduced:boolean){
  const k=site+unit;
  if(!reduced&&k%2n)return false; // One sign variation implies a simple root.
  const row=p.slice(1).map((c,i)=>c*BigInt(i+1)<<BigInt((bits+1)*(p.length-2-i)));
  for(let i=0;i<row.length-1;i++){
    for(let j=row.length-2;j>=i;j--)row[j]+=row[j+1]*k;
    if(!(k%2n))return !row[0];
  }
  const bound=row.slice(1).reduce((a,x)=>a+(x<0n?-x:x),0n);
  return row[0]>=-bound&&row[0]<=bound;
}

// The isolated polynomial uses a rational approximation to a selected
// real embedding. Require opposite signs for the ORIGINAL polynomial
// on each side. In units of 1/(4*unit) the isolating radius is 2 and
// neighbouring centres are at least 6 apart.
function bracket(p:bigint[],site:bigint,error:RayError,work:Meter){
  if(!work.chart)return false;
  const {base,step,den,n}=work.chart;
  if((work.left-=4*n+16)<0)return false;
  const shift=BigInt(bits+2),D=4n*unit;
  const sign=(k:bigint)=>{
    let value=0n,weight=den*D;
    for(let i=p.length-1;i>=0;i--)value=value*k+(p[i]<<BigInt(p.length-i-1)*shift);
    value<<=BigInt(n-p.length+1)*shift+BigInt(error.bits);
    for(let j=0;j<3;j++){
      const x=base[j]*D+step[j]*k,a=x<0n?-x:x;
      if(a>weight)weight=a;
    }
    const bound=error.scale*weight**BigInt(n);
    return value>bound?1:value< -bound?-1:0;
  };
  const k=2n*(site+unit);
  return sign(k-3n)*sign(k+3n)===-1;
}

export function pickRayRoots(terms:Field,o:readonly number[],d:DisplayVector3,shift:number,lo:number,hi:number,level=0,
  exact?:{coefficients:readonly bigint[];contacts:boolean[];error?:RayError}){
  const radius=2**Math.ceil(Math.log2(Math.max(-lo,hi)));
  if(!(radius>0)||![...o,...d,shift,radius,level].every(Number.isFinite))return;
  // All subdivisions and the optional square-free retry share one
  // allowance. A partially isolated set must never reach the caller.
  const work:Meter={left:displayRayLimits.work};
  const p=restriction(terms,o,d,shift,radius,level,work,exact?.coefficients);
  if(!p?.length)return;
  let sites=isolate(p,work);
  const multiple=!sites;
  if(multiple){
    if(work.left<0)return;
    const reduced=squareFree(p,work);
    if(!reduced)return;
    sites=isolate(reduced,work);
  }
  // Site units are half a subdivision tick. No two isolating intervals
  // may touch, including a multiple contact exactly on a dyadic split.
  if(!sites||sites.some((k,i)=>i>0&&k-sites[i-1]<=2n))return;
  const roots:number[]=[],contacts:boolean[]=[];
  for(const site of sites){
    const t=Number(site)/Number(unit)*radius;
    if(t>=lo&&t<=hi){
      roots.push(t);
      if(exact){
        if(exact.error&&!bracket(p,site,exact.error,work))return;
        if((work.left-=site%2n?(multiple?p.length**2:1):2*p.length)<0)return;
        contacts.push(stationary(p,site,multiple));
      }
    }
  }
  if(roots.every((t,i)=>!i||shift+t>shift+roots[i-1])){
    exact?.contacts.push(...contacts);
    return roots;
  }
}
