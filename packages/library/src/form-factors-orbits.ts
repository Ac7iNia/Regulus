import {oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,common,difference,divide,divRem,extensionProduct,negate,one,quotient,scale,trim,valueAt,zero,type Poly} from './roots.ts';
import {interpolationQuotient} from './selected-quotient.ts';

const integer=(n:number):Q=>[BigInt(n),1n];
const derivative=(p:Poly)=>p.slice(1).map((q,i)=>times(q,integer(i+1)));
function check(p:Poly){
  if(p.some(oversizedCoefficient))throw new Error('因子残数超过系数预算');
  return p;
}

// Keep the support of a sparsest monomial and set the other axes to
// zero. At each step pick one nonzero coefficient in the remaining
// variables. As a univariate polynomial of degree m it cannot vanish
// at every one of 0, 1, -1, ... (m+1 distinct integers). Hence each
// substitution leaves a nonzero polynomial, ending at a regular point.
export function sparsePoint(r:Ring,p:P){
  const terms=[...p.values()];
  r.spend(1+terms.length*r.names.length);
  const axes=terms.reduce((a,t)=>t.powers.filter(Boolean).length<a.filter(Boolean).length?t.powers:a,
    terms[0].powers);
  const point=axes.map(()=>0);
  let sparse=terms.filter(t=>t.powers.every((k,i)=>!k||axes[i]));
  for(const [i,k] of axes.entries())if(k){
    const groups=new Map<string,{powers:number[];poly:Poly}>();
    for(const {powers,value} of sparse){
      const h=powers.slice();h[i]=0;
      const key=h.join(),g=groups.get(key)??{powers:h,poly:[] as Poly};
      r.spend(1+h.length+powers[i]);
      while(g.poly.length<=powers[i])g.poly.push(zero);
      g.poly[powers[i]]=plus(g.poly[powers[i]],value);
      groups.set(key,g);
    }
    const witness=groups.values().next().value!.poly;
    for(let j=0;j<witness.length;j++){
      point[i]=j%2?(j+1)/2:-j/2;
      r.spend(witness.length);
      if(valueAt(witness,integer(point[i]))[0])break;
    }
    sparse=[];
    for(const {powers,poly} of groups.values()){
      r.spend(poly.length);
      const value=valueAt(poly,integer(point[i]));
      if(oversizedCoefficient(value))throw new Error('截面选点超出系数预算');
      if(value[0])sparse.push({powers,value});
    }
  }
  return point;
}

// For square-free F with F(0)!=0 there exists a transverse line through
// the origin: the radial derivative is coprime to F (a common factor
// would have to be homogeneous and vanish at 0). The product of the
// leading form and discriminant has degree <= d^2 in v. Integral
// perturbations of total order <= d^2 form an interpolation simplex,
// so some candidate must work if the request budget permits the search.
export function* sectionDirections(r:Ring,f:P,d:number,search=false){
  const top:P=new Map([...f].filter(([,t])=>t.powers.reduce((x,y)=>x+y,0)===d));
  const v=sparsePoint(r,top);
  yield v;
  for(const {powers} of top.values())if(powers.includes(d)){
    const axis=powers.map(k=>+!!k);
    if(axis.join()!==v.join())yield axis;
  }
  yield v.map((_,i)=>1+i%7);
  yield v.map((_,i)=>2-(i*7+3)%5);
  if(!search)return;
  const active=v.map((_,i)=>i).filter(i=>[...f.values()].some(t=>t.powers[i]));
  const point=v.slice();
  function* visit(start:number,remaining:number):Generator<number[]>{
    if(start===active.length-1){
      const i=active[start];
      point[i]=v[i]+remaining;
      r.spend(1+v.length);
      yield point.slice();
      return;
    }
    const i=active[start];
    for(let k=remaining;k>=0;k--){
      point[i]=v[i]+k;
      yield* visit(start+1,remaining-k);
    }
  }
  for(let total=1;total<=d*d;total++)yield* visit(0,total);
}

// Columns are independent iff every input column admits a pivot. The
// extra rows must vanish as well, so a proposed relation is an identity.
function solve(r:Ring,columns:Poly[],targets:Poly[],inconsistent?:()=>void){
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
  if(a.slice(n).some(row=>row.some(q=>q[0]))){
    inconsistent?.();
    return;
  }
  return a.slice(0,n).map(row=>row.slice(n));
}

