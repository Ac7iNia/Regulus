import {mathLimits,type Equation,type GeometryValue,type KernelPort} from '@projective3d/contracts';
import {coefficient,fraction,isolatedNonRealDisks,quadraticPairs,rationalOrbits,Ring,times,univariate as poly} from '@projective3d/library';
import {axes,pair,rational} from './singular-polynomial.ts';
import {independentFrame,LineFrameError,pluckerFamily,rationalLineForm} from './classic-lines.ts';
import {selectedRoot} from './fano-resolvent.ts';
import {polarCharts,type Basis} from './fano-polar-charts.ts';
import {polarRatios} from './fano-polar-ratios.ts';
import {flexFamily} from './fano-flex.ts';

type Tensor={i:number;j:number;k:number;n:bigint}[];
// Batch quotient steps on the leading 51 bits of tall pseudo-remainders.
// Each integer row operation has determinant -1. Even if the short
// quotients differ from the full ones, the transformation preserves the
// gcd exactly. Accept only a strict decrease on the full integers.
function gcd(a:bigint,b:bigint):bigint{
  if(a<0n)a=-a;
  if(b<0n)b=-b;
  if(a<b)[a,b]=[b,a];
  while(b){
    if(b>=1n<<384n){
      const shift=BigInt(a.toString(2).length-51);
      let x=Number(a>>shift),y=Number(b>>shift),u=1,v=0,r=0,s=1;
      while(y>=2**28){
        const q=Math.floor(x/y);
        [x,y]=[y,x-q*y];
        [u,v,r,s]=[r,s,u-q*r,v-q*s];
      }
      if(v){
        const c=BigInt(u)*a+BigInt(v)*b,d=BigInt(r)*a+BigInt(s)*b;
        if(c>0n&&d>=0n&&d<c&&d<b){a=c;b=d;continue;}
      }
    }
    [a,b]=[b,a%b];
  }
  return a;
}
const lcm=(a:bigint,b:bigint)=>a/gcd(a,b)*b;
const trim=(p:bigint[])=>{while(p.length&&!p.at(-1))p.pop();return p;};
const primitive=(p:bigint[])=>{
  const d=p.reduce(gcd,0n);
  return d?p.map(x=>x/d):[];
};

function integers(e:Equation){
  const q=e.terms.map(t=>coefficient(t.coefficient));
  let den=1n;
  for(const [,d] of q){
    den=lcm(den,d);
    if(den>=1n<<8192n)return;
  }
  const coefficients=primitive(q.map(([n,d])=>n*(den/d)));
  if(!coefficients.length||coefficients.some(n=>n<=-(1n<<48n)||n>=1n<<48n))return;
  return coefficients;
}

function tensor(e:Equation){
  const h=e.terms.findIndex(t=>t.powers[3]===3);
  const coefficients=integers(e);
  if(!coefficients)return;
  const k=coefficients[h];
  if(!k)return;
  // Replace w by w/k and multiply the equation by k² to make it monic.
  const terms=e.terms.map(({powers:p},h)=>{
    const [i,j,l]=p.flatMap((n,r)=>Array(n).fill(r));
    return {i,j,k:l,n:p[3]===3?1n:coefficients[h]*k**BigInt(2-p[3])};
  });
  return {terms,k};
}

type V=[bigint,bigint,bigint];
const zero:V=[0n,0n,0n],one:V=[1n,0n,0n],c:V=[0n,1n,0n];
const add=([a,b,c]:V,[x,y,z]:V):V=>[a+x,b+y,c+z];
const scale=([a,b,c]:V,q:bigint):V=>[a*q,b*q,c*q];
const sub=(a:V,b:V)=>add(a,scale(b,-1n));
const half=([a,b,c]:V):V=>[a/2n,b/2n,c/2n];

