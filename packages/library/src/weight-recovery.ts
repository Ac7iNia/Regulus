import type {Equation} from '@projective3d/contracts';
import {fraction,gcd} from './polynomial.ts';
import {encode} from './roots.ts';

const choose:bigint[][]=[[1n]];
const denominatorLimit=1n<<1536n;
type Budget={left:number;maxTerms:number};

// Recover F(x,y,z,H) from F(x,y,z,x+y+z+w) one shear at a time.
// Holding two axes fixed, the degree-n binary row satisfies
// b_k = sum_{j<=k} choose(n-j,k-j) a_j. Solve this unit triangular
// system in place. Only nonzero OUTPUT columns require any updates.
export function recoverWeightRows(e:Equation,work:Budget):Equation|undefined{
  const d=e.degree,b=d+1,terms=e.terms,cap=Math.min(8192,work.maxTerms);
  if(!Number.isSafeInteger(d)||d<6||d>64||terms.length>cap||b**3>16*terms.length)return;
  // Reserve only a bounded address space for one homogeneous layer.
  // Integer inputs need no second parsing pass or denominator clearing.
  const stride=[b*b,b,1],data=new Array<bigint>(b**3);
  const denominators=new Map<string,bigint>();
  let common=1n,forward=0;
  for(const {powers:p,coefficient:c} of terms){
    if(p.length!==4||(p[0]>>>0)!==p[0]||(p[1]>>>0)!==p[1]||(p[2]>>>0)!==p[2]||(p[3]>>>0)!==p[3]||
      p[0]+p[1]+p[2]+p[3]!==d||typeof c!=='string'||!c.length||c.length>512)return;
    forward+=p[3]+1;
    const slash=c.indexOf('/');
    if(slash<0){
      if(denominators.size)continue;
      const key=p[0]*stride[0]+p[1]*b+p[2],value=BigInt(c);
      data[key]=data[key]===undefined?value:data[key]+value;
      continue;
    }
    if(!slash)return;
    const s=c.slice(slash+1);
    if(denominators.has(s))continue;
    const q=BigInt(s);
    if(q<=0n)return;
    common=common/gcd(common,q)*q;
    if(common>=denominatorLimit)return;
    denominators.set(s,q);
  }
  // After clearing denominators and combining at most 8192 duplicates
  // the inputs have at most 512*4+1536+13=3597 bits. The inverse row
  // has the same absolute binomial coefficients as the forward row.
  // A full stage or partial sum adds at most d+1 bits. Even
  // 3597+4*65 stays below the 4096-bit integer arithmetic ceiling.
  if(denominators.size){
    data.fill(0n);
    for(const [s,q] of denominators)denominators.set(s,common/q);
    for(const {powers:p,coefficient:c} of terms){
      const key=p[0]*stride[0]+p[1]*b+p[2],i=c.indexOf('/');
      const value=i<0?BigInt(c)*common:BigInt(c.slice(0,i))*denominators.get(c.slice(i+1))!;
      data[key]+=value;
    }
  }
  while(choose.length<=d){
    const last=choose.at(-1)!,row=[1n];
    for(let i=1;i<last.length;i++)row.push(last[i-1]+last[i]);
    row.push(1n);
    choose.push(row);
  }
  for(let axis=0;axis<3;axis++){
    const step=stride[axis],u=stride[(axis+1)%3],v=stride[(axis+2)%3];
    let inverse=0,count=0;
    // At least the packed forward substitution charge on the same rows.
    // Keep this cost on recovered chart reuse as well as a cold conversion.
    const spend=()=>{
      work.left-=Math.ceil(Math.max(forward,inverse)/16);
      if(work.left<0)throw new Error('稠密换基超出预算');
    };
    if(forward>16*work.left)spend();
    for(let i=0;i<=d;i++)for(let j=0;j<=d-i;j++){
      const n=d-i-j;
      let key=i*u+j*v;
      for(let k=0;k<=n;k++,key+=step){
        const a=data[key];
        if(!a)continue;
        const row=choose[n-k];
        inverse+=row.length;
        if(inverse>16*work.left)spend();
        if(++count>cap){spend();return;}
        for(let l=1;l<row.length;l++){
          const target=key+l*step;
          data[target]=(data[target]??0n)-a*row[l];
        }
      }
    }
    spend();
    forward=inverse;
    if(count===forward)break; // All remaining w exponents are zero.
  }
  const result=[];
  for(let x=d;x>=0;x--)for(let y=d-x;y>=0;y--)for(let z=d-x-y;z>=0;z--){
    const a=data[x*stride[0]+y*b+z];
    if(a)result.push({powers:[x,y,z,d-x-y-z],coefficient:common===1n?String(a):encode(fraction(a,common))});
  }
  if(result.length)return {degree:d,terms:result};
}
