import {mathLimits} from '@projective3d/contracts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Rational as Q} from './polynomial.ts';
import {add,compare,divide,divRem,encode,negate,one,scale,selectedInterval,trim,zero,
  type Interval,type Poly} from './roots.ts';
import {encodeSelected} from './selected-content.ts';
import {residueProduct} from './selected-quotient.ts';
import {echelon} from './trace-quotient.ts';

export type RadialChart={ring:Ring;radius:Poly;interval:Interval;indices:number[]};
const sparse=(row:Poly)=>new Map(row.flatMap((q,i)=>q[0]?[[i,q] as const]:[]));
const two:Q=[2n,1n];

// Let p(u)=0 describe distinct real directions, R^m=q the positive
// radius, and T=R*(2u+c). The power V=T^m=q*(2u+c)^m belongs to Q[u].
// If 1,V,...,V^(h-1) span this h-dimensional algebra, each angular
// coefficient A(u)*R^k equals T^k times a polynomial in V. Only the
// h-dimensional change of basis is dense, never the full mh by mh map.
export function radialChart({ring,radius,interval,indices}:RadialChart,p:Poly,rows:Poly[]){
  const m=radius.length-1,h=p.length-1,n=m*h,q=negate(radius[0]);
  if(n>mathLimits.extendedJoinedDegreeLimit||h<2||compare(radius[m],one)||q[0]<=0n||
    radius.slice(1,-1).some(x=>x[0])||indices.some(k=>k>=m)||rows.length!==3+2*indices.length)return;
  // Account for the expanded certificate, the interval tests and sparse
  // substitutions under the same meter as the parent ideal.
  ring.spend(2*n*n+rows.length*n);
  const mul=(a:Poly,b:Poly)=>{
    ring.spend(1+a.length*b.length);
    const r=residueProduct(p,a,b);
    if(r.some(oversizedCoefficient))throw new Error('径向代数系数超出位长预算');
    return r;
  };
  for(const c of [zero,one,two]){
    const axis=[c,two],division=divRem(p,axis);
    if(division.r.length!==1)continue;
    const inv=scale(division.q,divide(negate(one),division.r[0]));
    let v=[q];
    for(let i=0;i<m;i++)v=mul(v,axis);
    const reduce=echelon(ring),basis:Poly[]=[];
    let power=[one];
    for(let i=0;i<h;i++){
      if(reduce(sparse(power),true))break;
      basis.push(power);
      power=mul(power,v);
    }
    if(basis.length!==h)continue;
    function recover(a:Poly){
      const b=reduce(sparse(a));
      if(!b||b.some(oversizedCoefficient))throw new Error('径向分离元的坐标超出预算');
      let rest=a;
      for(const [i,k] of b.entries())if(k[0])rest=add(rest,scale(basis[i],negate(k)));
      if(rest.length)throw new Error('径向分离元的坐标回代失败');
      return b;
    }
    function expand(row:Poly,k:number){
      const a:Poly=Array(n+1).fill(zero);
      row.forEach((q,j)=>a[j*m+k]=q);
      return trim(a);
    }
    const modulus=expand(recover(power).map(negate),0);
    while(modulus.length<n)modulus.push(zero);
    modulus.push(one);
    const inverses:Poly[]=[[one]];
    const maps=rows.map((a,i)=>{
      const k=i<3?0:indices[(i-3)>>1];
      while(inverses.length<=k)inverses.push(mul(inverses.at(-1)!,inv));
      return expand(recover(mul(divRem(a,p).r,inverses[k])),k);
    });
    const polynomial=modulus.map(encode).join(',');
    return (a:Q,b:Q)=>{
      const ends=[a,b].flatMap(x=>interval.map(y=>times(y,plus(c,times(two,x)))));
      ends.sort((x,y)=>Number(compare(x,y)));
      // Containment follows from both original brackets. A separate
      // Sturm count establishes uniqueness in the product bracket.
      selectedInterval(modulus,ends[0],ends[3]);
      const prefix='alg(extended;'+polynomial+';'+encode(ends[0])+';'+encode(ends[3])+';';
      const values=maps.map(a=>a.length<2?encode(a[0]??zero):encodeSelected(prefix,a,true));
      if(values.some(x=>x.length>mathLimits.scalar))throw new Error('径向代数坐标编码超出预算');
      return values;
    };
  }
}