// At P=(1,0,t,c), work modulo the monic plane cubic F(P) in c.
// The tangent plane cuts out a line through P iff its binary quadratic
// and cubic polars have a common direction. All operations in this
// stage take place in free rank three, even for special integer t.
function section(terms:Tensor,t:bigint){
  const p=[one,zero,scale(one,t),c],relation:V=[0n,0n,0n];
  for(const {i,j,k,n} of terms)if(i!==1&&j!==1&&k!==1&&i!==3){
    const count=+(j===3)+ +(k===3);
    relation[count]-=n*t**BigInt(+(i===2)+ +(j===2)+ +(k===2));
  }
  const shift=([x,y,z]:V)=>add([0n,x,y],scale(relation,z));
  const mul=(a:V,b:V)=>add(scale(a,b[0]),shift(add(scale(a,b[1]),scale(shift(a),b[2]))));
  const diff=(a:V,b:V,c:V,d:V)=>sub(mul(a,b),mul(c,d));
  const cross=([x,y,z]:V,[a,b,c]:V):V=>[y*c-z*b,z*a-x*c,x*b-y*a];
  const dot=([x,y,z]:V,[a,b,c]:V)=>x*a+y*b+z*c;
  const norm=(a:V)=>dot(cross(a,shift(a)),shift(shift(a)));
  const gradient=axes.map(()=>zero);
  for(const {i,j,k,n} of terms){
    for(const [a,b,d] of [[i,j,k],[j,k,i],[k,i,j]])gradient[a]=add(gradient[a],scale(mul(p[b],p[d]),n));
  }
  const [,A,B,C]=gradient;
  function polars(b:bigint){
    const v=[zero,C,scale(C,b),scale(add(A,scale(B,b)),-1n)];
    let q=zero,r=zero;
    for(const {i,j,k,n} of terms){
      const uv=mul(v[i],v[j]),up=add(mul(v[i],p[j]),mul(v[j],p[i]));
      q=add(q,scale(add(mul(uv,p[k]),mul(up,v[k])),n));
      r=add(r,scale(mul(uv,v[k]),n));
    }
    return [q,r];
  }
  const [q0,r0]=polars(0n),[qp,rp]=polars(1n),[qm,rm]=polars(-1n),[,r]=polars(2n);
  const q1=half(sub(qp,qm)),q2=sub(half(add(qp,qm)),q0);
  const r2=sub(half(add(rp,rm)),r0),odd=half(sub(rp,rm));
  const r3=sub(sub(sub(r,r0),scale(odd,2n)),scale(r2,4n)).map(x=>x/6n) as V;
  const r1=sub(odd,r3);
  // q2² R(b) mod Q(b) = s0+s1 b. The numerator below equals
  // q2² Res(Q,R); the change of tangent basis contributes C^6.
  const h=diff(q2,r2,q1,r3);
  const s0=diff(mul(q2,q2),r0,h,q0),s1=sub(diff(mul(q2,q2),r1,h,q1),mul(mul(q0,q2),r3));
  const resultant=add(mul(s0,diff(q2,s0,q1,s1)),mul(q0,mul(s1,s1)));
  // Cancel both forced factors in the rank-three algebra by Cramer's
  // rule. A singular sample is skipped. Only exact divisions are used.
  const q=mul(q2,mul(mul(C,C),C)),w=mul(q,q),x=shift(w),y=shift(x),n=dot(cross(w,x),y);
  if(!n)return;
  const numerators=[dot(cross(resultant,x),y),dot(cross(w,resultant),y),dot(cross(w,x),resultant)];
  if(numerators.some(a=>a%n))return;
  const reduced=numerators.map(z=>z/n) as V;
  const row=cross(reduced,shift(reduced));
  const at=(a:V)=>dot(row,a);
  // At a simple zero, the left null vector of multiplication by the
  // resultant is evaluation at c up to scale. Lift the three ratios
  // simultaneously; no division in a possibly singular sample ring.
  const denominator=mul(C,s1),u=scale(mul(C,s0),-1n),v=diff(B,s0,A,s1);
  return {t,value:norm(reduced),
    maps:[at(denominator),at(u),at(shift(denominator)),at(v)]};
}

