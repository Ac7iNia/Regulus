import type {Equation,ExactComplexInput as Z} from '@projective3d/contracts';
import {coefficient,fraction,plus,times,univariate as u,type Rational as Q} from '@projective3d/library';

type P=u.Poly;
type Frame<T>=[T,T,T,T]; // two columns, in column order
const {one,zero,add,product,scale,negate,divide,difference,encode}=u;
const c=(q:Q)=>q[0]?[q]:[];
const sub=(p:P,q:P)=>add(p,scale(q,negate(one)));
const square=(q:Q)=>times(q,q);
const three:Q=[3n,1n],four:Q=[4n,1n],half:Q=[1n,2n];

export function invertResidue(p:P,f:P){
  let a=f,b=p,x:P=[],y:P=[one];
  while(b.length){
    const {r,q}=u.divRem(a,b);
    [a,b]=[b,r];[x,y]=[y,sub(x,product(q,y))];
  }
  if(a.length===1)return scale(x,divide(one,a[0]));
}

function realRows(f:P,rows:P[]){
  const {roots,factors}=u.decompose(f);
  if(factors.length!==1||factors[0].multiplicity!==1)return;
  const read=u.isolatedCoordinates(factors,rows);
  return roots.map(({interval:[lo,hi]}):{values:string[];interval?:u.Interval}=>{
    const row=u.compare(lo,hi)?read(1,encode(lo),encode(hi)):rows.map(p=>encode(u.valueAt(p,lo)));
    if(!row)throw new Error('二元三次标架超出编码预算');
    return {interval:[lo,hi],values:row.map(s=>s.replace(/^alg\((?!extended;)/,'alg(extended;'))};
  });
}

// det(P,Q)=1 and F(Pu+Qv)=b u²v+L uv²+d v³ at a simple root P.
// L is the actual coefficient, not the divided cubic coefficient.
// The determinant-one columns [P/b,bQ-LP/2] turn F into u²v-D v³/4,
// since D=b²(L²-4bd). Verify all four coefficients in the original form,
// modulo the entire square-free polynomial, including nonreal roots.
function certifies(m:Q[],D:Q,[x,y,z,w]:Frame<P>,f?:P){
  const mul=(p:P,q:P)=>f?u.divRem(product(p,q),f).r:product(p,q);
  if(sub(sub(mul(x,w),mul(y,z)),[one]).length)return false;
  const result:P[]=[[],[],[],[]];
  for(let i=0;i<=3;i++){
    let row:P[]=[c(m[i])];
    for(let k=0;k<3;k++){
      const a=k<i?y:x,b=k<i?w:z;
      row=Array.from({length:row.length+1},(_,j)=>add(mul(row[j]??[],a),mul(row[j-1]??[],b)));
    }
    row.forEach((p,j)=>result[j]=add(result[j],p));
  }
  return !result[0].length&&!sub(result[1],[one]).length&&!result[2].length&&
    !add(result[3],c(divide(D,four))).length;
}

function frames(terms:Equation['terms'],axis:number){
  const m=[zero,zero,zero,zero];
  for(const t of terms)m[t.powers[axis]]=coefficient(t.coefficient);
  const [a,b,h,d]=m;
  const D=difference(plus(square(times(b,h)),times([18n,1n],times(times(a,b),times(h,d)))),
    plus(times([27n,1n],square(times(a,d))),
      times(four,plus(times(times(a,h),square(h)),times(times(b,d),square(b))))));
  if(!D[0])return;
  const f=u.trim(m.slice());
  // P=(1,t), Q=(0,1), b=f'(t), L=h+3dt.
  const derivative=u.trim([b,times([2n,1n],h),times(three,d)]);
  const inv=invertResidue(derivative,f);
  if(!inv)return;
  const slope=scale([h,times(three,d)],negate(half));
  const cols:Frame<P>=[inv,u.divRem([zero,...inv],f).r,
    slope,add(derivative,[zero,...slope])];
  if(!certifies(m,D,cols,f))return;
  const rows=realRows(f,cols);
  if(!rows)return;
  if(!d[0]){
    // P=(0,1), Q=(-1,0). A simple root at infinity requires h != 0.
    if(!h[0])return;
    const inf:Frame<P>=[[],c(negate(divide(one,h))),c(h),c(times(negate(half),b))];
    if(!certifies(m,D,inf))return;
    rows.unshift({values:inf.map(q=>encode(q[0]??zero))});
  }
  if(rows.length!==(D[0]>0n?3:1))return;
  return {D,rows,f,cols};
}

type Block=NonNullable<ReturnType<typeof frames>>;
const lcm=(a:bigint,b:bigint)=>fraction(a,b)[0]*b;

// If two real root sets differ by a rational affine change s=m r+n,
// their centered monic coefficients satisfy p_B=m² p_A and q_B=m³ q_A.
// Use this only to propose the map. Divisibility verifies it for *all*
// three roots, including the pairs where r+s vanishes. Transport both
// the root and its frame, so joins and graphs use the same embedding.
function sharedRoots(A:Block,B:Block){
  if(A.rows.length!==3||B.rows.length!==3||A.f.length!==4||B.f.length!==4)return;
  function center(f:P){
    const x=negate(divide(f[2],times(three,f[3])));
    return {x,p:difference(divide(f[1],f[3]),times(three,square(x))),q:divide(u.valueAt(f,x),f[3])};
  }
  const a=center(A.f),b=center(B.f);
  if(!a.p[0]||!b.p[0])return;
  const ratio=divide(b.p,a.p);
  const m=a.q[0]?divide(b.q,times(a.q,ratio)):u.rationalRoots([negate(ratio),zero,one]).at(-1);
  if(!m?.[0])return;
  const change=[difference(b.x,times(a.x,m)),m];
  const apply=(p:P)=>p.reduceRight<P>((row,t)=>add(product(row,change),c(t)),[]);
  if(u.divRem(apply(B.f),A.f).r.length)return;
  const rows=realRows(A.f,[...B.cols.map(apply),change,[zero,one]]);
  if(rows?.length!==3)return;
  const left=rows.map(r=>r.values[5]);
  if(m[0]<0n)rows.reverse();
  return {left,right:rows.map(r=>r.values[4]),frames:rows.map(r=>({values:r.values.slice(0,4)}))};
}

// Newton sums of a cubic, plus the traces of each frame entry times
// the powers of its root. The largest required exponent is 3*9+2+2.
function traces(block:Block){
  const f=scale(block.f,divide(one,block.f[3])),powers:P=[three];
  for(let k=1;k<=31;k++){
    let v=zero;
    for(let i=1;i<=3&&i<=k;i++)
      v=difference(v,times(f[3-i],k===i?[BigInt(k),1n]:powers[k-i]));
    powers.push(v);
  }
  const entries=block.cols.map(p=>powers.slice(0,30).map((_,k)=>
    p.reduce((s,c,i)=>plus(s,times(c,powers[k+i])),zero)));
  return {powers,entries,den:f.reduce((d,t)=>lcm(d,t[1]),1n)};
}

// A generic world frame mixes all six minors. Instead of recomputing a
// compositum for each one, select T=d*sigma*H, H=r+s, for the two binary
// roots r,s. Then T³=Q H³ has degree at most nine. This chart is optional:
// a collision, a zero H, or an oversized certificate leaves the original
// factored expressions intact.
function jointFrame(A:Block,B:Block,q:Q,sigma:u.Interval,matrix:Q[][],root:string,imaginary:boolean){
  const left=A.rows[0].interval;
  if(A.f.length!==4||B.f.length!==4||!left||!u.compare(...left)||!u.compare(...sigma))return;
  const a=traces(A),b=traces(B);
  // An integral scaling keeps denominator growth out of the Newton sums.
  let e=1n;
  while(e<=64n&&e**3n%q[1])e++;
  const d:Q=[lcm(a.den,b.den)*(e<=64n?e:q[1]),1n];
  if(d[0]>1n<<48n)return;
  const Q=times(q,times(d,square(d))),powers:P=[one];
  while(powers.length<=9)powers.push(times(powers.at(-1)!,Q));
  // tr(g(r) j(s) H^shift (Q H³)^k), via two univariate traces.
  function moment(x:P,y:P,k:number,shift:number){
    let v=zero,choose=1n;
    const n=k*3+shift;
    for(let i=0;i<=n;i++){
      v=plus(v,times([choose,1n],times(x[i],y[n-i])));
      choose=choose*BigInt(n-i)/BigInt(i+1);
    }
    return times(v,powers[k]);
  }
  const F=[one],sums:P=[zero];
  for(let k=1;k<=9;k++){
    sums.push(moment(a.powers,b.powers,k,0));
    let v=zero;
    for(let j=1;j<=k;j++)v=difference(v,times(F[k-j],sums[j]));
    F.push(divide(v,[BigInt(k),1n]));
  }
  function expand(row:P,shift:number){
    const values:P=Array(row.length*3+shift).fill(zero);
    row.forEach((t,k)=>values[3*k+shift]=t);
    return u.trim(values);
  }
  if(!F[9][0])return;
  const modulus=expand(F.slice().reverse(),0);
  // Lagrange trace numerator evaluated at z=T³ equals F'(z) times
  // the desired residue. Use the SAME nonzero scale H² F'(z) on all
  // Plücker coordinates. Thus H²/sigma=d T²/Q and H²*sigma=T H/d.
  function numerator(x:P,y:P,shift:number,exponent:number,weight=one){
    const moments:P=[],row:P=[];
    for(let k=0;k<9;k++){
      moments.push(moment(x,y,k,shift));
      let v=zero;
      for(let j=0;j<=k;j++)v=plus(v,times(F[j],moments[k-j]));
      row.push(times(v,weight));
    }
    return expand(row.reverse(),exponent);
  }
  const entry=(i:number,j:number,w=one)=>numerator(a.entries[i],b.entries[j],2,0,w);
  const minus=negate(one);
  const rows=[numerator(a.powers,b.powers,0,2,divide(d,Q)),numerator(a.powers,b.powers,1,1,divide(one,d)),
    entry(0,2),entry(0,3),entry(1,2),entry(1,3),entry(2,0,minus),entry(2,1,minus),entry(3,0,minus),entry(3,1,minus)];
  // For each world minor j the exterior-square action is rational:
  // a_j + (b_j + eta c_j) omega + eta d_j / omega. Apply it before
  // encoding, retaining a single homogeneous scale across all minors.
  const den:Q=[rows.flat().reduce((n,t)=>lcm(n,t[1]),2n),1n];
  const terms=matrix.map(row=>{
    const blend=(start:number)=>row.slice(1,5).reduce<P>((v,w,j)=>add(v,scale(rows[start+j],w)),[]);
    const a=scale(rows[0],row[0]),b=blend(2),c=blend(6),d=scale(rows[1],row[5]);
    const plus=add(c,d);
    // omega=1 or -1/2 ± i sqrt(3)/2. The two signs use the
    // same real pair and opposite imaginary pair.
    return [add(a,b),plus,sub(a,scale(b,half)),scale(plus,negate(half)),
      scale(b,half),scale(sub(c,d),half)].map(p=>scale(p,den).map(encode).join(','));
  });
  const generator=modulus.map(encode).join(',');
  if(generator.length+Math.max(...terms.flat().map(s=>s.length))>4096)return;
  return (right?:u.Interval)=>{
    if(!right||!u.compare(...right))return;
    const ends=[plus(left[0],right[0]),plus(left[1],right[1])]
      .flatMap(t=>sigma.map(z=>times(d,times(t,z)))).sort((x,y)=>Number(u.compare(x,y)));
    let interval:u.Interval;
    // The Sturm check certifies square-freeness of the entire candidate
    // and uniqueness in the enclosure of this particular product.
    try{interval=u.selectedInterval(modulus,ends[0],ends[3]);}
    catch(error){if(error instanceof Error)return;throw error;}
    const prefix='alg(extended;'+generator+';'+interval.map(encode).join(';')+';';
    const forms=terms.map(row=>row.map(value=>value?prefix+value+')':'0'));
    const graphs:{world:Z[]}[]=[];
    for(const eta of [root,neg(root)])for(const k of [0,1,-1]){
      const sine=k===1?'sqrt(3)':'-sqrt(3)';
      const world=forms.map(([e,f,a,b,c,d]):Z=>{
        const x=k?a:e,y=mul(eta,k?b:f),z=k?mul(sine,c):'0',w=k?mul(sine,mul(eta,d)):'0';
        const re=imaginary?sum(x,neg(w)):sum(x,y);
        const im=imaginary?sum(y,z):sum(z,w);
        return im==='0'?re:[re,im];
      });
      graphs.push({world});
    }
    return graphs;
  };
}

const neg=(x:string)=>x==='0'?'0':'-('+x+')';
const mul=(x:string,y:string)=>x==='0'||y==='0'?'0':x==='1'?y:y==='1'?x:'('+x+')*('+y+')';
const sum=(x:string,y:string)=>x==='0'?y:y==='0'?x:'('+x+')+('+y+')';
function phase(re:string,im:string,k:number):Z{
  if(!k)return im==='0'?re:[re,im];
  const a='-1/2',b=k+'/2*sqrt(3)';
  return [sum(mul(a,re),neg(mul(b,im))),sum(mul(b,re),mul(a,im))];
}

// Fix one real source root. Its image is one of the three target roots.
// In normalized coordinates, any graph carrying that root to the target
// is upper triangular. Its off-diagonal entry vanishes by the uv² term.
// Write the diagonal as sigma*(eta,1). The remaining coefficients require
// sigma³=-D_A/D_B and eta²=D_B/D_A. There are exactly 3*2*3 graphs.
// Scale the Plücker vector by 1/sigma so the cube root occurs only in
// the two end minors, never in a product with either binary root.
export function binaryFrameGraphs(a:Equation['terms'],b:Equation['terms'],order:number[],
    transform?: (order:readonly number[])=>Q[][]){
  let A=frames(a,order[1]),B=frames(b,order[3]);
  if(!A||!B)return;
  if(B.rows.length!==3){
    if(A.rows.length!==3)return;
    [A,B]=[B,A];
    order=[order[2],order[3],order[0],order[1]];
  }
  const q=negate(divide(A.D,B.D)),r=divide(B.D,A.D);
  if(difference(times(q,r),negate(one))[0])return;
  const lifts=realRows([negate(q),zero,zero,one],[[zero,one],[zero,zero,divide(one,q)]]);
  if(lifts?.length!==1)return;
  const [sigma,inv]=lifts[0].values;
  const shared=sharedRoots(A,B);
  const imaginary=r[0]<0n,root='sqrt('+encode(imaginary?negate(r):r)+')';
  const joint=!shared&&transform&&lifts[0].interval?
    jointFrame(A,B,q,lifts[0].interval,transform(order),root,imaginary):undefined;
  const [x,y,u,v]=A.rows[0].values,lines:(Z[]|{world:Z[]})[]=[];
  const targets:typeof B.rows=shared?.frames??B.rows;
  for(const {values:[s,t,p,h],interval} of targets){
    const projected=joint?.(interval);
    if(projected){lines.push(...projected);continue;}
    // [s p;t h] diag(eta,1) [v -u;-y x].
    const real=[mul(p,x),mul(h,x),mul(p,y),mul(h,y)];
    const term=[neg(mul(s,u)),neg(mul(t,u)),neg(mul(s,v)),neg(mul(t,v))];
    for(const eta of [root,neg(root)])for(const k of [0,1,-1]){
      const row=real.map((a,i)=>{
        const z=mul(term[i],eta);
        return imaginary?phase(a,z,k):phase(sum(a,z),'0',k);
      });
      const det=mul(sigma,eta);
      lines.push([inv,...row,imaginary?phase('0',det,-k):phase(det,'0',-k)]);
    }
  }
  return {order,lines,shared};
}
