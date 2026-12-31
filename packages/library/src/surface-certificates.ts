import type {Equation} from '@projective3d/contracts';
import {numeric} from './polynomial.ts';

type V=[number,number,number];

// Degree-d Bernstein ordinates for the first d powers. Absolute endpoints
// give a separate upper bound even on intervals straddling the origin.
function basis(a:number,b:number,d:number){
  let rows=[Float64Array.of(1)];
  for(let n=1;n<=d;n++){
    const next=[new Float64Array(n+1).fill(1)];
    for(let k=1;k<=n;k++){
      const prev=rows[k-1],row=new Float64Array(n+1);
      for(let i=0;i<=n;i++)row[i]=((i?i*b*prev[i-1]:0)+(i<n?(n-i)*a*prev[i]:0))/n;
      next.push(row);
    }
    rows=next;
  }
  return rows;
}

// On each subbox either all controls have the same strict sign, or all
// forward differences along one axis do. The latter certifies an implicit
// height chart, which need not have the same height axis as its neighbour.
// An interval containing zero after the roundoff allowance proves neither.
export function regularNeighbourhood(e:Equation,critical?:(low:V,high:V)=>void,limited?:(low:V,high:V)=>void,
  covered?:(low:V,high:V)=>boolean){
  const terms=e.terms.map(({coefficient,powers:[x,y,z]})=>({c:numeric(coefficient),x,y,z}));
  const [nx,ny,nz]=[0,1,2].map(d=>1+Math.max(...e.terms.map(t=>t.powers[d])));
  const count=nx*ny*nz,step=[1,nx,nx*ny],width=[nx,ny,nz];
  const guard=(e.terms.length+64*e.degree+128)*Number.EPSILON;
  const net=new Float64Array(count);
  const work=new Float64Array(Math.max(...width));
  const children:Float64Array[]=[];
  const lo:V=[0,0,0],hi:V=[0,0,0];
  let budget=critical?2_000_000:3_000_000;
  // An isolated quadratic extremum requires every 2x2 principal
  // Hessian block to be semidefinite. Bound each second partial by
  // second differences of this net before attempting a local solve.
  const squares=new Float64Array(3),mixed=new Float64Array(3);
  const addresses:Uint16Array[]=[];
  function possibleExtremum(row:Float64Array,eps:number){
    let positive=false,negative=false;
    for(let i=0;i<3;i++)for(let j=i;j<3;j++){
      const h=step[i],k=step[j],m=width[i],n=width[j];
      let a=Infinity,b=-Infinity;
      const slots=addresses[3*i+j]??=Uint16Array.from(
        Array.from({length:count},(_,t)=>t).filter(t=>
          Math.floor(t/h)%m<m-1-Number(i===j)&&Math.floor(t/k)%n<n-1));
      for(let u=0;u<slots.length;u++){
        const t=slots[u],q=row[t]-row[t+h]+(row[t+h+k]-row[t+k]);
        a=Math.min(a,q);b=Math.max(b,q);
      }
      a-=5*eps;b+=5*eps;
      if(i===j){
        if(a>0)positive=true;
        if(b<0)negative=true;
        if(positive&&negative)return false;
        squares[i]=Math.max(Math.abs(a),Math.abs(b))*(m-1)*(m-2);
      }else mixed[3-i-j]=Math.max(0,a,-b)*(m-1)*(n-1);
    }
    for(let i=0;i<3;i++)if(mixed[i]**2>squares[(i+1)%3]*squares[(i+2)%3])return false;
    return true;
  }
  function visit(row:Float64Array,eps:number,depth:number,updated=false):boolean{
    if((budget-=count)<0){limited?.(lo,hi);return false;}
    if(covered?.(lo,hi))return true;
    if(critical&&!updated&&(depth===12||depth===24)&&eps>0.0001*Math.max(Math.abs(row[0]),Math.abs(row[count-1])))return populate(lo,hi,row,depth,true);
    let positive=true,negative=true;
    for(let i=0;i<count;i++){
      positive&&=row[i]>eps;
      negative&&=row[i]< -eps;
      if(!positive&&!negative)break;
    }
    if(positive||negative)return true;
    for(let d=0;d<3;d++){
      const h=step[d],n=width[d];
      if(n<2)continue;
      let pos=true,neg=true;
      check:for(let i=0;i<count;i+=n*h)for(let j=i;j<i+(n-1)*h;j++){
        const diff=row[j+h]-row[j];
        pos&&=diff>2*eps;
        neg&&=diff< -2*eps;
        if(!pos&&!neg)break check;
      }
      if(pos||neg)return true;
    }
    // Nonempty boxes with no regularity certificate can hide an
    // isolated extremum. Search both children even if the first fails.
    if(critical&&depth>=6&&depth%3===0&&!possibleExtremum(row,eps))return true;
    if(critical&&depth>=18&&depth%12===6)critical(lo,hi);
    if(depth>=(critical?42:24))return false;
    const d=depth%3,h=step[d],n=width[d];
    if(n<2)return visit(row,eps,depth+1);
    const left=children[2*depth]??=new Float64Array(count);
    const right=children[2*depth+1]??=new Float64Array(count);
    for(let i=0;i<count;i+=n*h)for(let j=i;j<i+h;j++){
      for(let k=0;k<n;k++)work[k]=row[j+k*h];
      for(let k=0;k<n;k++){
        left[j+k*h]=work[0];
        right[j+(n-1-k)*h]=work[n-1-k];
        for(let m=0;m<n-1-k;m++)work[m]=.5*(work[m]+work[m+1]);
      }
    }
    if(!critical&&!covered)return visit(left,eps,depth+1)&&visit(right,eps,depth+1);
    const a=lo[d],b=hi[d],mid=(a+b)/2;
    hi[d]=mid;
    const first=visit(left,eps,depth+1);
    lo[d]=mid;hi[d]=b;
    const second=visit(right,eps,depth+1);
    lo[d]=a;
    return first&&second;
  }
  function populate(low:V,high:V,net:Float64Array,depth:number,updated=false):boolean{
    if((budget-=count*terms.length)<0){limited?.(low,high);return false;}
    if(!terms.every(t=>t.c&&Number.isFinite(t.c)))return false;
    const [X,Y,Z]=low.map((x,i)=>basis(x,high[i],width[i]-1));
    const [x,y,z]=low.map((x,i)=>Math.max(Math.abs(x),Math.abs(high[i])));
    let size=0;
    for(const t of terms)size+=Math.abs(t.c)*x**t.x*y**t.y*z**t.z;
    if(!Number.isFinite(size))return false;
    let slot=0;
    for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      let sum=0;
      for(const t of terms)sum+=t.c*X[t.x][i]*Y[t.y][j]*Z[t.z][k];
      if(!Number.isFinite(sum))return false;
      net[slot++]=sum;
    }
    for(let i=0;i<3;i++){lo[i]=low[i];hi[i]=high[i];}
    return visit(net,size*guard+Number.MIN_VALUE*128,depth,updated);
  }
  return (low:V,high:V)=>populate(low,high,net,0);
}
