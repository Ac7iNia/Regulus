import {mathLimits} from '@projective3d/contracts';
import {residueField} from './form-factors-residue.ts';
import {gcd,type Rational as Q} from './polynomial.ts';
import {add,compare,negate,one,scale,trim,zero,type Interval,type Poly} from './roots.ts';
import {obstructsFullImage,relationRow} from './selected-dense-image.ts';
import {powerBounds} from './selected-field.ts';
import {orbits,primes,traces} from './selected-frobenius.ts';
import {interpolationQuotient,residueProduct} from './selected-quotient.ts';

type Generator={f:Poly;interval:Interval};
type Field=ReturnType<typeof residueField>;
type Candidate={p:bigint[];q:bigint[]};
type Sign=(f:Poly,interval:Interval,p:Poly)=>bigint;
const abs=(a:bigint)=>a<0n?-a:a;
const unit=1n<<192n;
const integers=(a:bigint[]):Poly=>trim(a.map(x=>[x,1n]));
const bounded=(a:Poly,bits:bigint)=>{
  const bound=1n<<bits;
  return a.every(([x,d])=>abs(x)<bound&&d<bound);
};
function denominator(a:Poly){
  let d=1n;
  for(const [,q] of a){
    d=d/gcd(d,q)*q;
    if(d>=1n<<512n)return;
  }
  return d;
}

// Recover one projective row up to common scale. For each ratio a/b
// with 2*max(|a|,|b|)^2 < prime the rational reconstruction is unique.
function reconstruct(row:number[],prime:number){
  const values:[bigint,bigint][]=[];
  let d=1n;
  for(const x of row){
    let a=prime,b=x,u=0,v=1;
    while(2*b*b>=prime){
      const k=Math.floor(a/b);
      [a,b]=[b,a-k*b];[u,v]=[v,u-k*v];
    }
    if(2*v*v>=prime)return;
    const den=abs(BigInt(v));
    d=d/gcd(d,den)*den;
    if(2n*d*d>=BigInt(prime))return;
    values.push([BigInt(b),BigInt(v)]);
  }
  const out=values.map(([a,b])=>a*(d/b));
  if(out.every(x=>2n*x*x<BigInt(prime)))return out;
}

// U is the image of Y in F_p[X]/A. Each Euclidean remainder R
// comes with a cofactor T satisfying R = T U mod A. A reduced map
// P/Q with deg P+deg Q < deg A occurs among these convergents.
function* fractions(a:number[],u:number[],field:Field):IterableIterator<Candidate>{
  const {p:prime,inverse,div,mul}=field;
  let v:number[]=[],w=[1];
  while(u.length){
    const scale=inverse(w.at(-1)!);
    const row=reconstruct([...u,...w].map(x=>x*scale%prime),prime);
    if(row)yield {p:row.slice(0,u.length),q:row.slice(u.length)};
    const {q,r}=div(a,u),t=mul(q,w);
    for(let i=0;i<t.length;i++)t[i]=((v[i]??0)-t[i]+prime)%prime;
    [a,u]=[u,r];[v,w]=[w,t];
  }
}

// A single residue factor suffices, even if enumerating the whole
// n*m tensor is out of budget. When b|a, every orbit of A tensor B
// is a copy of F_(p^a). Tr_B(e Y) recovers its Y-coordinate.
function* slices(f:Poly,g:Poly):IterableIterator<Candidate>{
  const n=f.length-1,m=g.length-1,work={left:40_000_000};
  let split=8_000_000,orbit=48_000_000;
  for(const p of primes(1)){
    if((split-=n**3+m**3)<0)return;
    const field=residueField(p,work);
    const pieces=(poly:Poly)=>{
      const a=poly.map(field.residue);
      if(!a.includes(undefined))return field.factors(a as number[])?.sort((a,b)=>b.length-a.length);
    };
    const source=pieces(f)?.find(a=>a.length>=7&&a.length<=29);
    if(!source)continue;
    const width=source.length-1;
    for(const target of pieces(g)??[]){
      const d=target.length-1;
      if(width%d||d===1)continue;
      if((orbit-=(width*d)**2*d+p)<0)return;
      const s=traces(target,p);
      for(const e of orbits(source,target,field,true)??[]){
        const u=Array<number>(width).fill(0);
        for(let i=0;i<width;i++){
          for(let j=0;j<d;j++)u[i]+=e[i*d+j]*s[j+1];
          u[i]%=p;
        }
        while(u.length&&!u.at(-1))u.pop();
        yield* fractions(source,u,field);
      }
    }
  }
}

