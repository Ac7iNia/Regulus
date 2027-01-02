import {mathLimits} from '@projective3d/contracts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Rational as Q} from './polynomial.ts';
import {add,compare,negate,one,scale,zero,type Poly} from './roots.ts';
import {residueProduct} from './selected-quotient.ts';
import {echelon} from './trace-quotient.ts';

function checked(q:Q){
  if(oversizedCoefficient(q))throw new Error('选定域的投影系数过大');
  return q;
}

// Work in Q[C,X]/(H(C),F(X,C)), storing one residue mod H per power
// of X. Multiplication by T=X+kC needs just one reduction by monic F.
// Retry a shift when distinct fibres share the same X coordinate.
export function mixedProjection(r:Ring,h:Poly,coeffs:Poly[]){
  const d=coeffs.length-1,s=h.length-1,n=d*s;
  if(d<2||s<2||n>mathLimits.extendedIsolatedDegreeLimit||
      coeffs[d].length!==1||compare(coeffs[d][0],one))return;
  for(const k of [0n,1n,-1n,2n]){
    const reduce=echelon(r),shift:Poly=k?[zero,[k,1n]]:[];
    let a:Poly[]=Array.from({length:d},(_,i)=>i?[]:[one]);
    for(let j=0;j<=n;j++){
      const column=new Map<number,Q>();
      for(const [i,v] of a.entries())v.forEach((q,l)=>{if(q[0])column.set(i*s+l,checked(q));});
      const row=reduce(column,true);
      if(row){
        if(j<n)break;
        const map=reduce(new Map([[1,one]]));
        if(!map)return;
        const f=Array<Q>(n+1).fill(zero);
        row.forEach((q,i)=>f[i]=checked(negate(q)));f[n]=one;
        const x=add([zero,one],scale(map,[-k,1n]));
        return {f,map,x,degree:d};
      }
      const top=a[d-1];
      a=a.map((v,i)=>{
        r.spend(1+v.length*shift.length+coeffs[i].length*top.length);
        let next=i?a[i-1]:[];
        if(k&&v.length)next=add(next,residueProduct(h,v,shift));
        if(top.length&&coeffs[i].length)next=add(next,residueProduct(h,top,coeffs[i]).map(negate));
        return next;
      });
    }
  }
}

// Newton sums up to degree deg(g)-1, for the monic square-free g.
function moments(r:Ring,g:Poly){
  const n=g.length-1,out:Poly=[[BigInt(n),1n]];
  r.spend(n*n);
  for(let j=1;j<n;j++){
    let v=times([BigInt(j),1n],g[n-j]);
    for(let i=1;i<j;i++)if(g[n-i][0]&&out[j-i][0])v=checked(plus(v,times(g[n-i],out[j-i])));
    out.push(checked(negate(v)));
  }
  return out;
}

// Replay also checks H(P(T)) = 0 mod f. Equal traces of 1,P,...,P^(s-1)
// then force exactly d points above every root of H by invertibility of
// its Vandermonde matrix, without assuming H is irreducible.
export function balancedProjection(r:Ring,f:Poly,h:Poly,p:Poly,d:number){
  if(f.length!==1+d*(h.length-1)||p.length<2||p.length>=f.length)return;
  const u=moments(r,f),v=moments(r,h),powers=new Map<number,Poly>();
  let power=p;
  for(let k=1;k<v.length;k++){
    if(k>1){
      r.spend(1+power.length*p.length);
      power=residueProduct(f,power,p);
    }
    r.spend(power.length);
    let sum=zero;
    for(const [i,q] of power.entries())if(checked(q)[0]&&u[i][0])sum=checked(plus(sum,times(q,u[i])));
    if(compare(sum,times(v[k],[BigInt(d),1n])))return;
    powers.set(k,power);
  }
  return powers;
}
