import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {Ring} from './ideal.ts';
import {linearFactors} from './linear-factors.ts';
import {coefficient,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,zero} from './roots.ts';

type V=[number,number,number];
type Axis={axis:number[];sites:number[];step:number};
export type SectionCross={point:V;slopes:number[];start:V;normal:number};

// No zero-free chord can separate two intersecting lines. Only accept an
// actual factorisation of the original rational section, two simple lines
// meeting in the open face, and a regular point of the full surface.
export function sectionLines(e:Equation,r:number,axes:Axis[]){
  const cache=new Map<number,Q[][]>();
  const count=Math.round(2*r/axes[0].step);
  function find(start:V,normal:number):SectionCross|undefined{
    if(e.frame||e.degree>4||!Number.isSafeInteger(count))return;
    const u=(normal+1)%3,v=(normal+2)%3;
    const site=(i:number,j=0)=>times(boxRadius(r),[2n*BigInt(axes[i].sites[start[i]+j]),BigInt(count)]);
    const z=site(normal),key=3*start[normal]+normal;
    let lines=cache.get(key);
    if(!lines){
      if(cache.size>=8)return;
      cache.set(key,[]);
      const ring=new Ring(['u','v']),section=new Map();
      for(const {powers:p,coefficient:c} of e.terms){
        const k=BigInt(p[normal]);
        ring.append(section,[p[u],p[v]],times(coefficient(c),[z[0]**k,z[1]**k]));
      }
      const {factors,remainder}=linearFactors(section);
      if(remainder.size!==1||!remainder.has('0,0')||factors.some(f=>f.multiplicity!==1))return;
      lines=factors.map(({polynomial:p})=>['1,0','0,1','0,0'].map(key=>p.get(key)?.value??zero));
      cache.set(key,lines);
    }
    const X=[site(u),site(u,1)],Y=[site(v),site(v,1)],active:Q[][]=[];
    for(const line of lines){
      const [a,b,c]=line;
      const signs=X.flatMap(x=>Y.map(y=>plus(plus(times(a,x),times(b,y)),c)[0]));
      if(signs.includes(0n))return;
      if(signs.some(s=>s<0n)&&signs.some(s=>s>0n))active.push(line);
    }
    if(active.length!==2)return;
    const [[a,b,c],[d,f,g]]=active,det=difference(times(a,f),times(d,b));
    if(!det[0]||!b[0]||!f[0])return;
    const x=divide(difference(times(b,g),times(c,f)),det),y=divide(difference(times(c,d),times(a,g)),det);
    if(compare(X[0],x)>=0n||compare(X[1],x)<=0n||compare(Y[0],y)>=0n||compare(Y[1],y)<=0n)return;
    let derivative=zero,magnitude=0;
    for(const {powers:p,coefficient:c} of e.terms)if(p[normal]){
      let term=times(coefficient(c),[BigInt(p[normal]),1n]);
      for(const [q,k] of [[x,p[u]],[y,p[v]],[z,p[normal]-1]] as const)
        term=times(term,[q[0]**BigInt(k),q[1]**BigInt(k)]);
      derivative=plus(derivative,term);
      magnitude+=Math.abs(numeric(encode(term)));
    }
    if(!(Math.abs(numeric(encode(derivative)))>1e-10*magnitude))return;
    const point=start.map((j,i)=>axes[i].axis[j]) as V;
    point[u]=numeric(encode(x));point[v]=numeric(encode(y));
    const slopes=active.map(([a,b])=>-numeric(encode(divide(a,b))));
    if([...point,...slopes].every(Number.isFinite))return {point,slopes,start,normal};
  }
  return (start:V,normal:number)=>{
    // Out-of-budget rational operations leave the original diagnostic.
    try{return find(start,normal);}catch{return;}
  };
}
