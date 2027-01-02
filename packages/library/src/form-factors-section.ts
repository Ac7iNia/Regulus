import {oversizedCoefficient,type Ring} from './ideal.ts';
import {fraction,plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,divide,extensionProduct,negate,one,quotient,scale,trim,zero,type Poly} from './roots.ts';
import {interpolationQuotient,residueProduct} from './selected-quotient.ts';
import {expandSection,inconsistentProducts,residueProjectors,sectionDirections} from './form-factors-orbits.ts';
import {primes,residueField} from './form-factors-residue.ts';
import {rationalPlaneLift} from './form-factors-plane-lift.ts';
import {conicEuler,conicSection,type ConicPencil} from './form-factors-conic-section.ts';

const integer=(n:number):Q=>[BigInt(n),1n];
type Work={left:number};
type Field=ReturnType<typeof residueField>;

// Restrict F to tv+uw. A full-degree simple line F(tv) detects every
// component and gives a common coordinate system for all the planes.
// The input has already been translated to a regular base point.
function plane(f:P,d:number,v:number[],w:number[],field:Field,work:Work){
  const p=field.p,rows=Array.from({length:d+1},()=>Array<number>(d+1).fill(0));
  for(const {value,powers} of f.values()){
    work.left-=1+powers.length;
    const c=field.residue(value);
    if(c===undefined)return;
    if(!c)continue;
    const a=[c];
    for(const [i,m] of powers.entries())for(let k=0;k<m;k++){
      work.left-=a.length;
      for(let j=a.length;j>=0;j--)a[j]=((a[j]??0)*v[i]+(a[j-1]??0)*w[i])%p;
    }
    for(let j=0;j<a.length;j++){
      const t=a.length-1-j;
      rows[j][t]=(rows[j][t]+a[j]+p)%p;
    }
  }
  for(const row of rows)while(row.length&&!row.at(-1))row.pop();
  return rows;
}

