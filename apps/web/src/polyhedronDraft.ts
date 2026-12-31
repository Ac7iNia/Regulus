import type {ConstructionDefinition as Definition,DisplayPoint,DisplayVector3 as Vec} from '@projective3d/contracts';
import type {ConstructionSample} from '@projective3d/render';
import {dragCoordinate} from '@projective3d/document';
import type {ToolDraft} from './personalSelection.ts';
import {along,cross,dot,sub,unit} from './guideGeometry.ts';

export const closingTool=(id:string|null)=>id==='Polygon'||id==='PolygonArea';
export const placingVertex=(d:ToolDraft)=>d.tool==='Polygon'&&d.inputs.length>=3;
export const placingCut=(d:ToolDraft)=>d.tool==='CompletePentahedron'&&d.inputs.length>=4;

export function draftBasis(d:ToolDraft,points:readonly DisplayPoint[],count:number){
  const basis:Vec[]=[];
  for(const p of d.inputs.slice(0,count)){
    const position=d.positions?.get(p.id)??points.find(q=>q.id===p.id)?.position;
    if(!position?.every(Number.isFinite))return;
    basis.push(position);
  }
  return basis.length===count?basis:undefined;
}

// Only the locator is numerical. The committed point uses the original
// vertex IDs and affine parameters, including after an upstream edit.
export function polygonPlacement([a,b,c]:readonly Vec[],sample:ConstructionSample|{point:Vec}){
  const u=sub(b,a),v=sub(c,a),x=unit(u),y=unit(v);
  if(!x||!y)return;
  const n=cross(x,y),det=dot(n,n);
  if(!(det>1e-20))return;
  let w:Vec;
  if('point' in sample){
    w=sub(sample.point,a);
    // A linked camera may belong to a different sheet.
    if(Math.abs(dot(n,w))>1e-8*Math.sqrt(det)*Math.max(1,Math.hypot(...w),Math.hypot(...a)))return;
  }else{
    const dir=unit(sample.direction),origin=sub(sample.origin,a);
    if(!dir)return;
    const denominator=dot(n,dir);
    if(Math.abs(denominator)<1e-8*Math.sqrt(det))return;
    const t=-dot(n,origin)/denominator;
    if(!(t>=0&&Number.isFinite(t)))return;
    w=along(origin,dir,t);
  }
  const params=[dot(cross(w,y),n)/(det*Math.hypot(...u)),dot(cross(x,w),n)/(det*Math.hypot(...v))];
  if(params.some(t=>!Number.isFinite(t)||Math.abs(t)>1e8))return;
  const scalars=params.map(dragCoordinate);
  const position=along(a,u,Number(scalars[0]),v,Number(scalars[1]));
  return position.every(Number.isFinite)?{scalars,position}:undefined;
}

// As for an ordinary segment pick, locate the closest point of the two
// supporting lines, then compare candidates in CSS pixels. Never clamp an
// outside hit to a tetrahedron vertex or infer incidence from that distance.
export function nearestDraftEdge(vertices:readonly Vec[],sample:ConstructionSample){
  const dir=unit(sample.direction),distance=sample.distance;
  if(!dir||!distance)return;
  let best:{indices:[number,number];position:Vec;scalar:string;pixels:number;depth:number}|undefined;
  for(let j=1;j<4;j++)for(let i=0;i<j;i++){
    const a=vertices[i],u=sub(vertices[j],a),x=unit(u);
    if(!x)continue;
    const n=cross(x,dir),det=dot(n,n);
    if(!(det>1e-16))continue;
    const t=dot(cross(sub(sample.origin,a),dir),n)/(det*Math.hypot(...u));
    if(!(t>0&&t<1))continue;
    const scalar=dragCoordinate(t);
    if(!(Number(scalar)>0&&Number(scalar)<1))continue;
    const position=along(a,u,Number(scalar));
    const depth=dot(sub(position,sample.origin),dir);
    if(!(depth>=0&&Number.isFinite(depth))||!position.every(Number.isFinite))continue;
    const pixels=distance(position);
    if(!(pixels<=9)||best&&(pixels>best.pixels||pixels===best.pixels&&depth>=best.depth))continue;
    best={indices:[i,j],position,scalar,pixels,depth};
  }
  return best;
}

export function cutError(inputs:readonly Definition[],candidate:Definition){
  const vertices=inputs.slice(0,4).map(p=>p.id),[a,b]=candidate.inputs;
  if(candidate.tool.name!=='EdgePoint'||!vertices.includes(a)||!vertices.includes(b)||a===b)
    return '请在辅助棱内部取点';
  const previous=inputs.slice(4);
  if(previous.some(p=>p.inputs.includes(a)&&p.inputs.includes(b)))return '请在不同的棱上取点';
  if(previous.length===2&&new Set([...previous.flatMap(p=>p.inputs),a,b]).size<4)
    return '三条棱不能都在同一面上';
}
