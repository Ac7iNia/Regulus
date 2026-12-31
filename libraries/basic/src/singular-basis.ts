import type {Equation,HomogeneousInput} from '@projective3d/contracts';
import {coefficient,encode,plus,Ring,times,univariate as u,zero,type Polynomial,type Rational as Q} from '@projective3d/library';
import {axes,pair,rational,type Complex,type FormArithmetic} from './singular-polynomial.ts';
import {degree} from './singular-expansion.ts';

const zeros=(n:number)=>Array<Q>(n).fill(zero);
const bound=1n<<4096n;
function check(q:Q){
  if(q[0]<=-bound||q[0]>=bound||q[1]>=bound)throw new Error('局部换基系数超出预算');
  return q;
}

// Only 3x3 or 4x4 endomorphisms are involved. Stream the equations into
// a row echelon basis so the number of rows need not grow with degree.
function nullspace(r:Ring,n:number,rows:Iterable<Q[]>,stopAtScalar=false){
  const pivots=new Map<number,Q[]>();
  for(const row of rows){
    r.spend(n);
    for(let i=0;i<n;i++){
      if(!row[i][0])continue;
      const prev=pivots.get(i);
      if(!prev){
        const pivot=row[i];
        for(let j=i;j<n;j++)if(row[j][0])row[j]=check(u.divide(row[j],pivot));
        pivots.set(i,row);
        break;
      }
      const factor=row[i];
      r.spend(n-i);
      for(let j=i;j<n;j++)if(prev[j][0])row[j]=check(u.difference(row[j],times(factor,prev[j])));
    }
    if(stopAtScalar&&pivots.size===n-1)return [];
  }
  const result:Q[][]=[];
  for(let k=0;k<n;k++)if(!pivots.has(k)){
    const x=zeros(n);x[k]=u.one;
    for(let i=n-1;i>=0;i--){
      const row=pivots.get(i);
      if(!row)continue;
      for(let j=i+1;j<n;j++)if(x[j][0]&&row[j][0])x[i]=check(u.difference(x[i],times(row[j],x[j])));
    }
    result.push(x);
  }
  return result;
}

function characteristic(a:Q[][],cols=a.map((_,j)=>j)):u.Poly{
  const i=a.length-cols.length;
  if(!cols.length)return [u.one];
  let sum:u.Poly=[];
  for(const [k,j] of cols.entries()){
    if(!a[i][j][0]&&j!==i)continue;
    const term=u.product(i===j?[a[i][j],u.negate(u.one)]:[a[i][j]],characteristic(a,cols.filter(h=>h!==j)));
    sum=u.add(sum,k%2?term.map(u.negate):term);
  }
  return sum;
}

// The row space of the coefficients of dF_d is the smallest space of
// linear forms on which the homogeneous layer F_d depends. If the
// spaces are complementary, each layer is a separate weighted block.
// In three variables each proper block is unary or binary. Check that
// its gradient has isolated support before applying weighted Euler.
export function separatedOrders(r:Ring,f:Polynomial){
  const n=r.names.length;
  if(n!==3)return;
  const groups=new Map<number,Map<string,Q[]>>();
  for(const {powers,value} of f.values()){
    const d=degree(powers);
    if(!groups.has(d))groups.set(d,new Map());
    if(groups.size>n||d>128)return;
    const rows=groups.get(d)!;
    for(let i=0;i<n;i++)if(powers[i]){
      const p=powers.slice();p[i]--;
      const key=p.join();
      if(!rows.has(key))rows.set(key,zeros(n));
      rows.get(key)![i]=times(value,[BigInt(powers[i]),1n]);
    }
  }
  if(groups.size<2)return;
  let mu=1,sign=0;
  const basis:Q[][]=[];
  for(const [d,group] of groups){
    const rows=[...group.values()];
    const rank=n-nullspace(r,n,rows.map(row=>row.slice())).length;
    if(!rank||rank>2||basis.length+rank>n)return;
    const first=rows[0],i=first.findIndex(q=>!!q[0]);
    basis.push(first);
    const axis=(k:number,j:number)=>f.get(r.names.map((_,l)=>l===i?k:l===j?d-k:0).join())?.value??zero;
    if(rank===2){
      const minor=(row:Q[])=>row.findIndex((q,j)=>u.compare(times(first[i],q),times(first[j],row[i]))!==0n);
      const other=rows.find(row=>minor(row)>=0)!;
      basis.push(other);
      const j=minor(other);
      const binary=u.trim(Array.from({length:d+1},(_,k)=>axis(k,j)));
      const {factors,roots}=u.decompose(binary);
      if(binary.length<d||factors.some(t=>t.multiplicity!==1))return;
      if(binary.length===d||roots.length)sign=3;
    }
    sign|=d%2?3:axis(d,-1)[0]>0n?1:2;
    mu*=(d-1)**rank;
  }
  if(basis.length!==n||nullspace(r,n,basis).length)return;
  return {mu,definite:sign!==3};
}

