import type {Equation} from '@projective3d/contracts';
import {coefficient,type Ring} from '@projective3d/library';

type Field={p:number;P:bigint;mod:(x:number)=>number;inverse:(x:number)=>number};
type Term={x:number;y:number;z:number;w:number;a:number};
type Candidate={u:number[];v:number[]};
const trim=(a:number[])=>{while(a.length&&!a.at(-1))a.pop();return a;};

// Use X=x, Y=y+x+eta*w, Z=z+beta*w, W=w. The chosen section is y=0.
// This triangular basis is invertible at every prime. Only the first
// four polars at points of the section can affect the projection.
function setup(e:Equation,eta:number,beta:number,{P,mod,inverse}:Field){
  const d=e.degree,pascal=[[1]],data=new Map<number,Term>();
  for(let i=1;i<=d;i++){
    const row=pascal[i-1];
    pascal.push(Array.from({length:i+1},(_,j)=>(row[j]??0)+(row[j-1]??0)));
  }
  for(const {powers:[i,j,k,l],coefficient:s} of e.terms){
    const [a,b]=coefficient(s);
    if(!(b%P))return;
    const c=mod(Number(a%P)*inverse(Number(b%P)));
    if(!c)continue;
    for(let y=0;y<=j&&y<=4;y++)for(let h=0;h<=j-y;h++)for(let z=0;z<=k;z++){
      const x=i+h,w=l+j-y-h+k-z,key=(x*16+y)*16+z;
      const t=data.get(key)??{x,y,z,w,a:0};
      let q=mod(c*pascal[j][y]*pascal[j-y][h]);
      q=mod(q*pascal[k][z]);
      for(let m=0;m<j-y-h;m++)q=mod(q*eta);
      for(let m=0;m<k-z;m++)q=mod(q*beta);
      t.a=mod(t.a+q);
      data.set(key,t);
    }
  }
  const lead=data.get(0)?.a;
  if(!lead)return;
  const scale=inverse(lead);
  const terms=[...data.values()].filter(t=>t.a).map(t=>({...t,a:mod(t.a*scale)}));
  return {terms,pascal,d};
}
type Model=NonNullable<ReturnType<typeof setup>>;

