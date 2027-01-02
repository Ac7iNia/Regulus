import type {Equation} from '@projective3d/contracts';
import {bernsteinAxis} from './perturbation-cover.ts';
import {coefficient,fraction,gcd,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,midpoint,negate,zero} from './roots.ts';
import {binaryWindowCoordinate} from './window-extrema.ts';

type Row={powers:readonly number[];n:bigint};
type Box=[Q,Q][];
type Model={degree:number;rows:Row[];den:bigint;degrees:number[]};
type Tensor={data:bigint[];den:bigint;d:number[];stride:number[]};
type Work={left:number};
export type WindowPatch={center:Q[];box:Box;inward:number[];sign:number;level:Q};
const axes=[0,1,2];
const max=1n<<3900n;
const abs=(x:bigint)=>x<0n?-x:x;
function checked(x:bigint){
  if(abs(x)>=max)throw new Error('窗口裁剪超出位长预算');
  return x;
}
function spend(w:Work,n:number){
  w.left-=n;
  if(w.left<0)throw new Error('窗口裁剪超出细分预算');
}
const lcm=(a:bigint,b:bigint)=>checked((a/gcd(a,b))*b);

// Keep a common integer representative of the original world equation.
// Local shifts are only used to propose a display position.
export function windowModel(e:Equation):Model{
  const terms=e.terms.map(({powers,coefficient:c})=>{
    if(!/^[+-]?\d+(?:\/\d+)?$/.test(c)||c.length>2400||powers.length!==4||
      powers.some(k=>!Number.isSafeInteger(k)||k<0)||powers.reduce((a,b)=>a+b,0)!==e.degree)
      throw new Error('窗口裁剪需要有理实多项式');
    const q=fraction(...coefficient(c));
    // The proof can outlive the caller's mutable construction object.
    return {powers:powers.slice(),q};
  });
  const den=terms.reduce((d,t)=>lcm(d,t.q[1]),1n);
  const rows=terms.map(({powers,q})=>({powers,n:checked(q[0]*(den/q[1]))}));
  const degrees=axes.map(i=>Math.max(...terms.map(t=>t.powers[i])));
  return {degree:e.degree,rows,den,degrees};
}

// At a rational point x=X/D the value denominator is L*D^d. All
// gradient coordinates share L*D^(d-1), including after cancellation.
export function evaluateWorld(m:Model,point:Q[]){
  const d=point.reduce((q,p)=>lcm(q,p[1]),1n);
  const integers=point.map(([n,a])=>n*(d/a)).concat(d);
  const bits=Math.max(...integers.map(x=>abs(x).toString(2).length));
  if(m.degree*bits>8192)throw new Error('窗口回代超出位长预算');
  const powers=integers.map((x,i)=>{
    const a=[1n];
    if(m.degree<=20){
      for(let j=1;j<=m.degree;j++)a.push(x*a[j-1]);
    }else{
      for(const {powers:p} of m.rows){
        const j=p[i];
        if(!j||a[j]!==undefined)continue;
        a[j]=x**BigInt(j);
      }
      // A cached exponent can be the predecessor of a different one.
      if(i===3)a[m.degree]??=x**BigInt(m.degree);
      else for(const {powers:p} of m.rows)if(p[i])a[p[i]-1]??=x**BigInt(p[i]-1);
    }
    return a;
  });
  let value=0n,gx=0n,gy=0n,gz=0n;
  const [X,Y,Z,W]=powers;
  for(const {powers:[i,j,k,h],n} of m.rows){
    const q=n*W[h],xy=X[i]*Y[j],z=q*Z[k];
    value+=xy*z;
    if(i)gx+=BigInt(i)*X[i-1]*Y[j]*z;
    if(j)gy+=BigInt(j)*X[i]*Y[j-1]*z;
    if(k)gz+=BigInt(k)*xy*Z[k-1]*q;
  }
  return {value,den:m.den*W[m.degree],gradient:[gx,gy,gz]};
}