// For every absolute factor H, G = F H_t/H and K = F H_u/H satisfy
//   F G_u - G F_u = F K_t - K F_t.
// Put L=F(t,0) and use subscripts for coefficients in u. At order k-1
//   k L G_k = L K'_(k-1) - L' K_(k-1) + B_k,
//   B_k = sum (2i-k) F_i G_(k-i) + sum (F_i K'_(k-1-i) - F'_i K_(k-1-i)), i>0.
// Thus K_(k-1) = B_k/L' mod L, uniquely since deg_t K < d.
// Both degree bounds must hold on every plane. Different components
// give independent G_0's: at a simple root of L only the form of the
// component through it is nonzero. Reduction at a good prime can only
// drop the rank of these rational constraints. Extra section factors or
// truncated recurrences can enlarge the upper bound, never lower it.
function kernel(r:Ring,f:P,d:number,v:number[],p:number,active:number[],lower=1){
  let left=8_000_000,charged=0;
  const work={
    get left(){return left;},
    set left(n:number){
      // Meter small-prime arithmetic in blocks, as in modular gcd.
      const cost=Math.ceil((8_000_000-n)/64);
      if(cost>charged){r.spend(cost-charged);charged=cost;}
      left=n;
      if(n<0)throw new Error('截面对数微分超过预算');
    }
  };
  const field=residueField(p,work),mod=(a:number)=>(a%p+p)%p;
  const rows=new Map<number,number[]>();
  function constrain(a:number[]){
    for(const [i,b] of rows)if(a[i]){
      work.left-=d;
      const c=a[i];
      for(let j=0;j<d;j++)a[j]=mod(a[j]-c*b[j]);
    }
    const i=a.findIndex(Boolean);
    if(i<0)return;
    const scale=field.inverse(a[i]);
    for(let j=0;j<d;j++)a[j]=a[j]*scale%p;
    for(const b of rows.values())if(b[i]){
      work.left-=d;
      const c=b[i];
      for(let j=0;j<d;j++)b[j]=mod(b[j]-c*a[j]);
    }
    rows.set(i,a);
  }
  const derivative=(a:number[])=>a.slice(1).map((x,i)=>x*(i+1)%p);
  const accumulate=(a:number[],b:number[],scale:number)=>{
    for(let i=0;i<b.length;i++)a[i]=mod((a[i]??0)+b[i]*scale);
  };
  const trim=(a:number[])=>{
    while(a.length&&!a.at(-1))a.pop();
    return a;
  };
  // The first good line can itself be the default second direction.
  // Check a nonzero minor in F_p on the axes that actually survive
  // reduction. Extra unused variables cannot turn a line into a plane.
  const pivot=active.find(i=>mod(v[i])!==0);
  if(pivot===undefined)return;
  for(let attempt=0;attempt<(active.length===2?1:2);attempt++){
    const w=v.map((_,i)=>attempt?((7*i+3)%11)-5:1+i%7);
    const independent=()=>active.some(i=>mod(v[pivot]*w[i]-v[i]*w[pivot])!==0);
    if(!independent())w[active.find(i=>i!==pivot)!]++;
    if(!independent())return;
    const F=plane(f,d,v,w,field,work);
    if(!F||F[0].length!==d+1||!field.squareFree(F[0]))return;
    const L=F[0],D=derivative(L),inverse=field.inverseMod(D,L);
    // Reuse exactly the same R,S recurrence as the rational lift.
    // R_i=t^i / D mod L, S_i=R'_i + (t^i-D R_i)/L. Every B_k has
    // degree at most 2d-2. Tabulate the two maps once per line.
    const R=[inverse],base=[1],leading=field.inverse(L[d]);
    accumulate(base,field.mul(D,inverse),-1);
    const initial=field.div(trim(base),L);
    if(initial.r.length)throw new Error('截面微分余式校验失败');
    accumulate(initial.q,derivative(inverse),1);
    const S=[trim(initial.q)];
    for(let i=0;i<2*d-2;i++){
      work.left-=2*d;
      const row=[0,...R[i]],step=[0,...S[i]];
      accumulate(row,L,-((row[d]??0)*leading%p));
      accumulate(step,R[i],1);
      R.push(trim(row));S.push(trim(step));
    }
    const columns=Array.from({length:d},(_,j)=>({g:[[...Array<number>(j).fill(0),1]],h:[] as number[][]}));
    for(let k=1;k<=d+1;k++){
      const unit=field.inverse(k);
      for(const {g,h} of columns){
        const b:number[]=[];
        for(let i=1;i<=Math.min(k,d);i++)if(F[i].length){
          if(2*i!==k)accumulate(b,field.mul(F[i],g[k-i]),2*i-k);
          if(i<k){
            accumulate(b,field.mul(F[i],derivative(h[k-i-1])),1);
            accumulate(b,field.mul(derivative(F[i]),h[k-i-1]),-1);
          }
        }
        const next:number[]=[],step:number[]=[];
        for(const [i,c] of b.entries())if(c){
          work.left-=R[i].length+S[i].length;
          accumulate(next,R[i],c);
          accumulate(step,S[i],c);
        }
        h.push(trim(next));
        g.push(trim(step).map(x=>x*unit%p));
      }
      for(let j=d-1;j>=Math.max(0,d-k+1);j--)constrain(columns.map(c=>c.h[k-1][j]??0));
      for(let j=d-2;j>=Math.max(0,d-k);j--)constrain(columns.map(c=>c.g[k][j]??0));
      if(rows.size>=d-lower)break;
    }
    if(rows.size>=d-lower)break;
  }
  if(rows.size===d)throw new Error('截面微分缺少梯度');
  const basis:number[][]=[],free:number[]=[];
  for(let j=0;j<d;j++)if(!rows.has(j)){
    const g=Array<number>(d).fill(0);
    g[j]=1;
    for(const [i,row] of rows)g[i]=mod(-row[j]);
    basis.push(g);
    free.push(j);
  }
  return {basis,free};
}