// P=(1,0,t,c). Compute in the free d-dimensional algebra Fp[c]/F(P).
// At infinity interchange x and z, so that P=(0,0,1,c) in the first
// basis. The omitted point (0,0,0,1) was excluded by the leading term.
function evaluate({terms,pascal,d}:Model,t:number,infinity:boolean,{mod,inverse}:Field){
  const blank=()=>Array<number>(d).fill(0);
  const f=blank(),powers=[1];
  for(let j=1;j<=d;j++)powers.push(mod(powers[j-1]*t));
  const jets=Array.from({length:125},blank);
  for(const term of terms){
    const {a,y,w}=term,z=infinity?term.x:term.z;
    if(!y&&w<d)f[w]+=a*powers[z];
    for(let j=0;j<=z&&j+y<=4;j++)for(let k=0;k<=w&&j+k+y<=4;k++){
      const n=y+j+k;
      if(n)jets[25*n+5*j+k][w-k]+=mod(a*pascal[z][j]*pascal[w][k])*powers[z-j];
    }
  }
  for(const p of [f,...jets])for(let i=0;i<d;i++)p[i]=mod(p[i]);
  // F is monic. At most 2d terms bounded by 65536² accumulate at
  // any entry of a product, so integer arithmetic in binary64 is exact.
  type V=number[];
  function mul(a:V,b:V){
    const p=Array<number>(2*d-1).fill(0);
    for(let i=0;i<d;i++)if(a[i])for(let j=0;j<d;j++)p[i+j]+=a[i]*b[j];
    for(let i=2*d-2;i>=d;i--){
      const q=mod(p[i]);
      if(q)for(let j=0;j<d;j++)p[i-d+j]-=q*f[j];
    }
    return p.slice(0,d).map(mod);
  }
  function norm(a:V){
    const rows=[a.slice()];
    for(let j=1;j<d;j++){
      const old=rows[j-1];
      rows.push(f.map((c,i)=>mod((old[i-1]??0)-old[d-1]*c)));
    }
    let det=1;
    for(let j=0;j<d;j++){
      let k=j;
      while(k<d&&!rows[k][j])k++;
      if(k===d)return 0;
      if(k!==j){[rows[k],rows[j]]=[rows[j],rows[k]];det=-det;}
      const u=rows[j],s=inverse(u[j]);
      det=mod(det*u[j]);
      for(let h=j+1;h<d;h++){
        const v=rows[h],q=mod(v[j]*s);
        if(q)for(let i=j+1;i<d;i++)v[i]=mod(v[i]-q*u[i]);
      }
    }
    return det;
  }
  const A=jets[25],B=jets[30],C=jets[26],nc=norm(C);
  if(!nc)return;
  const diff=(a:V,b:V)=>a.map((x,i)=>mod(x-b[i]));
  const add=(a:V,b:V)=>a.map((x,i)=>mod(x+b[i]));
  const one=blank();one[0]=1;
  const cp=[one,C],vp=[[one]];
  for(let n=1;n<=4;n++){
    if(n>1)cp.push(mul(cp[n-1],C));
    const old=vp[n-1],next=Array.from({length:n+1},blank);
    for(let j=0;j<n;j++){
      next[j]=diff(next[j],mul(A,old[j]));
      next[j+1]=diff(next[j+1],mul(B,old[j]));
    }
    vp.push(next);
  }
  // On F_c!=0 write the tangent direction as (0,C*s,C*u,-A*s-B*u).
  // The binary polar of order n is stored by increasing u exponent.
  function polar(n:number){
    const out=Array.from({length:n+1},blank);
    for(let k=0;k<=n;k++)for(let j=0;j<=n-k;j++){
      const q=jets[25*n+5*j+k],p=k===n?q:mul(cp[n-k],q);
      if(!k)out[j]=add(out[j],p);
      else for(let i=0;i<=k;i++)out[j+i]=add(out[j+i],mul(p,vp[k][i]));
    }
    return out;
  }
  const q=polar(2),nq=norm(q[2]);
  if(!nq)return;
  const invQ=inverse(nq),invC=inverse(nc);
  function residual(n:number){
    const row=polar(n),p=row.slice();
    for(let k=n;k>=2;k--){
      for(let j=0;j<k;j++)p[j]=mul(p[j],q[2]);
      p[k-1]=diff(p[k-1],mul(p[k],q[1]));
      p[k-2]=diff(p[k-2],mul(p[k],q[0]));
    }
    const a=p[0],b=p[1];
    const raw=add(mul(a,diff(mul(q[2],a),mul(q[1],b))),mul(q[0],mul(b,b)));
    // Pseudo-division contributes q2^(n-1). The tangent basis contributes
    // C^(2n) to the binary resultant. Remove their norms at regular
    // samples only. The interpolated ternary resultant remains defined
    // even where these chart denominators vanish.
    let value=norm(raw);
    for(let k=1;k<n;k++)value=mod(value*invQ);
    for(let k=0;k<2*n;k++)value=mod(value*invC);
    return {value,raw,row};
  }
  return {third:residual(3),fourth:residual(4),f:[...f,1],A,B,C,q};
}

function interpolate(values:number[],nodes:number[],{mod,inverse}:Field){
  let row:number[]=[];
  const inverses=new Map<number,number>();
  for(let k=1;k<values.length;k++)for(let i=values.length-1;i>=k;i--){
    const delta=nodes[i]-nodes[i-k];
    let q=inverses.get(delta);
    if(!q)inverses.set(delta,q=inverse(delta));
    values[i]=mod((values[i]-values[i-1])*q);
  }
  for(let i=values.length-1;i>=0;i--){
    const a=nodes[i];
    row.push(0);
    for(let j=row.length-1;j>0;j--)row[j]=mod(row[j-1]-a*row[j]);
    row[0]=mod(values[i]-a*row[0]);
  }
  return trim(row);
}