const linear=(p:bigint[],x:bigint)=>[0n,...p].map((a,i)=>a-(p[i]??0n)*x);
function interpolate(values:bigint[],nodes:bigint[]){
  let basis=[1n];
  const row=Array<bigint>(values.length).fill(0n);
  for(let j=0;j<values.length;j++){
    for(let i=0;i<=j;i++)row[i]+=basis[i]*values[0];
    basis=linear(basis,nodes[j]);
    for(let i=1;i<values.length-j;i++){
      const y=values[i]-values[i-1],x=nodes[i+j]-nodes[i-1];
      if(y%x)return [];
      values[i-1]=y/x;
    }
  }
  return trim(row);
}

function polarProjection(e:Equation,work:Ring){
  const model=tensor(e);
  if(!model)return;
  const {terms,k}=model;
  const samples:NonNullable<ReturnType<typeof section>>[]=[];
  for(let i=-32;i<=48&&samples.length<50;i++){
    work.spend(8*terms.length);
    const sample=section(terms,BigInt(i));
    if(sample)samples.push(sample);
  }
  if(samples.length<50)return;
  const nodes=samples.map(s=>s.t);
  const f=primitive(interpolate(samples.map(s=>s.value),nodes));
  if(f.length!==28||f.some(x=>x>=1n<<512n||x<=-(1n<<512n)))return;
  const maps=axes.map(h=>interpolate(samples.map(s=>s.maps[h]),nodes));
  return {f,maps,k};
}

const bound=1n<<32768n;
function check(p:bigint[]){
  if(p.some(n=>n>=bound||n<=-bound))throw new Error('极式消元的整数位长超出预算');
  return p;
}
const product=(p:bigint[],q:bigint[])=>{
  if(!p.length||!q.length)return [];
  const r=Array<bigint>(p.length+q.length-1).fill(0n);
  p.forEach((x,i)=>q.forEach((y,j)=>{r[i+j]+=x*y;}));
  return check(r);
};
function cancel(a:bigint[],b:bigint[],x:bigint,y:bigint,shift:number){
  return trim(check(Array.from({length:Math.max(a.length,b.length+shift)},(_,i)=>
    x*(a[i]??0n)-y*(b[i-shift]??0n))));
}

// Maintain a=u*D and b=v*D modulo f. Removing common integer
// content from a row and its witness prevents coefficient explosion.
function inverse(f:bigint[],D:bigint[]){
  let a=D,b=f,u=[1n],v:bigint[]=[];
  while(b.length>1){
    while(a.length>=b.length){
      const shift=a.length-b.length,divisor=gcd(b.at(-1)!,a.at(-1)!);
      const x=b.at(-1)!/divisor,y=a.at(-1)!/divisor;
      a=cancel(a,b,x,y,shift);
      u=cancel(u,v,x,y,shift);
      const d=u.reduce(gcd,a.reduce(gcd,0n));
      if(d>1n){a=a.map(n=>n/d);u=u.map(n=>n/d);}
    }
    [a,b]=[b,a];[u,v]=[v,u];
  }
  return b.length?{inverse:v,den:b[0]}:undefined;
}

function reduce(p:bigint[],den:bigint,f:bigint[]){
  const x=f.at(-1)!;
  while(p.length>=f.length){
    const a=p.at(-1)!,d=a%x?gcd(a,x):x;
    p=cancel(p,f,x/d,a/d,p.length-f.length);
    den*=x/d;
    if(den>=bound||den<=-bound)throw new Error('极式消元的公分母超出预算');
  }
  const content=p.reduce(gcd,den);
  return {p:p.map(n=>n/content),den:den/content};
}

function polarMaps({f,maps:[D,U,N,W],k}:NonNullable<ReturnType<typeof polarProjection>>,work:Ring){
  if(f.length===28){
    const lifted=polarRatios(work,f,[D,U,N,W],k);
    if(lifted)return lifted;
  }
  const inv=inverse(f,D);
  if(!inv)return;
  return [U,N,W].map((p,i)=>reduce(product(inv.inverse,p),inv.den*(i?k:1n),f));
}

