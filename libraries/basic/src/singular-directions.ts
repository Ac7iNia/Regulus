import {times,univariate as u,type Ring,type Rational as Q} from '@projective3d/library';
import {eliminate} from './fano-quotient.ts';

type P=u.Poly;
const {zero,one,trim}=u;
const id=[zero,one];
const limit=1n<<4096n;
const neg=(p:P)=>p.map(u.negate);
const scalar=(k:number):Q=>[BigInt(k),1n];
function checked(p:P){
  if(p.some(([n,d])=>n>=limit||n<=-limit||d>=limit))throw new Error('吹起方向系数超出预算');
  return p;
}

// The conjugate directions are kept together in Q[t]/g. A zero divisor
// is a certificate for splitting g, never a failed numerical pivot.
export class SplitLayer{
  readonly factor:P;
  constructor(factor:P){this.factor=factor;}
}

export function directionRing(r:Ring,g:P){
  const n=g.length-1;
  function reduce(p:P){
    if(p.length<=n)return checked(p);
    r.spend((p.length-n)*n);
    return checked(u.divRem(p,g).r);
  }
  function mul(p:P,q:P){
    if(!p.length||!q.length)return [];
    r.spend(p.length*q.length);
    return reduce(u.extensionProduct(p,q));
  }
  function inverse(p:P){
    if(p.length===1)return [u.divide(one,p[0])];
    let a=g,b=p,x:P=[],y:P=[one];
    while(b.length>1){
      r.spend(a.length*b.length);
      const rem=u.divRem(a,b);
      [a,b]=[b,rem.r];
      [x,y]=[y,checked(u.add(x,neg(mul(rem.q,y))))];
    }
    if(!b.length)throw new SplitLayer(u.scale(a,u.divide(one,a.at(-1)!)));
    return checked(u.scale(y,u.divide(one,b[0])));
  }
  // Square-free layers in A[v], where A can be a product of fields.
  // Leading coefficients have to be units in every fiber. If not, the
  // caller restricts the whole strict transform and retries both pieces.
  function monic(a:P[]){
    if(!a.length)return a;
    const s=inverse(a.at(-1)!);
    return a.map(v=>mul(v,s));
  }
  function div(a:P[],b:P[]){
    const t=a.slice(),q=Array.from({length:Math.max(0,t.length-b.length+1)},():P=>[]);
    while(t.length>=b.length){
      const j=t.length-b.length,v=q[j]=t.pop()!;
      for(let i=0;i<b.length-1;i++)t[j+i]=checked(u.add(t[j+i],neg(mul(v,b[i]))));
      while(t.length&&!t.at(-1)!.length)t.pop();
    }
    return {q,t};
  }
  function gcd(a:P[],b:P[]){
    while(b.length>1)[a,b]=[b,monic(div(a,b).t)];
    return b.length?[[one]]:a;
  }
  function commonDegree(a:P[],b:P[]){
    while(b.length&&!b.at(-1)!.length)b.pop();
    return gcd(a,monic(b)).length-1;
  }
  function layers(a:P[]){
    const result:{h:P[];multiplicity:number}[]=[];
    if(a.length<2){monic(a);return result;}
    let f=monic(a);
    const d=monic(f.slice(1).map((p,i)=>u.scale(p,scalar(i+1))));
    let repeated=gcd(f,d);
    f=div(f,repeated).q;
    for(let i=1;f.length>1;i++){
      const next=gcd(f,repeated),h=div(f,next).q;
      if(h.length>1)result.push({h,multiplicity:i});
      f=next;
      repeated=div(repeated,next).q;
    }
    return result;
  }

  // adjoining a root of a monic square-free h(v). A full power basis of
  // z=t+c*v gives an isomorphism even if h or g is reducible. In particular
  // real z iff both t and v are real, at *every* level of the resolution.
  function extend(h:P[]){
    const d=h.length-1,size=n*d;
    if(d===1)return {g,base:reduce(id),slope:neg(h[0])};
    if(n===1)return {g:h.map(p=>p[0]??zero),base:reduce(id),slope:id};
    r.spend(size**2);
    const t=reduce(id);
    // Each unordered pair of distinct points forbids at most one c.
    for(let c=1;c<=size*(size-1)/2+1;c++){
      const columns:P[]=[];
      let v=Array.from({length:d},(_,j):P=>j?[]:[one]);
      for(let k=0;k<=size;k++){
        columns.push(v.flatMap(p=>Array.from({length:n},(_,i)=>p[i]??zero)));
        if(k===size)break;
        const top=u.scale(v[d-1],scalar(-c));
        v=v.map((p,i)=>checked(u.add(u.add(mul(p,t),mul(top,h[i])),i?u.scale(v[i-1],scalar(c)):[])));
      }
      const rows=Array.from({length:size},(_,i)=>[...columns.map(p=>p[i]),i===1?one:zero,i===n?one:zero]);
      if(eliminate(r,rows,true).rank!==size)continue;
      const coordinate=(i:number)=>checked(trim(rows.map(row=>row[i])));
      const polynomial=checked([...rows.map(row=>u.negate(row[size])),one]);
      const derivative=polynomial.slice(1).map((q,i)=>times(q,scalar(i+1)));
      if(u.common(polynomial,derivative).length!==1)throw new Error('吹起方向未能分离');
      return {g:polynomial,base:coordinate(size+1),slope:coordinate(size+2)};
    }
    throw new Error('吹起方向分离超出预算');
  }
  function substitute(p:P,base:P){
    if(p.length<2||base===id)return p;
    let q:P=[];
    for(let i=p.length-1;i>=0;i--)q=checked(u.add(mul(q,base),p[i][0]?[p[i]]:[]));
    return q;
  }
  return {reduce,mul,inverse,layers,extend,substitute,commonDegree};
}
