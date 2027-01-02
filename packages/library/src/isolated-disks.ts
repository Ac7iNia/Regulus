import {mathLimits} from '@projective3d/contracts';
import type {Ring} from './ideal.ts';
import {gcd} from './polynomial.ts';
import type {Poly} from './roots.ts';

/** Open disk centred at (x+i*y)/d of radius r/d, all four entries integral. */
export type RootDisk=readonly [x:string,y:string,r:string,d:string];
type C=[bigint,bigint];
type Disk=[bigint,bigint,bigint,bigint];
const abs=(x:bigint)=>x<0n?-x:x;
const bits=(x:bigint)=>abs(x).toString(2).length;
const max=(x:bigint,y:bigint)=>x>y?x:y;

function integral(p:Poly,work:Ring){
  if(!Array.isArray(p)||!p.length||p.length>mathLimits.extendedIsolatedDegreeLimit+1)return;
  work.spend(p.length);
  let d=1n;
  for(const entry of p){
    if(!Array.isArray(entry)||entry.length!==2)return;
    const [a,b]=entry;
    if(typeof a!=='bigint'||typeof b!=='bigint'||b<=0n||abs(a)>=1n<<8192n||b>=1n<<8192n)return;
    d=d/gcd(d,b)*b;
    if(bits(d)>8192)return;
  }
  if(!p.at(-1)![0])return;
  return p.map(([a,b])=>a*(d/b));
}

// Bound integer growth before any Horner sweep. The constant and
// linear terms and the tail use at most the coefficient height plus
// n products by a number bounded by |x|+|y|+r+d. Their final squares
// need at most twice the space.
function height(f:bigint[],entryBits:number){
  return Math.max(...f.map(bits))+f.length*(entryBits+4);
}

// Horner with the exact constant and linear terms of
// d^n f((x+i*y+r*T)/d), and an upper bound r²*tail on the rest for |T|=1.
// Multiplication by x+i*y+r*T moves the old linear term into the
// remainder and grows the old remainder by at most |x|+|y|+r.
function taylor(f:bigint[],x:bigint,y:bigint,r:bigint|undefined,d:bigint){
  let a=f.at(-1)!,b=0n,u=0n,v=0n,tail=0n,h=1n;
  const radius=abs(x)+abs(y)+(r??0n);
  for(let i=f.length-2;i>=0;i--){
    h*=d;
    if(r!==undefined)tail=tail*radius+abs(u)+abs(v);
    [u,v]=[u*x-v*y+a,u*y+v*x+b];
    [a,b]=[a*x-b*y+h*f[i],a*y+b*x];
  }
  return {a,b,u,v,tail};
}

function unique(f:bigint[],[x,y,r,d]:Disk){
  if(r<=0n||abs(y)<=r||d<=0n)return false;
  const {a,b,u,v,tail}=taylor(f,x,y,r,d);
  // Strict Rouché inequality against the linear term. No root is
  // on the boundary and exactly one lies inside, with multiplicity.
  return (u*u+v*v)*r*r>(abs(a)+abs(b)+r*r*tail)**2n;
}
function separate([x,y,r,d]:Disk,[a,b,s,m]:Disk){
  return (x*m-a*d)**2n+(y*m-b*d)**2n>(r*m+s*d)**2n;
}

function readDisk(row:RootDisk){
  if(!Array.isArray(row)||row.length!==4)return;
  for(const t of row)if(typeof t!=='string'||t.length>640||!/^(-?[1-9]\d*|0)$/.test(t))return;
  return [BigInt(row[0]),BigInt(row[1]),BigInt(row[2]),BigInt(row[3])] as Disk;
}

/** Verify each nonreal root, its conjugate and pairwise separation.
 * Completeness additionally needs the independently proved nonreal count. */
export function certifiedNonRealDisks(p:Poly,disks:readonly RootDisk[],work:Ring){
  const f=integral(p,work);
  if(!f||!Array.isArray(disks)||disks.length%2||disks.length>=f.length)return false;
  const positive:Disk[]=[];
  for(let i=0;i<disks.length;i+=2){
    const lo=readDisk(disks[i]),hi=readDisk(disks[i+1]);
    if(!lo||!hi)return false;
    const [x,y,r,d]=hi;
    const width=height(f,Math.max(...hi.map(bits)));
    if(width>65536)return false;
    work.spend(f.length*Math.ceil(width/4096)+positive.length);
    if(y<=0n||lo[0]!==x||lo[1]!==-y||lo[2]!==r||lo[3]!==d||
        positive.some(t=>!separate(hi,t))||!unique(f,hi))return false;
    positive.push(hi);
  }
  return true;
}

/** Keep the selected embedding, even for an untrusted input disk.
 * Success guarantees a radius <= 2^-precision. A Newton iterate is
 * only a candidate. Certify both disks and strict containment. */
