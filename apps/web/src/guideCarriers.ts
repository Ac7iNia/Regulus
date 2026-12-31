import type {ConstructionDefinition,DisplaySegment,DisplaySnapshot,DisplayVector3 as Vec} from '@projective3d/contracts';
import type {ConstructionGuide} from '@projective3d/render';
import {planeFrame,type Frame} from './planeGeometry.ts';
import {along,angleGuide,chain,cross,dot,midpoint,parabola,sub,times,unit} from './guideGeometry.ts';

type Input=Pick<ConstructionDefinition,'id'|'kind'>;
function planePatch(guide:ConstructionGuide,center:Vec,u:Vec,v:Vec,span:number){
  // A small rectangle indicates orientation. Its size is independent of
  // the eventual drawing's clipping region and of the carrier's parameter.
  const r=Math.max(.8,.68*span);
  chain(guide,[along(center,u,-r,v,-r),along(center,u,r,v,-r),
    along(center,u,r,v,r),along(center,u,-r,v,r)],true);
}

function projection(line:DisplaySegment,p:Vec){
  const [a,b]=line.endpoints,u=unit(sub(b,a));
  if(!u)return;
  const t=dot(sub(p,a),u),foot=along(a,u,t);
  if(!foot.every(Number.isFinite))return;
  // Constructions use a segment or ray's supporting line. Indicate any
  // extension needed to reach a foot beyond a finite endpoint.
  const extent=line.extent??'segment';
  const end=extent!=='line'&&t<0?a:
    extent==='segment'&&t>Math.hypot(...sub(b,a))?b:undefined;
  return {foot,tangent:end===b?times(u,-1):u,end};
}

function byPointAndLine(guide:ConstructionGuide,tool:string,p:Vec,line:DisplaySegment){
  const projected=projection(line,p);
  if(!projected)return;
  const {foot,tangent:u,end}=projected;
  if(tool==='Line'||tool==='ParallelLine'){
    guide.strokes.push({a:p,b:along(p,u,1),extent:'line'});
    return;
  }
  const offset=sub(p,foot),distance=Math.hypot(...offset);
  const v=distance>1e-9*Math.max(1,Math.hypot(...sub(p,line.endpoints[0])))?unit(offset):undefined;
  if(end)(guide.helpers??=[]).push({a:end,b:foot});
  if(tool==='PerpendicularPlane'||tool==='PerpendicularPlanePointLine'){
    const axis=v??unit(cross(u,Math.abs(u[0])>.95?[0,1,0]:[1,0,0]))!;
    planePatch(guide,midpoint(foot,p),axis,cross(u,axis),distance);
    (guide.helpers??=[]).push({a:foot,b:v?p:along(foot,axis,.6)});
    guide.angle={corner:foot,u,v:axis};
    return;
  }
  if(!v)return;
  if(tool==='CircleAxisPoint'){
    guide.dots.push(foot);
    guide.angle={corner:foot,u,v};
    drawCircle(guide,u,foot,p);
  }
  if(tool==='Parabola')parabola(guide,foot,p,u);
  if(tool==='PerpendicularLine'||tool==='PerpendicularLineLine'||tool==='Foot'){
    guide.strokes.push({a:p,b:foot,extent:tool==='Foot'?undefined:'line'});
    guide.angle={corner:foot,u,v};
  }
  if(tool==='AutoPlane'||tool==='PlanePointLine')planePatch(guide,midpoint(foot,p),u,v,distance);
}

// Display only. Intersect the first carrier with the plane through the
// second spanned by its direction and the common normal.
function skewGuide(guide:ConstructionGuide,first:DisplaySegment,second:DisplaySegment){
  const [a,b]=first.endpoints,[c,d]=second.endpoints;
  const u=unit(sub(b,a)),v=unit(sub(d,c));
  if(!u||!v)return;
  const n=cross(u,v),normal=unit(n),offset=sub(c,a);
  if(!normal||Math.hypot(...n)<1e-8)return;
  const distance=dot(offset,normal);
  if(Math.abs(distance)<=1e-9*Math.max(1,Math.hypot(...offset)))return;
  const axis=cross(v,normal);
  const p=along(a,u,dot(offset,axis)/dot(u,axis)),q=along(p,normal,distance);
  if(!p.every(Number.isFinite)||!q.every(Number.isFinite))return;
  guide.strokes.push({a:p,b:q,extent:'line'});
  guide.dots.push(p,q);
  guide.angle={corner:p,u,v:distance>0?normal:times(normal,-1)};
  for(const carrier of [first,second]){
    const foot=carrier===first?p:q,end=projection(carrier,foot)?.end;
    if(end)(guide.helpers??=[]).push({a:end,b:foot});
  }
}