// A smooth cubic over C has exactly 27 simple lines. If its four
// quadratic first partials generate every form of degree five, they have
// no common projective zero. Full rank over one finite field proves full
// rank over Q. Failure here is inconclusive and invokes the usual solver.
function smooth(e:Equation,coefficients:bigint[]){
  return [65537,65521,32749].some(p=>smoothModulo(e,coefficients,p));
}
function smoothModulo(e:Equation,coefficients:bigint[],prime:number){
  const modulus=BigInt(prime);
  const key=(p:readonly number[])=>p.reduce((s,n)=>6*s+n,0);
  const power=axes.map(i=>key(axes.map(j=>+(i===j))));
  const monomials=(d:number)=>{
    let list=[0];
    while(d--)list=[...new Set(list.flatMap(m=>power.map(h=>m+h)))];
    return list;
  };
  const index=new Map(monomials(5).map((m,i)=>[m,i]));
  const pivots=new Map<number,number[]>();
  for(const m of monomials(3))for(const axis of axes){
    const row=Array<number>(index.size).fill(0);
    for(const [j,{powers:p}] of e.terms.entries())if(p[axis])
      row[index.get(m+key(p)-power[axis])!]+=p[axis]*Number(coefficients[j]%modulus);
    for(let i=0;i<row.length;i++){
      const x=row[i]%prime;
      if(!x)continue;
      const pivot=pivots.get(i);
      if(!pivot){pivots.set(i,row);break;}
      for(let j=i+1;j<row.length;j++)row[j]=(row[j]*pivot[i]-x*pivot[j])%prime;
    }
  }
  return pivots.size===index.size;
}

// Interpolation and the choice of tangent chart only propose lines.
// Substitute the proposed basis in the original cubic, clearing one
// common denominator. Verify all four binary coefficients modulo f.
function verify(e:Equation,f:bigint[],coefficients:bigint[],rows:NonNullable<ReturnType<typeof polarMaps>>,matrix:Basis){
  const h=rows.reduce((s,q)=>lcm(s,q.den),1n);
  const [b,c,d]=rows.map(({p,den})=>p.map(x=>x*(h/den)));
  const image=(point:bigint[][])=>matrix.map(row=>row.reduce<bigint[]>((s,q,i)=>
    q?cancel(s,point[i],1n,-q,0):s,[]));
  const u=image([[h],[],[0n,h],c]),v=image([[],[h],b,d]);
  const total:bigint[][]=[[],[],[],[]];
  for(const [j,{powers}] of e.terms.entries()){
    let values=[[coefficients[j]]];
    for(const i of axes)for(let k=0;k<powers[i];k++){
      const next:bigint[][]=Array.from({length:values.length+1},()=>[]);
      values.forEach((q,l)=>{
        next[l]=cancel(next[l],product(q,u[i]),1n,-1n,0);
        next[l+1]=cancel(next[l+1],product(q,v[i]),1n,-1n,0);
      });
      values=next;
    }
    values.forEach((q,i)=>{total[i]=cancel(total[i],q,1n,-1n,0);});
  }
  if(total.some(q=>reduce(q,1n,f).p.length))return;
  return axes.flatMap(i=>axes.slice(i+1).map(j=>{
    const q=reduce(cancel(product(u[i],v[j]),product(u[j],v[i]),1n,1n,0),h*h,f);
    return q.p.map(x=>{
      const divisor=gcd(x,q.den)*(q.den<0n?-1n:1n);
      return [x/divisor,q.den/divisor] as const;
    });
  }));
}

type PolarFrame=ReturnType<typeof coefficient>[][]|undefined;
function world(m:PolarFrame,coords:poly.Poly[]){
  if(!m)return coords;
  const indices=axes.flatMap(i=>axes.slice(i+1).map(j=>[i,j]));
  return indices.map(([r,s])=>indices.reduce<poly.Poly>((row,[i,j],h)=>{
    const factor=poly.difference(times(m[r][i],m[s][j]),times(m[r][j],m[s][i]));
    return factor[0]?poly.add(row,poly.scale(coords[h],factor)):row;
  },[]));
}