export function refineNonRealDisk(p:Poly,row:RootDisk,precision:number,work:Ring):RootDisk|undefined{
  if(!Number.isSafeInteger(precision)||precision<1||precision>1792)return;
  const f=integral(p,work),disk=readDisk(row);
  if(!f||f.length<3||!disk)return;
  const [a,b,s,m]=disk,target=1n<<BigInt(precision);
  const initial=height(f,Math.max(...disk.map(bits)));
  if(initial>65536)return;
  work.spend(f.length*Math.ceil(initial/4096));
  if(!unique(f,disk))return;
  if(s*target<=m)return [String(a),String(b),String(s),String(m)];
  const d=target<<32n;
  let x=a*d/m,y=b*d/m;
  for(let i=0;i<16;i++){
    if(bits(x)>2048||bits(y)>2048)return;
    const width=height(f,Math.max(bits(x),bits(y),bits(d)));
    if(width>65536)return;
    work.spend(f.length*Math.ceil(width/4096));
    const {a:A,b:B,u,v}=taylor(f,x,y,undefined,d),derivative=max(abs(u),abs(v));
    if(!derivative)return;
    const r=4n*(1n+(abs(A)+abs(B))/derivative);
    if(r*target<=d&&r*m<s*d&&(x*m-a*d)**2n+(y*m-b*d)**2n<(s*d-r*m)**2n){
      work.spend(f.length*Math.ceil(width/4096));
      if(unique(f,[x,y,r,d]))return [String(x),String(y),String(r),String(d)];
    }
    // A+iB=d^n f(z), u+iv=d^(n-1) f'(z), so their quotient is
    // the Newton correction measured in units of 1/d.
    const norm=u*u+v*v;
    const dx=(A*u+B*v)/norm,dy=(B*u-A*v)/norm;
    if(!dx&&!dy)return;
    x-=dx;y-=dy;
  }
}

// The upper hull of coefficient bit lengths proposes root radii.
// Rational points on successive sides of a square give deterministic
// starting angles, with a phase shift to break conjugation symmetry.
function starts(f:bigint[],precision:number,order:number,strides:number[]){
  const h=f.map(bits),hull:number[]=[],out:C[]=[];
  for(let i=0;i<f.length;i++)if(f[i]){
    while(hull.length>=2){
      const j=hull.at(-2)!,k=hull.at(-1)!;
      if((h[k]-h[j])*(i-k)>(h[i]-h[k])*(k-j))break;
      hull.pop();
    }
    hull.push(i);
  }
  for(let i=1;i<hull.length;i++){
    const j=hull[i-1],slope=(k:number)=>Math.round((h[hull[k-1]]-h[hull[k]])/(hull[k]-hull[k-1]));
    const power=precision+slope(i);
    // Adjacent edges may round to the same power of two. Give their
    // candidates distinct angles instead of starting from coincident roots.
    while(i+1<hull.length&&slope(i+1)+precision===power)i++;
    const n=hull[i]-j;
    if(power<4||power>2048)return;
    const r=1n<<BigInt(power);
    for(let m=0;m<n;m++){
      // Every edge spans a multiple of the rotation order. Mark the
      // first seed of each orbit on this square with its index stride.
      strides.push(m<n/order?n/order:0);
      const pos=16*m+3,side=Math.floor(pos/(4*n));
      let x=r,y=r*BigInt(pos%(4*n)-2*n)/BigInt(2*n);
      for(let t=0;t<side;t++)[x,y]=[-y,x];
      out.push([x,y]);
    }
  }
  return out;
}

// Fixed-point Ehrlich-Aberth iteration supplies proposals only. Even
// a converged or stationary iterate is rejected without the integer
// inequality, separation and the required number of distinct disks.
function step(f:bigint[],roots:C[],j:number,q:bigint):C|undefined{
  const [x,y]=roots[j];
  let a=f.at(-1)!*q,b=0n,u=0n,v=0n;
  for(let i=f.length-2;i>=0;i--){
    [u,v]=[(u*x-v*y)/q+a,(u*y+v*x)/q+b];
    [a,b]=[(a*x-b*y)/q+q*f[i],(a*y+b*x)/q];
  }
  let re=0n,im=0n;
  for(let k=0;k<roots.length;k++)if(k!==j){
    const dx=x-roots[k][0],dy=y-roots[k][1],s=dx*dx+dy*dy;
    if(!s)return;
    re+=dx*q*q/s;
    im-=dy*q*q/s;
  }
  u-=(a*re-b*im)/q;
  v-=(a*im+b*re)/q;
  const norm=u*u+v*v;
  if(!norm)return;
  return [(a*u+b*v)*q/norm,(b*u-a*v)*q/norm];
}