// Both full-rank solves in residueProjectors must succeed. Thus the
// s residues g_i/D mod L must span exactly 1,t,...,t^(s-1) for a
// generator t satisfying a monic relation of degree s. This space is
// closed under multiplication. Clear the unit D^2 before testing:
// every g_i*g_j must be in the span of D*g_k. The last g is D itself.
// Only a nonzero residual after every pivot disproves this condition.
export function inconsistentProducts(r:Ring,line:Poly,df:Poly,rows:Poly[]){
  const n=rows.length,d=line.length-1,width=n*(n+1)/2;
  // Each product costs d^2. Each of n pivots eliminates at most d-1
  // rows of width entries. Check room first, then pay only actual work.
  r.optional(width*(d*d+n*(d-1)),()=>true);
  const product=(a:Poly,b:Poly)=>{
    r.spend(d*d);
    return check(divRem(extensionProduct(a,b),line).r);
  };
  const columns=rows.map(g=>product(df,g)),targets:Poly[]=[];
  for(let i=0;i<n-1;i++)for(let j=0;j<=i;j++)targets.push(product(rows[i],rows[j]));
  let conflict=false;
  solve(r,columns,targets,()=>{conflict=true;});
  return conflict;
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

// Replay square-freeness of a proposed product without computing a
// multivariate gcd. Full degree on the line prevents a repeated factor
// from becoming constant under restriction.
export function simpleSection(r:Ring,f:P,d:number){
  const base=sparsePoint(r,f).map(integer);
  for(const v of sectionDirections(r,f,d,true)){
    const line=restrict(r,base,v.map(integer))(f);
    if(line.length!==d+1)continue;
    r.spend(d*d);
    if(common(line,derivative(line)).length===1)return true;
  }
  return false;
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
export function expandSection(r:Ring,p:P,v:number[],n:number){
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
type LastLayer=(n:number,m:number,others:{row:P;m:number}[])=>P|undefined;
export function* multiplicityLayers(r:Ring,p:P,d:number,restore?:LastLayer){
  const origin=r.names.map(()=>0);
  const attempted=new Set<number>();
  // The leading form of the radical vanishes on exactly the same
  // directions as the leading form of p. Its discriminant times its
  // leading form therefore has degree <= d² and is nonzero on some
  // simplex direction. Such a line separates all multiplicity layers.
  for(const v of sectionDirections(r,p,d,true)){
    const sample=expandSection(r,p,v,0)[0].get(origin.join())?.poly;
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
    if(parts.length===1){
      // An accidental tangency can put every root in the same layer.
      // Resume on another line if the multivariate power check failed.
      const power=parts[0].m;
      if(!attempted.has(power)){attempted.add(power);yield {power};}
      continue;
    }
    const factors=parts.map(({h,m})=>{
      const rows=jet(h.length-1);
      collect(r,rows[0],origin,h);
      r.spend(support.length*h.length);
      const inverse=check(interpolationQuotient(h,[one],scale(quotient(support,h),integer(m))));
      return {rows,m,h,inverse};
    });
    // A unique large layer need not be lifted to its own degree.
    // Through the second highest degree the simultaneous CRT equations
    // still include ALL layers. The smaller ones are then complete, so
    // the last candidate can be recovered from the original product.
    const [big,next]=factors.slice().sort((a,b)=>b.h.length-a.h.length);
    const skip=restore&&big.h.length>=5&&2*(next.h.length-1)<=big.h.length-1?big:undefined;
    const n=(skip?next:big).h.length-1,target=expandSection(r,p,v,n);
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
    const layers=factors.map(({m,rows})=>{
      const row:P=new Map();
      for(const terms of rows)for(const {powers,poly} of terms.values())if(poly[0][0])r.append(row,powers,poly[0]);
      return {m,row};
    });
    if(skip){
      const index=factors.indexOf(skip);
      const row=restore!(skip.h.length-1,skip.m,layers.filter((_,i)=>i!==index));
      if(!row)continue;
      layers[index].row=r.scale(row,skip.h[0]);
    }
    for(const [i,{row}] of layers.entries()){
      const line=expandSection(r,row,v,0)[0].get(origin.join())?.poly??[];
      if(add(line,factors[i].h.map(negate)).length)valid=false;
    }
    if(valid)yield {scalar,layers};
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
  function* probes(){
    for(let attempt=0;attempt<12;attempt++){
      const base=r.names.map(()=>attempt===0?zero:attempt===1?one:draw());
      yield {base,direction:r.names.map(draw)};
    }
    const base=sparsePoint(r,f).map(integer);
    for(const v of sectionDirections(r,f,degree,true))yield {base,direction:v.map(integer)};
  }
  for(const {base,direction} of probes()){
    const at=restrict(r,base,direction);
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
    const data=residueProjectors(r,line,residues,draw);
    if(data)return {forms,base,...data};
  }
  if(forms)throw new Error('未找到分离残数');
}

export function residueProjectors(r:Ring,line:Poly,residues:Poly[],draw:()=>Q,exhaustive=true){
  const degree=line.length-1,s=residues.length;
  function* generators(){
    yield* residues;
    for(let k=0;k<8;k++)yield residues.reduce<Poly>((v,p)=>add(v,scale(p,draw())),[]);
    if(!exhaustive)return;
    // On the full closed-form basis, distinct absolute components
    // have distinct residue vectors. For each pair their difference
    // dotted with (1,t,...,t^(s-1)) vanishes at most s-1 times.
    // One more integer than the union bound therefore separates all
    // components, regardless of the order of the original basis.
    const bound=(s-1)*s*(s-1)/2;
    for(let k=0;k<=bound;k++){
      r.spend(s*degree);
      const t=integer(k%2?(k+1)/2:-k/2);
      yield check(residues.reduceRight<Poly>((v,p)=>add(p,scale(v,t)),[]));
    }
  }
  for(const generator of generators()){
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
    return {polynomial,projectors};
  }
}
