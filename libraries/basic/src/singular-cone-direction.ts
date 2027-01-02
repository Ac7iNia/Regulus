import {certifiedBasis,encode,times,univariate as u,type Ring,type Polynomial as P,type Rational as Q} from '@projective3d/library';
import {geometricFactors,type Part} from './singular-cone-factors.ts';

// D_v^2 F = 0 iff the homogeneous curve has multiplicity at least
// d-1 at [v]. Its coefficients are quadrics in v spanning at most six
// dimensions. A full span rules out every direction immediately.
function quadrics(r:Ring,f:P){
  const partials=r.names.map((_,i)=>r.derivative(f,i));
  const rows=new Map<string,P>();
  for(const [i,p] of partials.entries())for(let j=0;j<=i;j++){
    const power=r.names.map((_,k)=>Number(i===k)+Number(j===k));
    for(const [key,{value}] of r.derivative(p,j)){
      const row=rows.get(key)??new Map();
      r.append(row,power,i===j?value:times(value,[2n,1n]));
      rows.set(key,row);
    }
  }
  const equations:P[]=[];
  for(const row of rows.values()){
    const rem=r.divide(row,equations).r;
    if(rem.size)equations.push(r.monic(rem));
    if(equations.length===6)return;
  }
  return equations;
}

// In a chart supported at one point the monic elimination polynomial
// is (T-a)^k. The next-to-leading coefficient proposes a even when
// the point is nonreduced. Validate the entire directional derivative,
// so nonunique solutions can only lead to a missed proposal.
function direction(r:Ring,equations:P[],axis:number){
  const solved=[r.sub(r.variable(axis),r.scalar())],v=r.names.map(()=>u.zero);
  v[axis]=u.one;
  const {basis}=certifiedBasis(r,[...equations,...solved]);
  if(basis.some(p=>p.size===1&&p.has('0,0,0')))return;
  for(let i=2;i>=0;i--){
    if(i===axis)continue;
    let found=false;
    for(const p of basis){
      const q=r.divide(p,solved).r;
      if(!q.size||[...q.values()].some(t=>t.powers.some((k,j)=>i!==j&&k)))continue;
      const {powers,value}=r.leading(q),k=powers[i];
      if(!k)return;
      const lower=q.get(powers.map((n,j)=>n-Number(i===j)).join())?.value??u.zero;
      v[i]=u.divide(u.negate(lower),times(value,[BigInt(k),1n]));
      solved.push(r.sub(r.variable(i),r.scalar(v[i])));
      found=true;
      break;
    }
    if(!found)return;
  }
  return v;
}

// Long division in one axis keeps each partial remainder binary. In
// particular a linear leading term no longer causes a scan of the
// entire dense ternary form for every monomial in the quotient.
function layerQuotient(r:Ring,f:P,h:P,axis:number){
  const slices=(p:P)=>{
    const rows:P[]=[];
    for(const {powers,value} of p.values()){
      const q=powers.slice(),i=q[axis];
      q[axis]=0;
      r.append(rows[i]??=new Map(),q,value);
    }
    return rows;
  };
  const dividend=slices(f),divisor=slices(h),n=divisor.length-1;
  let product:P=new Map();
  for(let i=dividend.length-1;i>=0;i--){
    if(!dividend[i]?.size)continue;
    if(i<n)return;
    const {q:[coefficient],r:rem}=r.divide(dividend[i],[divisor[n]]);
    if(rem.size)return;
    const power=r.term(r.names.map((_,j)=>j===axis?i-n:0));
    product=r.sum(product,r.mul(power,coefficient));
    for(let j=0;j<n;j++)if(divisor[j]?.size)
      dividend[i-n+j]=r.sub(dividend[i-n+j]??new Map(),r.mul(coefficient,divisor[j]));
  }
  return product;
}

export function highDirection(r:Ring,f:P,d:number){
  if(r.names.length!==3||d<3||d>64)return;
  const lex=r.fork(r.names,'lex'),equations=quadrics(lex,f);
  if(!equations?.length)return;
  for(let axis=0;axis<3;axis++){
    const v=direction(lex,equations,axis);
    if(!v)continue;
    const derivative=(p:P)=>v.reduce((s,c,i)=>r.sum(s,r.scale(r.derivative(p,i),c)),new Map() as P);
    const df=derivative(f);
    if(!df.size||derivative(df).size)continue;
    // In X=x_axis, Y=x_j-v_j X, Z=x_k-v_k X the form is
    // X*A(Y,Z)+B(Y,Z). Strip the full binary gcd, including Z at
    // infinity. The primitive linear quotient is absolutely prime
    // by Gauss' lemma since binary coprimality survives extension.
    const [j,k]=[0,1,2].filter(i=>i!==axis);
    const binary=(p:P)=>{
      const row=Array<Q>(d+1).fill(u.zero);
      for(const {powers,value} of p.values())if(!powers[axis])row[powers[j]]=value;
      return u.trim(row);
    };
    const a=binary(df),b=binary(f);
    if(!a.length)continue;
    r.spend(d*d);
    const gcd=u.common(a,b),infinity=Math.min(d-a.length,d+1-b.length);
    const n=gcd.length-1+infinity;
    const parts:Part[]=[];
    let primitive=f;
    if(n>0){
      const shear=(i:number)=>r.sub(r.variable(i),r.scale(r.variable(axis),v[i]));
      const y=shear(j),z=shear(k);
      let h=r.scalar(gcd.at(-1)),power=r.scalar();
      for(let i=gcd.length-2;i>=0;i--){
        power=r.mul(power,z);
        h=r.sum(r.mul(h,y),r.scale(power,gcd[i]));
      }
      for(let i=0;i<infinity;i++)h=r.mul(h,z);
      const quotient=layerQuotient(r,f,h,axis);
      if(!quotient?.size)continue;
      primitive=quotient;
      parts.push({form:h,degree:n,multiplicity:1,absolute:n===1,structured:true});
    }
    parts.push({form:primitive,degree:d-n,multiplicity:1,absolute:true});
    const result=geometricFactors(r,f,d,u.one,parts);
    if(result)return [...result,{label:'高重方向',value:'('+v.map(encode).join(':')+'), 重数 '+(d-1)}];
  }
}
