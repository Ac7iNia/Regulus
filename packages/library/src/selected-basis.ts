import {fraction,gcd,plus,times} from './polynomial.ts';
import {add,divide,divRem,negate,one,rootTest,scale,trim,zero,type Interval,type Poly} from './roots.ts';
import {rationalOrbits} from './selected-factor.ts';
import {residueProduct} from './selected-quotient.ts';
import {fromSums,sums} from './selected-join.ts';
import {radicalIntersection} from './selected-radical-sum.ts';

type CommonImage={left:Poly;right:Poly};
type Pivot={index:number;row:bigint[];bits:number};
type Meter={work:number;storage:number};
function unsupported():never{
  throw new Error('无法在预算内认证所选数域的交域基或原始元');
}
const width=(x:bigint)=>x?(x<0n?-x:x).toString(2).length:0;
function charge(budget:Meter,operations:number){
  if((budget.work-=operations)<0)unsupported();
}
const height=(p:Poly)=>p.reduce((h,[x,y])=>Math.max(h,width(x),width(y)),0);
function save(budget:Meter,bits:number){
  if((budget.storage-=bits)<0)unsupported();
}
function keep(budget:Meter,p:Poly){
  save(budget,p.reduce((s,[x,y])=>s+width(x)+width(y),0));
}
// Count nonzero products and the possible long-division rows at actual
// widths. Every row scans n coefficients. A binomial has no cascading
// substitutions, so its row count cannot exceed the product support.
function multiply(f:Poly,p:Poly,x:Poly,budget:Meter){
  const n=f.length-1;
  const support=(q:Poly)=>q.reduce((s,[v])=>s+Number(!!v),0);
  const products=support(p)*support(x);
  const rows=Math.max(0,p.length+x.length-1-n);
  const reductions=f.slice(1,-1).some(q=>q[0])?rows:Math.min(rows,products);
  charge(budget,(n+products+n*reductions)*(1+Math.ceil((height(f)+height(p)+height(x))/64)));
  return residueProduct(f,p,x);
}
function denominator(p:Poly){
  let d=1n;
  for(const [x,y] of p){
    d=d/gcd(d,y)*y;
    if(width(x)>8192||width(d)>8192)unsupported();
  }
  return d;
}
function measure(row:bigint[]){
  let bits=0;
  for(const v of row)bits=Math.max(bits,width(v));
  if(bits>16384)unsupported();
  return bits;
}
// A substitution of the leading power drops the degree by at least
// n - deg(f - X^n). Bound expansion before rational multiplication can
// enter the generic long-division fallback. Binomials take a single step.
function checkReduction(f:Poly,maxDegree:number){
  const n=f.length-1,d=denominator(f);
  let last=0,height=0;
  for(let i=0;i<n;i++)if(f[i][0]){
    last=i;
    height=Math.max(height,width(f[i][0]));
  }
  const depth=Math.ceil((maxDegree-n+1)/(n-last));
  if(depth*(height+width(d)+9)>65536)unsupported();
}

// Each residual is an integer linear combination of the original
// columns. Append the combination to the residual and make the entire
// row primitive after each elimination. A zero residual gives an exact
// relation with nonzero last coefficient, even for rational inputs.
function echelon(n:number,count:number,budget:Meter){
  const pivots:Pivot[]=[];
  return (p:Poly,j:number,insert=true)=>{
    charge(budget,n+count+pivots.length);
    const d=denominator(p);
    const row=Array<bigint>(n+count).fill(0n);
    p.forEach(([a,b],i)=>row[i]=a*(d/b));
    row[n+j]=d;
    let bits=measure(row);
    for(const pivot of pivots){
      const u=row[pivot.index];
      if(!u)continue;
      charge(budget,row.length*(1+Math.ceil((bits+pivot.bits)/64)));
      const v=pivot.row[pivot.index],g=gcd(u,v),a=v/g,b=u/g;
      let content=0n;
      for(let i=0;i<row.length;i++){
        row[i]=row[i]*a-pivot.row[i]*b;
        if(content!==1n)content=gcd(content,row[i]);
      }
      if(content>1n)for(let i=0;i<row.length;i++)row[i]/=content;
      bits=measure(row);
    }
    const index=row.findIndex(x=>!!x);
    if(index<0)unsupported();
    if(index>=n){
      const v=row.slice(n,n+j+1).map(u=>fraction(u,row[n+j]));
      denominator(v);
      return v;
    }
    if(insert){
      save(budget,row.reduce((s,v)=>s+width(v),0));
      pivots.push({index,row,bits});
    }
  };
}

