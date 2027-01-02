import {mathLimits} from '@projective3d/contracts';
import {add,common,divRem,divide,extensionProduct as product,negate,one,quotient,rootTest,scale,trim,zero,type Interval,type Poly} from './roots.ts';
import {fraction,gcd} from './polynomial.ts';

function block(p:Poly){
  let d=1n;
  for(const [,v] of p)if(v!==d&&v!==1n){
    if(d%v===0n)continue;
    d=v%d===0n?v:d/gcd(d,v)*v;
    if(d>=1n<<8192n)return;
  }
  return {d,x:p.map(([u,v])=>u*(d/v))};
}

const wide=1n<<128n;
// First cancel the common content of the row. Then gcd(x_i,D) divides
// G=gcd(product of nonzero x_j,D), so each remaining gcd needs only G.
// Including a zero in that product would eliminate the speedup.
function fractions(xs:bigint[],d:bigint):Poly{
  if(xs.length<8||d<wide)return xs.map(x=>fraction(x,d));
  let c=d;
  for(const n of xs){
    if(n%c)c=gcd(c,n);
    if(c===1n)break;
  }
  if(c!==1n){
    d/=c;
    xs=xs.map(x=>x/c);
  }
  let product=1n;
  for(const n of xs)if(n)product=product*n%d;
  const common=gcd(product,d);
  return xs.map(n=>{
    if(!n)return zero;
    if(common===1n)return [n,d];
    const g=gcd(n,common);
    return [n/g,d/g];
  });
}

// The input parser checks literal heights *before* reduction. A direct
// coordinate map must still give the same reduced entries as Horner.
export function reduceCoordinates(p:Poly):Poly{
  if(p.every(([,d])=>d===1n))return p;
  const row=p.length>=8&&block(p);
  return row?fractions(row.x,row.d):p.map(([x,d])=>fraction(x,d));
}

// Clear the monic modulus once. For F=D*f, eliminating the top term
// c X^k only needs the extra denominator D/gcd(c,D). Bound the actual
// multiplier, since entire parity classes can vanish in the product.
export function residueProduct(f:Poly,a:Poly,b:Poly){
  if(!a.length||!b.length)return [];
  if(a.length===1&&a[0][0]===a[0][1]&&b.length<f.length)return trim(b.slice());
  if(b.length===1&&b[0][0]===b[0][1]&&a.length<f.length)return trim(a.slice());
  const ordinary=()=>divRem(product(a,b),f).r;
  const work=a.length*b.length;
  if(work<16||work<128&&!a.some(q=>q[1]>=wide)&&!b.some(q=>q[1]>=wide)||
    a.length>=f.length||b.length>=f.length||a.length+b.length-2>2*mathLimits.extendedIsolatedDegreeLimit||
    f.at(-1)?.[0]!==1n||f.at(-1)?.[1]!==1n)return ordinary();
  const integral=f.every(c=>c[1]===1n),modulus=integral?undefined:block(f);
  if(!integral&&!modulus)return ordinary();
  const u=block(a),v=a===b?u:block(b);
  if(!u||!v)return ordinary();
  const r=Array<bigint>(a.length+b.length-1).fill(0n);
  for(let i=0;i<u.x.length;i++)if(u.x[i])
    for(let j=0;j<v.x.length;j++)if(v.x[j])r[i+j]+=u.x[i]*v.x[j];
  let extra=1n;
  while(r.length>=f.length){
    const shift=r.length-f.length;
    let c=r.pop()!;
    if(!c)continue;
    if(modulus){
      const g=gcd(c,modulus.d),step=modulus.d/g;
      c/=g;
      if(step!==1n){
        extra*=step;
        if(extra>=1n<<8192n)return ordinary();
        for(let i=0;i<r.length;i++)if(r[i])r[i]*=step;
      }
    }
    for(let i=0;i<f.length-1;i++){
      const q=modulus?modulus.x[i]:f[i][0];
      if(q)r[i+shift]-=q*c;
    }
  }
  const d=u.d*v.d*extra;
  return trim(fractions(r,d));
}

// Mirror the kernel's integral Bezout recurrence. Each remainder and
// its cofactor share a scale, cancelled once per row.
function integralInverse(f:Poly,p:Poly){
  if(f.length<=8||!p.length)return;
  const left=block(f),right=block(p);
  if(!left||!right)return;
  let a=left.x,b=right.x,u:bigint[]=[],v=[1n];
  const bound=1n<<131072n;
  while(b.length>1){
    while(a.length>=b.length){
      const shift=a.length-b.length,top=a.pop()!,lead=b.at(-1)!;
      while(u.length<v.length+shift)u.push(0n);
      for(let i=0;i<a.length;i++)a[i]=a[i]*lead-(i<shift?0n:top*b[i-shift]);
      for(let i=0;i<u.length;i++)u[i]=u[i]*lead-top*(v[i-shift]??0n);
      while(a.at(-1)===0n)a.pop();
      if([...a,...u].some(c=>c>=bound||c<=-bound))throw new Error('代数数逆元超出位长预算');
    }
    if(!a.length)return;
    let content=0n;
    for(const c of [...a,...u]){
      content=gcd(content,c);
      if(content===1n)break;
    }
    if(content!==1n){a=a.map(x=>x/content);u=u.map(x=>x/content);}
    [a,b]=[b,a];[u,v]=[v,u];
  }
  return trim(v.map(x=>fraction(x*right.d,b[0])));
}

// A real algebraic generator is selected by its isolating interval. Its
// defining polynomial need not be irreducible. Remove factors coprime to
// this embedding before inverting a denominator (extended Euclid).
export function algebraicQuotient(f:Poly,interval:Interval,a:Poly,b:Poly){
  const g=common(f,b);
  if(g.length>1&&rootTest(g)(interval))throw new Error('所选代数根处分母为零');
  let modulus=quotient(f,g);
  for(let h=common(modulus,b);h.length>1;h=common(modulus,b))modulus=quotient(modulus,h);
  const residue=residueQuotient(modulus,a,b);
  const test=common(modulus,residue);
  return {residue,modulus,isZero:test.length>1&&rootTest(test)(interval)};
}
function ordinaryInverse(r:Poly,s:Poly){
  let u:Poly=[],v:Poly=[one];
  while(s.length){
    const step=divRem(r,s);
    [r,s]=[s,step.r];
    [u,v]=[v,add(u,product(step.q,v).map(negate))];
  }
  if(r.length!==1)throw new Error('代数数求逆未完成');
  return scale(u,divide(one,r[0]));
}

// Here the caller has proved b invertible modulo the entire f. In a
// separating algebra a large intermediate inverse may cancel against a
// moment numerator. Keep the integer row guard and the rational fallback
// for denominators that do not admit a small common scale.
export function residueQuotient(f:Poly,a:Poly,b:Poly){
  const denominator=divRem(b,f).r;
  const inverse=integralInverse(f,denominator)??ordinaryInverse(f,denominator);
  return residueProduct(f,a,inverse);
}

// Interpolation is performed only after the full characteristic
// polynomial passed a square-free test. A failed inverse is inconclusive,
// never an invitation to drop an unselected component.
export function interpolationQuotient(f:Poly,a:Poly,b:Poly){
  const r=divRem(b,f).r;
  const inverse=f.length<=8?ordinaryInverse(f,r):integralInverse(f,r);
  const bound=1n<<8192n;
  if(!inverse||inverse.some(([x,d])=>x<=-bound||x>=bound||d>=bound))
    throw new Error('合域插值逆元超过预算');
  return residueProduct(f,a,inverse);
}
