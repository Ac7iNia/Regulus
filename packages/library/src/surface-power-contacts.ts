import type {DisplayVector3,Equation} from '@projective3d/contracts';
import {boxRadius,displayPosition} from './affine-trace.ts';
import {coefficient,numeric,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,negate,one,zero} from './roots.ts';
import {shiftAxis} from './surface-layer-field.ts';

const pow=([x,y]:Q,d:number):Q=>[x**BigInt(d),y**BigInt(d)];
const abs=(x:Q)=>x[0]<0n?negate(x):x;

// Extract sum a_i (x_i-c_i)^m_i=1 over Q. Checking every translated
// term excludes even an arbitrarily small twist or mixed perturbation.
function powers(e:Equation){
  if(e.frame||e.degree<2||e.degree>32||e.terms.length>3*e.degree+1||
    e.terms.some(t=>t.coefficient.length>256||t.powers.slice(0,3).filter(Boolean).length>1))return;
  const center:Q[]=[],degree:number[]=[];
  for(let i=0;i<3;i++){
    const d=Math.max(...e.terms.map(t=>t.powers[i]));
    if(!d||d%2)return;
    const top=e.terms.find(t=>t.powers[i]===d)!;
    const prev=e.terms.find(t=>t.powers[i]===d-1);
    const c=prev?divide(coefficient(prev.coefficient),times(coefficient(top.coefficient),[-BigInt(d),1n])):zero;
    if(c[0]){
      e=shiftAxis(e,i,c);
      if(e.terms.some(t=>t.coefficient.length>512))return;
    }
    center.push(c);
    degree.push(d);
  }
  const constant=e.terms.find(t=>t.powers[3]===e.degree);
  if(!constant||e.terms.length!==4)return;
  const level=negate(coefficient(constant.coefficient));
  const weights=degree.map((d,i)=>divide(coefficient(e.terms.find(t=>t.powers[i]===d)!.coefficient),level));
  if(weights.every(a=>a[0]>0n))return {center,degree,weights};
}

// If all exponents increase and no axial intercept moves inward, put
// t_i=a_i |x_i-c_i|^m_i. On the first shell sum t_i=1, and the second
// sum is bounded by sum t_i^(n_i/m_i) <= 1. Equality requires exactly
// one t_i=1 and coincident intercepts on that axis. This accounts for
// all real contacts, including distinct points at the same projection.
export function powerContacts(world:Equation[],radius:number){
  if(world.length!==2||world[0].degree===world[1].degree)return;
  const [first,second]=world[0].degree<world[1].degree?world:[world[1],world[0]];
  const a=powers(first),b=powers(second);
  if(!a||!b||a.center.some((x,i)=>compare(x,b.center[i])))return;
  const points:DisplayVector3[]=[],r=boxRadius(radius);
  let contacts=0;
  for(let i=0;i<3;i++){
    const m=a.degree[i],n=b.degree[i];
    if(m>=n)return;
    const side=compare(pow(b.weights[i],m),pow(a.weights[i],n));
    if(side>0n)return;
    if(side<0n)continue;
    contacts+=2;
    if(a.center.some((x,j)=>i!==j&&compare(abs(x),r)>0n))continue;
    const intercept=divide(one,a.weights[i]);
    for(const sign of [-1,1]){
      // Compare the positive root with both clipping bounds before
      // taking any possibly rounded root or translating back to world.
      const c=sign>0?a.center[i]:negate(a.center[i]);
      const low=difference(negate(r),c),high=difference(r,c);
      if(high[0]<=0n||compare(intercept,pow(high,m))>0n||
        low[0]>0n&&compare(intercept,pow(low,m))<0n)continue;
      const h=numeric(encode(intercept))**(1/m);
      const point=displayPosition(a.center) as [number,number,number];
      if(!(h>64*Number.EPSILON*Math.abs(point[i])&&Number.isFinite(h)))return;
      point[i]+=sign*h;
      points.push(point);
    }
  }
  return {contacts,points};
}