function powers(f:Poly,x:Poly,budget:Meter){
  const n=f.length-1,reduce=echelon(n,n+1,budget),columns:Poly[]=[];
  let p:Poly=[one];
  for(let j=0;j<=n;j++){
    const minimal=reduce(p,j);
    if(minimal){
      const project=(v:Poly)=>{
        const r=reduce(v,n,false);
        if(r)return trim(r.slice(0,-1).map(negate));
      };
      return {columns,minimal,project};
    }
    columns.push(p);
    keep(budget,p);
    p=multiply(f,p,x,budget);
  }
  return unsupported();
}
// First dependence of 1,x,... in Q[T]/f. This also works for a
// square-free product: the relation vanishes on every projection.
export function coordinateRelation(f:Poly,x:Poly){
  checkReduction(f,2*f.length-4);
  return powers(f,x,{work:500000,storage:500000}).minimal;
}
function basisOfIntersection(n:number,left:Poly[],right:Poly[],budget:Meter){
  const a=left.length,reduce=echelon(n,a+right.length,budget);
  for(const [i,p] of left.entries())if(reduce(p,i))unsupported();
  const basis:CommonImage[]=[];
  for(const [j,p] of right.entries()){
    const relation=reduce(p,a+j);
    if(relation)basis.push({left:trim(relation.slice(0,a).map(negate)),right:relation.slice(a)});
  }
  if(!basis.length||a%basis.length||right.length%basis.length)unsupported();
  return basis;
}

const weightAt=(i:number)=>i%2?(i+1)/2:-i/2;

// Close a small set of coordinates under multiplication, in the whole
// quotient Q[T]/F. Each newly appended row must also be multiplied by
// the current generator. Earlier generators commute with it, so their
// invariant span remains invariant. No irreducibility assumption here.
export function coordinateAlgebra(f:Poly,values:Poly[]){
  const n=f.length-1,budget={work:500_000,storage:500_000};
  checkReduction(f,2*n-2);
  const rows:Poly[]=[[one]],pivots:Poly[]=[];
  pivots[0]=rows[0];
  const eliminate=(p:Poly,k:number)=>{
    if(!p[k]?.[0]||!pivots[k])return p;
    charge(budget,n*(1+Math.ceil((height(p)+height(pivots[k]))/64)));
    const r=add(p,scale(pivots[k],negate(p[k])));
    if(height(r)>512)unsupported();
    return r;
  };
  for(const p of values)if(p.length>1){
    // Remove scale and translation before taking powers. Large scalar
    // content returns only in the final inverse map.
    const x=scale([zero,...p.slice(1)],divide(one,p.at(-1)!));
    if(height(x)>64)return;
    for(let i=0;i<rows.length;i++){
      let v=multiply(f,rows[i],x,budget);
      for(let k=v.length-1;k>=0;k--)v=eliminate(v,k);
      if(!v.length)continue;
      if(2*(rows.length+1)>n)return;
      const row=scale(v,divide(one,v.at(-1)!));
      if(height(row)>256)return;
      keep(budget,row);
      pivots[row.length-1]=row;
      rows.push(row);
    }
  }
  // Reduced echelon form with highest-degree pivots is independent
  // of the order, translation and scale of the supplied coordinates.
  const d=rows.length;
  if(d<2||n%d)return;
  const basis:Poly[]=[];
  for(let i=1;i<n;i++)if(pivots[i]){
    let row=pivots[i];
    for(let k=i-1;k>0;k--)row=eliminate(row,k);
    pivots[i]=row;
    basis.push(row);
  }
  for(let trial=0;trial<=(d-1)*(d-2);trial++){
    charge(budget,d*n);
    const w=fraction(BigInt(weightAt(trial)));
    const b=basis.reduceRight<Poly>((a,v)=>add(scale(a,w),v),[]);
    if(height(b)>64)return;
    const {minimal,project}=powers(f,b,budget);
    if(minimal.length!==d+1)continue;
    if(height(minimal)>256)return;
    const maps=values.map(project);
    if(maps.every((p):p is Poly=>!!p))return {b,f:minimal,maps};
  }
}

