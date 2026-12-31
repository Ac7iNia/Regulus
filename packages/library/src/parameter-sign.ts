import {divide,midpoint,negate,one,zero,type Interval} from './roots.ts';

type Weight={powers:readonly number[];range:Interval};
type Binary=(a:Interval,b:Interval)=>Interval;

// Write W as A*(u+B*v+C)^n + E. The guessed expansion need not be
// exact: bound *every* coefficient of E, including absent monomials and
// the difference between the real embedding and the display coefficients.
// A chart-wide remainder keeps the test cheap in near-diagonal cells.
export function powerWeight(weights:readonly Weight[],u:Interval,v:Interval,
  mul:Binary,sum:Binary,power:(a:Interval,k:number)=>Interval){
  const n=Math.max(...weights.map(({powers:[i,j]})=>i+j));
  if(n<2||n>8||n%2)return;
  const coefficients=new Map(weights.map(w=>[w.powers.join(),w.range]));
  const at=(i:number,j:number):Interval=>coefficients.get(i+','+j)??[zero,zero];
  const exact=(q:typeof one):Interval=>[q,q];
  const a=midpoint(...at(n,0));
  if(!a[0])return;
  const denominator=mul(exact(a),exact([BigInt(n),1n]))[0];
  const b=exact(divide(midpoint(...at(n-1,1)),denominator));
  const c=exact(divide(midpoint(...at(n-1,0)),denominator));
  const binomial=(m:number,k:number)=>{
    let t=1;
    for(let i=0;i<k;i++)t=t*(m-i)/(i+1);
    return t;
  };
  let remainder:Interval=[zero,zero];
  for(let i=0;i<=n;i++)for(let j=0;j<=n-i;j++){
    const count=binomial(n,i)*binomial(n-i,j);
    const product=mul(mul(exact(a),exact([BigInt(count),1n])),mul(power(b,j),power(c,n-i-j)));
    const residual=sum(at(i,j),[negate(product[1]),negate(product[0])]);
    if(!residual[0][0]&&!residual[1][0])continue;
    remainder=sum(remainder,mul(residual,mul(power(u,i),power(v,j))));
  }
  return (x:Interval,y:Interval)=>{
    const w=sum(mul(exact(a),power(sum(sum(x,mul(b,y)),c),n)),remainder);
    return w[0][0]>0n||w[1][0]<0n;
  };
}

// The naive interval of an expanded square loses the correlation between
// the two linear terms. If both partials have fixed sign on this closed
// rectangle, every weight (including the rounded one) lies between two
// opposite corner values. All arithmetic goes through the experiment's
// metered interval operations. A failed test leaves the existing split.
export function monotoneWeight(weights:readonly Weight[],x:Interval,y:Interval,
  mul:Binary,sum:Binary,power:(a:Interval,k:number)=>Interval){
  if(weights.some(({powers:[i,j]})=>i+j>2))return false;
  let du:Interval=[zero,zero],dv:Interval=[zero,zero];
  for(const {powers:[i,j],range:c} of weights){
    if(i)du=sum(du,i===2?mul(sum(c,c),x):j?mul(c,y):c);
    if(j)dv=sum(dv,j===2?mul(sum(c,c),y):i?mul(c,x):c);
  }
  const minimum=([a,b]:Interval)=>a[0]>=0n?0:b[0]<=0n?1:-1;
  const u=minimum(du),v=minimum(dv);
  if(u<0||v<0)return false;
  function corner(a:number,b:number){
    const s:Interval=[x[a],x[a]],t:Interval=[y[b],y[b]];
    let w:Interval=[zero,zero];
    for(const {powers:[i,j],range:c} of weights){
      const p=i?mul(c,power(s,i)):c;
      w=sum(w,j?mul(p,power(t,j)):p);
    }
    return w;
  }
  return corner(u,v)[0][0]>0n||corner(1-u,1-v)[1][0]<0n;
}
