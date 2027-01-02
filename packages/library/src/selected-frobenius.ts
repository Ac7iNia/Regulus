import {residueField} from './form-factors-residue.ts';

type Field=ReturnType<typeof residueField>;
type Pair={i:number;j:number;period:number;phase:number};
type Choice={field:Field;left:number[][];right:number[][];plans:Pair[][]};
const zeros=(n:number)=>Array<number>(n).fill(0);
function gcd(a:number,b:number){while(b)[a,b]=[b,a%b];return a;}

// Frobenius permutes each common block. An orbit of a roots above a
// cycle of c blocks contributes a/c roots to each block. In a product
// of two such orbits, a shift modulo c specifies the matching fibres.
function assignments(x:number[],y:number[],r:number,s:number){
  const plans:Pair[][]=[],chosen:Pair[]=[];
  const rows=x.map(()=>s),cols=y.map(()=>r);
  if(s===1){
    // A single image sends an entire X orbit onto one Y orbit. Assign
    // compatible factors first, then expand phases only for valid plans.
    let remaining=20000;
    function assign(i:number):boolean{
      if(--remaining<0)return false;
      if(i===x.length){
        const count=chosen.reduce((k,t)=>k*t.period,1);
        if(plans.length+count>16384)return false;
        for(let k=0;k<count;k++){
          let digit=k;
          plans.push(chosen.map(t=>{
            const phase=digit%t.period;
            digit=Math.floor(digit/t.period);
            return {...t,phase};
          }));
        }
        return true;
      }
      for(let j=0;j<y.length;j++){
        const ratio=x[i]/y[j];
        if(!Number.isInteger(ratio)||ratio>cols[j])continue;
        cols[j]-=ratio;
        chosen.push({i,j,period:y[j],phase:0});
        if(!assign(i+1))return false;
        chosen.pop();cols[j]+=ratio;
      }
      return true;
    }
    if(assign(0))return plans;
    return;
  }
  let steps=20000;
  function visit(k:number):boolean{
    if(--steps<0||plans.length>1024)return false;
    if(k===x.length*y.length){
      if(cols.every(c=>!c))plans.push(chosen.slice());
      return true;
    }
    const i=Math.floor(k/y.length),j=k%y.length;
    const next=()=>j+1===y.length&&rows[i]!==0||i+1===x.length&&cols[j]!==0||visit(k+1);
    if(!next())return false;
    const d=gcd(x[i],y[j]);
    for(let c=d;c>0;c--){
      if(d%c||x[i]>c*cols[j]||y[j]>c*rows[i])continue;
      if(chosen.some(pair=>(i===pair.i||j===pair.j)&&pair.period!==c))continue;
      cols[j]-=x[i]/c;rows[i]-=y[j]/c;
      for(let phase=0;phase<c;phase++){
        chosen.push({i,j,period:c,phase});
        if(!next())return false;
        chosen.pop();
      }
      cols[j]+=x[i]/c;rows[i]+=y[j]/c;
    }
    return true;
  }
  if(visit(0))return plans;
}

export function* primes(d:number){
  let k=Math.floor(1_000_000/d),left=20;
  outer:for(let i=0;i<1024&&left;i++){
    const p=(k-i)*d+1;
    if(p%2===0)continue;
    for(let j=3;j*j<=p;j+=2)if(!(p%j))continue outer;
    yield p;left--;
  }
}
function choose(f:bigint[],g:bigint[],d:number){
  const n=f.length-1,m=g.length-1,work={left:40_000_000};
  let best:Choice|undefined;
  for(const p of primes(d)){
    const field=residueField(p,work);
    const parts=(h:bigint[])=>field.factors(h.map(x=>(Number(x%BigInt(p))+p)%p))?.sort((a,b)=>b.length-a.length);
    const left=parts(f),right=parts(g);
    if(!left||!right||left.length*right.length>48)continue;
    const plans=assignments(left.map(a=>a.length-1),right.map(b=>b.length-1),n/d,m/d);
    if(!plans)continue;
    if(!plans.length)return;
    if(!best||plans.length<best.plans.length)best={field,left,right,plans};
    if(plans.length<=d||d===m&&plans.length<=3*d)break;
  }
  return best;
}

