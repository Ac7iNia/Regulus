import type {DisplaySnapshot,DisplayVector3 as Vec} from '@projective3d/contracts';
import type {WorkPlane} from '@projective3d/render';
import {planeFrame} from './planeGeometry.ts';

type Subject={kind:string;id:string};
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const diff=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
function offset(a:Vec,b:Vec,t:number):Vec{return [a[0]+t*b[0],a[1]+t*b[1],a[2]+t*b[2]];}

export function referenceFor({id,kind}:Subject,display?:readonly Vec[]|null):WorkPlane|undefined{
  if(!display||!['plane','triangle','polygon'].includes(kind))return;
  const f=planeFrame(display);
  if(f&&f.normal.every(Number.isFinite))return {id,origin:f.world([0,0]),normal:f.normal,u:f.u,v:f.v};
}

// Center on the closest point to the orbit target, independent of which
// representative points the kernel returned for a full line or plane.
export function sight(subject:Subject,display:readonly Vec[]|null|undefined,center:Vec){
  if(!display?.length||display.some(p=>!p.every(Number.isFinite)))return;
  const frame=referenceFor(subject,display);
  if(frame){
    const n=frame.normal;
    return {target:offset(center,n,dot(diff(frame.origin,center),n)),direction:n};
  }
  if(['line','segment','ray'].includes(subject.kind)&&display.length===2){
    const [a,b]=display,direction=diff(b,a),length=dot(direction,direction);
    if(length>0)return {target:offset(a,direction,dot(diff(center,a),direction)/length),direction};
  }
}

export function inspectSnapshot(snapshot:DisplaySnapshot,focus?:string):DisplaySnapshot{
  function fade<T extends {id:string;ownerId?:string;opacity?:number}>(item:T){
    return focus&&(item.id===focus||item.ownerId===focus)?item:
      {...item,pickOpacity:item.opacity??1,opacity:Math.min(.09,(item.opacity??1)*.3),occlude:false};
  }
  return {...snapshot,faces:snapshot.faces.map(fade),spheres:snapshot.spheres?.map(fade),
    surfaces:snapshot.surfaces?.map(fade),maps:snapshot.maps?.map(m=>m.kind==='surface'?fade(m):m)};
}
