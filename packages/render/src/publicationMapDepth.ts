import type {DisplayMap,DisplayVector3} from '@projective3d/contracts';
import type {Depth,Parameter} from './publicationDepth.ts';
import {cross,dot3,integers,quotient} from './publicationPlanes.ts';

// Implicit maps supply numerical display samples, not algebraic roots.
// Recover the parameter of each retained point on the best conditioned
// ray axis. In particular do not square a distance to a far-away eye.
export function sampleDepth(p:DisplayVector3,o:DisplayVector3,d:DisplayVector3):Depth{
  const i=Math.abs(d[0])>Math.abs(d[1])?0:1;
  const j=Math.abs(d[i])>Math.abs(d[2])?i:2;
  const t=(p[j]-o[j])/d[j];
  return {t,error:8*Number.EPSILON*Math.abs(t)+16*Number.MIN_VALUE,value(){
    const [a,b,c]=integers([p[j],o[j],d[j]]);
    return c<0n?{n:b-a,d:-c}:{n:a-b,d:c};
  }};
}

// A mesh hit is tied to the plane of this indexed triangle. Bound the
// residual of the candidate depth supplied by Three, including cancellation
// in its two edge differences, cross product and the two dot products.
export function facetDepth(m:DisplayMap,i:number,normal:DisplayVector3,o:DisplayVector3,d:DisplayVector3,t:number,recheck:boolean):Depth|undefined{
  const v=m.vertices;
  const a=3*m.indices[3*i],b=3*m.indices[3*i+1],c=3*m.indices[3*i+2];
  const ax=v[a],ay=v[a+1],az=v[a+2];
  const x=ax-o[0],y=ay-o[1],z=az-o[2];
  const u=Math.abs(v[b]-ax),r=Math.abs(v[b+1]-ay),s=Math.abs(v[b+2]-az);
  const l=Math.abs(v[c]-ax),h=Math.abs(v[c+1]-ay),k=Math.abs(v[c+2]-az);
  const ex=r*k+s*h,ey=u*k+s*l,ez=u*h+r*l;
  const n=normal[0]*x+normal[1]*y+normal[2]*z;
  const den=normal[0]*d[0]+normal[1]*d[1]+normal[2]*d[2];
  const guard=32*Number.EPSILON;
  const en=guard*(ex*Math.abs(x)+ey*Math.abs(y)+ez*Math.abs(z))+32*Number.MIN_VALUE;
  const ed=guard*(ex*Math.abs(d[0])+ey*Math.abs(d[1])+ez*Math.abs(d[2]))+32*Number.MIN_VALUE;
  let error=(Math.abs(n-den*t)+en+Math.abs(t)*ed)/(Math.abs(den)-ed);
  let exact:Parameter|undefined;
  function value(){
    if(exact)return exact;
    const w=integers([ax,ay,az,v[b],v[b+1],v[b+2],v[c],v[c+1],v[c+2],...o,...d]);
    const edge=(j:number)=>[w[j]-w[0],w[j+1]-w[1],w[j+2]-w[2]];
    const norm=cross(edge(3),edge(6)),p=-dot3(norm,edge(9)),q=dot3(norm,w.slice(12));
    return exact=q<0n?{n:-p,d:-q}:{n:p,d:q};
  }
  if(recheck||!(Math.abs(den)>ed&&Number.isFinite(error))||t<=error){
    const v=value();
    if(!v.d||v.n<0n)return;
    t=quotient(v.n,v.d);
    error=16*Number.EPSILON*Math.abs(t)+16*Number.MIN_VALUE;
  }
  return {t,error,value};
}