// Real member extraction and the nonreal count request the same support
// independently. Keep one bounded verified result per kernel. The key
// includes the ordered frame, the caller never receives the stored copy,
// and no optional failure is remembered.
type Cached=NonNullable<ReturnType<typeof solvePolar>>;
const recent=new WeakMap<KernelPort,{key:string;value:Cached;charge:number}>();

function validated(kernel:KernelPort,e:Equation,realSubset:boolean){
  if(e?.degree!==3||!Array.isArray(e.terms)||e.terms.length>20||!rationalLineForm(e))return;
  let frame:PolarFrame;
  try{
    const entries=independentFrame(kernel,e);
    if(entries?.some(row=>row.some(z=>!rational.test(pair(z)[0])||pair(z)[1]!=='0')))return;
    frame=entries?.map(row=>row.map(z=>coefficient(pair(z)[0])));
  }catch(error){
    if(error instanceof LineFrameError)return;
    throw error;
  }
  const work=new Ring(['t']);
  // Key only the validated data, ignoring metadata and user-supplied
  // serialization hooks, and use the actual normalized affine columns.
  const key=JSON.stringify([realSubset,Array.from(e.terms,t=>[t.coefficient,...t.powers]),
    frame?.map(row=>row.map(poly.encode))]);
  return {frame,work,key};
}

export function polarCubicFamily(kernel:KernelPort,e:Equation,realSubset=false){
  const input=validated(kernel,e,realSubset);
  if(input)return family(kernel,e,realSubset,input);
}

function family(kernel:KernelPort,e:Equation,realSubset:boolean,
    {frame,work,key}:NonNullable<ReturnType<typeof validated>>){
  const previous=recent.get(kernel);
  if(previous?.key===key){
    work.spend(previous.charge);
    return structuredClone(previous.value);
  }
  const result=solvePolar(kernel,e,realSubset,work,frame);
  if(result?.status==='valid'&&key.length<=32768&&(!realSubset||result.value.fanoSupport?.nonRealDisks)){
    const length=JSON.stringify(result).length;
    if(length<=2*mathLimits.requestBytes)
      recent.set(kernel,{key,value:structuredClone(result),charge:Math.ceil(length/64)});
  }
  return result;
}

function solvePolar(kernel:KernelPort,e:Equation,realSubset:boolean,work:Ring,frame:PolarFrame){
  const coefficients=integers(e);
  if(!coefficients||!smooth(e,coefficients))return;
  for(const {matrix,equation} of polarCharts(e,coefficients)){
    const proposal=polarProjection(equation,work);
    if(!proposal)continue;
    const f=proposal.f,polynomial=f.map(x=>fraction(x));
    const {roots,factors}=poly.decompose(polynomial);
    if(factors.length!==1||factors[0].multiplicity!==1)continue;
    if(!realSubset&&roots.length!==27){
      try{
        return work.optional(110000,()=>orbitFamily(kernel,e,coefficients,proposal,matrix,polynomial,roots,work,frame));
      }catch(error){
        if(!(error instanceof Error)||error.constructor!==Error)throw error;
        // A failed optional lift is inconclusive. Preserve the caller's
        // other chart solvers and never return only some of the lines.
        return;
      }
    }
    work.spend(27**3*4);
    const rows=polarMaps(proposal,work);
    if(!rows)continue;
    const local=verify(e,f,coefficients,rows,matrix);
    const coordinates=local&&world(frame,local);
    if(!coordinates||coordinates.flat().some(([n,d])=>n>=1n<<8192n||n<=-(1n<<8192n)||d>=1n<<8192n))continue;
    return publish(kernel,polynomial,coordinates,roots,realSubset,work);
  }
}