// A flat corner has several zero (or negative) controls next to it.
// In orthant coordinates t_i in [0,1] measure from the origin, so the
// corner is (1,1,1). Bound G = sign*F(t) - level *coefficientwise*.
// Each monomial control is a product of A_i=C(j_i,p_i)/C(d_i,p_i).
// Telescope A B C - 1 = (A-1) B C + (B-1) C + (C-1), peeling the
// highest powers first. Sum terms with the same remaining product
// before bounding that product by [0,1]. This preserves cancellations
// such as (1-t_i^p)^k without building a full tensor.
function flatCap(rows:{p:readonly number[];a:bigint[][];value:bigint}[],d:number[],
  level:bigint,common:bigint,w:Work,sparse:boolean){
  const groups=d.map(()=>new Map<string,{bias:bigint;v:bigint[]}>());
  for(const {p,a,value} of rows){
    const order=axes.filter(i=>p[i]).sort((i,j)=>p[j]-p[i]);
    for(const [l,i] of order.entries()){
      const key=order.slice(l+1).map(j=>j+'='+p[j]).join();
      // C(j,p_i)=0 below p_i. For a stationary quadratic trial, collect
      // the constant part once and visit just the nonzero suffix. This
      // saves sum p_i control updates per row in this very orthant.
      const first=sparse?p[i]:0;
      spend(w,d[i]+1-first);
      const group=groups[i].get(key)??{bias:0n,v:Array<bigint>(d[i]).fill(0n)};
      const end=a[i][d[i]],factor=checked(value*(common/end)),offset=sparse?0n:end;
      if(sparse)group.bias=checked(group.bias-value*common);
      const {v}=group;
      for(let j=first;j<d[i];j++)v[j]=checked(v[j]+factor*(a[i][j]-offset));
      groups[i].set(key,group);
    }
  }
  for(const i of axes){
    const n=d[i],base=groups[i].get(''),bound=base?.v??Array<bigint>(n).fill(0n);
    for(const [key,{v,bias}] of groups[i])if(key){
      spend(w,n);
      for(let j=0;j<n;j++){
        const x=bias?checked(v[j]+bias):v[j];
        if(x<0n)bound[j]=checked(bound[j]+x);
      }
    }
    for(let j=0;j<n;j++){
      if(base?.bias)bound[j]=checked(bound[j]+base.bias);
      if(bound[j]<0n)return false;
    }
    if(level>0n)continue;
    // A strictly positive initial run j=0,...,n-k bounds G below by
    // m times the binomial tail P(Bin(n,1-t_i)>=k). For 1-t_i>=p
    // with p=1/(3*n+1), this is at least m*C(n,k)*p^k*(1-p)^(n-k)
    // by monotonicity. The last factor is >=1-n*p>2/3. Hence the
    // strict test below excludes all zeros outside the corner region.
    let j=0,m=bound[0];
    while(j<n&&bound[j]>0n){
      if(bound[j]<m)m=bound[j];
      j++;
    }
    if(!j)return false;
    if(!level)continue;
    const k=n-j+1;
    let choose=1n;
    for(let a=1;a<=k;a++)choose=choose*BigInt(n-a+1)/BigInt(a);
    if(checked(2n*m*choose)<=checked(-3n*level*common*BigInt(3*n+1)**BigInt(k)))return false;
  }
  // In this region each active non-corner Bernstein basis product
  // has strictly positive radial logarithmic derivative times the
  // ray parameter: sum (d_i-j_i) - sum j_i*(1-t_i)/t_i > 0.
  // The corner control of G is zero. The lower bounds above guarantee
  // a positive basis contribution even along an edge. Hence each ray
  // has one crossing for level<0, a single contact for level=0, and
  // no zeros for level>0.
  return true;
}

