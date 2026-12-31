import type {Equation} from '@projective3d/contracts';
import {coefficient,type Rational as Q} from './polynomial.ts';

type Work={left:number};
type Poly=number[]; // ascending coefficients in F_p[t]
export type Grid=Poly[]; // polynomials in t indexed by the powers of y and z
export const index=(a:number,b:number)=>(a+b)*(a+b+1)/2+a;
function spend(work:Work,n:number){
  if((work.left-=n)<0)throw new Error('有理因子提升超出预算');
}

// Each p is prime and below 2^26. Reduce after every multiply-add, so
// even the largest intermediate is a safe integer, independent of degree.
export const primes=[67108859,67108837,67108819];
export function residueField(p:number,work:Work){
  const mod=(n:number)=>n<0?(n%p+p)%p:n%p;
  const scale=(a:Poly,n:number)=>a.map(c=>mod(c*n));
  function inverse(n:number){
    if(!n)throw new Error('模素数分母为零');
    let a=p,b=n,x=0,y=1;
    while(b){
      const k=Math.floor(a/b);
      [a,b]=[b,a-k*b];[x,y]=[y,x-k*y];
    }
    return mod(x);
  }
  function residue([n,d]:Q){
    const den=mod(Number(d%BigInt(p)));
    return den?mod(Number(n%BigInt(p))*inverse(den)):undefined;
  }
  function trim(a:Poly){
    while(a.length&&!a.at(-1))a.pop();
    return a;
  }
  function subtract(a:Poly,b:Poly){
    return trim(Array.from({length:Math.max(a.length,b.length)},(_,i)=>mod((a[i]??0)-(b[i]??0))));
  }
  function mul(a:Poly,b:Poly){
    if(!a.length||!b.length)return [];
    spend(work,a.length*b.length);
    const out=Array<number>(a.length+b.length-1).fill(0);
    for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)out[i+j]=mod(out[i+j]+a[i]*b[j]);
    return out;
  }
  function div(a:Poly,b:Poly){
    const r=a.slice(),q=Array<number>(Math.max(0,a.length-b.length+1)).fill(0);
    const inv=inverse(b.at(-1)!);
    spend(work,1+q.length*b.length);
    while(r.length>=b.length){
      const k=r.length-b.length,c=mod(r.at(-1)!*inv);
      q[k]=c;
      for(let j=0;j<b.length;j++)r[k+j]=mod(r[k+j]-b[j]*c);
      trim(r);
    }
    return {q,r};
  }
  function gcd(a:Poly,b:Poly){
    while(b.length)[a,b]=[b,div(a,b).r];
    return scale(a,inverse(a.at(-1)!));
  }
  function inverseMod(b:Poly,a:Poly){
    let x:Poly=[],y:Poly=[1];
    while(b.length){
      const {q,r}=div(a,b);
      [a,b]=[b,r];[x,y]=[y,subtract(x,mul(q,y))];
    }
    if(a.length!==1)throw new Error('模素数切片因子不互素');
    return scale(x,inverse(a[0]));
  }
  function pow(a:Poly,n:bigint,f:Poly){
    let v=[1];
    while(n){
      if(n&1n)v=div(mul(v,a),f).r;
      n>>=1n;
      if(n)a=div(mul(a,a),f).r;
    }
    return v;
  }

  // Distinct-degree factorization via t^(p^j)-t, then equal-degree
  // splitting by quadratic characters. A failed split is inconclusive.
  function factors(f:Poly):Poly[]|undefined{
    if(!squareFree(f))return;
    const list:Poly[]=[];
    // One Frobenius matrix suffices for every divisor of this section.
    // Compute t^p once, then extend the table of its powers on demand.
    const modulus=f,t=[0,1],tp=pow(t,BigInt(p),modulus),columns=[[1],tp];
    function frobenius(a:Poly,h:Poly){
      const r=Array<number>(modulus.length-1).fill(0);
      for(let i=0;i<a.length;i++)if(a[i]){
        while(columns.length<=i)columns.push(div(mul(columns.at(-1)!,tp),modulus).r);
        const column=columns[i];
        spend(work,column.length);
        for(let j=0;j<column.length;j++)r[j]=mod(r[j]+a[i]*column[j]);
      }
      return h===modulus?trim(r):div(trim(r),h).r;
    }
    let seed=23;
    function equal(h:Poly,j:number):boolean{
      if(h.length===j+1){list.push(h);return true;}
      const exponent=BigInt((p-1)/2);
      for(let k=0;k<12;k++){
        // The norm from each degree-j residue field to F_p has the
        // same quadratic character as u. Avoid exponentiating to p^j.
        let u=trim(Array.from({length:h.length-1},()=>mod(seed=seed*16807%2147483647)));
        let norm=u;
        for(let i=1;i<j;i++){
          u=frobenius(u,h);
          norm=div(mul(norm,u),h).r;
        }
        const part=gcd(h,subtract(pow(norm,exponent,h),[1]));
        if(part.length>1&&part.length<h.length)return equal(part,j)&&equal(div(h,part).q,j);
      }
      return false;
    }
    let v=t;
    for(let j=1;2*j<f.length;j++){
      v=j===1?tp:frobenius(v,f);
      const h=gcd(f,subtract(v,t));
      if(h.length===1)continue;
      if(!equal(h,j))return;
      f=div(f,h).q;
      v=div(v,f).r;
    }
    if(f.length>1)list.push(f);
    return list;
  }
  function grid(e:Equation):Grid|undefined{
    const out:Grid=Array.from({length:index(e.degree,0)+1},()=>[]);
    for(const {powers:[t,a,b],coefficient:c} of e.terms){
      const x=residue(coefficient(c));
      if(x===undefined)return;
      if(!x)continue;
      const row=out[index(a,b)];
      while(row.length<=t)row.push(0);
      row[t]=x;
    }
    if(out[0].length!==e.degree+1)return;
    const unit=inverse(out[0][e.degree]);
    return out.map(row=>scale(row,unit));
  }

  // For a genuine monic degree-k factor the coefficient of t^(k-1)
  // is linear in the other variables. In a product this coefficient
  // adds. Compute its second-order jet along a single line for each
  // local factor, ruling out most subsets before any bivariate lift.
  function traceWeights(f:Grid,base:Poly[]){
    const x=f[index(1,0)].length||f[index(2,0)].length;
    const a=x?f[index(1,0)]:f[index(0,1)],b=x?f[index(2,0)]:f[index(0,2)];
    return base.map(g=>{
      const h=div(f[0],g).q,inv=inverseMod(h,g);
      const u=div(mul(a,inv),g).r;
      const v=div(subtract(a,mul(u,h)),g).q;
      const second=div(mul(subtract(b,mul(u,v)),inv),g).r;
      return second[g.length-2]??0;
    });
  }

  // Hensel lifting in the two local variables y,z. At each monomial
  // solve G_ab H_00 + H_ab G_00 = R. Coprimality and monicity make the
  // solution unique. Enforce both total degree bounds and check all rows
  // through the FULL degree of F, including the final product terms.
  function lift(f:Grid,g0:Poly,h0:Poly):[Grid,Grid]|undefined{
    const m=g0.length-1,n=h0.length-1;
    const g:Grid=[g0],h:Grid=[h0],inv=inverseMod(h0,g0);
    for(let s=1;s<=m+n;s++)for(let a=0;a<=s;a++){
      const b=s-a,k=index(a,b);
      let r=f[k];
      for(let i=0;i<=a;i++)for(let j=0;j<=b;j++){
        if(!i&&!j||i===a&&j===b)continue;
        spend(work,1);
        const u=g[index(i,j)],v=h[index(a-i,b-j)];
        if(u.length&&v.length)r=subtract(r,mul(u,v));
      }
      const u=s<=m?div(mul(r,inv),g0).r:[];
      if(u.length&&u.length-1>m-s)return;
      const {q:v,r:rest}=div(subtract(r,mul(u,h0)),g0);
      if(rest.length||v.length&&v.length-1>n-s)return;
      g[k]=u;h[k]=v;
    }
    return [g,h];
  }
  function squareFree(f:Poly){
    const derivative=f.slice(1).map((c,i)=>mod(c*(i+1)));
    return gcd(f,derivative).length===1;
  }
  return {p,mul,div,gcd,grid,factors,lift,residue,squareFree,inverse,inverseMod,traceWeights};
}