// The caller already certified a homomorphism to this prime field.
// Only the upper bound one is used. No reconstruction across different
// algebraic embeddings is attempted. k=1,...,d+1 must all be units.
export function irreducibleSectionImage(r:Ring,f:P,d:number,p:number){
  if(p<=d+1||!f.size)return false;
  const axes=new Set<number>();
  r.spend((1+r.names.length)*f.size);
  for(const {value:[a,b],powers} of f.values()){
    if(b%BigInt(p)===0n)return false;
    if(a%BigInt(p)!==0n)for(const [i,k] of powers.entries())if(k)axes.add(i);
  }
  if(axes.size<2)return false;
  const directions=r.names.length===2?[[1,0],[0,1],[1,1],[1,2],[1,-1]]:sectionDirections(r,f,d);
  for(const v of directions){
    const data=kernel(r,f,d,v,p,[...axes]);
    if(data?.basis.length===1)return true;
    if(data&&axes.size===2)return false;
  }
  return false;
}

function reconstruct(c:bigint,p:bigint){
  let a=p,b=c,x=0n,y=1n;
  while(2n*b*b>p){
    const k=a/b;
    [a,b]=[b,a-k*b];[x,y]=[y,x-k*y];
  }
  return fraction(b,y);
}

function checked(p:Poly){
  if(p.some(oversizedCoefficient))throw new Error('截面微分系数超出预算');
  return p;
}
const derivative=(a:Poly)=>a.slice(1).map((x,i)=>times(x,integer(i+1)));