// Negative mixed controls can occur even at an isolated minimum.
// Write t_i^p = t_i^j (1-u_i)^q with u_i=1-t_i^h, 0<=j<h.
// Group equal remainders j before checking the actual identity
// 2(sign*F-level) = u^T (sum_j t^j A_j) u. A degree guess for h
// changes only which identities can be found, never their validity.
function quadraticCap(rows:{p:readonly number[];value:bigint}[],h:number[],level:bigint,w:Work){
  const groups=new Map<string,{constant:bigint;slope:bigint[];a:bigint[][];count:number}>();
  for(const {p,value} of rows){
    // Use at most the coefficient slots skipped in flatCap. A constant
    // contributes only to the already accumulated level.
    spend(w,Math.min(12,p[0]+p[1]+p[2]));
    const j=axes.map(i=>p[i]%h[i]),q=axes.map(i=>(p[i]-j[i])/h[i]);
    if(q[0]+q[1]+q[2]>2)return false;
    const key=j.join();
    const g=groups.get(key)??{constant:0n,slope:[0n,0n,0n],a:axes.map(()=>[0n,0n,0n]),count:j.filter(Boolean).length};
    g.constant+=value;
    for(const i of axes)if(q[i]){
      g.slope[i]-=BigInt(q[i])*value;
      for(const k of axes)g.a[i][k]+=BigInt(q[i]*(q[k]-Number(i===k)))*value;
    }
    groups.set(key,g);
  }
  const base=groups.get('0,0,0')?.a;
  if(!base)return false;
  let change=0n,norm=0n,variation=0n;
  for(const {constant,slope,a,count} of groups.values()){
    if(constant!==(count?0n:level)||slope.some(x=>x!==0n))return false;
    const b=a.reduce((s,row)=>{
      const t=row.reduce((r,x)=>r+abs(x),0n);
      return t>s?t:s;
    },0n);
    norm+=b;
    if(count)change+=b;
    variation+=BigInt(count)*b;
  }
  // For the symmetric matrix H=sum_j t^j A_j, H >= A_0-change*I
  // throughout [-1,1]^3 by the maximum absolute row sum bound.
  // On a matching orthant t_i^h_i=|t_i|^h_i, so use |t_i| for the
  // following estimates. Along a straight inward ray put R=r*d/dr
  // and m=max u_i. Then (1-u_i)u_i <= R(u_i) <= u_i by the geometric
  // sum formula. Also |R(t_i^j)| <= 1-t_i^j <= m for 0<j<h_i.
  // Hence R(u^T H u) >= 2 u^T H u - m(2*norm+variation)||u||^2.
  // At a dyadic cut m=1/s require lambda_min(H) > -2*level*s^2
  // to exclude the exterior, and > (2*norm+variation)/(2*s) to
  // prove strict inward growth in the interior. Multiply both by
  // 2*s and double s while the next outer cost still fits the latter.
  let scale=1n,cost=0n;
  if(level<0n){
    const error=checked(2n*norm+variation);
    while(scale<4096n&&-32n*level*scale**3n<=error)scale*=2n;
    const outer=checked(-4n*level*scale**3n);
    cost=outer>error?outer:error;
    scale*=2n;
  }
  const shift=checked(scale*change+cost);
  const [[a,b,c],[,e,f],[,,g]]=base.map((row,i)=>row.map((x,j)=>checked(scale*x-(i===j?shift:0n))));
  // Sylvester's criterion, using only integer minors.
  if(a<=0n||e<=0n||g<=0n)return false;
  const minor=checked(checked(a*e)-checked(b*b));
  if(minor<=0n)return false;
  return checked(checked(minor*g)+checked(2n*b*c*f)-checked(a*f*f)-checked(e*c*c))>0n;
}