// For v in the d-dimensional intersection E inside K, the traces of
// powers over E are the ambient traces divided by [K:E]. The resulting
// characteristic polynomial is min(v)^[E:Q(v)]. A simple root therefore
// proves full power rank without constructing very tall integer minors.
function primitivePolynomial(f:Poly,v:Poly,d:number,budget:Meter){
  const n=f.length-1;
  if(d<8||n*(height(f)+1)>8192||[...f,...v].some(q=>q[1]!==1n)){
    const {minimal}=powers(f,v,budget);
    if(minimal.length===d+1)return minimal;
    return;
  }
  charge(budget,n*n*(1+Math.ceil(n*(height(f)+1)/64)));
  const traces=sums(f,n-1),moments=[fraction(BigInt(d))],cols:Poly[]=[[one]];
  denominator(traces);
  for(let j=1;j<=d;j++){
    const p=multiply(f,cols[j-1],v,budget);
    denominator(p);
    keep(budget,p);
    cols.push(p);
    const t=p.reduce((a,c,i)=>plus(a,times(c,traces[i])),fraction(0n));
    const q=fraction(t[0],t[1]*BigInt(n/d));
    if(q[1]!==1n||(1+Math.ceil(width(q[0])/j))*d>65536)unsupported();
    moments.push(q);
  }
  charge(budget,(d*d+3*d*n)*(1+Math.ceil(height(moments)/64)));
  const h=fromSums(moments);
  denominator(h);
  let value:Poly=[],derivative:Poly=[];
  for(let j=0;j<=d;j++){
    value=add(value,scale(cols[j],h[j]));
    if(j)derivative=add(derivative,scale(cols[j-1],times(h[j],fraction(BigInt(j)))));
  }
  if(value.length)unsupported();
  if(derivative.length)return h;
}
function primitiveElement(f:Poly,basis:CommonImage[],columns:Poly[],budget:Meter){
  const start=basis.length===1?0:1;
  // Fix one embedding of the degree-d intersection. Every nonprimitive
  // candidate agrees with it under some other embedding. Each of those
  // d-1 equalities is a nonzero polynomial of degree <= d-2 in k,
  // because the constant and the remaining b_i span the entire field.
  const d=basis.length;
  for(let trial=0;trial<=(d-1)*(d-2);trial++){
    const s=fraction(BigInt(weightAt(trial)));
    charge(budget,3*d*(f.length-1));
    const combined=(key:keyof CommonImage)=>{
      let p:Poly=[];
      for(let i=basis.length-1;i>=start;i--){
        p=add(scale(p,s),basis[i][key]);
        denominator(p);
      }
      return p;
    };
    const left=combined('left'),right=combined('right');
    let v:Poly=[];
    for(const [i,c] of left.entries())if(c[0]){
      v=add(v,scale(columns[i],c));
      denominator(v);
    }
    const minimal=primitivePolynomial(f,v,d,budget);
    if(minimal)return {primitive:{left,right},minimal};
  }
  return unsupported();
}