// Candidates recovered from small-prime images are used solely to
// construct the projectors. The irreducibility certificate needs only
// the rank bound, the number of nonconstant factors and exact product.
export function sectionProjectors(r:Ring,f:P,d:number,extended=false,lower=1,pencil?:ConicPencil){
  if(!f.has(r.names.map(()=>0).join()))return;
  // A denominator that is zero modulo p disqualifies every direction
  // at that prime. Do not spend the line search on such images.
  // Wider CRT is a retry only. All products stay below 2^52, and the
  // reconstructed coefficients still require exact rational identities.
  const moduli=extended?[...primes,67108777,67108763,67108757,67108753]:primes;
  r.spend(moduli.length*f.size*(1+r.names.length));
  const valid=moduli.flatMap(p=>{
    const axes=new Set<number>();
    for(const {value:[a,b],powers} of f.values()){
      if(b%BigInt(p)===0n)return [];
      if(a%BigInt(p)!==0n)for(const [i,k] of powers.entries())if(k)axes.add(i);
    }
    return axes.size>=2?[{p,axes:[...axes]}]:[];
  });
  if(!valid.length)return;
  for(const v of sectionDirections(r,f,d,true)){
    let images:bigint[][]=[],modulus=1n,profile:string|undefined,restriction:Poly|undefined;
    for(const {p:prime,axes} of valid){
      const dataMod=kernel(r,f,d,v,prime,axes,lower);
      if(!dataMod)continue;
      const {basis,free}=dataMod;
      if(basis.length===1)return 'irreducible' as const;
      const p=BigInt(prime),inv=BigInt(residueField(prime,{left:1}).inverse(Number(modulus%p)));
      if(profile!==undefined&&profile!==free.join())continue;
      profile=free.join();
      images=basis.map((row,i)=>row.map((value,j)=>{
        const a=images[i]?.[j]??0n;
        return a+modulus*((BigInt(value)+p-a%p)*inv%p);
      }));
      modulus*=p;
      const numerators=images.map(row=>trim(row.map(x=>reconstruct(x,modulus))));
      const line=restriction??=expandSection(r,f,v,0)[0].values().next().value!.poly;
      const df=derivative(line);
      // The gradient is always a solution. Its free coordinates give
      // an inexpensive exact rejection of a premature reconstruction.
      // Replace one basis vector by this known solution so neither its
      // residue (one) nor its multivariate lift needs computing.
      r.spend(d*free.length);
      const gradient=numerators.reduce<Poly>((a,b,i)=>add(a,scale(b,df[free[i]])),[]);
      if(add(gradient,df.map(negate)).length)continue;
      const pivot=free.findLastIndex(j=>df[j][0]!==0n);
      if(pivot<0)continue;
      numerators.splice(pivot,1);
      numerators.push(df);
      // The smaller pencil basis can have much larger intermediate
      // coefficients. Keep the original line lift available on failure.
      let candidate:ReturnType<typeof conicSection>,cached:Poly|undefined;
      if(pencil)try{
        candidate=conicSection(r,pencil,v,numerators);
        // A premature CRT row can pass the gradient check. An actual
        // product contradiction lets us continue the original CRT loop
        // without trying all generators of an impossible residue algebra.
        if(candidate==='outside'&&inconsistentProducts(r,line,df,numerators))continue;
      }
      catch(error){if(!(error instanceof Error)||error.constructor!==Error)throw error;}
      const conic=candidate==='outside'?undefined:candidate;
      function inverse(){
        if(!cached){
          r.spend(d*d);
          cached=checked(interpolationQuotient(line,[one],df));
        }
        return cached;
      }
      if(!conic)r.spend(d*d*numerators.length);
      const residues=conic?.residues??numerators.map(g=>g===df?[one]:checked(residueProduct(line,g,inverse())));
      let seed=17;
      // A modular candidate may still span too large a space. Reserve
      // exhaustive separation for the full rational closed-form kernel.
      const data=residueProjectors(r,conic?.modulus??line,residues,()=>integer((seed=seed*16807%2147483647)%7-3),false);
      if(!data)continue;
      // The sum of the residues of G/L is its t^(-1) coefficient at
      // infinity. For a projector that is exactly the factor degree.
      const degrees=data.projectors.reduce<Poly>((a,b,i)=>
        add(a,scale(b,divide(numerators[i][d-1]??zero,line[d]))),[]);
      return {...data,degrees,
        planeLift:(fields:Poly[],limits:number[])=>rationalPlaneLift(r,f,v,line,numerators,data.projectors,fields,limits),
        lift:(depth:number)=>conic&&depth===2?conicEuler(r,f,v,line,numerators,conic):
          lift(r,f,v,numerators,line,df,inverse(),depth)};
    }
  }
}

