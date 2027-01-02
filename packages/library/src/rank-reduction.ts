import {fraction,gcd,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import type {Pair,PolynomialMatrix} from './polynomial-matrix.ts';

type Row=Map<number,Pair>;
type Budget={left:number};
const limit=1n<<2048n;
const tooBig=(x:bigint)=>x<=-limit||x>=limit;
const small=1n<<96n;

// A denominator introduced by row clearing is nonzero everywhere on the
// original domain. Remove it only if every coefficient and RHS component
// divides exactly. The matrix's independent source-pole list stays intact.
export function cancelRowScales(matrix:PolynomialMatrix){
  const {large,rows,rowFactors,ring}=matrix;
  if(!large||!rowFactors.some(row=>row.length))return {rows,rowFactors};
  let left=4096;
  const remaining=rowFactors.map(row=>row.slice());
  const result=rows.map((row,i)=>{
    for(const factor of rowFactors[i]){
      if((left-=row.size*factor.size)<0)break;
      const reduced:Row=new Map();
      for(const [j,[a,b]] of row){
        if((left-=a.size+b.size)<0)break;
        const x=ring.divide(a,[factor]);
        if(x.r.size)break;
        const y=ring.divide(b,[factor]);
        if(y.r.size)break;
        reduced.set(j,[x.q[0],y.q[0]]);
      }
      if(reduced.size===row.size){
        row=reduced;
        remaining[i].splice(remaining[i].indexOf(factor),1);
      }
    }
    return row;
  });
  return {rows:result,rowFactors:remaining};
}

// Exact Gauss-Jordan on the horizontally concatenated coefficient matrices.
// Clearing denominators and pivoting take place over Q(i), independently
// of the parameters. The same invertible row operations therefore apply to
// every specialization, including points where a coefficient form vanishes.
export function eliminateGaussian(a:bigint[][],budget:Budget,rankOnly=false){
  let rank=0,u=1n,v=0n;
  const width=a[0].length;
  for(let j=0;j<width&&rank<a.length;j+=2){
    const r=a.findIndex((row,i)=>i>=rank&&!!(row[j]||row[j+1]));
    if(r<0)continue;
    [a[r],a[rank]]=[a[rank],a[r]];
    const pivot=a[rank],x=pivot[j],y=pivot[j+1],norm=u*u+v*v;
    const weight=x>-small&&x<small&&y>-small&&y<small?1:
      Math.ceil(Math.max(x.toString(2).length,y.toString(2).length)/96);
    for(let i=rankOnly?rank+1:0;i<a.length;i++)if(i!==rank){
      const row=a[i],f=row[j],g=row[j+1];
      if(!f&&!g&&x===u&&y===v)continue;
      if((budget.left-=weight*width/2)<0)return;
      for(let k=rankOnly?j+2:0;k<width;k+=2){
        const b=row[k],c=row[k+1],p=pivot[k],q=pivot[k+1];
        if(!b&&!c&&(!(f||g)||!(p||q)))continue;
        const real=x*b-y*c-f*p+g*q,imaginary=x*c+y*b-f*q-g*p;
        const h=v?real*u+imaginary*v:real,l=v?imaginary*u-real*v:imaginary,d=v?norm:u;
        const z=h/d,w=l/d;
        if(z*d!==h||w*d!==l||tooBig(z)||tooBig(w))return;
        row[k]=z;row[k+1]=w;
      }
    }
    u=x;v=y;rank++;
  }
  return {rank,u,v};
}

type Position={axis:number;powers:number[];key:string;offset:number};
type Term={row:number;part:number;pos:Position;value:Q};
function reduce(rows:Row[],columns:number[],transpose:boolean,count:number,budget:Budget){
  const size=transpose?columns.length:rows.length;
  const slots=new Map<string,Map<number,Position>>(),terms:Term[]=[];
  const index=new Map(columns.map((j,i)=>[j,i]));
  for(const [i,row] of rows.entries())for(const [j,z] of row){
    const axis=transpose?i:j,r=transpose?index.get(j)!:i;
    for(const [part,p] of z.entries())for(const [key,{powers,value}] of p){
      if(!slots.has(key)){
        if(slots.size>=16)return;
        slots.set(key,new Map());
      }
      const group=slots.get(key)!;
      if(!group.has(axis))group.set(axis,{axis,powers,key,offset:0});
      terms.push({row:r,part,pos:group.get(axis)!,value});
    }
  }
  // Prefer a coefficient plane supporting every column. A single plane
  // need not be nonsingular; further planes can supply the missing pivots.
  const positions=[...slots.values()].sort((a,b)=>b.size-a.size).flatMap(g=>[...g.values()]);
  const width=positions.length;
  if(width*size*Math.min(size,width)>budget.left||width*size>132000)return;
  positions.forEach((pos,i)=>pos.offset=2*i);
  const scalars=Array<bigint>(size).fill(1n);
  for(const {row,value:[,q]} of terms)if(q!==1n){
    const d=scalars[row];
    scalars[row]=d/gcd(d,q)*q;
    if(tooBig(scalars[row]))return;
  }
  const a=Array.from({length:size},()=>Array<bigint>(2*width).fill(0n));
  for(const {row,part,pos,value:[n,q]} of terms){
    const value=n*(scalars[row]/q);
    if(tooBig(value))return;
    a[row][pos.offset+part]=value;
  }
  const result=eliminateGaussian(a,budget);
  if(!result)return;
  const {rank,u,v}=result,norm=u*u+v*v;
  const out=Array.from({length:transpose?rows.length:rank},():Row=>new Map());
  let filled=0;
  for(let i=0;i<rank;i++)for(const {offset,axis,key,powers} of positions){
    const x=a[i][offset],y=a[i][offset+1];
    if(!x&&!y)continue;
    const row=out[transpose?axis:i],j=transpose?i:axis;
    if(!row.has(j)){
      if(++filled>count/2||filled>4*Math.max(size,transpose?rows.length:columns.length))return;
      row.set(j,[new Map(),new Map()]);
    }
    const [real,imaginary]=row.get(j)!;
    function save(p:P,z:bigint){
      if(z)p.set(key,{powers,value:fraction(z,norm)});
    }
    save(real,x*u+y*v);
    save(imaginary,y*u-x*v);
  }
  return out;
}

// Try both orientations. When reducing the transpose, the operations act
// on columns of the original matrix. Keep A and [A|B] completely separate.
export function constantReduction(rows:Row[],matrix:PolynomialMatrix){
  if(!matrix.large||rows.length<6)return;
  let count=0,terms=0;
  const all=new Set<number>();
  for(const row of rows)for(const [j,[p,q]] of row){
    count++;terms+=p.size+q.size;
    all.add(j);
  }
  if(all.size<6||count<4*Math.min(rows.length,all.size)||terms>132000)return;
  const columns=[...all],budget={left:8_500_000};
  const weight=(rows:Row[])=>rows.reduce((n,row)=>n+row.size,0);
  const left=reduce(rows,columns,false,count,budget);
  if(left&&weight(left)<=Math.max(rows.length,columns.length))return left;
  const right=reduce(rows,columns,true,count,budget);
  return right&&(!left||weight(right)<weight(left))?right:left;
}

// A stacked system needs one common row operation on every coefficient
// plane of [A|B]. Column reduction would change the unknowns or mix the
// right sides. Keep square systems on their determinant-preserving path.
export function reduceStack(matrix:PolynomialMatrix){
  const {large,m,n}=matrix;
  if(!large||m<=n||m<12)return;
  const {rows}=cancelRowScales(matrix);
  const columns=new Set<number>();
  let count=0,terms=0;
  for(const row of rows)for(const [j,[p,q]] of row){
    columns.add(j);
    terms+=p.size+q.size;
    count++;
  }
  if(terms>132000||count<4*Math.min(m,columns.size)||!columns.size)return;
  return reduce(rows,[...columns],false,count,{left:8_500_000});
}