function twoLines(guide:ConstructionGuide,first:DisplaySegment,second:DisplaySegment){
  const [a,b]=first.endpoints,[c,d]=second.endpoints;
  const u=unit(sub(b,a)),v=unit(sub(d,c));
  if(!u||!v)return;
  const center=projection(second,guide.cursor)?.foot;
  const foot=center&&projection(first,center)?.foot;
  if(!center||!foot)return;
  const offset=sub(center,foot),span=Math.hypot(...offset);
  const n=cross(u,v);
  const axis=Math.hypot(...n)>1e-7?unit(cross(n,u)):span>1e-7?unit(offset):undefined;
  if(!axis)return;
  // Suppress an unreliable plane for skew, coincident or nearly skew lines.
  const normal=cross(u,axis);
  if(Math.abs(dot(normal,v))>1e-8||Math.abs(dot(normal,offset))>1e-8*Math.max(1,span))return;
  planePatch(guide,midpoint(center,foot),u,axis,span);
}

export function circleGuide(guide:ConstructionGuide,frame:Frame,p:Vec,q:Vec){
  if(!frame.near(p)||!frame.near(q))return;
  drawCircle(guide,frame.normal,p,q);
}
function drawCircle(guide:ConstructionGuide,normal:Vec,p:Vec,q:Vec){
  const radius=sub(q,p),perp=cross(normal,radius);
  if(!unit(radius))return;
  const path:Vec[]=[];
  for(let i=0;i<144;i++){
    const t=2*Math.PI*i/144;
    path.push(along(p,radius,Math.cos(t),perp,Math.sin(t)));
  }
  chain(guide,path,true);
  (guide.helpers??=[]).push({a:p,b:q});
}

// Inputs can arrive in either order. Use the snapshot of the whole carrier,
// never the mouse position on it, to determine direction and incidence.
export function carrierGuide(guide:ConstructionGuide,tool:string,scene:DisplaySnapshot,inputs:Input[],points:Vec[]){
  const lines=inputs.filter(d=>d.kind==='line'||d.kind==='segment'||d.kind==='vector');
  const line=lines.length?scene.segments?.find(s=>s.id===lines[0].id):undefined;
  const plane=inputs.find(d=>d.kind==='plane');
  const [p,q]=points;
  if(plane){
    const face=scene.faces?.find(s=>s.id===plane.id);
    const frame=face&&planeFrame(face.vertices);
    if(!frame||!face)return;
    const {u,v,normal:n}=frame;
    if(tool==='CircleCenterPointPlane'&&q)circleGuide(guide,frame,p,q);
    if(line&&(tool==='PerpendicularPlane'||tool==='PerpendicularPlaneLinePlane')){
      const [a,b]=line.endpoints,direction=unit(sub(b,a));
      if(!direction)return;
      const offset=sub(n,times(direction,dot(direction,n))),axis=unit(offset);
      if(!axis||Math.hypot(...offset)<1e-7)return;
      const center=projection(line,guide.cursor)?.foot;
      if(center)planePatch(guide,center,direction,axis,Math.min(6,Math.hypot(...sub(b,a))));
    }
    if(!p)return;
    const height=dot(sub(p,face.vertices[0]),n),foot=along(p,n,-height);
    if(tool==='PerpendicularLine'||tool==='PerpendicularLinePlane'){
      guide.strokes.push({a:p,b:along(p,n,1),extent:'line'});
      guide.angle={corner:foot,u,v:height<0?times(n,-1):n};
      (guide.helpers??=[]).push({a:along(foot,u,-.5),b:along(foot,u,.5)});
    }
    if(tool==='ParallelPlane'){
      planePatch(guide,p,u,v,Math.min(5,Math.abs(height)));
      (guide.helpers??=[]).push({a:p,b:foot});
    }
    return;
  }
  if(!line)return;
  if(tool==='Angle'&&p&&inputs[0].kind==='point'){
    const second=q??(inputs[2]?.kind==='point'?guide.cursor:undefined);
    angleGuide(guide,[...line.endpoints,p,...second?[second]:[]],true,false);
    return;
  }
  if(p&&['Line','ParallelLine','Parabola','CircleAxisPoint','PerpendicularLine','PerpendicularLineLine',
    'PerpendicularPlane','PerpendicularPlanePointLine','AutoPlane','PlanePointLine','Foot'].includes(tool))
    byPointAndLine(guide,tool,p,line);
  if(lines.length===2&&(tool==='AutoPlane'||tool==='PlaneLines'||tool==='PerpendicularLine')){
    const second=scene.segments.find(s=>s.id===lines[1].id);
    if(second&&tool==='PerpendicularLine')skewGuide(guide,line,second);
    else if(second)twoLines(guide,line,second);
  }
}