// On one orthant x_i=+/-r*t_i, the Bernstein controls of t_i^p are
// C(j,p)/C(d,p). They increase with the integer control index j. Take
// interval sums on boxes of *indices*, splitting only if inconclusive.
// This certifies the entire tensor without allocating (d+1)^3 entries.
export function orthantCaps(model:Model,r:Q):WindowPatch[]|undefined{
  const d=model.degrees,w={left:140000};
  const tables=d.map(n=>{
    const cache=new Map<number,bigint[]>();
    return (p:number)=>{
      const old=cache.get(p);
      if(old)return old;
      spend(w,n+1);
      const row=Array<bigint>(n+1).fill(0n);
      row[p]=1n;
      for(let j=p+1;j<=n;j++)row[j]=row[j-1]*BigInt(j)/BigInt(j-p);
      cache.set(p,row);
      return row;
    };
  });
  const origin=model.rows.find(row=>row.powers[3]===model.degree);
  if(!origin)return;
  const sign=origin.n>0n?1:-1;
  const den=checked(model.den*r[1]**BigInt(model.degree));
  let common=1n;
  const terms=model.rows.map(({powers:p,n})=>{
    const a=tables.map((f,i)=>f(p[i]));
    const divisor=a.reduce((s,b,i)=>s*b[d[i]],1n);
    common=lcm(common,divisor);
    const value=checked(n*r[0]**BigInt(model.degree-p[3])*r[1]**BigInt(p[3]));
    return {value:sign<0?-value:value,p,a,divisor};
  });
  const patches:WindowPatch[]=[];
  function patch(mask:number,level:bigint){
    const inward=axes.map(i=>mask&1<<i?1:-1);
    const corner=inward.map(v=>v>0?negate(r):r);
    const box=corner.map((x,i):[Q,Q]=>inward[i]>0?[x,zero]:[zero,x]);
    patches.push({center:corner,box,inward,sign,level:fraction(sign>0?level:-level,den)});
  }
  function oriented(mask:number,trial=false){
    let level=0n;
    const rows=terms.map(({value,p,a,divisor})=>{
      for(const i of axes)if((mask&1<<i)&&p[i]%2)value=-value;
      level+=value;
      return {a,c:checked(value*(common/divisor)),p,value};
    });
    let flat=false,stationary=trial;
    if(model.degree>12)for(const i of axes){
      if(rows.reduce((s,t)=>s+t.value*BigInt(t.p[i]),0n))stationary=false;
      else flat=true;
      if(flat&&!stationary)break;
    }
    return {rows,level,flat,stationary};
  }
  const h=d.map(k=>Math.floor(k/2));
  const prepared=new Map<number,ReturnType<typeof oriented>>();
  // A constant positive definite part needs three pure squares. Leave
  // 50 bits per factor of the 3900-bit determinant for summation and
  // dyadic scaling. Ordinary separable layers use flatCap below.
  if(model.degree>12&&axes.every(i=>h[i]&&terms.some(t=>t.p[i]===2*h[i]&&t.p[3]+t.p[i]===model.degree))
    &&terms.some(t=>axes.filter(i=>t.p[i]>=h[i]).length>=2)&&terms.every(t=>abs(t.value)<(1n<<1250n))){
    const odd=axes.reduce((s,i)=>s|((h[i]%2)<<i),0);
    for(let mask=0;mask<8;mask++)if((mask&odd)===mask){
      // The fallback needs the same signed rows, level and flat-axis
      // test. Compute them only once, even if the identity fails.
      const data=oriented(mask,true);
      prepared.set(mask,data);
      const {rows,level}=data;
      if(!data.stationary)continue;
      if(!quadraticCap(rows,h,level,w))continue;
      // A mismatch on any odd power gives u_i>=1. The outer bound
      // excludes that entire orthant, including its coordinate planes.
      if(level<=0n)for(let k=0;k<8;k++)if((k&odd)===mask)patch(k,level);
      return patches;
    }
  }
  for(let mask=0;mask<8;mask++){
    const {rows,level,flat:hasFlatAxis,stationary}=prepared.get(mask)??oriented(mask);
    function positive(lo:number[],hi:number[]):boolean{
      spend(w,1+rows.length);
      let lower=0n,upper=0n;
      for(const {a:[x,y,z],c} of rows){
        const u=c*x[lo[0]]*y[lo[1]]*z[lo[2]],v=c*x[hi[0]]*y[hi[1]]*z[hi[2]];
        lower+=c>0n?u:v;
        upper+=c>0n?v:u;
      }
      if(lower>0n)return true;
      if(upper<=0n)return false;
      const axis=axes.reduce((i,j)=>hi[i]-lo[i]>=hi[j]-lo[j]?i:j);
      if(lo[axis]===hi[axis])return false;
      const mid=Math.floor((lo[axis]+hi[axis])/2);
      return positive(lo,hi.with(axis,mid))&&positive(lo.with(axis,mid+1),hi);
    }
    const flat=hasFlatAxis&&flatCap(rows,d,level,common,w,stationary);
    if(level>0n){
      if(flat)continue;
      if(!positive([0,0,0],d))return;
      continue;
    }
    // Partition the complement of (d_x,d_y,d_z) by the first
    // coordinate strictly below its maximum. Only the window corner
    // can have an exceptional sign, exactly the radial test below.
    const lo=[0,0,0];
    if(!flat)for(const i of axes){
      if(!positive(lo,d.with(i,d[i]-1)))return;
      lo[i]=d[i];
    }
    patch(mask,level);
  }
  return patches;
}