// If a homogeneous form has a repeated factor, every line restriction
// preserving its degree has a repeated factor as well. Reduction at a
// prime not dividing the leading coefficient preserves this implication.
// A failed probe has no mathematical meaning and falls back to exact gcd.
export function squareFreeOnLine(e:Equation,work:Work):boolean{
  const d=e.degree;
  if(d<4||d>64||e.terms.length*(d+1)**2>work.left/2)return false;
  const field=residueField(primes[0],work);
  const rows=[[2,1],[3,2],[1,3],[0,1]].map(line=>{
    const powers:Poly[]=[[1]];
    return (k:number)=>{
      while(powers.length<=k)powers.push(field.mul(powers.at(-1)!,line));
      return powers[k];
    };
  });
  const line=Array<number>(d+1).fill(0);
  for(const term of e.terms){
    if(term.powers.length!==4||term.powers.some(n=>!Number.isSafeInteger(n)||n<0)||
      term.powers.reduce((s,n)=>s+n,0)!==d)return false;
    const c=field.residue(coefficient(term.coefficient));
    if(c===undefined)return false;
    if(!c)continue;
    let t:Poly=[c];
    for(let i=0;i<4;i++)if(term.powers[i])t=field.mul(t,rows[i](term.powers[i]));
    for(let i=0;i<t.length;i++)line[i]=(line[i]+t[i])%field.p;
  }
  return !!line[d]&&field.squareFree(line);
}
