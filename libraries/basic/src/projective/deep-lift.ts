import {Limited,O,Z,div,empty,evaluate,exact,factors,isZero,minus,mul,neg,normalized,product,scalar,sum,
 transpose,trim,type C,type Form,type Poly} from './biforms-field.ts';

function division(a:Poly,b:Poly){
  const r=trim(a.slice()),q=empty(Math.max(0,r.length-b.length+1));
  while(r.length>=b.length){
    const i=r.length-b.length,c=div(r.at(-1)!,b.at(-1)!);
    q[i]=c;
    for(let j=0;j<b.length;j++)r[i+j]=sum(r[i+j],neg(mul(c,b[j])));
    trim(r);
  }
  return {r,q};
}
function inverse(a:Poly,b:Poly){
  let s=[O],t:Poly=[];
  while(b.length){
    const {r,q}=division(a,b);
    [a,b]=[b,r];
    [s,t]=[t,trim(minus(s,product(q,t)))];
  }
  if(a.length===1)return s.map(c=>div(c,a[0]));
}
const monic=(p:Poly)=>p.map(c=>div(c,p.at(-1)!));
function divisors(p:Poly){
  const out:Poly[]=[[O]];
  for(const d of factors(p)){
    if(out.length>=128)throw new Limited('候选因子数超过预算');
    out.push(...out.map(a=>product(a,d)));
  }
  return out;
}

// Expand in x-a. A nonzero degree-n fibre proportional to (y-b)^n
// and nonzero x derivative at (a,b) gives Eisenstein at x-a after
// translation in y. The caller has already removed both contents.
function shift(f:Form,a:C){
  const out=f.map(r=>r.slice());
  for(let i=1;i<out.length;i++)for(let j=out.length-2;j>=i-1;j--)
    out[j]=out[j].map((v,k)=>sum(v,mul(a,out[j+1][k])));
  return out;
}
function eisenstein(f:Form){
  const p=f[0],n=p.length-1;
  const b=div(neg(p[n-1]),mul(scalar(n),p[n]));
  if(isZero(evaluate(f[1],b)))return false;
  const translated=shift(p.map(c=>[c]),b);
  return translated.slice(0,n).every(([c])=>isZero(c));
}

// Write the fibre as g0*h0 with coprime factors. Lifting to x^k means
// solving h0*gk + g0*hk = rk. The leading y-coefficient of g divides
// that of f, so an enumerated divisor fixes the last free coefficient.
// All candidates must subsequently divide the ORIGINAL form exactly.
function lift(f:Form,g0:Poly,h0:Poly,inv:Poly,leading:Poly){
  const g=[g0],h=[h0];
  for(let k=1;k<f.length;k++){
    let r=f[k].slice();
    for(let i=1;i<k;i++)r=minus(r,product(g[i],h[k-i]));
    const t=division(product(r,inv),g0).r;
    const next=g0.map((z,j)=>sum(t[j]??Z,mul(leading[k]??Z,z)));
    g.push(next);
    h.push(exact(minus(r,product(h0,next)),g0));
  }
  while(g.at(-1)!.every(isZero))g.pop();
  return g;
}
const reverse=(p:Form)=>p.map(row=>row.toReversed());
export function liftSplit(f:Form,divide:(a:Form,b:Form)=>Form){
  let trials=0;
  for(const swap of [false,true])for(const i of [0,1,-1,2,-2])for(const rev of [false,true]){
    const a=scalar(i);
    const s=shift(swap?transpose(f):f,a),p=rev?reverse(s):s;
    if(isZero(p[0].at(-1)!))continue;
    if(eisenstein(p))return [f];
    const lead=trim(transpose(p).at(-1)!);
    for(const d of divisors(p[0])){
      if(d.length<2||2*d.length>p[0].length+1)continue;
      const g=monic(d),h=trim(exact(p[0],g)),inv=inverse(h,g);
      if(!inv)continue;
      for(const leading of divisors(lead)){
        if(++trials>96)throw new Limited('局部提升超过候选预算');
        const candidate=shift(lift(p,g,h,inv,leading.map(z=>div(z,leading[0]))),neg(a));
        const oriented=rev?reverse(candidate):candidate;
        const u=normalized(swap?transpose(oriented):oriented);
        try{return [u,divide(f,u)];}
        catch(e){if(!(e instanceof Limited))throw e;}
      }
    }
  }
  throw new Limited('未能认证剩余高次分量的完整分解');
}