// In a direct sum F(U)+G(V), the projectors onto the two variable
// spaces satisfy H A = A^t H coefficient by coefficient. Find common
// rational eigenspaces of these endomorphisms. Keep a partition only
// after checking every mixed second derivative vanishes identically.
function split(r:Ring,n:number,hessians:Q[][][]){
  function* constraints(){
    for(const h of hessians)for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
      const row=zeros(n*n);
      for(let k=0;k<n;k++){
        row[k*n+j]=h[i][k];
        row[k*n+i]=u.negate(h[j][k]);
      }
      yield row;
    }
  }
  const center=nullspace(r,n*n,constraints(),true);
  if(center.length<2||center.length>n)return;
  type Space={rows:Q[][];basis:Q[][]};
  let spaces:Space[]=[{rows:[],basis:nullspace(r,n,[])}];
  for(const vector of center){
    const a=Array.from({length:n},(_,k)=>vector.slice(k*n,(k+1)*n));
    const values=u.rationalRoots(characteristic(a));
    if(values.length<2)continue;
    const next:Space[]=[];
    for(const space of spaces)for(const lambda of values){
      const rows=[...space.rows,...a.map((row,i)=>row.map((q,j)=>j===i?u.difference(q,lambda):q))];
      const basis=nullspace(r,n,rows.map(row=>row.slice()));
      if(basis.length)next.push({rows,basis});
    }
    if(next.reduce((s,x)=>s+x.basis.length,0)!==n)continue;
    spaces=next;
    if(spaces.every(s=>s.basis.length<=2))break;
  }
  if(spaces.some(s=>s.basis.length>2))return;
  const columns=spaces.sort((a,b)=>b.basis.length-a.basis.length).flatMap(s=>s.basis);
  if(nullspace(r,n,columns.map(c=>c.slice())).length)return;
  for(const a of columns.slice(0,2))for(const b of columns.slice(2))for(const h of hessians){
    let s=zero;
    r.spend(n*n);
    for(let i=0;i<n;i++)if(a[i][0])for(let j=0;j<n;j++)if(b[j][0]&&h[i][j][0])
      s=check(plus(s,times(h[i][j],times(a[i],b[j]))));
    if(s[0])return;
  }
  return columns;
}

export function mixedBasis(source:Equation,plane:Equation|undefined,ops:FormArithmetic){
  const d=source.degree;
  if(d<4||d>36||plane&&plane.terms.length!==1||source.terms.length>800||
    source.terms.some(t=>t.coefficient.length>256||!rational.test(t.coefficient)))return;
  const dropped=plane?.terms[0].powers.indexOf(1),active=axes.filter(i=>i!==dropped);
  const n=active.length,r=new Ring(active.map(i=>'x'+i));
  const terms=source.terms.filter(t=>dropped===undefined||!t.powers[dropped])
    .map(t=>({powers:active.map(i=>t.powers[i]),value:coefficient(t.coefficient)}));
  const hessians=new Map<string,Q[][]>();
  for(const {powers,value} of terms)for(let i=0;i<n;i++)if(powers[i])for(let j=i;j<n;j++){
    const factor=powers[i]*(powers[j]-Number(i===j));
    if(!factor)continue;
    const p=powers.slice();p[i]--;p[j]--;
    const key=p.join();
    let h=hessians.get(key);
    if(!h){h=active.map(()=>zeros(n));hessians.set(key,h);}
    h[i][j]=h[j][i]=times(value,[BigInt(factor),1n]);
  }
  const columns=split(r,n,[...hessians.values()]);
  if(!columns)return;
  // Restrict directly to each binary subspace. By homogeneity and the
  // mixed-derivative check above their sum is the entire pullback.
  const form:Equation['terms'][number][]=[];
  for(const k of [0,2]){
    const cache=active.map((_,i)=>[[u.one],u.trim([columns[k][i],columns[k+1]?.[i]??zero])]);
    let sum:u.Poly=[];
    for(const {powers,value} of terms){
      let row=[value];
      for(let i=0;i<n&&row.length;i++)if(powers[i]){
        const v=cache[i];
        while(v.length<=powers[i]){
          r.spend(2*v.length);
          v.push(u.product(v.at(-1)!,v[1]).map(check));
        }
        r.spend(row.length*v[powers[i]].length);
        row=u.product(row,v[powers[i]]).map(check);
      }
      sum=u.add(sum,row).map(check);
    }
    sum.forEach((q,j)=>{
      if(q[0])form.push({powers:axes.map(i=>i===active[k]?d-j:i===active[k+1]?j:0),coefficient:encode(q)});
    });
  }
  const restore=(p:HomogeneousInput):HomogeneousInput=>{
    const result:[Complex,Complex,Complex,Complex]=[['0','0'],['0','0'],['0','0'],['0','0']];
    for(const [i,axis] of active.entries()){
      let a='0',b='0';
      for(const [j,col] of columns.entries()){
        const [x,y]=pair(p[active[j]]),c=encode(col[i]);
        a=ops.add(a,ops.mul(c,x));b=ops.add(b,ops.mul(c,y));
      }
      result[axis]=[a,b];
    }
    return result;
  };
  return {equation:{degree:d,terms:form},restore};
}