function compositum(f:Poly,x:Poly,y:Poly,budget:Meter){
  // Each other embedding of Q(x,y) can agree with the fixed one on
  // x+k*y for at most one k. Its degree is at most the ambient degree.
  for(let trial=1;trial<f.length;trial++){
    const weight=weightAt(trial);
    charge(budget,f.length-1);
    const t=add(x,scale(y,fraction(BigInt(weight))));
    denominator(t);
    const {minimal,project}=powers(f,t,budget);
    const left=project(x),right=project(y);
    // These two preimages prove Q(t)=Q(x,y). In particular there is no
    // assumption of linear disjointness over Q(x) intersect Q(y).
    if(left&&right)return {weight,minimal,left,right};
  }
  return unsupported();
}

// Give the explicit common radicals the same ascending monic pivots on
// the right as the general elimination. Apply each operation on both
// sides, keeping the equality of the two images.
function radicalBasis(rows:CommonImage[],budget:Meter){
  const pivots:CommonImage[]=[];
  for(const row of rows){
    let {left,right}=row;
    while(right.length){
      const pivot=pivots[right.length-1],c=right.at(-1)!;
      charge(budget,(left.length+right.length)*(1+Math.ceil((height(left)+height(right))/64)));
      if(!pivot){
        const a=divide(one,c);
        pivots[right.length-1]={left:scale(left,a),right:scale(right,a)};
        break;
      }
      left=add(left,scale(pivot.left,negate(c)));
      right=add(right,scale(pivot.right,negate(c)));
      denominator(left);
      denominator(right);
    }
    if(!right.length)unsupported();
  }
  return pivots.filter(Boolean);
}

// A square-free defining equation is insufficient here. Take only a
// proved irreducible factor containing the selected root. Inside this
// field, every first dependence of powers is a minimal polynomial.
export function intersectionCertificate(modulus:Poly,interval:Interval,left:Poly,right:Poly){
  if(modulus.length===65||modulus.length===129)try{
    const proof=radicalIntersection({f:modulus,interval},left,right,{sums,fromSums});
    if(proof){
      const budget={work:64_000_000,storage:64_000_000};
      const basis=radicalBasis(proof.basis,budget);
      for(const p of [proof.leftMinimal,proof.rightMinimal,proof.minimal,proof.joint.minimal,
        ...[...basis,proof.primitive,proof.joint].flatMap(v=>[v.left,v.right])]){
        denominator(p);
        keep(budget,p);
      }
      return structuredClone({...proof,basis});
    }
  }catch{/* A failed radical certificate leaves the general proof available. */}
  let remaining=80_000_000;
  const spend=(used:number)=>{remaining-=used;};
  let parts=rationalOrbits(modulus,spend,remaining);
  if(!parts){
    // Bad reduction at every preferred prime says nothing about the
    // field. Prove irreducibility of the *existing* chart under the
    // unused allowance. This fallback cannot change its selected factor.
    const proof=rationalOrbits(modulus,spend,remaining,true);
    if(proof?.length===1)parts=proof;
  }
  const selected=parts?.filter(p=>rootTest(p)(interval));
  if(selected?.length!==1)unsupported();
  const f=selected[0],budget={work:64_000_000,storage:64_000_000};
  checkReduction(f,Math.max(2*f.length-4,left.length-1,right.length-1));
  const checked=(p:Poly)=>{
    denominator(p);
    const q=divRem(p.slice(),f).r;
    denominator(q);
    return q;
  };
  const x=checked(left),y=checked(right);
  const a=powers(f,x,budget),b=powers(f,y,budget);
  const basis=basisOfIntersection(f.length-1,a.columns,b.columns,budget);
  return {leftMinimal:a.minimal,rightMinimal:b.minimal,basis,
    ...primitiveElement(f,basis,a.columns,budget),joint:compositum(f,x,y,budget)};
}