function tensor(model:Model,r:Q,w:Work):Tensor{
  const d=model.degrees;
  let size=1;
  const stride=d.map(k=>{const i=size;size*=k+1;return i;});
  if(size>4096||d.some(k=>!k))throw new Error('窗口张量超过预算');
  spend(w,size*model.rows.length);
  const basis=d.map(k=>bernsteinAxis(w,k));
  const den=basis.reduce((a,b)=>checked(a*b.den),checked(model.den*r[1]**BigInt(model.degree)));
  const data=Array<bigint>(size).fill(0n);
  for(const {powers:p,n} of model.rows){
    const [x,y,z]=basis.map((b,i)=>b.controls(p[i]));
    const c=checked(n*r[0]**BigInt(model.degree-p[3])*r[1]**BigInt(p[3]));
    let k=0;
    for(const a of z)for(const b of y){
      const q=c*a*b;
      for(const t of x){data[k]=checked(data[k]+q*t);k++;}
    }
  }
  return {d,data,stride,den};
}

// A slightly off-centre first split keeps common symmetry planes in
// cell interiors. All subsequent splits are exact midpoints.
function halve(t:Tensor,i:number,first:boolean,w:Work):Tensor[]{
  const {data,stride,d}=t,k=d[i],s=stride[i];
  const bits=first?5n:1n,a=first?[17n,15n,19n][i]:1n,b=(1n<<bits)-a;
  spend(w,(k+2)*data.length);
  const den=checked(t.den<<bits*BigInt(k));
  const left=Array<bigint>(data.length),right=Array<bigint>(data.length),v=Array<bigint>(k+1);
  for(let base=0;base<data.length;base+=(k+1)*s)for(let j=base;j<base+s;j++){
    for(let h=0;h<=k;h++)v[h]=data[j+h*s];
    for(let h=k;h>=0;h--){
      left[j+(k-h)*s]=checked(v[0]<<bits*BigInt(h));
      right[j+h*s]=checked(v[h]<<bits*BigInt(h));
      for(let l=0;l<h;l++)v[l]=first?b*v[l]+a*v[l+1]:v[l]+v[l+1];
    }
  }
  // Every accepted chart must stay away from internal cuts. A zero
  // corner or opposite corner signs *on this new face* already imply
  // a crossing. No further refinement of this partition can succeed.
  const j=(i+1)%3,l=(i+2)%3,u=d[j]*stride[j],span=d[l]*stride[l];
  const sign=right[0]>0n?1:-1;
  if([0,u,span,u+span].some(k=>sign>0?right[k]<=0n:right[k]>=0n))throw new Error('零集穿过内部切分面');
  return [{data:left,stride,d,den},{data:right,stride,d,den}];
}