export function traces(a:number[],p:number){
  const n=a.length-1,t=[n];
  for(let k=1;k<=n;k++){
    let c=0;
    for(let i=1;i<=k;i++)c+=a[n-i]*(i===k?k:t[k-i]);
    t.push((p-c%p)%p);
  }
  return t;
}
function frobenius(f:number[],field:Field){
  const {p,mul,div}=field,n=f.length-1;
  let step=[1],t=[0,1];
  for(let k=p;k;k>>=1){
    if(k&1)step=div(mul(step,t),f).r;
    if(k>1)t=div(mul(t,t),f).r;
  }
  const rows=[[1]];
  for(let i=1;i<n;i++)rows.push(div(mul(rows[i-1],step),f).r);
  return rows;
}
function apply(rows:number[][],v:number[],p:number){
  const w=zeros(rows.length);
  for(let i=0;i<v.length;i++)if(v[i])
    for(let j=0;j<rows[i].length;j++)w[j]+=v[i]*rows[i][j];
  return w.map(x=>x%p);
}

// Tensor multiplication over the small field. At most 2048 products
// and 128 reduction terms below 10^12 each fit exactly below 2^51.
function multiply(a:number[],b:number[],f:number[],g:number[],p:number){
  const n=f.length-1,m=g.length-1,w=2*m-1,r=zeros((2*n-1)*w);
  const offset=a.map((_,i)=>Math.floor(i/m)*w+i%m);
  for(let i=0;i<a.length;i++)if(a[i])
    for(let j=0;j<b.length;j++)r[offset[i]+offset[j]]+=a[i]*b[j];
  for(let i=2*n-2;i>=n;i--)for(let j=0;j<w;j++){
    const t=r[i*w+j]%p;
    for(let k=0;k<n;k++)r[(i-n+k)*w+j]-=t*f[k];
  }
  for(let i=0;i<n;i++)for(let j=w-1;j>=m;j--){
    const t=r[i*w+j]%p;
    for(let k=0;k<m;k++)r[i*w+j-m+k]-=t*g[k];
  }
  return a.map((_,i)=>(r[offset[i]]%p+p)%p);
}

// A tensor of two finite fields is a product of gcd(n,m) fields of
// degree lcm(n,m). A trace to F_p with a simple value separates one
// component. Moving Frobenius on X alone visits every other component.
export function orbits(f:number[],g:number[],field:Field,splitTrace=false){
  const {p,inverse}=field,n=f.length-1,m=g.length-1,d=gcd(n,m),size=n*m;
  const one=zeros(size);one[0]=1;
  if(d===1)return [one];
  const fx=frobenius(f,field),fy=frobenius(g,field),tx=traces(f,p),ty=traces(g,p);
  const trace=one.map((_,i)=>tx[Math.floor(i/m)]*ty[i%m]%p);
  let seed=19;
  const random=()=>((seed=seed*16807%2147483647)%p);
  for(let trial=0;trial<4;trial++){
    let x=zeros(n).map(random),y=zeros(m).map(random);
    const t=zeros(size);
    for(let j=0;j<size/d;j++){
      for(let i=0;i<size;i++)t[i]=(t[i]+x[Math.floor(i/m)]*y[i%m])%p;
      x=apply(fx,x,p);y=apply(fy,y,p);
    }
    const powers=[one],s=[d],h=[1];
    for(let k=1;k<=d;k++){
      const w=k===1?t:multiply(powers[k-1],t,f,g,p);
      powers.push(w);
      s.push(w.reduce((a,v,i)=>a+v*trace[i],0)%p*inverse(size/d%p)%p);
      let c=0;
      for(let i=1;i<=k;i++)c+=h[k-i]*s[i];
      h.push((p-c%p)*inverse(k)%p);
    }
    // Repeated small slices can dominate a failed image search. Pick
    // a linear factor of the trace polynomial instead of scanning F_p.
    let start=0,end=p;
    if(splitTrace){
      const root=field.factors(h.slice().reverse())?.find(q=>q.length===2);
      if(!root)continue;
      start=(p-root[0])%p;
      end=start+1;
    }
    for(let a=start;a<end;a++){
      const q=[1];
      let v=1;
      for(let i=1;i<d;i++){
        q.push((h[i]+q[i-1]*a)%p);
        v=(v*a+q[i])%p;
      }
      if(!v||(h[d]+q[d-1]*a)%p)continue;
      const inv=inverse(v);
      const e=one.map((_,i)=>q.reduce((c,b,j)=>c+b*powers[d-1-j][i],0)%p*inv%p);
      const result=[e];
      while(result.length<d){
        const u=result.at(-1)!,v=zeros(size);
        for(let i=0;i<n;i++)for(let j=0;j<fx[i].length;j++)
          for(let k=0;k<m;k++)v[j*m+k]+=u[i*m+k]*fx[i][j];
        result.push(v.map(x=>x%p));
      }
      return result;
    }
  }
}

