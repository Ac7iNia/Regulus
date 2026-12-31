import type {DisplayVector3,Equation,SampledMap} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {coefficient,gcd} from './polynomial.ts';
import {windowExtrema} from './window-extrema.ts';

const axes=[0,1,2];
const masks=[0,1,2,3,4,5,6,7];
const limit=1n<<3800n;
const large=(a:bigint)=>a>=limit||a<=-limit;
const odd=(mask:number)=>mask===1||mask===2||mask===4||mask===7;
function binomials(n:number){
  const row=[1n];
  for(let k=1;k<=n;k++)row.push(row[k-1]*BigInt(n-k+1)/BigInt(k));
  return row;
}

// On each orthant substitute x_j = sign_j * radius * t_j. Clear
// denominators once. Exact corner cancellation is required before we
// pay for a tensor, including when other terms have very large powers.
function certify(e:Equation,radius:number){
  const [a,b]=boxRadius(radius);
  const degree=[0,0,0];
  let denominator=1n,parity=0;
  const terms=e.terms.map(({powers:p,coefficient:c})=>{
    const [u,v]=coefficient(c);
    const k=BigInt(p[0]+p[1]+p[2]),d=v*b**k;
    if(d<=0n)throw new Error('系数无效');
    denominator=denominator/gcd(denominator,d)*d;
    if(large(denominator))throw new Error('角点核验超出位长预算');
    const sign=(p[0]%2)+2*(p[1]%2)+4*(p[2]%2);
    parity|=sign;
    for(const j of axes)degree[j]=Math.max(degree[j],p[j]);
    return {p,sign,n:u*a**k,d};
  });
  if(degree.includes(0))return;
  const sums=masks.map(()=>0n);
  let center=0n;
  for(const t of terms){
    t.n*=denominator/t.d;
    if(large(t.n))return;
    sums[t.sign]+=t.n;
    if(!t.p[0]&&!t.p[1]&&!t.p[2])center+=t.n;
  }
  if(!center)return;
  const points:DisplayVector3[]=[];
  for(const mask of masks){
    const v=sums.reduce((s,q,k)=>odd(mask&k)?s-q:s+q,0n);
    if(!v)points.push([mask&1?-radius:radius,mask&2?-radius:radius,mask&4?-radius:radius]);
    else if((v<0n)!==(center<0n))return;
  }
  if(!points.length)return;
  const [dx,dy,dz]=degree,width=dz+1,area=width*(dy+1),size=area*(dx+1);
  const orthants=masks.filter(m=>(m&parity)===m);
  const work=terms.reduce((s,{p})=>s+(dx-p[0]+1)*(dy-p[1]+1)*(dz-p[2]+1),0);
  if(size>65536||work*orthants.length>500000)return;
  const rows=Array.from({length:Math.max(...degree)+1},(_,i)=>binomials(i));
  const controls=Array<bigint>(size);
  for(const mask of orthants){
    controls.fill(0n);
    // Multiply t^p by (t + (1-t))^(d-p). Omitting each positive
    // Bernstein normalization factor leaves the sign unchanged.
    for(const {p:[x,y,z],sign,n} of terms){
      const c=odd(mask&sign)===(center<0n)?n:-n;
      const X=rows[dx-x],Y=rows[dy-y],Z=rows[dz-z];
      for(let i=x;i<=dx;i++){
        const u=c*X[i-x];
        for(let j=y;j<=dy;j++){
          const v=u*Y[j-y],base=i*area+j*width;
          for(let k=z;k<=dz;k++)controls[base+k]+=v*Z[k-z];
        }
      }
    }
    if(controls.some(c=>c<0n))return;
    // Put index d on coordinates exactly equal to 1, and 0 on all
    // others. This basis term is strictly positive on the entire
    // stratum. The sole exception allowed is the outer corner itself.
    for(let face=0;face<7;face++)
      if(!controls[(face&1?dx*area:0)+(face&2?dy*width:0)+(face&4?dz:0)])return;
  }
  return points;
}

export function windowCorners(e:Equation,radius:number):SampledMap|undefined{
  if(e.frame||e.degree>1024||e.terms.length>128||
    e.terms.some(t=>t.coefficient.length>1280||!/^[-+]?\d+(?:\/\d+)?$/.test(t.coefficient)||
      t.powers.length!==4||t.powers.some(k=>!Number.isSafeInteger(k)||k<0)||
      t.powers.reduce((sum,k)=>sum+k)!==e.degree))return;
  try{
    const corner=e.degree<=64&&e.terms.some(t=>t.powers[3]===e.degree)?certify(e,radius):undefined;
    const isolated=corner??windowExtrema(e,radius);
    if(isolated)return {vertices:[],normals:[],indices:[],isolated,coverage:{status:'verified',unresolved:0}};
  }catch{/* A corner certificate is optional. Keep the original display path. */}
}