// A control tensor scaled by any *positive* common denominator suffices
// for the sign test. Subdivide only coordinates with nonzero curvature:
// in a multilinear tensor all controls already equal vertex values.
export function positiveControls(data:bigint[],d:number[],w:Work){
  const stride=[1,d[0]+1,(d[0]+1)*(d[1]+1)];
  function visit(t:Tensor,depth:number):boolean{
    spend(w,t.data.length);
    if(t.data.every(x=>x>0n))return true;
    if(depth>=18||t.data[0]<=0n||t.data.at(-1)!<=0n)return false;
    let i=-1,peak=0n;
    spend(w,3*t.data.length);
    for(const j of axes)if(d[j]>1){
      const h=stride[j];
      for(let k=0;k<t.data.length;k++)if(Math.floor(k/h)%(d[j]+1)<d[j]-1){
        const q=abs(t.data[k+2*h]-2n*t.data[k+h]+t.data[k]);
        if(q>peak){peak=q;i=j;}
      }
    }
    return i>=0&&halve(t,i,false,w).every(next=>visit(next,depth+1));
  }
  return visit({data,d,stride,den:1n},0);
}

// Signed derivative controls give monotonicity. Second differences in
// normalized cell coordinates give a common strict Hessian lower bound
// by row diagonal dominance. No finite difference of samples is used.
function bounds({data,d,stride}:Tensor,w:Work){
  spend(w,10*data.length);
  const diag=axes.map(()=>[max,-max]),off=axes.map(()=>0n);
  const up=axes.map(()=>max),down=up.slice();
  const faces=axes.map(()=>[0,0]);
  for(let k=0;k<data.length;k++){
    const x=data[k],index=axes.map(i=>Math.floor(k/stride[i])%(d[i]+1));
    for(const i of axes){
      const j=index[i],a=stride[i];
      if(j===0||j===d[i]){
        const side=Number(j>0),s=x>0n?1:x<0n?-1:2;
        const old=faces[i][side];
        faces[i][side]=!old||old===s?s:2;
      }
      if(j===d[i])continue;
      const delta=data[k+a]-x;
      if(delta<up[i])up[i]=delta;
      if(-delta<down[i])down[i]=-delta;
      if(j+1<d[i]){
        const q=(data[k+2*a]-data[k+a]-delta)*BigInt(d[i]*(d[i]-1));
        if(q<diag[i][0])diag[i][0]=q;
        if(q>diag[i][1])diag[i][1]=q;
      }
    }
  }
  for(const i of axes)for(let j=0;j<i;j++){
    const a=stride[i],b=stride[j];
    let peak=0n;
    for(let k=0;k<data.length;k++)if(Math.floor(k/a)%(d[i]+1)<d[i]&&Math.floor(k/b)%(d[j]+1)<d[j]){
      const q=abs(data[k+a+b]-data[k+a]-data[k+b]+data[k]);
      if(q>peak)peak=q;
    }
    peak*=BigInt(d[i]*d[j]);
    off[i]+=peak;off[j]+=peak;
  }
  return {up,down,faces,off,lower:(sign:number,active=axes)=>active.reduce((v,i)=>{
    const q=(d[i]<2?0n:sign>0?diag[i][0]:-diag[i][1])-off[i];
    return q<v?q:v;
  },max)};
}

// A continued-fraction candidate strictly inside the interval.
// It is never evidence until checked against the original polynomial.
function inside(lo:Q,hi:Q):Q{
  if(lo[0]<0n)return hi[0]>0n?zero:negate(inside(negate(hi),negate(lo)));
  const k=lo[0]/lo[1];
  if((k+1n)*hi[1]<hi[0])return [k+1n,1n];
  const a=lo[0]-k*lo[1],b=hi[0]-k*hi[1];
  if(!a){
    const n=hi[1]/b+1n;
    return [k*n+1n,n];
  }
  const [n,d]=inside([hi[1],b],[lo[1],a]);
  return [k*n+d,n];
}

