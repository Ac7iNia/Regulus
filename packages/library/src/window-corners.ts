import type {DisplayVector3,Equation,SampledMap} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {coefficient,gcd,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,divide,zero} from './roots.ts';
import {binaryWindowCoordinate,windowExtrema} from './window-extrema.ts';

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

// The unnormalized basis t^i (1-t)^(d-i) is positive on the open
// interval. Restricting t to s/2 or (1+s)/2 gives two integer Bernstein
// nets after multiplying both by 2^d. Never round a sign or a vertex.
function isolate(degree:number[],row:(n:number)=>bigint[],spend:(n:number)=>void){
  const stride=[(degree[1]+1)*(degree[2]+1),degree[2]+1,1];
  const offset=masks.map(m=>axes.reduce((s,i)=>s+(m&1<<i?degree[i]*stride[i]:0),0));
  function visit(c:bigint[],lo:number[],hi:number[],point:(p:number[])=>void,depth=0):boolean{
    spend(c.length);
    if(offset.some(k=>c[k]<0n))return false;
    let split=-1;
    const used=new Set<number>();
    for(let k=0;k<c.length;k++)if(c[k]<0n){
      const active=axes.filter(i=>{
        const j=Math.floor(k/stride[i])%(degree[i]+1);
        return j>0&&j<degree[i];
      });
      if(!active.length)return false;
      // For a mixed negative B_k, pair two positive controls B_(k±h).
      // Their basis product is exactly B_k². Strict AM-GM leaves both
      // positive supports intact. A control may pay for only one group.
      let paired=false;
      for(const i of active)for(const j of active)if(i!==j&&!paired){
        const delta=stride[i]+(i<j?stride[j]:-stride[j]);
        const a=k-delta,b=k+delta;
        if(c[a]<=0n||c[b]<=0n||used.has(a)||used.has(b))continue;
        spend(2);
        if(c[k]*c[k]<4n*c[a]*c[b]){
          used.add(a);used.add(b);paired=true;
        }
      }
      if(!paired){
        split=active.reduce((i,j)=>hi[i]-lo[i]>=hi[j]-lo[j]?i:j);
        break;
      }
    }
    if(split<0){
      // A zero in a positive-dimensional stratum would force all its
      // controls to vanish, hence also those on an entire incident edge.
      for(const mask of masks)if(!c[offset[mask]]){
        for(const i of axes)if(!(mask&1<<i)&&!c[offset[mask|1<<i]]){
          let j=1;
          while(j<degree[i]&&!c[offset[mask]+stride[i]*j])j++;
          if(j===degree[i])return false;
        }
        point(axes.map(i=>mask&1<<i?hi[i]:lo[i]));
      }
      return true;
    }
    const d=degree[split],s=stride[split];
    if(depth>=24)return false;
    spend(c.length*(d+2));
    const left=Array<bigint>(c.length).fill(0n),right=left.slice();
    for(let k=0;k<c.length;k++){
      const i=Math.floor(k/s)%(d+1);
      const l=row(d-i),r=row(i);
      for(let j=i;j<=d;j++)left[k+(j-i)*s]+=c[k]*l[j-i];
      for(let j=0;j<=i;j++)right[k+(j-i)*s]+=c[k]*r[j];
    }
    for(let k=0;k<c.length;k++){
      const i=Math.floor(k/s)%(d+1);
      left[k]<<=BigInt(d-i);right[k]<<=BigInt(i);
      if(large(left[k])||large(right[k]))return false;
    }
    const mid=(lo[split]+hi[split])/2;
    return visit(left,lo,hi.with(split,mid),point,depth+1)&&visit(right,lo.with(split,mid),hi,point,depth+1);
  }
  return visit;
}