// Reduce the homogeneous equation directly. Every multiplication
// then has one short operand, even when Q^-1 would be dense.
function modular(f:Poly,g:Poly,p:Poly,q:Poly){
  const {residue,mul,div}=residueField(65537,{left:10_000_000});
  const a=f.map(residue),b=g.map(residue);
  if(a.includes(undefined)||b.includes(undefined))return true;
  const h=a as number[],num=p.map(residue) as number[],den=q.map(residue) as number[];
  let r=[b.at(-1)!],power=[1];
  for(let i=b.length-2;i>=0;i--){
    r=div(mul(r,num),h).r;
    power=div(mul(power,den),h).r;
    if(b[i])for(let j=0;j<power.length;j++)r[j]=((r[j]??0)+power[j]*b[i]!)%65537;
    while(r.length&&!r.at(-1))r.pop();
  }
  return !r.length;
}

// For irreducible f, one simple root modulo p embeds Q[X]/f in Q_p.
// Every image solving monic p-integral g is p-integral. If g has only
// one root modulo p and it is simple, its lift is unique. Thus two
// distinct maps cannot exist. A failed test leaves every map eligible.
function uniqueImage(f:Poly,g:Poly){
  if(f.length!==g.length||compare(f.at(-1)!,one)||compare(g.at(-1)!,one))return false;
  const smallPrimes=[2,3,5,7,11,13,17,19,23,29,31,37];
  const eisenstein=smallPrimes.some(prime=>{
    const p=BigInt(prime);
    return f[0][0]%(p*p)!==0n&&f.slice(0,-1).every(([x,d])=>x%p===0n&&d%p!==0n);
  });
  if(!eisenstein)return false;
  return smallPrimes.some(p=>{
    const {residue}=residueField(p,{left:0});
    function roots(poly:Poly){
      const a=poly.map(residue);
      if(a.includes(undefined))return;
      let count=0,simple=false;
      for(let x=0;x<p;x++){
        let v=0,d=0;
        for(let i=a.length-1;i>=0;i--){
          d=(d*x+v)%p;
          v=(v*x+a[i]!)%p;
        }
        if(!v){count++;if(d)simple=true;}
      }
      return {count,simple};
    }
    const target=roots(g);
    return target?.count===1&&target.simple&&roots(f)?.simple;
  });
}

// Check Q^m g(P/Q) before expanding Q^-1. Evaluating g on a dense
// inverse directly would raise its potentially large denominator to m.
function verify(main:Generator,child:Generator,p:Poly,q:Poly,sign:Sign,unique:boolean){
  const {f,interval}=main,g=child.f,m=g.length-1;
  if(!p.length||!q.length||(p.length+q.length)*m*(f.length-1)>4_000_000)return;
  try{if(!modular(f,g,p,q))return;}catch{/* A bad prime is inconclusive. */}
  const common=denominator(g);
  if(!common)return;
  const clear=([x,d]:Q):Q=>[x*(common/d),1n];
  let r=[clear(g[m])],power=[one];
  for(let i=m-1;i>=0;i--){
    power=residueProduct(f,power,q);
    r=add(residueProduct(f,r,p),scale(power,clear(g[i])));
    if(!bounded(r,8192n)||!bounded(power,8192n))return;
  }
  if(r.length)return;
  const inv=interpolationQuotient(f,[one],q);
  const id=residueProduct(f,q,inv);
  if(id.length!==1||compare(id[0],one))return;
  const image=residueProduct(f,p,inv);
  if(!image.length||!bounded(image,2048n)||add(residueProduct(f,image,q),p.map(negate)).length)return;
  const [lo,hi]=child.interval;
  if(sign(f,interval,add(image,[negate(lo)]))>0n&&sign(f,interval,add(image,[negate(hi)]))<0n)return image;
  if(unique)return 'other' as const;
}

