import {chartGrid,coefficient,gcd,parsePolynomial,plus,times,type PolynomialTerm,type Rational as Q} from './polynomial.ts';
import {compare,divide,rootTest,trim,zero,type Poly} from './roots.ts';

type Span={a:bigint;b:bigint;scale:bigint};
function axis(ranges:readonly string[],i:number,n:number){
  const endpoint=(k:number)=>coefficient(parsePolynomial(ranges[2*i+k],[])[0]?.coefficient??'0');
  const [a,b]=endpoint(0),[c,d]=endpoint(1);
  const size=BigInt(n),scale=b*d*size;
  const at=(k:bigint)=>a*d*(size-k)+c*b*k;
  return (j:number):Span=>({a:at(BigInt(j)),b:at(BigInt(j+1)),scale});
}

// For x=(a+b*s)/(scale*(1+s)), s>=0, expand
// (a+b*s)^k * (scale*(1+s))^(degree-k). All omitted denominators are
// strictly positive. The coefficients are scaled Bernstein ordinates.
function powers({a,b,scale}:Span,degree:number){
  return Array.from({length:degree+1},(_,k)=>{
    const row=[scale**BigInt(degree-k)];
    for(let i=0;i<degree;i++){
      const x=i<k?a:1n,y=i<k?b:1n;
      row.push(0n);
      for(let j=i+1;j>0;j--)row[j]=row[j]*x+row[j-1]*y;
      row[0]*=x;
    }
    return row;
  });
}

// When W_v = k W_u identically, W(u,v) = W(u+k*v,0). Project the
// closed rectangle exactly, then isolate zeros of the original weight.
// This avoids expanding a dense Bernstein tensor for an oblique pole.
function obliqueWeight(poly:readonly PolynomialTerm[],degree:number){
  if(degree>64||poly.length>1024||poly.some(t=>t.coefficient.length>96))return;
  const q:Poly=Array(degree+1).fill(zero);
  const u=new Map<number,Q>(),v=new Map<number,Q>();
  for(const {powers:[i,j],coefficient:s} of poly){
    if(i+j>degree)return;
    const c=coefficient(s);
    if(!j)q[i]=plus(q[i],c);
    if(i){
      const k=(i-1)*65+j;
      u.set(k,plus(u.get(k)??zero,times(c,[BigInt(i),1n])));
    }
    if(j){
      const k=i*65+j-1;
      v.set(k,plus(v.get(k)??zero,times(c,[BigInt(j),1n])));
    }
  }
  if(u.size!==v.size||!q[degree][0])return;
  const key=(degree-1)*65,ratio=divide(v.get(key)??zero,u.get(key)!);
  if(!ratio[0])return;
  for(const [k,c] of u)if(!v.has(k)||compare(v.get(k)!,times(c,ratio)))return;
  const root=rootTest(q);
  return (x:Span,y:Span)=>{
    const point=(a:bigint,b:bigint)=>plus([a,x.scale],times([b,y.scale],ratio));
    const lo=point(x.a,ratio[0]>0n?y.a:y.b),hi=point(x.b,ratio[0]>0n?y.b:y.a);
    return !root([lo,lo])&&!root([hi,hi])&&!root([lo,hi]);
  };
}

function boxCheck(poly:readonly PolynomialTerm[],budget=850000){
  const degree=[0,1].map(i=>Math.max(...poly.map(t=>t.powers[i])));
  if(!degree[0]||!degree[1]){
    const i=degree[0]?0:1;
    if(!degree[i])return ()=>poly.length===1&&coefficient(poly[0].coefficient)[0]!==0n;
    const row:Poly=Array<Q>(degree[i]+1).fill(zero);
    for(const t of poly)row[t.powers[i]]=plus(row[t.powers[i]],coefficient(t.coefficient));
    if(trim(row).length<2)return ()=>false;
    const root=rootTest(row);
    return (u:Span,v:Span)=>{
      const {a,b,scale}=i?v:u;
      const x:Q=[a,scale],y:Q=[b,scale];
      return !root([x,x])&&!root([y,y])&&!root([x,y]);
    };
  }
  const [m,d]=degree;
  if(m===d){
    const projected=obliqueWeight(poly,m);
    if(projected)return projected;
  }
  const coeffs=poly.map(t=>coefficient(t.coefficient));
  const scale=coeffs.reduce((s,[,q])=>s/gcd(s,q)*q,1n);
  if(scale.toString(2).length>4096)return ()=>false;
  const terms=poly.map(({powers:[i,j]},k)=>({i,j,c:coeffs[k][0]*(scale/coeffs[k][1])}));
  const cost=(m+1)*(d+1)*terms.length+(m+1)**3+(d+1)**3;
  function check(x:Span,y:Span,depth:number):boolean{
    budget-=cost;
    if(budget<0)return false;
    const X=powers(x,m),Y=powers(y,d);
    const row=Array<bigint>((m+1)*(d+1)).fill(0n);
    for(const {i,j,c} of terms){
      let k=0;
      for(const a of X[i]){
        const p=c*a;
        for(const b of Y[j])row[k++]+=p*b;
      }
    }
    // Nonnegative coefficients and strictly positive corners suffice
    // on the whole closed rectangle, including all four edge limits.
    const sign=row[0]>0n?1n:-1n;
    if([0,d,m*(d+1),row.length-1].some(k=>row[k]*sign<=0n))return false;
    if(row.every(value=>value*sign>=0n))return true;
    if(depth===10)return false;
    const {a,b,scale}=depth%2?y:x;
    const left={a:2n*a,b:a+b,scale:2n*scale},right={a:a+b,b:2n*b,scale:2n*scale};
    return depth%2?check(x,left,depth+1)&&check(x,right,depth+1):
      check(left,y,depth+1)&&check(right,y,depth+1);
  }
  return (x:Span,y:Span)=>check(x,y,0);
}

