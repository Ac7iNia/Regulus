import type {Ring} from './ideal.ts';
import type {Polynomial as P,Rational as Q} from './polynomial.ts';
import {divide,negate,one} from './roots.ts';

type Row=P[]; // ascending in the eliminated variable, coefficients in Q[others]

// The coefficient of t^k in S_j uses the first m+n-2j-1 columns of
// the j-th Sylvester rectangle followed by its t^k column. Slots start
// at S_0=Res(f,g). For equal degrees the empty top rectangle is omitted.
// Otherwise S_min is included, even if one input is constant in t.
export function signedSubresultants(r:Ring,f:P,g:P,axis:number,degree:number,oversizedCoefficient:(q:Q)=>boolean):P[]{
  if(!Number.isInteger(axis)||axis<0||axis>=r.names.length)throw new Error('结式变量不在当前环中');
  if(!f.size||!g.size)throw new Error('结式需要两个非零多项式');
  const zero:P=new Map(),unit=r.scalar(),origin=Array(r.names.length).fill(0).join();
  function coefficients(p:P){
    if(p.size>1200)throw new Error('结式输入项数超出预算');
    r.spend(1+p.size);
    const out:Row=[];
    for(const [key,t] of p){
      if(!t||!Array.isArray(t.powers)||t.powers.length!==r.names.length||!Array.isArray(t.value)||t.value.length!==2||
        typeof t.value[0]!=='bigint'||typeof t.value[1]!=='bigint')throw new Error('结式输入无效');
      const powers=Array.from(t.powers),k=powers[axis];
      if(powers.join()!==key||powers.some(j=>!Number.isSafeInteger(j)||j<0)||
        powers.reduce((s,x)=>s+x,0)>degree||!t.value[0]||t.value[1]<=0n||oversizedCoefficient(t.value))
        throw new Error('结式输入的次数或系数无效');
      powers[axis]=0;
      while(out.length<=k)out.push(new Map());
      out[k].set(powers.join(),{powers,value:t.value});
    }
    r.spend(out.length);
    return out;
  }
  const scalar=(p:P)=>p.size===1?p.get(origin)?.value:undefined;
  function mul(a:P,b:P):P{
    if(!a.size||!b.size)return zero;
    const x=scalar(a),y=scalar(b);
    if(x)return x[0]===x[1]?b:r.scale(b,x);
    if(y)return y[0]===y[1]?a:r.scale(a,y);
    return r.mul(a,b);
  }
  function power(a:P,k:number){
    let v=unit;
    for(;k;k>>=1){
      if(k&1)v=mul(v,a);
      if(k>1)a=mul(a,a);
    }
    return v;
  }
  function exact(a:P,b:P){
    if(!b.size)throw new Error('子结式遇到零除式');
    if(!a.size)return zero;
    const x=scalar(b);
    if(x)return x[0]===x[1]?a:r.scale(a,divide(one,x));
    const {q,r:rem}=r.divide(a,[b]);
    if(rem.size)throw new Error('子结式整除校验失败');
    return q[0];
  }
  // prem(A,B) = lc(B)^(m-n+1) rem(A,B), without a fraction field.
  // Defer missing powers of the leading coefficient on sparse drops.
  function pseudo(a:Row,b:Row){
    const rem=a.slice(),head=b.at(-1)!;
    let exponent=a.length-b.length+1;
    r.spend(rem.length);
    while(rem.length>=b.length){
      const shift=rem.length-b.length,c=rem.pop()!;
      exponent--;
      r.spend(1+rem.length);
      for(let j=0;j<rem.length;j++){
        const x=mul(head,rem[j]);
        rem[j]=j<shift||!b[j-shift].size?x:r.sub(x,mul(c,b[j-shift]));
      }
      while(rem.length&&!rem.at(-1)!.size)rem.pop();
    }
    if(!rem.length||!exponent)return rem;
    r.spend(rem.length);
    const scale=power(head,exponent);
    return rem.map(p=>mul(p,scale));
  }

  let a=coefficients(f),b=coefficients(g);
  const swap=a.length<b.length;
  if(swap)[a,b]=[b,a];
  const m0=a.length-1,n0=b.length-1;
  if(!m0)throw new Error('结式矩阵阶数须为正');
  const sequence=Array.from({length:n0+Number(m0!==n0)},():P=>new Map());
  function record(j:number,row:Row){
    const flip=swap&&(m0-j)*(n0-j)%2;
    const out:P=new Map();
    r.spend(row.length);
    for(const [k,p] of row.entries())for(const t of p.values()){
      if(out.size>=1200)throw new Error('子结式项数超出预算');
      const powers=t.powers.slice();powers[axis]=k;
      if(powers.reduce((s,x)=>s+x,0)>512)throw new Error('子结式总次数超出预算');
      const value=flip?negate(t.value):t.value;
      if(flip&&oversizedCoefficient(value))throw new Error('精确系数过大');
      out.set(powers.join(),{powers,value});
    }
    r.spend(1+out.size);
    sequence[j]=out;
  }

  // For subsequent pairs A,B of degrees m>n let p be the principal
  // coefficient of S_m. For j<=n the original S_j is S_j(A,B) divided
  // by lc(A)^(n-j) p^(m-1-j). This follows by replacing the A-rows
  // with remainders in the Sylvester rectangle and exchanging the row
  // blocks. In particular S_(n-1) uses the signed pseudo-remainder.
  // A drop to h<n-1 leaves zeros for h<j<n-1, but S_h is a rescaled
  // copy of that defective S_(n-1), not merely its monic associate.
  let previous:P|undefined;
  while(b.length){
    const n=b.length-1,gap=a.length-b.length;
    let principal=unit;
    if(previous&&gap===1){
      // S_n is the full-degree remainder already recorded in the last step.
      principal=b[n];
    }else if(gap){
      const numerator=power(b[n],gap-1);
      const denominator=previous?power(previous,gap-1):unit;
      const top=b.map(x=>exact(mul(numerator,x),denominator));
      record(n,top);
      principal=top[n];
    }
    if(!n)break;
    const remainder=pseudo(a,b);
    if(!remainder.length)break;
    const divisor=previous?mul(a.at(-1)!,power(previous,gap)):unit;
    const signed=gap%2?divisor:r.scale(divisor,negate(one));
    const next=remainder.map(x=>exact(x,signed));
    record(n-1,next);
    previous=principal;
    a=b;b=next;
  }
  return sequence;
}