// A strictly convex cell has at most one critical point on its
// anchored face. A short Newton solve proposes rational coordinates
// even when their denominators would require dozens of subdivisions.
// Neither convergence nor proximity to a zero is evidence.
export function suggest(model:Model,box:Box,center:Q[],free:number[],closed=false){
  const x=center.map(([n,d])=>Number(n)/Number(d));
  const l=free.length;
  for(let step=0;step<8;step++){
    const rows=free.map(()=>Array<number>(l+1).fill(0));
    for(const {n,powers:p} of model.rows){
      for(let i=0;i<l;i++){
        const a=free[i];
        if(!p[a])continue;
        for(let j=0;j<=l;j++){
          const b=free[j];
          let q=Number(n)*p[a]*(j===l?1:p[b]-Number(a===b));
          if(!q)continue;
          for(const k of axes)q*=x[k]**(p[k]-Number(k===a)-Number(k===b));
          rows[i][j]+=q;
        }
      }
    }
    for(let i=0;i<l;i++){
      const d=rows[i][i];
      if(!d||!Number.isFinite(d))return;
      for(let j=i+1;j<=l;j++)rows[i][j]/=d;
      for(let k=0;k<l;k++)if(k!==i){
        const f=rows[k][i];
        for(let j=i+1;j<=l;j++)rows[k][j]-=f*rows[i][j];
      }
    }
    let error=0;
    for(let i=0;i<l;i++){
      const k=free[i],delta=rows[i][l];
      x[k]-=delta;
      if(!Number.isFinite(x[k]))return;
      error=Math.max(error,Math.abs(delta)/(1+Math.abs(x[k])));
    }
    if(error<1e-15)break;
  }
  const point=center.slice();
  for(const i of free){
    const delta=(1+Math.abs(x[i]))*2**-47;
    if(!Number.isFinite(x[i]+delta)||!Number.isFinite(x[i]-delta))return;
    point[i]=inside(binaryWindowCoordinate(x[i]-delta),binaryWindowCoordinate(x[i]+delta));
    const a=compare(point[i],box[i][0]),b=compare(point[i],box[i][1]);
    if(a<0n||b>0n||!closed&&(!a||!b))return;
  }
  return point;
}