function propose(f:bigint[],expected:number,precision:number,work:Ring,paired:boolean){
  const order=paired?([4,2].find(k=>f.every((a,i)=>!(i%k&&a)))??1):1;
  const strides:number[]=[];
  const q=1n<<BigInt(precision),roots=starts(f,precision,order,strides);
  if(!roots||height(f,Math.max(...roots.flat().map(bits),precision+1))>65536)return;
  const positive:Disk[]=[],done=new Set<number>();
  const unitCost=Math.ceil((precision+Math.max(...f.map(bits)))/1024);
  for(let k=0;k<Math.min(1024,precision+40);k++){
    let moved=false;
    for(let j=0;j<roots.length;j++){
      const stride=strides[j];
      if(!stride||done.has(j))continue;
      work.spend((f.length+roots.length)*unitCost);
      const delta=step(f,roots,j,q);
      if(!delta)return;
      const [dx,dy]=delta,x=roots[j][0]-dx,y=roots[j][1]-dy;
      const size=Math.max(bits(x),bits(y),precision+1),width=height(f,size);
      if(size>2048||width>65536)return;
      roots[j]=[x,y];
      if(order>1)roots[j+stride*order/2]=[-x,-y];
      if(order===4){
        roots[j+stride]=[-y,x];
        roots[j+3*stride]=[y,-x];
      }
      if(dx||dy)moved=true;
      if((!y&&order!==4)||((abs(dx)+abs(dy))<<48n)>q)continue;
      const sweep=f.length*Math.ceil(width/4096);
      work.spend(sweep);
      const {a,b,u,v,tail}=taylor(f,x,y,0n,q),derivative=max(abs(u),abs(v));
      if(!derivative)continue;
      const r=4n*(1n+(abs(a)+abs(b))/derivative);
      // The normalized remainder bound has nonnegative coefficients
      // in r. If even its constant term fails, the very same disk
      // cannot pass unique(). Do not spend another full Horner sweep.
      const linear=(u*u+v*v)*r*r,residual=abs(a)+abs(b);
      if((abs(y)<=r&&(order!==4||abs(x)<=r))||linear<=(residual+r*r*tail)**2n)continue;
      // Either half-plane supplies the whole pair by conjugation.
      const disk:Disk=abs(y)>r?[x,abs(y),r,q]:[-y,abs(x),r,q];
      // For M=|x|+|y| and n=deg(f), Bernoulli gives
      // tail(r) <= tail(0)*(1+r/M)^n <= tail(0)*M/(M-n*r).
      // In the gap between the bounds run the original full check.
      const m=abs(x)+abs(y),low=m-BigInt(f.length-1)*r;
      work.spend(Math.ceil(width/4096));
      if(low<=0n||width+size>65536||linear*low*low<=(residual*low+r*r*tail*m)**2n){
        work.spend(sweep);
        if(!unique(f,disk))continue;
      }
      done.add(j);
      // The rotation symmetry is used only to propose disks. The final
      // certificate independently checks every member and all gaps.
      const append=(candidate:Disk)=>{
        work.spend(positive.length);
        if(positive.every(t=>separate(t,candidate)))positive.push(candidate);
      };
      if(abs(y)>r){
        append([x,abs(y),r,q]);
        if(order>1&&x)append([-x,abs(y),r,q]);
      }
      if(order===4&&abs(x)>r){
        append([-y,abs(x),r,q]);
        if(y)append([y,abs(x),r,q]);
      }
      if(positive.length*2===expected){
        positive.sort(([x,y],[a,b])=>x<a||x===a&&y<b?-1:1);
        return positive.flatMap(([x,y,r,d])=>[-y,y].map(t=>
          [String(x),String(t),String(r),String(d)] as const));
      }
    }
    if(!moved)break;
  }
}

/** The caller supplies a square-free polynomial and its certified count
 * of nonreal roots. An unfinished search never returns a partial list. */
export function isolatedNonRealDisks(p:Poly,nonReal:number,work:Ring):RootDisk[]|undefined{
  return isolate(p,nonReal,work,false);
}

// Internal projected layers keep the usual (x,y) ordering after
// proposing a full orbit. Reopened slots are verified as supplied.
export function projectedDisks(p:Poly,nonReal:number,work:Ring){
  return isolate(p,nonReal,work,true);
}

function isolate(p:Poly,nonReal:number,work:Ring,paired:boolean):RootDisk[]|undefined{
  const f=integral(p,work);
  if(!f||!Number.isSafeInteger(nonReal)||nonReal<0||nonReal%2||nonReal>=f.length)return;
  if(!nonReal)return [];
  if(!f[0])f.shift(); // The known root at zero is real.
  if(!f[0]||nonReal>=f.length)return;
  for(const precision of [128,384,1024,1792]){
    if(height(f,precision+1)>65536)break;
    const disks=propose(f,nonReal,precision,work,paired);
    if(disks&&certifiedNonRealDisks(p,disks,work))return disks;
  }
}
