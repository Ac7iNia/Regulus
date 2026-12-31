import type {Equation} from '@projective3d/contracts';
import {planeProjection,pullback} from './common-surface.ts';
import {coefficient,numeric,plus,times} from './polynomial.ts';
import {difference,divide,encode,one,zero} from './roots.ts';
import {quadraticHits} from './conic-preview.ts';

// On the carrier plane, write a rank-one quadratic as
// A (x + h y)^2 + D x + E y + F. Setting t=x+h y yields two
// quadratic coordinate polynomials. Test the identity over Q.
export function parabolicSection(world:Equation[],radius:number,n:number){
  const plane=world.find(e=>e.degree===1),surface=world.find(e=>e.degree===2);
  if(!plane||!surface)return;
  const rows=planeProjection(plane),k=rows.findIndex((row,i)=>!row[i][0]);
  if(k<0||k===3)return;
  const {terms}=surface.terms.some(t=>t.powers[k])?pullback(surface,rows):surface;
  const i=terms.map(t=>t.powers.indexOf(2)).find(x=>x>=0&&x<3);
  if(i===undefined)return;
  const j=3-i-k;
  const term=(u:number,v:number)=>coefficient(terms.find(t=>t.powers[i]===u&&t.powers[j]===v)?.coefficient??'0');
  const A=term(2,0),h=divide(term(1,1),plus(A,A));
  if(difference(term(0,2),times(A,times(h,h)))[0])return;
  const D=term(1,0),den=difference(times(h,D),term(0,1));
  if(!den[0])return;
  const y=[A,D,term(0,0)].map(x=>divide(x,den));
  const x=y.map((q,m)=>difference(m===1?one:zero,times(h,q)));
  const z=x.map((q,m)=>plus(plus(times(q,rows[k][i]),times(y[m],rows[k][j])),m===2?rows[k][3]:zero));
  const polynomials=[0,1,2].map(d=>(d===i?x:d===j?y:z).map(q=>numeric(encode(q))));
  const cuts:number[]=[];
  for(const [a,b,c] of polynomials)for(const edge of [-radius,radius])
    cuts.push(...quadraticHits(a,b,c-edge).filter(Number.isFinite));
  cuts.sort((a,b)=>a-b);
  const point=(t:number)=>polynomials.map(([a,b,c])=>(a*t+b)*t+c);
  const vertices:number[]=[],indices:number[]=[];
  const curvature=Math.hypot(...polynomials.map(row=>row[0]));
  let previous:number|undefined;
  for(let s=1;s<cuts.length;s++){
    const a=cuts[s-1],b=cuts[s],m=(a+b)/2;
    if(!(a<m&&m<b)||!point(m).every(x=>Math.abs(x)<=radius))continue;
    let index=vertices.length/3-1;
    if(previous!==a){
      vertices.push(...point(a));
      index++;
    }
    // The interpolation error vector is exactly (t-a)(t-b) times
    // the leading coefficient vector. Refine near the origin first.
    function arc(lo:number,hi:number,depth:number){
      const mid=(lo+hi)/2,p=point(mid);
      const size=Math.max(1,Math.abs(p[0]),Math.abs(p[1]),Math.abs(p[2]));
      if(depth<18&&curvature*(hi-lo)**2/4>size*.045/(n*n)){
        arc(lo,mid,depth+1);
        arc(mid,hi,depth+1);
      }else{
        const q=point(hi);
        if(index>=256*n||!q.every(x=>Math.abs(x)<=radius*(1+1e-12)))
          throw new Error('抛物线截面超出显示预算');
        vertices.push(...q);
        indices.push(index,index+1);
        index++;
      }
    }
    arc(a,b,0);
    previous=b;
  }
  if(!indices.length||!vertices.every(x=>Math.abs(x)<=radius*(1+1e-12)))return;
  return {vertices,indices,normals:[] as number[]};
}