type RealRoots=ReturnType<typeof poly.decompose>['roots'];
function realMembers(polynomial:poly.Poly,coordinates:poly.Poly[],roots:RealRoots){
  // Dense degree-27 interpolants benefit from the extended kernel's
  // homogeneous Plücker path. Keep every coordinate in the same real
  // embedding when a member is extracted after worker transfer.
  const monic=poly.scale(polynomial,poly.divide(poly.one,polynomial.at(-1)!)).map(poly.encode);
  const encoded=coordinates.map(q=>q.map(poly.encode));
  const members=roots.map(({interval})=>{
    const [lo,hi]=interval.map(poly.encode);
    const plucker=coordinates.map((q,j)=>lo===hi?poly.encode(poly.valueAt(q,interval[0])):
      q.length<=1?encoded[j][0]??'0':'alg(extended;'+monic.join(',')+';'+lo+';'+hi+';'+encoded[j].join(',')+')');
    if(plucker.some(s=>s.length>mathLimits.scalar))throw new Error('三次面极式的直线坐标超过编码预算');
    const selected=selectedRoot(polynomial,interval);
    return {plucker,multiplicity:1,preview:coordinates.map(p=>Number(selected(p,true))*2**-64)};
  });
  return {monic,encoded,members};
}

// Conjugation preserves each Q-factor of a square-free projection.
// Invert the chart denominator and check the original cubic separately
// modulo each divisor, before adjoining the unordered conjugate pairs.
// This avoids extending the field of a real line by unrelated orbits.
function orbitFamily(kernel:KernelPort,e:Equation,coefficients:bigint[],
    proposal:NonNullable<ReturnType<typeof polarProjection>>,matrix:Basis,
    polynomial:poly.Poly,roots:RealRoots,work:Ring,frame:PolarFrame){
  const monic=poly.scale(polynomial,poly.divide(poly.one,polynomial.at(-1)!));
  const parts=rationalOrbits(monic,n=>work.spend(n),240000);
  if(!parts||parts.length<2)return;
  parts.sort((p,q)=>{
    if(p.length!==q.length)return p.length-q.length;
    for(let i=0;i<p.length;i++){
      const d=poly.compare(p[i],q[i]);
      if(d)return d>0n?1:-1;
    }
    return 0;
  });
  const plan=parts.map(p=>{
    const test=poly.rootTest(p);
    const real=roots.filter(({interval})=>test(interval));
    return {p,real,nonReal:p.length-1-real.length};
  });
  const joined=parts.reduce((q,p)=>poly.product(p,q),[poly.one]);
  if(joined.length!==monic.length||joined.some((q,i)=>poly.compare(q,monic[i])))return;
  // A nonreal 24-orbit exceeds the ordinary pair lift. For a cyclic
  // cubic, the three remaining lines can recover its flex projection.
  if(plan.length===2&&plan[0].p.length===4&&plan[1].p.length===25&&plan[1].nonReal>0){
    const p=plan[0].p;
    work.spend(4*p.length**3+proposal.maps.reduce((s,q)=>s+q.length*p.length,0));
    const d=p.reduce((d,[,b])=>lcm(d,b),1n),f=p.map(([x,b])=>x*(d/b));
    const rows=polarMaps({...proposal,f},work);
    const local=rows&&verify(e,f,coefficients,rows,matrix);
    if(local)return flexFamily(kernel,e,work,local,frame);
    return;
  }
  // Dense pair coordinates quickly exceed the scalar budget. Larger
  // orbits retain the disk representation on the support path.
  if(plan.some(({p,nonReal})=>nonReal<0||nonReal%2||nonReal&&p.length>9))return;
  const realLines=new Map<RealRoots[number],ReturnType<typeof realMembers>['members'][number]>();
  const others=[];
  for(const {p,real,nonReal} of plan){
    work.spend(4*p.length**3+proposal.maps.reduce((s,q)=>s+q.length*p.length,0));
    const d=p.reduce((d,[,b])=>lcm(d,b),1n),f=p.map(([x,b])=>x*(d/b));
    const rows=polarMaps({...proposal,f},work);
    const local=rows&&verify(e,f,coefficients,rows,matrix);
    const coordinates=local&&world(frame,local);
    if(!coordinates||coordinates.flat().some(([n,d])=>n>=1n<<8192n||n<=-(1n<<8192n)||d>=1n<<8192n))return;
    realMembers(p,coordinates,real).members.forEach((m,i)=>realLines.set(real[i],m));
    if(!nonReal)continue;
    const layer={coefficients:p.map(poly.encode),nonReal,multiplicity:1};
    const points=quadraticPairs(p,layer,coordinates,{mode:'extended',ring:work});
    if(points.length!==nonReal)return;
    for(const point of points)others.push({plucker:point.coordinates,multiplicity:1});
  }
  if(realLines.size!==roots.length||roots.length+others.length!==27)return;
  const members=[...roots.map(r=>realLines.get(r)!),...others];
  if(JSON.stringify(members).length>mathLimits.requestBytes)return;
  const result=pluckerFamily(kernel,members);
  if(result.status==='valid'&&result.value.lineFamily!.members.every((m,i)=>m.real===(i<roots.length)))return result;
}

