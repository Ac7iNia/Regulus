import {numericCorrection} from './numeric-correction.ts';
import type {DisplayVector3} from '@projective3d/contracts';

type V=number[];
export type Guard=(a:readonly number[],b:readonly number[])=>boolean;
export type Constraint=(p:V)=>{value:number;row:V};
export const length=(p:V)=>Math.hypot(...p);
export const dot=(a:V,b:V)=>a.reduce((s,x,i)=>s+x*b[i],0);
export const diff=(a:V,b:V)=>a.map((x,i)=>x-b[i]);
export const offset=(a:V,b:V,t=1)=>a.map((x,i)=>x+t*b[i]);
const tolerance=(x:V)=>2e-12+128*Number.EPSILON*length(x);

// A ray can hit the chordal mesh slightly inside a sphere. Use the same
// radial attachment for the temporary point and for the worker's evaluation.
export function radialAttachment(start:V,ball:{center:DisplayVector3;radius:number;normal?:DisplayVector3}){
  const center=[...ball.center];
  if(!ball.radius)return center;
  let axis=diff(start,center);
  if(ball.normal){
    const n=[...ball.normal];
    axis=offset(axis,n,-dot(n,axis)/dot(n,n));
  }
  const r=length(axis);
  if(r>64*Number.EPSILON*Math.max(1,length(start),length(center)))return offset(center,axis,ball.radius/r);
}

// Reject a tie between different images. A repeated parameter or a point
// on two pieces of the same support does not by itself give two choices.
export function distinctClosest(start:V,candidates:(V|undefined)[],resolution=0){
  const hits=candidates.flatMap(p=>p?.every(Number.isFinite)?[{p,d:length(diff(p,start))}]:[]);
  if(!hits.length)return;
  hits.sort((a,b)=>a.d-b.d);
  const {p,d}=hits[0],error=tolerance(start)+tolerance(p);
  if(hits.some(q=>q.d-d<=error&&length(diff(q.p,p))>16*error+resolution*(1+length(p))))return;
  return p;
}

// Local approximate constraints only. Compare each residual in units of
// its own normal. A damped step must reduce this error and remain inside
// a single admissible region. A singular normal is not a root certificate.
export function project(seed:V,constraints:Constraint[],continuous?:Guard){
  const measure=(p:V)=>{
    const values=constraints.map(f=>f(p));
    const rows=values.map(x=>x.row),rhs=values.map(x=>x.value);
    const error=length(rhs.map((v,i)=>v/length(rows[i])));
    return {rows,rhs,error};
  };
  let p=seed,m=measure(p);
  for(let k=0;k<36;k++){
    if(!Number.isFinite(m.error))return;
    const step=numericCorrection(m.rows,m.rhs);
    if(!step)return;
    const tol=tolerance(p);
    if(m.error<=tol&&length(step)<=tol&&(!continuous||continuous(p,p)))return {p,rows:m.rows};
    let accepted=false;
    for(let t=1;t>=1/1024;t/=2){
      const q=offset(p,step,-t);
      if(!q.every(Number.isFinite)||continuous&&!continuous(p,q))continue;
      const next=measure(q);
      if(!(next.error<m.error))continue;
      p=q;m=next;accepted=true;break;
    }
    if(!accepted)return;
  }
}

// Reduce the distance on the regular branch by taking a tangential step
// and projecting back onto all original constraints. Retain the previous
// valid point if a more accurate foot cannot be reached locally.
export function localFoot(start:V,constraints:Constraint[],continuous?:Guard){
  let current=project(start,constraints,continuous);
  if(!current)return;
  for(let k=0;k<12;k++){
    const {p,rows}=current,toward=diff(start,p);
    const normal=numericCorrection(rows,rows.map(r=>dot(r,toward)));
    if(!normal)break;
    const tangent=diff(toward,normal);
    if(length(tangent)<=tolerance(p))break;
    let accepted=false;
    for(let t=1;t>=1/128;t/=2){
      const q=offset(p,tangent,t);
      if(continuous&&!continuous(p,q))continue;
      const next=project(q,constraints,continuous);
      if(!next||length(diff(next.p,start))>=length(toward))continue;
      current=next;accepted=true;break;
    }
    if(!accepted)break;
  }
  return current.p;
}