// Repeat the same recurrence with uX in place of uw and exact
// coefficients. Only the first depth homogeneous terms of K at t=0
// are needed for Euler reconstruction of the full multivariate factors.
function lift(r:Ring,f:P,v:number[],numerators:Poly[],line:Poly,df:Poly,inverse:Poly,depth:number){
  const source=expandSection(r,f,v,depth);
  type Layer=typeof source[number];
  // The same univariate inverse acts on every coefficient B of X.
  // For B=t^i tabulate R_i=B/L' mod L and S_i=R'_i+(B-L'R_i)/L.
  // From R_(i+1)=t R_i-cL it follows that S_(i+1)=t S_i+R_i.
  // In the last layer only R_i(0) contributes to the Euler numerator.
  // At depth two the only possible use of G_1 carries the zero
  // coefficient 2*1-2. Neither G_1 nor the auxiliary S table is needed.
  const d=line.length-1,R=[inverse],S=depth<=2?[]:[checked(add(derivative(inverse),
    quotient(add([one],extensionProduct(df,inverse).map(negate)),line)))];
  r.spend((S.length?8:4)*d*d);
  for(let i=0;i<2*d;i++){
    const c=divide(negate(R[i][d-1]??zero),line[d]);
    R.push(checked(add([zero,...R[i]],scale(line,c))));
    if(S.length)S.push(checked(add([zero,...S[i]],R[i])));
  }
  function apply(poly:Poly,table:Poly[],constantOnly=false){
    const values:Poly=[];
    for(const [i,c] of poly.entries())if(c[0]){
      const row=table[i],n=constantOnly?Math.min(row.length,1):row.length;
      r.spend(1+n);
      for(let j=0;j<n;j++)if(row[j][0]){
        while(values.length<=j)values.push(zero);
        values[j]=plus(values[j],times(c,row[j]));
      }
    }
    return checked(trim(values));
  }
  // The coefficient from x_i y_j in x y' - x' y is (j-i)x_i y_j.
  // Compute it once, skipping the zero diagonal exactly.
  function wronskian(x:Poly,y:Poly){
    const out=Array<Q>(Math.max(0,x.length+y.length-2)).fill(zero);
    for(let i=0;i<x.length;i++)if(x[i][0]){
      r.spend(y.length);
      for(let j=0;j<y.length;j++)if(j!==i&&y[j][0]){
        const [n,d]=x[i];
        const term=times([n*BigInt(j-i),d],y[j]);
        out[i+j-1]=plus(out[i+j-1],term);
      }
    }
    return trim(out);
  }
  function product(row:Layer,a:Layer,b:Layer,c:number,curl=false){
    for(const x of a.values())for(const y of b.values()){
      const powers=x.powers.map((k,i)=>k+y.powers[i]),key=powers.join();
      r.spend(1+powers.length+(curl?x.poly.length:x.poly.length*y.poly.length));
      const term=curl?wronskian(x.poly,y.poly):
        scale(extensionProduct(x.poly,y.poly),integer(c));
      if(!term.length)continue;
      const poly=checked(add(row.get(key)?.poly??[],term));
      if(!poly.length)row.delete(key);else row.set(key,{powers,poly});
      if(row.size>1200)throw new Error('截面微分展开超出项数预算');
    }
  }
  // For a coordinate line F(tv+u e_j)=L(t+u). Its first jet is
  // L' itself. Applying the inverse recovers the same numerator, and
  // the companion jet is its derivative. Keep source iteration order.
  const axis=v.filter(Boolean).length===1&&v.includes(1)?v.join():undefined;
  return numerators.map(numerator=>{
    if(numerator===df)return source.map((layer,k)=>{
      const row:P=new Map();
      if(k)for(const {powers,poly} of layer.values())if(poly[0][0])
        r.append(row,powers,times(integer(k),poly[0]));
      return row;
    });
    const powers=v.map(()=>0);
    const g:Layer[]=[new Map([[powers.join(),{powers,poly:numerator}]])],h:Layer[]=[];
    const euler:P[]=[new Map()];
    for(let k=1;k<=depth;k++){
      const b:Layer=new Map(),next:Layer=new Map(),step:Layer=new Map(),row:P=new Map();
      if(k===1&&axis){
        for(const [key,{powers,poly}] of source[1]){
          const along=key===axis;
          r.spend(along?numerator.length:1+poly.length*numerator.length);
          b.set(key,{powers,poly:along?numerator:checked(extensionProduct(poly,numerator))});
        }
      }else for(let i=1;i<=k;i++){
        if(2*i!==k)product(b,source[i],g[k-i],2*i-k);
        if(i<k)product(b,source[i],h[k-i-1],1,true);
      }
      for(const [key,{powers,poly}] of b){
        const along=k===1&&key===axis;
        const value=along?poly:apply(poly,R,k===depth);
        if(value[0]?.[0])r.append(row,powers,value[0]);
        if(k===depth)continue;
        if(value.length)next.set(key,{powers,poly:value});
        if(!S.length)continue;
        const part=checked(along?derivative(poly):scale(apply(poly,S),[1n,BigInt(k)]));
        if(part.length)step.set(key,{powers,poly:part});
      }
      h.push(next);g.push(step);euler.push(row);
    }
    return euler;
  });
}
