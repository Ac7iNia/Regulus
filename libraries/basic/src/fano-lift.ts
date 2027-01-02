import type {ExactComplexInput as Z} from '@projective3d/contracts';
import {complexCoordinates,fraction,quadraticPairs,Ring,univariate as poly,type Polynomial} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';

const mod=(a:bigint,n:bigint)=>(a%n+n)%n;
function inverse(x:bigint,n:bigint){
  let a=n,b=mod(x,n),u=0n,v=1n;
  while(b){
    const k=a/b;
    [a,b]=[b,a-k*b];
    [u,v]=[v,u-k*v];
  }
  if(a!==1n)throw new Error('直线提升的系数不是局部单位');
  return mod(u,n);
}

// Rational reconstruction is only a proposal. Keep the congruence
// after reducing the fraction, including when the modulus is composite.
function recover(value:bigint,n:bigint,p:bigint){
  let a=n,b=value,u=0n,v=1n;
  while(2n*b*b>n){
    const k=a/b;
    [a,b]=[b,a-k*b];[u,v]=[v,u-k*v];
  }
  if(2n*v*v>n||v%p===0n)return;
  const q=fraction(b,v);
  if((q[0]-q[1]*value)%n===0n)return q;
}

// The Jacobian acts on four copies of the residue algebra. Eliminate
// in a power basis instead of assuming any splitting over the prime
// field. A unit minor of full column rank is necessary for this path.
function corrections(r:Ring,rows:bigint[][],size:number,n:bigint,p:bigint){
  if(rows.length<size)return;
  for(let i=0;i<size;i++){
    const j=rows.findIndex((row,k)=>k>=i&&row[i]%p!==0n);
    if(j<0)return;
    [rows[i],rows[j]]=[rows[j],rows[i]];
    const pivot=rows[i],scale=inverse(pivot[i],n);
    for(let h=i;h<=size;h++)pivot[h]=mod(pivot[h]*scale,n);
    r.spend((size-i+1)*rows.length);
    for(let k=0;k<rows.length;k++)if(k!==i&&rows[k][i]){
      const row=rows[k],c=row[i];
      for(let h=i;h<=size;h++)row[h]=mod(row[h]-pivot[h]*c,n);
    }
  }
  if(rows.slice(size).some(row=>row[size]))return false;
  return rows.slice(0,size).map(row=>row[size]);
}

// Each equation must vanish in Q[t]/h. An unchanged parameter t in
// one coordinate separates the m roots. The monic h and all coordinates
// specialise to the original maps because recovery checked congruences.
function verify(r:Ring,system:Polynomial[],h:poly.Poly,map:poly.Poly[]){
  const mul=(a:poly.Poly,b:poly.Poly)=>poly.divRem(poly.product(a,b),h).r;
  const powers=map.map(a=>[[poly.one],a]);
  for(const f of system){
    let sum:poly.Poly=[];
    for(const {value,powers:exponents} of f.values()){
      if(axes.some(j=>exponents[j]&&!map[j].length)){
        r.spend(1);continue;
      }
      r.spend(1+exponents.reduce((x,y)=>x+y,0)*h.length);
      let term=[value];
      for(const j of axes)if(exponents[j]){
        const row=powers[j];
        while(row.length<=exponents[j])row.push(mul(row.at(-1)!,row[1]));
        term=mul(term,row[exponents[j]]);
      }
      sum=poly.add(sum,term);
    }
    if(sum.length)return false;
  }
  return true;
}

export function decodeFibre(h:poly.Poly,map:poly.Poly[],projected?:Ring):Z[][]|undefined{
  const {roots,factors}=poly.decompose(h);
  if(factors.length!==1||factors[0].multiplicity!==1)return;
  const extract=poly.isolatedCoordinates(factors,map);
  const result:Z[][]=[];
  for(const {interval:[l,r]} of roots){
    const q=poly.compare(l,r)?extract(1,poly.encode(l),poly.encode(r)):map.map(z=>poly.encode(poly.valueAt(z,l)));
    if(!q)return;
    result.push(q);
  }
  if(factors[0].nonReal){
    const options=projected?{mode:'extended' as const,ring:projected}:undefined;
    const nonreal=options&&h.length>=6&&h.length<=7?quadraticPairs(h,factors[0],map,options):
      complexCoordinates(factors[0],map,true,options);
    for(const root of nonreal)result.push(root.coordinates);
  }
  if(result.length===h.length-1)return result;
}

