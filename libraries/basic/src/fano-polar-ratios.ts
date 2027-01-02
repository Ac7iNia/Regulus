import type {Ring} from '@projective3d/library';

type Row={p:bigint[];den:bigint};
const abs=(x:bigint)=>x<0n?-x:x;
const trim=(p:bigint[])=>{while(p.length&&!p.at(-1))p.pop();return p;};
const residue=(x:bigint,m:bigint)=>(x%m+m)%m;

// Invert D in F_p[T]/(f) only once. A nonunit denominator merely
// disqualifies this prime. No characteristic-zero rank is inferred.
function initial(f:bigint[],D:bigint[],prime:bigint){
  function unit(x:bigint){
    let a=prime,b=residue(x,prime),u=0n,v=1n;
    while(b){
      const q=a/b;
      [a,b]=[b,a-q*b];[u,v]=[v,u-q*v];
    }
    return residue(u,prime);
  }
  let a=trim(D.map(x=>residue(x,prime))),b=f.map(x=>residue(x,prime));
  let u=[1n],v:bigint[]=[];
  while(b.length>1){
    const inverse=unit(b.at(-1)!);
    while(a.length>=b.length){
      const k=a.length-b.length,x=a.at(-1)!*inverse%prime;
      for(let i=0;i<b.length;i++)a[i+k]=residue(a[i+k]-x*b[i],prime);
      while(u.length<v.length+k)u.push(0n);
      for(let i=0;i<v.length;i++)u[i+k]=residue(u[i+k]-x*v[i],prime);
      trim(a);trim(u);
    }
    [a,b]=[b,a];[u,v]=[v,u];
  }
  if(!b.length)return;
  const scale=unit(b[0]);
  return {inverse:v.map(x=>x*scale%prime),leading:unit(f.at(-1)!)};
}

// Each coefficient is small after multiplying by a common denominator.
// Try one rational reconstruction only when the current denominator
// fails. Keep ample separation from the square-root uniqueness bound.
function recover(values:bigint[],m:bigint,r:Ring):Row|undefined{
  const limit=1n<<BigInt(Math.floor((m.toString(2).length-32)/2));
  const centre=(x:bigint)=>x+x>m?x-m:x;
  let den=1n;
  for(const x of values){
    const t=residue(x*den,m);
    if(abs(centre(t))<limit)continue;
    let a=m,b=t,u=0n,v=1n;
    while(b>=limit){
      r.spend(1);
      const q=a/b;
      [a,b]=[b,a-q*b];[u,v]=[v,u-q*v];
    }
    den*=abs(v);
    if(!b||den>=limit)return;
  }
  const p=trim(values.map(x=>centre(x*den%m)));
  return p.some(x=>abs(x)>=limit)?undefined:{p,den};
}

// The inverse of the chart denominator can have far larger height
// than any coordinate it multiplies. Lift only modular residues, then
// certify each reconstructed ratio by integral divisibility. Since f
// is primitive, divisibility over Q already implies an integral quotient.
function exact(f:bigint[],D:bigint[],value:bigint[],{p,den}:Row){
  const row=Array<bigint>(Math.max(value.length,D.length+p.length-1)).fill(0n);
  for(let i=0;i<value.length;i++)row[i]=-den*value[i];
  D.forEach((x,i)=>p.forEach((y,j)=>{row[i+j]+=x*y;}));
  const limit=1n<<32768n;
  for(let k=row.length-f.length;k>=0;k--){
    const x=row[k+f.length-1],c=f.at(-1)!;
    if(x%c||abs(x)>=limit)return false;
    const q=x/c;
    for(let i=0;i<f.length;i++)row[k+i]-=q*f[i];
  }
  return row.every(x=>!x);
}

export function polarRatios(r:Ring,f:bigint[],[D,...values]:bigint[][],k:bigint){
  const n=f.length-1;
  for(const prime of [65521n,65519n,65497n]){
    if(!(f[n]%prime)||!(k%prime))continue;
    r.spend(4*n*n);
    const start=initial(f,D,prime);
    if(!start)continue;
    let {inverse,leading}=start,m=prime;
    // m < 2^16384, so each modular multiply-add stays below 2^32768.
    for(let step=0;step<10;step++){
      r.spend(5*n*n);
      m*=m;
      const mod=(x:bigint)=>residue(x,m);
      leading=mod(leading*mod(2n-leading*f[n]));
      const monic=f.map(x=>mod(x*leading));
      function reduce(row:bigint[]){
        for(let i=row.length-1;i>=n;i--){
          const c=row[i];
          if(c)for(let j=0;j<n;j++)row[i-n+j]=mod(row[i-n+j]-c*monic[j]);
        }
        return row.slice(0,n);
      }
      function mul(a:bigint[],b:bigint[]){
        const row=Array<bigint>(2*n-1).fill(0n);
        a.forEach((x,i)=>b.forEach((y,j)=>{row[i+j]=(row[i+j]+x*y)%m;}));
        return reduce(row);
      }
      // D v = 1 mod m_old implies D v(2-D v) = 1 mod m_old².
      inverse=mul(inverse,mul(inverse,reduce(D.map(mod))).map((x,i)=>mod((i?0n:2n)-x)));
      if(step<4)continue;
      const rows:Row[]=[];
      for(const [i,q] of values.entries()){
        r.spend(4*n*n);
        const row=recover(mul(inverse,reduce(q.map(mod))),m,r);
        if(!row||!exact(f,D,q,row))break;
        rows.push({...row,den:row.den*(i?k:1n)});
      }
      if(rows.length===values.length)return rows;
    }
    return;
  }
}