// Outward intervals at the same scale as the proposal. Reject only
// disjoint enclosures of P(x) and y Q(x), even for large coordinates.
type Bounds=[bigint,bigint];
function timesCell([l,h]:Bounds,x:bigint):Bounds{
  const a=l*x,b=h*x;
  const u=a+(l<0n?l:0n),v=b+(h<0n?h:0n);
  const w=a+(l>0n?l:0n),z=b+(h>0n?h:0n);
  return [(u<v?u:v)>>192n,-(-(w>z?w:z)>>192n)];
}
function image(main:Generator,child:Generator,sign:Sign){
  if(obstructsFullImage(main.f,child.f))return;
  const sample=(g:Generator)=>powerBounds(g.f,g.interval,192n)[1][0];
  const x=sample(main),y=sample(child);
  const at=(p:bigint[])=>p.reduceRight<Bounds>((v,a)=>{
    const [lo,hi]=timesCell(v,x);
    return [lo+a*unit,hi+a*unit];
  },[0n,0n]);
  let witness=true;
  function attempt({p,q}:Candidate,unique=false){
    const [l,h]=at(p),[u,v]=timesCell(at(q),y);
    if(h<u||v<l){
      // At most one extra check can be spent proving a wrong branch.
      if(!unique||!witness)return;
      witness=false;
    }
    return verify(main,child,integers(p),integers(q),sign,unique);
  }
  if(abs(x)<16n*unit&&abs(y)<16n*unit){
    const h=[unit];
    for(let i=1;i<11;i++)h.push(h[i-1]*x/unit);
    for(const [a,b] of [[7,4],[11,9]]){
      const row=relationRow([...h.slice(0,a),...h.slice(0,b).map(t=>t*y/unit)],1024);
      if(!row)continue;
      const found=attempt({p:row.slice(0,a),q:row.slice(a).map(t=>-t)});
      if(found)return found;
    }
  }
  const unique=uniqueImage(main.f,child.f);
  for(const proposal of slices(main.f,child.f)){
    const found=attempt(proposal,unique);
    if(found)return found;
  }
}

export function localPair(a:Generator,b:Generator,sign:Sign){
  const m=Math.min(a.f.length,b.f.length)-1,n=Math.max(a.f.length,b.f.length)-1;
  // Reuse the original exact searches first. Only reach beyond the
  // full tensor budget when the whole pair cannot be built directly.
  if(n*m<=mathLimits.extendedJoinedDegreeLimit||n<=64&&n*m<=2048||m<2||n%m||!bounded(a.f,256n)||!bounded(b.f,256n)||
    !denominator(a.f)||!denominator(b.f))return;
  const weight=({f}:Generator)=>f.filter(([x])=>x).length;
  const order=a.f.length>b.f.length||n===m&&weight(a)<=weight(b)?[a,b]:[b,a];
  for(const main of order){
    const child=main===a?b:a;
    if(main.f.length<child.f.length)break;
    try{
      const map=image(main,child,sign);
      // A reverse map forces each irreducible factor of the target
      // to have degree >= deg(f), hence a field of the same degree.
      // Its inverse would contradict uniqueness on this embedding.
      if(map==='other')return;
      const x=[zero,one];
      if(map)return {...main,maps:main===a?[x,map]:[map,x]};
    }catch{/* A failed lift or exceeded budget leaves the original join available. */}
  }
}
