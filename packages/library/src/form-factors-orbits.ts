import {oversizedCoefficient,type Ring} from './ideal.ts';
import {times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,common,difference,divide,divRem,extensionProduct,negate,one,quotient,scale,trim,zero,type Poly} from './roots.ts';
import {interpolationQuotient} from './selected-quotient.ts';

const integer=(n:number):Q=>[BigInt(n),1n];
const derivative=(p:Poly)=>p.slice(1).map((q,i)=>times(q,integer(i+1)));
function check(p:Poly){
  if(p.some(oversizedCoefficient))throw new Error('因子残数超过系数预算');
  return p;
}

// Columns are independent iff every input column admits a pivot. The
// extra rows must vanish as well, so a proposed relation is an identity.
function solve(r:Ring,columns:Poly[],targets:Poly[]){
  const n=columns.length,all=columns.concat(targets),height=Math.max(...all.map(v=>v.length));
  const a=Array.from({length:height},(_,i)=>all.map(v=>v[i]??zero));
  for(let i=0;i<n;i++){
    const k=a.findIndex((row,j)=>j>=i&&!!row[i][0]);
    if(k<0)return;
    [a[i],a[k]]=[a[k],a[i]];
    a[i]=check(a[i].map(x=>divide(x,a[i][i])));
    for(let j=0;j<a.length;j++)if(j!==i&&a[j][i][0]){
      r.spend(a[j].length);
      a[j]=check(a[j].map((x,k)=>difference(x,times(a[j][i],a[i][k]))));
    }
  }
  if(a.slice(n).some(row=>row.some(q=>q[0])))return;
  return a.slice(0,n).map(row=>row.slice(n));
}

function restrict(r:Ring,base:Q[],direction:Q[]){
  const powers=base.map(()=>[[one]]);
  return (p:P)=>{
    let out:Poly=[];
    for(const {powers:h,value} of p.values()){
      let term=[value];
      for(const [i,k] of h.entries())if(k){
        const row=powers[i];
        while(row.length<=k){
          r.spend(2*row.length);
          row.push(extensionProduct(row.at(-1)!,[base[i],direction[i]]));
        }
        r.spend(term.length*row[k].length);
        term=extensionProduct(term,row[k]);
      }
      out=check(add(out,term));
    }
    return out;
  };
}

// Coefficients of F(X+vT) grouped by total X-degree. Keeping T separate
// lets all multiplicity layers use the same univariate CRT inverses.
type Row=Map<string,{powers:number[];poly:Poly}>;
const jet=(n:number):Row[]=>Array.from({length:n+1},()=>new Map());
function collect(r:Ring,row:Row,powers:number[],term:Poly){
  const key=powers.join(),old=row.get(key);
  r.spend(1+term.length+(old?.poly.length??0));
  const poly=check(old?add(old.poly,term):term);
  if(!poly.length)row.delete(key);
  else row.set(key,{powers,poly});
  if(row.size>1200)throw new Error('无重分层超过项数预算');
}
function expand(r:Ring,p:P,v:number[],n:number){
  const out=jet(n);
  for(const {powers,value} of p.values()){
    const h=powers.slice(),active=h.map((k,i)=>k&&v[i]?i:-1).filter(i=>i>=0);
    const d=h.reduce((s,k)=>s+k,0),fixed=d-active.reduce((s,i)=>s+h[i],0);
    r.spend(1+h.length);
    if(fixed>n)continue;
    function visit(j:number,k:number,c:bigint){
      if(j===active.length){
        collect(r,out[k],h.slice(),[...Array<Q>(d-k).fill(zero),times(value,[c,1n])]);
        return;
      }
      const i=active[j],m=powers[i];
      let choose=1n;
      for(let a=0;a<=Math.min(m,n-k);a++){
        r.spend(1);
        h[i]=a;
        visit(j+1,k+a,c*choose*BigInt(v[i])**BigInt(m-a));
        choose=choose*BigInt(m-a)/BigInt(a+1);
      }
    }
    visit(0,fixed,1n);
  }
  return out;
}
function multiplyJets(r:Ring,a:Row[],b:Row[],k:number){
  const out=jet(k);
  for(let i=0;i<=k;i++)for(let j=0;j<=Math.min(k-i,b.length-1);j++)
    for(const x of a[i].values())for(const y of b[j].values()){
      r.spend(x.poly.length*y.poly.length);
      collect(r,out[i+j],x.powers.map((n,h)=>n+y.powers[h]),extensionProduct(x.poly,y.poly));
    }
  return out;
}

