import type {ExactComplexInput as Input} from '@projective3d/contracts';
import type {Ring} from './ideal.ts';
import type {Rational} from './polynomial.ts';
import type {Pair} from './quadratic-values.ts';
import {compare,decompose,encode,negate,one,zero} from './roots.ts';
import {SelectedComplexField as Field} from './selected-complex.ts';
import {echelon} from './trace-quotient.ts';

type Solve=(f:Field,a:Pair[])=>Input[];

// In K[T]/(T^3+a2*T^2+a1*T+a0), expand successive powers in the
// rational basis of K. The first dependence gives a rational relation
// for T. A conjugate of K can contribute extra roots, so this relation
// only proposes parameters. Use the same degree cap as projectedCubic.
function projection(r:Ring,f:Field,a:Pair[]){
  const reduce=echelon(r),z=f.read('0');
  let v=[f.read('1'),z,z];
  for(let j=0;j<=18;j++){
    r.spend(3*f.dimension);
    const col=new Map<number,Rational>();
    v.forEach(([p],i)=>p.forEach((q,k)=>{if(q[0])col.set(i*f.dimension+k,q);}));
    const row=reduce(col,true);
    if(row){
      const h=Array<Rational>(j+1).fill(zero);
      row.forEach((q,i)=>h[i]=negate(q));
      h[j]=one;
      return h;
    }
    v=a.map((c,i)=>f.sub(i?v[i-1]:z,f.mul(c,v[2])));
  }
}

// Solve (X-h)^2 + s*(X-h) + u. Either sign of its discriminant
// is useful: a later coordinate can be nonreal even if X is real.
function shifted(f:Field,h:Pair,s:Pair,u:Pair,solve:Solve){
  return solve(f,[f.add(f.mul(h,f.sub(h,s)),u),f.sub(s,f.add(h,h)),f.read('1')]);
}

export function* realQuartic(r:Ring,f:Field,a:Pair[],solve:Solve):Generator<Input>{
  if(a.length!==5||f.zero(a[4]))return;
  r.spend(64*f.dimension);
  // Translate X=Y+h to Y^4+pY^2+qY+k.
  const [e,d,c,b]=a.slice(0,4).map(t=>f.div(t,a[4]));
  const h=f.div(b,f.read('-4')),hh=f.mul(h,h);
  const p=f.sub(c,f.mul(f.read('6'),hh));
  const q=f.add(d,f.mul(h,f.sub(f.add(c,c),f.mul(f.read('8'),hh))));
  const k=f.add(f.add(e,f.mul(d,h)),f.mul(hh,f.sub(c,f.mul(f.read('3'),hh))));
  // A complex shift cancels out of the resolvent. Test reality in
  // the selected embedding, after normalization and translation.
  if([p,q,k].some(x=>!f.zero(f.sub(x,f.conjugate(x)))))return;
  const shift=f.encode(h);
  if(f.zero(q)){
    for(const root of solve(f,[k,p,f.read('1')])){
      r.spend(256);
      const g=new Field([shift,root]);
      yield* shifted(g,g.read(shift),g.read('0'),g.sub(g.read('0'),g.read(root)),solve);
    }
    return;
  }
  // (Y^2+sY+u)(Y^2-sY+v) with t=s^2>0 gives
  // t(t+p)^2-4kt-q^2=0, u+v=t+p, s(v-u)=q and uv=k.
  const rel=projection(r,f,[f.sub(f.read('0'),f.mul(q,q)),
    f.sub(f.mul(p,p),f.mul(f.read('4'),k)),f.add(p,p)]);
  if(!rel)return;
  const encoded=[h,p,q,k].map(x=>f.encode(x));
  r.spend(rel.length**3);
  for(const {interval:[lo,hi]} of decompose(rel).roots){
    if(compare(hi,zero)<=0n)continue;
    r.spend(256+rel.length**2);
    const root=compare(lo,hi)?'alg(extended;'+rel.map(encode).join()+';'+encode(lo)+';'+encode(hi)+';0,1)':encode(lo);
    const g=new Field([...encoded,root]);
    const t=g.read(root),sum=g.add(t,g.read(encoded[1])),linear=g.read(encoded[2]);
    if(g.realSign(t)<=0n||!g.zero(g.sub(g.mul(t,g.sub(g.mul(sum,sum),g.mul(g.read('4'),g.read(encoded[3])))),
      g.mul(linear,linear))))continue;
    const radical='sqrt('+root+')',w=new Field([...encoded,radical]);
    const [offset,P,Q,K]=encoded.map(x=>w.read(x)),s=w.read(radical),two=w.read('2');
    const total=w.add(P,w.mul(s,s)),diff=w.div(Q,s);
    const u=w.div(w.sub(total,diff),two),v=w.div(w.add(total,diff),two);
    if(!w.zero(w.sub(w.mul(u,v),K))||!w.zero(w.sub(w.mul(s,w.sub(v,u)),Q))||
      !w.zero(w.sub(w.add(u,v),total)))continue;
    yield* shifted(w,offset,s,u,solve);
    yield* shifted(w,offset,w.sub(w.read('0'),s),v,solve);
    return;
  }
}
