import type {residueField} from './form-factors-residue.ts';

type Work={left:number};
type Field=ReturnType<typeof residueField>;

// For a square-free polynomial only finitely many primes divide the
// leading coefficient or discriminant. Search under the caller's meter
// rather than assuming a fixed list must contain a good image. The
// residue arithmetic requires p < 2^26, far beyond the number of
// candidates that fit even at one charge per odd integer.
export function* oddPrimes(work:Work){
  outer:for(let p=3;p<2**26;p+=2){
    work.left--;
    for(let j=3;j*j<=p;j+=2){
      work.left--;
      if(p%j===0)continue outer;
    }
    yield p;
  }
  throw new Error('有限域良约化素数搜索超出预算');
}

// In F_p[X]/(f) for square-free f the kernel of Frobenius minus the
// identity is one copy of F_p per irreducible factor. A basis separates
// any two factors. Cutting by all basis values must therefore produce
// exactly the nullity many factors without any random choices.
export function berlekamp(field:Field,f:number[],work:Work){
  const n=f.length-1,{p}=field;
  if(n<1||f[n]!==1||n%p===0||!field.squareFree(f))return;
  if(n===1)return [f];
  const mod=(x:number)=>(x%p+p)%p;
  const mul=(a:number[],b:number[])=>field.div(field.mul(a,b),f).r;
  let xp=[1],power=[0,1];
  for(let k=p;k;k>>=1){
    if(k&1)xp=mul(xp,power);
    if(k>1)power=mul(power,power);
  }
  work.left-=n*n;
  const matrix=Array.from({length:n},()=>Array<number>(n).fill(0));
  power=[1];
  for(let j=0;j<n;j++){
    for(let i=0;i<n;i++)matrix[i][j]=mod((power[i]??0)-Number(i===j));
    if(j+1<n)power=mul(power,xp);
  }
  const pivots:number[]=[],free:number[]=[];
  for(let j=0;j<n;j++){
    const k=pivots.length;
    work.left-=n;
    const row=matrix.findIndex((v,i)=>i>=k&&v[j]!==0);
    if(row<0){free.push(j);continue;}
    [matrix[k],matrix[row]]=[matrix[row],matrix[k]];
    const factor=field.inverse(matrix[k][j]);
    matrix[k]=matrix[k].map(x=>x*factor%p);
    for(let i=0;i<n;i++)if(i!==k&&matrix[i][j]){
      work.left-=n;
      const c=matrix[i][j];
      for(let t=0;t<n;t++)matrix[i][t]=mod(matrix[i][t]-c*matrix[k][t]);
    }
    pivots.push(j);
  }
  const parts=[f];
  for(const j of free){
    if(parts.length===free.length)break;
    const vector=Array<number>(n).fill(0);
    vector[j]=1;
    pivots.forEach((t,i)=>vector[t]=mod(-matrix[i][j]));
    while(vector.length&&!vector.at(-1))vector.pop();
    if(vector.length<2)continue;
    const constant=vector[0];
    for(let c=0;c<p&&parts.length<free.length;c++){
      work.left-=1+parts.length;
      vector[0]=mod(constant-c);
      for(let i=parts.length-1;i>=0;i--){
        const h=parts[i];
        if(h.length<=2)continue;
        const g=field.gcd(h,vector);
        if(g.length<=1||g.length===h.length)continue;
        const q=field.div(h,g);
        if(q.r.length)throw new Error('有限域分量整除未通过');
        parts[i]=q.q;
        parts.push(g);
      }
    }
  }
  if(parts.length!==free.length)throw new Error('有限域 Frobenius 核与因子数不一致');
  const check=parts.reduce(field.mul,[1]);
  if(check.length!==f.length||check.some((v,i)=>v!==f[i]))throw new Error('有限域因子乘回未通过');
  return parts;
}
