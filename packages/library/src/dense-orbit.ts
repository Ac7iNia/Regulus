const bound=1n<<4095n;
const large=(v:bigint)=>v>=bound||v<=-bound;

// An orbit proposes an annihilating polynomial. A short orbit may miss
// entire eigenspaces, so certify the resulting identity on ALL columns
// below before using even a single coefficient.
export function relation(k:bigint[][],limit:number){
  const n=k.length,basis:{row:bigint[];pivot:number}[]=[];
  let v=k.map((_,i)=>BigInt(i+1));
  for(let d=0;d<=limit;d++){
    const r=[...v,...Array<bigint>(d).fill(0n),1n];
    let previous=1n;
    for(const {row,pivot} of basis){
      const h=row[pivot],c=r[pivot];
      for(let j=0;j<r.length;j++){
        const x=h*r[j]-c*(row[j]??0n),q=x/previous;
        if(q*previous!==x||large(q))return;
        r[j]=q;
      }
      previous=h;
    }
    const pivot=r.findIndex(x=>x!==0n);
    if(pivot>=n){
      // A monic divisor of the characteristic polynomial of an
      // integer matrix has integer coefficients.
      const q=r[n+d],p=r.slice(n).reverse();
      if(!q||p.some(x=>x%q))return;
      return p.map(x=>x/q);
    }
    basis.push({row:r,pivot});
    v=k.map(row=>row.reduce((sum,c,j)=>sum+c*v[j],0n));
    if(v.some(large))return;
  }
}

// Horner's scheme for the monic relation p(K)=0. Store R_i adj(M),
// R_i=K R_(i-1)+p_i I. Their traces against M recover tr(K^i) by a
// triangular recurrence. Newton identities then give the characteristic
// polynomial WITH multiplicities, even for nondiagonalizable K.
export function certify(m:bigint[][],k:bigint[][],adj:bigint[][],det:bigint,p:bigint[],inverse:boolean){
  const n=m.length,d=p.length-1,trace=[BigInt(n)],columns:bigint[][][]=[];
  let a=adj;
  for(let i=1;i<=d;i++){
    if(inverse)columns.push(a);
    const b=adj.map(row=>row.map(x=>p[i]*x));
    for(let j=0;j<n;j++)for(let l=0;l<n;l++){
      const v=k[j][l];
      if(!v)continue;
      const row=b[j],source=a[l];
      for(let c=0;c<n;c++)row[c]+=v*source[c];
    }
    if(b.some(row=>row.some(large)))return;
    if(i===d&&b.some(row=>row.some(Boolean)))return;
    let t=0n;
    for(let j=0;j<n;j++)for(let l=0;l<n;l++)t+=b[j][l]*m[l][j];
    if(t%det)return;
    t/=det;
    for(let j=1;j<=i;j++)t-=p[j]*trace[i-j];
    if(large(t))return;
    trace.push(t);
    a=b;
  }
  const character=[1n];
  for(let i=1;i<=n;i++){
    if(i>d){
      let t=0n;
      for(let j=1;j<=d;j++)t-=p[j]*trace[i-j];
      if(large(t))return;
      trace.push(t);
    }
    let c=0n;
    for(let j=1;j<=i;j++)c-=character[i-j]*trace[j];
    if(c%BigInt(i)||large(c))return;
    character.push(c/BigInt(i));
  }
  return {columns,character};
}