// Hensel lift the entire square-free special fibre in its *open*
// Grassmann chart. The zero coordinates of a Schubert cell may start
// moving at the very next precision. A point uses h=t and constant maps.
export function liftResidues(r:Ring,system:Polynomial[],p:bigint,monic:number[],initial:number[][],
    weights?:number[],verifiedSimple=false):Z[][]|undefined{
  const m=monic.length-1;
  const parameter=m===1?-1:initial.findIndex(a=>!a[0]&&a[1]===1);
  if(m>1&&parameter<0&&!weights)return;
  let h=monic.map(BigInt),n=p;
  const blank=()=>Array<bigint>(m).fill(0n);
  let map=initial.map(a=>blank().map((_,i)=>BigInt(a[i]??0)));
  const derivative=(row:bigint[])=>row.slice(1).map((v,i)=>v*BigInt(i+1));
  function reconstruction(){
    const result=[h,...map].map(row=>row.map(x=>recover(x,n,p)));
    if(result.some(row=>row.some(q=>!q)))return;
    const [f,...coordinates]=result.map(row=>poly.trim(row.map(q=>q!)));
    if(weights){
      const t=coordinates.reduce<poly.Poly>((s,q,j)=>poly.add(s,poly.scale(q,[BigInt(weights[j]),1n])),[]);
      if(t.length!==2||t[0][0]||poly.compare(t[1],poly.one))return;
    }
    if(verify(r,system,f,coordinates))return decodeFibre(f,coordinates,weights?r:undefined);
  }
  // Only the polar route has already checked full chart rank at each
  // residue point. For it, a single good prime can suffice for a small
  // rational univariate representation, even for a dense surface.
  if(weights&&verifiedSimple){
    const candidate=reconstruction();
    if(candidate)return candidate;
  }
  for(let step=0;step<7;step++){
    const next=n*n;
    const mul=(a:bigint[],b:bigint[])=>{
      const q=Array<bigint>(2*m-1).fill(0n);
      a.forEach((x,i)=>b.forEach((y,j)=>{q[i+j]+=x*y;}));
      for(let k=q.length-1;k>=m;k--){
        const t=q[k]%next;
        for(let i=0;i<m;i++)q[k-m+i]-=t*h[i];
      }
      return q.slice(0,m).map(x=>mod(x,next));
    };
    const one=blank();one[0]=1n;
    const powers=map.map(row=>[one,row]);
    const rows:bigint[][]=[];
    for(const f of system){
      const value=blank(),gradient=axes.map(blank);
      r.spend((f.size+1)*m*m*(step+1));
      for(const {value:[a,b],powers:exp} of f.values()){
        const coefficient=b===1n?a:mod(a*inverse(b,next),next);
        const term=(axis:number)=>{
          let product=one;
          for(const j of axes){
            const degree=exp[j]- +(axis===j);
            if(!degree)continue;
            const table=powers[j];
            while(table.length<=degree)table.push(mul(table.at(-1)!,table[1]));
            product=product===one?table[degree]:mul(product,table[degree]);
          }
          return product;
        };
        term(-1).forEach((t,i)=>{value[i]+=coefficient*t;});
        for(const j of axes)if(exp[j]){
          const scale=coefficient*BigInt(exp[j]);
          term(j).forEach((t,i)=>{gradient[j][i]+=scale*t;});
        }
      }
      if(value.some(t=>t%n!==0n))return;
      const columns=gradient.flatMap(g=>{
        const block=[g.map(t=>mod(t,n))];
        for(let j=1;j<m;j++){
          const u=block[j-1];
          block.push(u.map((_,i)=>mod((u[i-1]??0n)-u[m-1]*h[i],n)));
        }
        return block;
      });
      for(let i=0;i<m;i++)rows.push([...columns.map(c=>c[i]),mod(-value[i]/n,n)]);
    }
    const change=corrections(r,rows,4*m,n,p);
    // For one simple residue point four equations have an invertible
    // Jacobian, hence a unique integral lift even after field extension.
    // A contradiction in another equation excludes that point. For a
    // block it might exclude only some roots, so leave it unresolved.
    if(!change)return change===false&&m===1?[]:undefined;
    const delta=axes.map(j=>change.slice(j*m,(j+1)*m));
    // Restoring the separating linear form t after t -> t+n*delta
    // subtracts n*delta times each derivative modulo n². The change
    // in t is the same linear combination of the four corrections.
    // The coordinate representatives agree with T only modulo n.
    // Include their integer carry before applying the differential.
    const motion=weights?blank().map((_,i)=>{
      const value=weights.reduce((s,w,j)=>s+BigInt(w)*(map[j][i]+n*delta[j][i]),i===1?-1n:0n);
      if(value%n)throw new Error('直线提升的分离参数同余校验失败');
      return mod(value/n,n);
    }):delta[parameter];
    function update(row:bigint[],correction:bigint[]){
      const shift=motion?mul(derivative(row),motion):blank();
      return correction.map((v,i)=>mod(row[i]+n*(v-shift[i]),next));
    }
    map=map.map((row,j)=>update(row,delta[j]));
    h=[...update(h,blank()),1n];
    n=next;
    const candidate=reconstruction();
    if(candidate)return candidate;
  }
}
