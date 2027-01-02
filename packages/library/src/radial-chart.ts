import {mathLimits} from '@projective3d/contracts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Rational as Q} from './polynomial.ts';
import {add,compare,divide,divRem,encode,negate,one,scale,selectedInterval,trim,zero,
  type Interval,type Poly} from './roots.ts';
import {encodeSelected} from './selected-content.ts';
import {residueProduct} from './selected-quotient.ts';
import {echelon} from './trace-quotient.ts';

export type RadialChart={ring:Ring;radius:Poly;interval:Interval;indices:number[];antipodal?:boolean;stride?:number};
const sparse=(row:Poly)=>new Map(row.flatMap((q,i)=>q[0]?[[i,q] as const]:[]));
const two:Q=[2n,1n];

// Let p(u)=0 describe distinct real directions, R^m=q the positive
// radius, and T=R*(2u+c). The power V=T^m=q*(2u+c)^m belongs to Q[u].
// If 1,V,...,V^(h-1) span this h-dimensional algebra, each angular
// coefficient A(u)*R^k equals T^k times a polynomial in V. Only the
// h-dimensional change of basis is dense, never the full mh by mh map.
// When p is even, the involution (R,u) -> (-R,-u) fixes the point
// and T=2Ru. Then V generates only the even subalgebra. Move R into
// sqrt(R²(1-u²)) so the remaining imaginary multiplier is also fixed.
// More generally R is selected from K(R^d)=0. Compute the powers
// V^j=(2u+c)^(dj) (R^d)^j as rank-one tensors over Q[u] and Q[Y]/K.
// Recovery in this basis keeps different radial levels in one embedding.
export function radialChart({ring,radius,interval,indices,antipodal,stride}:RadialChart,p:Poly,rows:Poly[]){
  const m=radius.length-1,d=stride??m,h=(p.length-1)/(antipodal?2:1)*(m/d),n=d*h;
  if(antipodal&&(d%2||d<=2||p.some(([a],i)=>i%2&&a)))return;
  if(n>mathLimits.extendedJoinedDegreeLimit||h<1||compare(radius[m],one)||!radius[0][0]||m%d||
    radius.some(([x],i)=>i%d&&x)||indices.some(k=>k>=m)||rows.length!==3+2*indices.length)return;
  const levels=radius.filter((_,i)=>!(i%d)),yp:Poly[]=[[one]];
  function tensor(a:Poly,j:number){
    while(yp.length<=j){
      ring.spend(levels.length);
      const t=divRem([zero,...yp.at(-1)!],levels).r;
      if(t.some(oversizedCoefficient))throw new Error('径向幂系数超出位长预算');
      yp.push(t);
    }
    ring.spend(yp[j].length*a.length);
    const row=Array<Q>((p.length-1)*yp[j].length).fill(zero);
    yp[j].forEach((q,i)=>{if(q[0])a.forEach((x,k)=>row[i*(p.length-1)+k]=times(x,q));});
    if(row.some(oversizedCoefficient))throw new Error('径向乘积系数超出位长预算');
    return trim(row);
  }
  // Account for the expanded certificate, the interval tests and sparse
  // substitutions under the same meter as the parent ideal.
  ring.spend(2*n*n+rows.length*n);
  const mul=(a:Poly,b:Poly)=>{
    ring.spend(1+a.length*b.length);
    const r=residueProduct(p,a,b);
    if(r.some(oversizedCoefficient))throw new Error('径向代数系数超出位长预算');
    return r;
  };
  for(const c of antipodal?[zero]:[zero,one,two]){
    const axis=[c,two],division=divRem(p,axis);
    if(division.r.length!==1)continue;
    const inv=scale(division.q,divide(negate(one),division.r[0]));
    let v=[one];
    for(let i=0;i<d;i++)v=mul(v,axis);
    const reduce=echelon(ring),basis:Poly[]=[];
    let power=[one];
    for(let i=0;i<h;i++){
      const vector=tensor(power,i);
      if(reduce(sparse(vector),true))break;
      basis.push(vector);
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
      row.forEach((q,j)=>a[j*d+k]=q);
      return trim(a);
    }
    const modulus=expand(recover(tensor(power,h)).map(negate),0);
    while(modulus.length<n)modulus.push(zero);
    modulus.push(one);
    const inverses:Poly[]=[[one]];
    const maps=rows.map((a,i)=>{
      if(!a.length)return [];
      const index=i<3?1:indices[(i-3)>>1];
      // rows = [radicand, Re U, 1, Re U^k, Im U^k/sqrt(1-u²), ...].
      const k=antipodal?(i===0?2:index-(i%2?0:1)):(i<3?0:index);
      const t=k%d;
      while(inverses.length<=t)inverses.push(mul(inverses.at(-1)!,inv));
      return expand(recover(tensor(mul(divRem(a,p).r,inverses[t]),Math.floor(k/d))),t);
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
