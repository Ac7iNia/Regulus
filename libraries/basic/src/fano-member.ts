import {mathLimits,type Equation,type KernelPort} from '@projective3d/contracts';
import {certifiedNonRealDisks,coefficient,fraction,refineNonRealDisk,Ring,univariate as poly,withRingBudget,
  type RootDisk} from '@projective3d/library';
import {independentFrame} from './classic-lines.ts';
import {isolatedCubicConfiguration} from './fano-isolated.ts';
import {selectedRoot} from './fano-resolvent.ts';
import {axes,pair} from './singular-polynomial.ts';

/** Extract one zero-based slot (0..26), including nonreal lines.
 * A point consists of four polynomials in the selected root. The two
 * points are a basis in world coordinates, not a kernel LineInput. */
export function isolatedCubicMember(kernel:KernelPort,e:Equation,index:number){
  if(!Number.isSafeInteger(index)||index<0||index>=27)return;
  const result=isolatedCubicConfiguration(kernel,e);
  if(!result)return;
  const {polynomial,pluckerMap,lines,bases}=result;
  const {multiplicity,parameter,basis}=lines[index];
  const {pivot,points}=bases[basis];
  return {index,polynomial,pluckerMap,multiplicity,parameter,pivot,points};
}
type Member=NonNullable<ReturnType<typeof isolatedCubicMember>>;
type Integers=bigint[];
const abs=(x:bigint)=>x<0n?-x:x;
const bound=1n<<32768n;
const pairs=axes.flatMap(i=>axes.slice(i+1).map(j=>[i,j]));

// Only the generated side specifies shape and depth. Avoid JSON hooks,
// inherited coordinates and sparse rows on the supplied side.
function same(expected:unknown,value:unknown):boolean{
  if(typeof expected!=='object'||!expected)return expected===value;
  if(typeof value!=='object'||!value||'toJSON' in value)return false;
  if(Array.isArray(expected))return Array.isArray(value)&&value.length===expected.length&&
    expected.every((x,i)=>Object.hasOwn(value,i)&&same(x,value[i]));
  return !Array.isArray(value)&&Object.keys(expected).length===Object.keys(value).length&&
    Object.entries(expected).every(([k,x])=>Object.hasOwn(value,k)&&same(x,(value as Record<string,unknown>)[k]));
}

function integral(rows:poly.Poly[]){
  let d=1n;
  for(const p of rows)for(const [,b] of p){
    d*=fraction(b,d)[0];
    if(d>=1n<<16384n)throw new Error('直线证书公分母超出预算');
  }
  return rows.map(p=>p.map(([a,b])=>a*(d/b)));
}
function add(a:Integers,b:Integers,k=1n){
  return Array.from({length:Math.max(a.length,b.length)},(_,i)=>(a[i]??0n)+k*(b[i]??0n));
}
function product(r:Ring,a:Integers,b:Integers){
  if(!a.length||!b.length)return [];
  r.spend(a.length*b.length);
  const row=Array<bigint>(a.length+b.length-1).fill(0n);
  a.forEach((x,i)=>b.forEach((y,j)=>{row[i+j]+=x*y;}));
  if(row.some(x=>abs(x)>=bound))throw new Error('直线证书整数乘积超出预算');
  return row;
}

// The primitive integral modulus divides an integral polynomial over Q
// iff integral long division has zero remainder (Gauss's lemma).
function vanishes(r:Ring,f:Integers,p:Integers){
  r.spend(Math.max(0,p.length-f.length+1)*f.length);
  for(let i=p.length-f.length;i>=0;i--){
    const x=p[i+f.length-1];
    if(abs(x)>=bound||x%f.at(-1)!)return false;
    const q=x/f.at(-1)!;
    for(let j=0;j<f.length;j++)p[i+j]-=q*f[j];
  }
  return p.every(x=>!x);
}

function adjugate(m:Integers[]){
  function det(rows:Integers[]):bigint{
    if(rows.length===1)return rows[0][0];
    return rows[0].reduce((s,x,j)=>s+(j%2?-x:x)*det(rows.slice(1).map(p=>p.filter((_,k)=>j!==k))),0n);
  }
  return axes.map(i=>axes.map(j=>((i+j)%2?-1n:1n)*
    det(m.filter((_,k)=>j!==k).map(p=>p.filter((_,k)=>i!==k)))));
}

