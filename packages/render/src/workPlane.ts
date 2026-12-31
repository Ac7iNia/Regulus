import type {DisplayVector3 as Vec} from '@projective3d/contracts';
import {sheetGridHit,type GridSnap} from './constructionGuide.ts';

export type WorkPlane={id:string;visible?:boolean;origin:Vec;u:Vec;v:Vec;normal:Vec};
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export function workPlaneHit(plane:WorkPlane,eye:Vec,ray:Vec,ortho:boolean,step:number,snap:GridSnap){
  const {origin,u,v,normal}=plane;
  const denom=dot(normal,ray);
  if(Math.abs(denom)<1e-8)return;
  const distance=(dot(normal,origin)-dot(normal,eye))/denom;
  if(!ortho&&distance<0)return;
  const q=eye.map((c,i)=>c-origin[i]+distance*ray[i]) as [number,number,number];
  const xy=[dot(q,u),dot(q,v)] as const;
  const [x,y]=sheetGridHit(xy,step,snap)??xy;
  const p=origin.map((c,i)=>c+x*u[i]+y*v[i]) as [number,number,number];
  return p.every(Number.isFinite)?p:undefined;
}