// Prove each *entire* closed box is empty, a single point or a radial
// ball boundary. No patch can touch an internal partition face.
export function windowPatches(model:Model,r:Q){
  // Keep the negative path bounded on dense, high-degree previews.
  // Small tensors can afford a few more splits to separate nearby wells.
  const size=model.degrees.reduce((n,k)=>n*(k+1),1);
  const w={left:size<=64?320000:130000},patches:WindowPatch[]=[];
  const start=tensor(model,r,w);
  let count=0;
  // Reorient a window corner to u=0. Dividing by the strictly positive
  // corner basis function on an open ray replaces each other basis term
  // by a positive constant times a product of (u_i/(1-u_i))^j_i.
  // If just the corner ordinate is nonpositive, this sum increases
  // strictly along every ray, even on an edge. The opposite faces have
  // strictly positive controls. No monotonicity of F itself is required.
  function cap(t:Tensor,box:Box){
    const sides=axes.map(i=>[0,1].filter(j=>!compare(box[i][j],j?r:negate(r))));
    for(const a of sides[0])for(const b of sides[1])for(const c of sides[2]){
      const corner=[a,b,c],k=corner.reduce((s,j,i)=>s+j*t.d[i]*t.stride[i],0);
      const sign=t.data[k?0:1]>0n?1:-1;
      if(sign>0?t.data[k]>0n:t.data[k]<0n)continue;
      spend(w,t.data.length);
      if(!t.data.every((x,j)=>j===k||(sign>0?x>0n:x<0n)))continue;
      if(patches.length>=64)throw new Error('窗口分量过多');
      patches.push({center:corner.map((j,i)=>box[i][j]),box,inward:corner.map(j=>1-2*j),
        sign,level:fraction(t.data[k],t.den)});
      return true;
    }
    return false;
  }
  function chart(t:Tensor,box:Box){
    const {up,down,faces,off,lower}=bounds(t,w);
    for(const sign of [1,-1]){
      const inward=axes.map(i=>{
        if((sign>0?up:down)[i]>=0n&&!compare(box[i][0],negate(r)))return 1;
        if((sign>0?down:up)[i]>=0n&&!compare(box[i][1],r))return -1;
        return 0;
      });
      const free=axes.filter(i=>!inward[i]),corner=!free.length;
      const full=lower(sign),mu=full>0n?full:lower(sign,free);
      if(!corner&&mu<=0n)continue;
      const slopes=axes.map(i=>BigInt(t.d[i])*(sign*inward[i]>0?up:down)[i]);
      let center=axes.map(i=>inward[i]?box[i][Number(inward[i]<0)]:inside(...box[i]));
      let exact=evaluateWorld(model,center);
      if(!corner&&exact.value*BigInt(sign)>=0n&&free.some(i=>exact.gradient[i])){
        spend(w,model.rows.length*80);
        const p=suggest(model,box,center,free);
        if(p){
          const q=evaluateWorld(model,p);
          if(q.value*BigInt(sign)<0n||free.every(i=>!q.gradient[i])){
            center=p;exact=q;
          }
        }
      }
      const {value,den,gradient}=exact;
      const f=value*BigInt(sign);
      const minimum=mu>0n&&axes.every(i=>inward[i]?
        gradient[i]*BigInt(inward[i]*sign)>=0n:!gradient[i]);
      if(f>0n&&(minimum||corner))return true;
      if(f>0n||!f&&!(minimum||corner))continue;
      // A linear normal term can prevent full strict convexity at a
      // window face. For tangent displacement u and inward distances v
      // in unit-box coordinates the radial derivative times the radius
      // is >= mu |u|^2 + sum_j (slopes_j - off_j) v_j. Indeed, moving
      // off the face changes tangent derivatives by the mixed Hessian
      // bounds and each |u_i|<=1. Require strict growth on every ray.
      if(!corner&&full<=0n&&(!minimum||inward.some((x,i)=>x&&slopes[i]<=off[i])))continue;
      // All non-anchored faces must be strictly positive. For a
      // stationary minimum, Taylor gives f(x)>=f(c)+mu*|x-c|^2/2,
      // including one-sided derivatives at the original window.
      const enclosed=axes.every(i=>box[i].every((a,j)=>{
        if(inward[i]===(j?-1:1)||faces[i][j]===sign)return true;
        if(!minimum)return false;
        if(inward[i]&&full<=0n)return slopes[i]*den+f*t.den>0n;
        const [n,d]=divide(difference(a,center[i]),difference(box[i][1],box[i][0]));
        return mu*n*n*den+2n*f*t.den*d*d>0n;
      }));
      if(!enclosed)continue;
      // Strict convexity and a negative centre give one positive
      // crossing per allowed ray. At a monotone corner, every radial
      // restriction is nondecreasing, polynomial and nonconstant.
      if(patches.length>=64)throw new Error('窗口分量过多');
      patches.push({center,box,inward,sign,level:fraction(value,den)});
      return true;
    }
    return false;
  }
  function visit(t:Tensor,box:Box,depth:number){
    if(++count>4096)throw new Error('窗口细分超出预算');
    spend(w,t.data.length);
    if(t.data.every(x=>x>0n)||t.data.every(x=>x<0n)||cap(t,box)||chart(t,box))return;
    if(depth>=32)throw new Error('窗口仍有未认证区域');
    function descend(current:Tensor,cell:Box,i:number){
      if(i===3){visit(current,cell,depth+1);return;}
      const [lo,hi]=cell[i],m=depth?midpoint(lo,hi):times(r,[[1n,-1n,3n][i],16n]);
      halve(current,i,!depth,w).forEach((child,j)=>{
        const next=cell.slice();
        next[i]=j?[m,hi]:[lo,m];
        descend(child,next,i+1);
      });
    }
    descend(t,box,0);
  }
  visit(start,axes.map(()=>[negate(r),r]),0);
  return patches;
}