// The multivariate resultant of the polars of orders 1,2,n is
// multihomogeneous of degrees 2n,n,2. Its degree in P is at most
// E=2n(d-1)+n(d-2)+2(d-n). Its norm on the section has degree <=dE
// in t by homogeneity and the constant leading coefficient in c.
// Every line meets this section. At any such point a direction modulo
// P kills all three polars, irrespective of smoothness or tangency.
export function polarResidue(r:Ring,e:Equation,field:Field,gcd:(a:number[],b:number[])=>number[]){
  const {p,mod,inverse}=field,d=e.degree;
  if(d<5||d>12||p>65537)return;
  const choice=chooseSection(r,e,field);
  if(!choice)return;
  const {model,eta,beta,order}=choice;
  const m=d*(11*d-18)+1,n=d*(14*d-24)+1;
  const nodes:number[]=[],a:number[]=[],b:number[]=[];
  for(let t=0;t<n+4*d*d&&nodes.length<n;t++){
    // Each sample uses fewer than 150 algebra products (at most 2d²
    // scalar products each) and four d-dimensional norms. Charge
    // modular multiply-adds in the same 512-entry units as chart rows.
    r.spend(Math.ceil((300+2*d)*d*d/512));
    const sample=evaluate(model,t,false,field);
    if(!sample)continue;
    nodes.push(t);a.push(sample.third.value);b.push(sample.fourth.value);
  }
  if(nodes.length!==n)return;
  r.spend(Math.ceil((m*n+n*n)/128));
  const left=interpolate(a.slice(0,m),nodes,field),right=interpolate(b,nodes,field);
  const at=(q:number[],x:number)=>q.reduceRight((s,c)=>mod(s*x+c),0);
  for(let i=m;i<n;i++)if(at(left,nodes[i])!==a[i])return;
  const h=gcd(left,right);
  if(!h.length||h.length>13)return;
  // Only a completely split polynomial is discharged this way. Every
  // repeated factor is removed exactly. A residual extension is unknown.
  function split(g:number[]){
    const roots:number[]=[];
    if(!g.length)return;
    if(g.length===1)return roots;
    if(g.length===2)return [mod(-g[0]*inverse(g[1]))];
    r.spend(Math.ceil(p*g.length/128));
    for(let t=0;t<p&&g.length>1;t++)if(!at(g,t)){
      roots.push(t);
      do{
        for(let i=g.length-2;i>0;i--)g[i]=mod(g[i]+t*g[i+1]);
        g.shift();
      }while(g.length>1&&!at(g,t));
    }
    if(g.length===1)return roots;
  }
  const values=split(h);
  if(!values)return;
  const candidates:Candidate[]=[];
  for(const t of values){
    const s=evaluate(model,t,false,field);
    if(!s)return;
    const common=gcd(gcd(s.f,trim(s.third.raw)),trim(s.fourth.raw));
    const fibre=split(common);
    if(!fibre)return;
    for(const c of fibre){
      const atC=(q:number[][])=>trim(q.map(a=>at(a,c)));
      const slopes=split(gcd(gcd(atC(s.q),atC(s.third.row)),atC(s.fourth.row)));
      if(!slopes)return;
      // q2 and C are units, hence there is no missing direction with
      // y=0. Undo the triangular basis before using an open chart.
      for(const z of slopes){
        const w=mod(-mod(at(s.A,c)+z*at(s.B,c))*inverse(at(s.C,c)));
        const original=(a:number[])=>a.map((_,i)=>a[order.indexOf(i)]);
        candidates.push({u:original([1,mod(1+eta*c),mod(t+beta*c),c]),
          v:original([0,mod(1+eta*w),mod(z+beta*w),w])});
      }
    }
  }
  return candidates;
}

function chooseSection(r:Ring,e:Equation,field:Field){
  for(const [eta,beta,...order] of [[2,1,0,1,2,3],[3,2,1,0,3,2],[-2,3,2,3,1,0],[-3,-1,3,2,0,1]]){
    r.spend(e.terms.length+e.degree**2);
    const terms=e.terms.map(({coefficient,powers})=>({coefficient,powers:order.map(j=>powers[j])}));
    const model=setup({degree:e.degree,terms},eta,beta,field);
    if(!model)continue;
    const boundary=evaluate(model,0,true,field);
    if(boundary&&(boundary.third.value||boundary.fourth.value))return {model,eta,beta,order};
  }
}