function publish(kernel:KernelPort,polynomial:poly.Poly,coordinates:poly.Poly[],
    roots:RealRoots,realSubset:boolean,work:Ring){
  const {members,encoded,monic}=realMembers(polynomial,coordinates,roots);
  const result=pluckerFamily(kernel,members);
  if(!realSubset||result.status!=='valid')return result;
  // The original affine Grassmann chart recovers the parameter as a
  // Plücker ratio. Thus the 27 roots give distinct lines, and a line
  // is fixed by conjugation iff its parameter is real. A real change
  // of frame preserves both statements.
  const realIntervals=roots.map(({interval:[a,b]})=>[poly.encode(a),poly.encode(b)] as const);
  const nonReal=27-realIntervals.length;
  let nonRealDisks;
  try{
    nonRealDisks=work.optional(20000,()=>isolatedNonRealDisks(polynomial,nonReal,work));
  }catch(error){
    // Exhausting the optional isolation budget does not invalidate the
    // verified quotient, the real members, or the exact nonreal count.
    if(!(error instanceof Error)||error.constructor!==Error||!error.message.includes('预算'))throw error;
  }
  return {...result,value:{...result.value,fanoSupport:{
    polynomial:monic,pluckerMap:encoded,realIntervals,nonReal,...nonRealDisks&&{nonRealDisks}
  }}};
}

function slots(support:NonNullable<GeometryValue['fanoSupport']>){
  if(!support.nonRealDisks)return;
  const polynomial=Object.freeze(support.polynomial);
  const pluckerMap=Object.freeze(support.pluckerMap.map(row=>Object.freeze(row)));
  const parameters=[
    ...support.realIntervals.map(interval=>({interval:Object.freeze(interval)})),
    ...support.nonRealDisks.map(disk=>({disk:Object.freeze(disk)}))
  ];
  return Object.freeze(parameters.map(parameter=>Object.freeze({
    polynomial,pluckerMap,parameter:Object.freeze(parameter),multiplicity:1 as const
  })));
}

// A fully expanded ordinary family may be too large to cache, even
// when its common support fits easily. Keep just one frozen set of
// roots and maps per kernel. Validate the equation and the complete
// ordered frame even on a hit. A disk centre is never a line coordinate.
const compact=new WeakMap<KernelPort,{key:string;value:NonNullable<ReturnType<typeof slots>>;charge:number}>();
export function isolatedCubicLines(kernel:KernelPort,e:Equation){
  const input=validated(kernel,e,true);
  if(!input)return;
  const previous=compact.get(kernel);
  if(previous?.key===input.key){
    input.work.spend(previous.charge);
    return previous.value;
  }
  const result=family(kernel,e,true,input);
  if(result?.status!=='valid')return;
  const support=result.value.fanoSupport;
  if(!support?.nonRealDisks)return;
  const value=slots(support);
  if(value&&input.key.length<=32768){
    const length=JSON.stringify(support).length;
    if(length<=mathLimits.requestBytes)compact.set(kernel,{key:input.key,value,charge:Math.ceil(length/64)});
  }
  return value;
}