// A degree-preserving line may introduce accidental collisions. Treat
// its Yun decomposition as a proposal only. At homogeneous order k the
// residual is sum m_i * delta_i * f/h_i. After removing f/rad(f), CRT
// recovers every delta_i with deg_T(delta_i) <= deg(h_i)-k.
export function multiplicityLayers(r:Ring,p:P,d:number){
  const origin=r.names.map(()=>0);
  const top=[...p.values()].find(t=>t.powers.reduce((x,y)=>x+y,0)===d)!;
  const directions=[top.powers.map(k=>+!!k),r.names.map((_,i)=>1+i%7),r.names.map((_,i)=>2-(i*7+3)%5)];
  for(const v of directions){
    const sample=expand(r,p,v,0)[0].get(origin.join())?.poly;
    if(sample?.length!==d+1)continue;
    const scalar=sample[d],f=check(scale(sample,divide(one,scalar)));
    r.spend(d*d);
    const repeated=check(common(f,derivative(f)));
    if(repeated.length===1)return;
    const support=check(quotient(f,repeated)),parts=[];
    let g=support,b=repeated;
    for(let m=1;g.length>1;m++){
      r.spend(g.length*b.length*3);
      const next=common(g,b),h=check(quotient(g,next));
      if(h.length>1)parts.push({m,h});
      b=check(quotient(b,next));
      g=next;
    }
    if(parts.length===1)return {power:parts[0].m};
    const factors=parts.map(({h,m})=>{
      const rows=jet(h.length-1);
      collect(r,rows[0],origin,h);
      r.spend(support.length*h.length);
      const inverse=check(interpolationQuotient(h,[one],scale(quotient(support,h),integer(m))));
      return {rows,m,h,inverse};
    });
    const n=Math.max(...parts.map(t=>t.h.length-1)),target=expand(r,p,v,n);
    let valid=true;
    for(let k=1;k<=n&&valid;k++){
      let product=jet(k);
      collect(r,product[0],origin,[scalar]);
      for(const {rows,m} of factors)for(let i=0;i<m;i++)product=multiplyJets(r,product,rows,k);
      for(const {powers,poly} of product[k].values())collect(r,target[k],powers,poly.map(negate));
      for(const {powers,poly} of target[k].values()){
        r.spend(2*d*d);
        const rem=divRem(scale(poly,divide(one,scalar)),repeated);
        if(rem.r.length){valid=false;break;}
        for(const {rows,h,inverse} of factors){
          const delta=divRem(extensionProduct(rem.q,inverse),h).r;
          if(!delta.length)continue;
          if(delta.length>h.length-k){valid=false;break;}
          collect(r,rows[k],powers,delta);
        }
        if(!valid)break;
      }
    }
    if(!valid)continue;
    const layers=factors.map(({m,rows,h})=>{
      const row:P=new Map();
      for(const terms of rows)for(const {powers,poly} of terms.values())if(poly[0][0])r.append(row,powers,poly[0]);
      const line=expand(r,row,v,0)[0].get(origin.join())?.poly??[];
      if(add(line,h.map(negate)).length)valid=false;
      return {m,row};
    });
    if(valid)return {scalar,layers};
  }
}

// A full-degree square-free line meets every absolute component and
// certifies square-freeness of F. On that line the logarithmic residues
// lie in Q[t]/f. Seek a primitive residue with exactly s distinct values,
// where s is the closed-form nullity. This only proposes the factors:
// the full multivariate product and orbit degrees must still agree.
export function orbitProjectors(r:Ring,f:P,degree:number,getForms:()=>P[][]){
  let forms:P[][]|undefined;
  let seed=17;
  const draw=()=>integer((seed=seed*16807%2147483647)%7-3);
  for(let attempt=0;attempt<12;attempt++){
    const base=r.names.map(()=>attempt===0?zero:attempt===1?one:draw());
    const direction=r.names.map(draw),at=restrict(r,base,direction);
    const line=at(f);
    if(line.length!==degree+1||!line[0][0])continue;
    const df=derivative(line);
    r.spend(degree**2);
    if(common(line,df).length!==1)continue;
    forms??=getForms();
    const s=forms.length;
    if(s>degree)throw new Error('对数微分维数超过次数');
    if(s===1)return {forms,base,polynomial:[zero,one],projectors:[[one]]};
    const residues=forms.map(row=>{
      const g=row.reduce<Poly>((v,p,i)=>add(v,scale(at(p),direction[i])),[]);
      r.spend(degree**2);
      return check(interpolationQuotient(line,g,df));
    });
    for(let k=0;k<s+8;k++){
      const generator=k<s?residues[k]:residues.reduce<Poly>((v,p)=>add(v,scale(p,draw())),[]);
      const powers=[[one]];
      for(let i=0;i<s;i++){
        r.spend(degree**2);
        powers.push(check(divRem(extensionProduct(powers.at(-1)!,generator),line).r));
      }
      const last=powers.pop()!,relation=solve(r,powers,[last]);
      if(!relation)continue;
      const polynomial=[...relation.map(([q])=>negate(q)),one],dp=derivative(polynomial);
      if(common(polynomial,dp).length!==1)continue;
      const coordinates=solve(r,residues,powers);
      if(!coordinates)continue;
      // L_a(T)=P(T)/((T-a)P'(a)) is one on the component with
      // residue a, zero on every other component. Express L_a in the
      // original closed forms with coefficients in Q[a]/P(a).
      const projectors=coordinates.map(row=>{
        const numerator=row.reduce<Poly>((v,q,i)=>add(v,scale(polynomial.slice(i+1),q)),[]);
        return trim(check(interpolationQuotient(polynomial,numerator,dp)));
      });
      return {forms,base,polynomial,projectors};
    }
  }
  if(forms)throw new Error('未找到分离残数');
}