// On each orthant substitute x_j = sign_j * radius * t_j. Clear
// denominators once. Test vertices and face bounds before committing
// to a tensor, including when only one axis has a very high degree.
function certify(e:Equation,radius:number,mixed:boolean){
  const [a,b]=boxRadius(radius);
  const degree=[0,0,0];
  let denominator=1n,parity=0;
  const height=Math.max(a.toString(2).length,b.toString(2).length)-1;
  const terms=e.terms.map(({powers:p,coefficient:c})=>{
    const [u,v]=coefficient(c);
    const k=BigInt(p[0]+p[1]+p[2]);
    if(Number(k)*height>=3800)throw new Error('窗口半径超出位长预算');
    const d=v*b**k;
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
  let corner=false;
  for(const mask of masks){
    const v=sums.reduce((s,q,k)=>odd(mask&k)?s-q:s+q,0n);
    if(!v)corner=true;
    else if(!center)center=v;
    else if((v<0n)!==(center<0n))return;
  }
  if(!mixed&&!corner)return;
  const [dx,dy,dz]=degree,width=dz+1,area=width*(dy+1),size=area*(dx+1);
  if(size>65536||dx+dy+dz>256&&terms.some(t=>t.n.toString(2).length+dx+dy+dz+8>4096))return;
  // A zero at the center and every corner need not be an entire
  // component. Use one exact interior value only to choose orientation.
  if(!center)center=terms.reduce((s,t)=>s+(t.n<<BigInt(t.p[3])),0n);
  if(!center)return;
  if(!corner){
    let possible=false;
    for(const i of axes)for(const side of [-1,1]){
      let fixed=0n,lower=0n;
      for(const {n,p,sign} of terms){
        const c=(side<0&&p[i]%2===1)===(center<0n)?n:-n;
        if(!axes.some(j=>j!==i&&p[j]))fixed+=c;
        else if(c<0n)lower+=c;
        else if(sign&~(1<<i))lower-=c;
      }
      if(fixed<0n)return;
      possible||=fixed+lower<=0n;
    }
    if(!possible)return;
  }
  const orthants=masks.filter(m=>(m&parity)===m);
  const work=terms.reduce((s,{p})=>s+(dx-p[0]+1)*(dy-p[1]+1)*(dz-p[2]+1),0);
  let remaining=500000-work*orthants.length;
  if(remaining<0)return;
  const spend=(n:number)=>{if((remaining-=n)<0)throw new Error('窗口接触核验超出预算');};
  const rows:bigint[][]=[];
  function row(n:number){
    if(!rows[n]){spend(n+1);rows[n]=binomials(n);}
    return rows[n];
  }
  const controls=Array<bigint>(size);
  const visit=isolate(degree,row,spend),points=new Map<string,number[]>();
  let boundary=false;
  for(const mask of orthants){
    controls.fill(0n);
    // Multiply t^p by (t + (1-t))^(d-p). Omitting each positive
    // Bernstein normalization factor leaves the sign unchanged.
    for(const {p:[x,y,z],sign,n} of terms){
      const c=odd(mask&sign)===(center<0n)?n:-n;
      const X=row(dx-x),Y=row(dy-y),Z=row(dz-z);
      for(let i=x;i<=dx;i++){
        const u=c*X[i-x];
        for(let j=y;j<=dy;j++){
          const v=u*Y[j-y],base=i*area+j*width;
          for(let k=z;k<=dz;k++)controls[base+k]+=v*Z[k-z];
        }
      }
    }
    // Keep non-corner contacts of separable polynomials on the shared
    // stationary-point budget, including the cost of all three axes.
    if(!mixed){
      if(controls.some(c=>c<0n))return;
      for(let face=0;face<7;face++)
        if(!controls[(face&1?dx*area:0)+(face&2?dy*width:0)+(face&4?dz:0)])return;
    }
    if(!visit(controls,[0,0,0],[1,1,1],p=>{
      boundary||=p.includes(1);
      for(const m of masks)if((m&parity)===mask){
        const q=p.map((x,i)=>x&&(m&1<<i)?-x:x);
        points.set(q.join(),q);
        if(points.size>512)throw new Error('窗口接触点超出预算');
      }
    }))return;
  }
  if(!boundary)return;
  return displayContacts(points.values(),terms,degree,[a,b],radius,spend);
}

function displayContacts(points:Iterable<number[]>,terms:{p:readonly number[];n:bigint}[],
  degree:number[],r:Q,radius:number,spend:(n:number)=>void){
  // Even a dyadic subdivision site can move if the decimal radius is
  // rounded to binary64. Re-evaluate the actual displayed coordinates.
  const scale=terms.reduce((s,t)=>{
    const n=t.n<0n?-t.n:t.n;
    return n&&(!s||n<s)?n:s;
  },0n);
  const result:DisplayVector3[]=[],seen=new Set<string>();
  for(const p of points){
    const q:DisplayVector3=[p[0]*radius,p[1]*radius,p[2]*radius];
    if(seen.has(q.join())||q.some((x,i)=>!Number.isFinite(x)||!x&&p[i]||Math.abs(x)>radius))return;
    seen.add(q.join());
    const actual=q.map(x=>divide(binaryWindowCoordinate(x),r));
    if(actual.some((x,i)=>compare(x,binaryWindowCoordinate(p[i])))){
      const powers=actual.map(([n,d],i)=>{
        const cost=degree[i]*Math.max(n.toString(2).length,d.toString(2).length);
        if(cost>16384)throw new Error('接触点回代超出位长预算');
        spend(cost);
        return Array.from({length:degree[i]+1},(_,k):Q=>[n**BigInt(k),d**BigInt(k)]);
      });
      let value=zero;
      for(const {n,p} of terms){
        let v:Q=[n,1n];
        for(const i of axes)v=times(v,powers[i][p[i]]);
        value=plus(value,v);
      }
      if((value[0]<0n?-value[0]:value[0])*(1n<<36n)>scale*value[1])return;
    }
    result.push(q);
  }
  return result;
}

export function windowCorners(e:Equation,radius:number):SampledMap|undefined{
  if(e.frame||e.degree>1024||e.terms.length>128||
    e.terms.some(t=>t.coefficient.length>1280||!/^[-+]?\d+(?:\/\d+)?$/.test(t.coefficient)||
      t.powers.length!==4||t.powers.some(k=>!Number.isSafeInteger(k)||k<0)||
      t.powers.reduce((sum,k)=>sum+k)!==e.degree))return;
  try{
    const mixed=e.terms.some(t=>axes.filter(i=>t.powers[i]).length>1);
    const corner=e.degree<=64||mixed?certify(e,radius,mixed):undefined;
    const isolated=corner??windowExtrema(e,radius);
    if(isolated)return {vertices:[],normals:[],indices:[],isolated,coverage:{status:'verified',unresolved:0}};
  }catch{/* A corner certificate is optional. Keep the original display path. */}
}