const origin:Span={a:0n,b:0n,scale:1n};
function certifier(poly:readonly PolynomialTerm[],ranges:readonly string[],n:number){
  const prove=boxCheck(poly);
  const u=axis(ranges,0,n),v=ranges.length===4?axis(ranges,1,n):()=>origin;
  const absent=[0,1].find(k=>poly.every(t=>!t.powers[k]));
  const cache=new Map<number,boolean>();
  return (i:number,j:number)=>{
    if(absent===undefined)return prove(u(i),v(j));
    const k=absent?i:j;
    if(!cache.has(k))cache.set(k,prove(u(i),v(j)));
    return cache.get(k)!;
  };
}

// An adaptive numerical path has no fixed parameter lattice. Bound its
// actual binary endpoints exactly, without rounding them to decimal text.
const bits=new DataView(new ArrayBuffer(8));
function binary(x:number):Q{
  if(!x)return zero;
  bits.setFloat64(0,Math.abs(x));
  const word=bits.getBigUint64(0),e=Number(word>>52n);
  const m=(word&((1n<<52n)-1n))+(e?1n<<52n:0n);
  const shift=Math.max(1,e)-1075;
  return [(x<0?-m:m)<<BigInt(Math.max(0,shift)),1n<<BigInt(Math.max(0,-shift))];
}
function span(x:number,y:number):Span{
  const [a,b]=binary(Math.min(x,y)),[c,d]=binary(Math.max(x,y));
  return b>d?{a,b:c*(b/d),scale:b}:{a:a*(d/b),b:c,scale:d};
}
// A nonzero constant plus even monomials of the same sign cannot vanish
// anywhere on the real parameter plane. Mixed signs and odd exponents
// still require the original interval proof.
function fixedSign(poly:readonly PolynomialTerm[]){
  const constant=poly.find(t=>!t.powers.some(Boolean));
  if(!constant)return false;
  const [n,d]=coefficient(constant.coefficient);
  return poly.every(t=>{
    if(t.powers.some(i=>i%2))return false;
    const [a,b]=coefficient(t.coefficient);
    return n*d*a*b>0n;
  });
}

export function parameterGuard(poly:readonly PolynomialTerm[],ranges?:readonly number[]){
  try{
    if(!poly.length)return ()=>false;
    const finite=(p:readonly number[])=>p.length>=1&&p.length<=2&&p.every(Number.isFinite);
    if(fixedSign(poly))return (a:readonly number[],b:readonly number[])=>a.length===b.length&&finite(a)&&finite(b);
    const prove=boxCheck(poly);
    // One proof over the closed chart can serve every later sub-box.
    // Give it a separate small budget: a pole in the full domain must
    // leave the local certifier available on both sides of that pole.
    const box=ranges&&[2,4].includes(ranges.length)&&ranges.every(Number.isFinite)&&
      boxCheck(poly,60000)(span(ranges[0],ranges[1]),ranges.length===4?span(ranges[2],ranges[3]):origin)
      ?ranges.slice():undefined;
    const inside=(p:readonly number[])=>box&&p.length*2===box.length&&
      p.every((x,i)=>x>=box[2*i]&&x<=box[2*i+1]);
    return (a:readonly number[],b:readonly number[])=>a.length===b.length&&finite(a)&&finite(b)&&
      (inside(a)&&inside(b)||prove(span(a[0],b[0]),a.length>1?span(a[1],b[1]):origin));
  }catch{return ()=>false;}
}

// Keep the cheap interval filter first. An inconclusive cell is connected
// only after an exact exclusion of W=0, never after a sign sample alone.
export function parameterGrid(denominator:readonly PolynomialTerm[],ranges:readonly string[],n:number){
  const grid=chartGrid(denominator,ranges,n);
  let prove:ReturnType<typeof certifier>|undefined;
  function finite(i:number,j:number){
    if(grid.finite(i,j))return true;
    try{
      prove??=certifier(denominator,ranges,n);
      return prove(i,j);
    }catch{
      prove=()=>false;
      return false;
    }
  }
  return {...grid,finite};
}