// CRT inclusion of each local coordinate ring in the original tensor.
function basis(f:number[],a:number[],field:Field){
  const {mul,div,inverseMod}=field,h=div(f,a).q;
  const b=[mul(h,inverseMod(h,a))];
  for(let i=1;i<a.length-1;i++)b.push(div([0,...b[i-1]],f).r);
  return b;
}
function lift(e:number[],x:number[][],y:number[][],n:number,m:number,p:number){
  const row=zeros(n*y.length),out=zeros(n*m);
  for(let i=0;i<x.length;i++)for(let k=0;k<x[i].length;k++)if(x[i][k])
    for(let j=0;j<y.length;j++)row[k*y.length+j]+=x[i][k]*e[i*y.length+j];
  for(let j=0;j<y.length;j++)for(let k=0;k<y[j].length;k++)if(y[j][k])
    for(let i=0;i<n;i++)out[i*m+k]+=y[j][k]*(row[i*y.length+j]%p);
  return out.map(v=>v%p);
}

export function modularFibres(f:bigint[],g:bigint[],d:number){
  const choice=choose(f,g,d);
  if(!choice)return;
  const {field,left,right,plans}=choice,p=field.p,n=f.length-1,m=g.length-1;
  const reduce=(v:bigint)=>(Number(v%BigInt(p))+p)%p;
  const a=f.map(reduce),b=g.map(reduce);
  const x=left.map(h=>basis(a,h,field)),y=right.map(h=>basis(b,h,field));
  const table=new Map<number,number[][]>();
  let work=0;
  for(const plan of plans)for(const {i,j} of plan){
    const key=i*right.length+j;
    if(table.has(key))continue;
    const size=x[i].length*y[j].length;
    work+=size*size*gcd(x[i].length,y[j].length);
    if(work>48_000_000)return;
    const parts=orbits(left[i],right[j],field);
    if(!parts)return;
    table.set(key,parts.map(e=>lift(e,x[i],y[j],n,m,p)));
  }
  const candidate=(plan:Pair[])=>{
    const e=zeros(n*m);
    for(const {i,j,period,phase} of plan){
      const parts=table.get(i*right.length+j)!;
      for(let k=phase;k<parts.length;k+=period)
        for(let t=0;t<e.length;t++)e[t]+=parts[k][t];
    }
    return e.map(x=>x%p);
  };
  return {p,field,a,b,plans,candidate,parts:(i:number,j:number)=>table.get(i*right.length+j)!,
    frobenius:()=>frobenius(a,field)[1],partial:left.length>1};
}