// Independently check u wedge v = P_ij P in the world frame, then
// restrict the input cubic to the line in its own frame. Four distinct
// projective parameters detect all coefficients of a binary cubic.
function restriction(r:Ring,e:Equation,m:Integers[]|undefined,item:Member,pivot:number,f:Integers){
  const [u,v]=item.points;
  const rows=integral([...item.pluckerMap,...u,...v].map(p=>p.map(coefficient)));
  const a=rows.slice(6,10),b=rows.slice(10);
  for(const [k,[i,j]] of pairs.entries()){
    const wedge=add(product(r,a[i],b[j]),product(r,a[j],b[i]),-1n);
    if(!vanishes(r,f,add(wedge,product(r,rows[pivot],rows[k]),-1n)))return false;
  }
  const inverse=m&&adjugate(m);
  const local=(v:Integers[])=>inverse?inverse.map(row=>row.reduce<Integers>((s,q,i)=>add(s,v[i],q),[])):v;
  const [x,y]=[local(a),local(b)];
  const [coefficients]=integral([e.terms.map(t=>coefficient(t.coefficient))]);
  for(const w of [x,y,x.map((p,i)=>add(p,y[i])),x.map((p,i)=>add(p,y[i],-1n))]){
    const cache=new Map<number,Integers>();
    let row:Integers=[];
    for(const [h,{powers}] of e.terms.entries()){
      const [i,j,k]=powers.flatMap((n,i)=>Array(n).fill(i)),key=4*i+j;
      let q=cache.get(key);
      if(!q)cache.set(key,q=product(r,w[i],w[j]));
      row=add(row,product(r,q,w[k]),coefficients[h]);
    }
    if(!vanishes(r,f,row))return false;
  }
  return true;
}

// Outward bound for p over the full disk. Multiply by d at each
// Horner step, so both the centre and the deviation stay integral.
function excludesZero(r:Ring,p:Integers,disk:RootDisk){
  const [x,y,s,d]=disk.map(BigInt),size=abs(x)+abs(y)+s;
  let a=0n,b=0n,h=1n,error=0n;
  r.spend(16*p.length);
  for(let j=p.length-1;j>=0;j--){
    error=error*size+s*(abs(a)+abs(b));
    [a,b]=[a*x-b*y+h*p[j],a*y+b*x];
    h*=d;
  }
  return abs(a)>error||abs(b)>error;
}

type Roots=ReturnType<typeof poly.decompose>['roots'];
function selected(r:Ring,item:Member,f:poly.Poly,pivot:number,roots:Roots){
  const {parameter}=item,p=item.pluckerMap[pivot].map(coefficient);
  if('interval' in parameter){
    const interval=roots.find(t=>same(t.interval.map(poly.encode),parameter.interval))?.interval;
    return !!interval&&abs(selectedRoot(f,interval)(p,true))>2n;
  }
  const [x,y,s,d]=parameter.disk,z=abs(BigInt(y));
  if(!certifiedNonRealDisks(f,[[x,String(-z),s,d],[x,String(z),s,d]],r))return false;
  const [row]=integral([p]);
  for(const precision of [128,256,640,1536]){
    const disk=precision===128?parameter.disk:refineNonRealDisk(f,parameter.disk,precision,r);
    if(disk&&excludesZero(r,row,disk))return true;
  }
  return false;
}

// The four restrictions hold for every root of this polynomial. Share
// them only across the identical basis, input equation and affine frame.
// The requested index and the selected nonzero pivot are checked each time.
const recent=new WeakMap<KernelPort,{key:string;roots:Roots}>();
/** Verify a detached certificate for the specified zero-based slot.
 * Recreate the order from the source, then independently verify the
 * root selection, independence of the two points and cubic restriction. */
export function verifyIsolatedCubicMember(kernel:KernelPort,e:Equation,index:number,value:unknown){
  try{return withRingBudget(()=>{
    const item=isolatedCubicMember(kernel,e,index);
    if(!item||!same(item,value))return false;
    const r=new Ring(['t']),frame=independentFrame(kernel,e);
    const m=frame&&integral(frame.map(row=>row.map(x=>coefficient(pair(x)[0]))));
    const key=JSON.stringify([Array.from(e.terms,t=>[t.coefficient,...t.powers]),m?.map(row=>row.map(String)),
      item.polynomial,item.pluckerMap,item.points,item.pivot]);
    r.spend(Math.ceil(key.length/64));
    const f=item.polynomial.map(coefficient),pivot=pairs.findIndex(([i,j])=>item.pivot[0]===i&&item.pivot[1]===j);
    if(pivot<0)return false;
    const saved=recent.get(kernel);
    let roots=saved?.key===key?saved.roots:undefined;
    if(!roots){
      r.spend(27**3);
      const data=poly.decompose(f);
      if(data.factors.length!==1||data.factors[0].multiplicity!==1||
         !restriction(r,e,m,item,pivot,integral([f])[0]))return false;
      roots=data.roots;
      if(key.length<=mathLimits.requestBytes)recent.set(kernel,{key,roots});
    }
    return selected(r,item,f,pivot,roots);
  });}catch(error){
    if(!(error instanceof Error)||error.constructor!==Error)throw error;
    return false;
  }
}
