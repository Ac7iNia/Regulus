import type {DisplayVector3 as Vec,DisplayPoint,DisplaySnapshot,ConstructionDefinition} from '@projective3d/contracts';
import type {ConstructionGuide} from '@projective3d/render';
import type {ToolDraft} from './personalSelection.ts';
import {descriptor} from './toolkit.ts';
import {centerPicker} from './toolShelf.ts';
import {along,angleGuide,chain,cross,dot,focalConic,midpoint,sub,times} from './guideGeometry.ts';
import {carrierGuide,circleGuide} from './guideCarriers.ts';
import {interpolationGuide} from './guideInterpolation.ts';
import type {Frame} from './planeGeometry.ts';

// A display hint for the three-point tool. Poorly conditioned samples fall
// back to chords. Neither the fit nor its threshold reaches the definition.
function circumcircle(a:Vec,b:Vec,c:Vec){
  const ab=sub(b,a),ac=sub(c,a);
  const length=Math.hypot(...ab),span=Math.max(length,Math.hypot(...ac));
  if(!Number.isFinite(span)||length<=span*1e-5)return;
  const u=times(ab,1/length),cx=dot(ac,u);
  const perpendicular=sub(ac,times(u,cx)),cy=Math.hypot(...perpendicular);
  if(!(cy>span*1e-5))return;
  const v=times(perpendicular,1/cy);
  const x=length/2,y=(cx*(cx-length)/cy+cy)/2;
  const center=along(a,u,x,v,y),radius=Math.hypot(x,y);
  if(!center.every(Number.isFinite)||!Number.isFinite(radius)||radius>span*500)return;
  const path:Vec[]=[a];
  for(let i=1;i<144;i++){
    const t=2*Math.PI*i/144,cos=Math.cos(t),sin=Math.sin(t);
    path.push(along(center,u,-x*cos+y*sin,v,-x*sin-y*cos));
  }
  return {center,path,radius,normal:cross(u,v),span};
}

function sphereThroughPoints(guide:ConstructionGuide,vertices:Vec[]){
  const [a,b,c,p]=vertices;
  const circle=c&&circumcircle(a,b,c);
  if(!circle){
    chain(guide,vertices,false);
    return;
  }
  // A center on O + t n is equidistant from A, B and C. Equal distance
  // to the fourth sample gives 2 t n·(P-A) = (P-A)·((P-A) - 2 (O-A)).
  // Use translated differences to keep the fit stable far from the origin.
  const {center:o,path,normal:n,span}=circle;
  if(p){
    const ap=sub(p,a),height=dot(ap,n),scale=Math.max(span,Math.hypot(...ap));
    if(Math.abs(height)>scale*1e-5){
      const t=dot(ap,sub(ap,times(sub(o,a),2)))/(2*height);
      const center=along(o,n,t,n,0),radius=Math.hypot(circle.radius,t);
      if(center.every(Number.isFinite)&&Number.isFinite(radius)&&radius<scale*500){
        guide.sphere={center,radius};
        guide.dots.push(center);
        guide.strokes.push({a:center,b:p});
        return;
      }
    }
  }
  // At the third sample or for a poorly conditioned fourth, show the
  // circumcircle and the line of possible centers, never a guessed sphere.
  guide.dots.push(o);
  chain(guide,path,true);
  (guide.helpers??=[]).push({a:o,b:along(o,n,span,n,0),extent:'line'});
}

// Keep all distances and incidence hints visual. Only an explicit snap
// supplies a construction, through the same registry as a typed command.
export function guideHelpers(cursor:Vec,vertices:Vec[],axes:readonly Vec[]){
  const lines:NonNullable<ConstructionGuide['helpers']>=[];
  const line=(a:Vec,d:Vec)=>lines.push({a,b:along(a,d,1,d,0),extent:'line'});
  const a=vertices.at(-2),b=vertices.at(-1);
  if(!a||!b){
    for(const axis of axes)line(b??cursor,axis);
    if(b){
      const d=sub(cursor,b);
      const u=axes.reduce((best,v)=>Math.abs(dot(v,d))>Math.abs(dot(best,d))?v:best);
      lines.push({a:cursor,b:along(b,u,dot(u,d),u,0)});
    }
    return lines;
  }
  const u=sub(b,a),length=dot(u,u);
  if(length>0){
    line(a,u);line(cursor,u);
    const foot=along(a,u,dot(sub(cursor,a),u)/length,u,0);
    lines.push({a:foot,b:cursor});
    // In the plane spanned by the chord and pointer this is its perpendicular bisector.
    line(along(a,u,.5,u,0),sub(cursor,foot));
  }
  return lines;
}

export function constructionGuide(d:ToolDraft,scene:readonly DisplayPoint[]|DisplaySnapshot,cursor:Vec,
  kind:ConstructionGuide['kind'],axes?:readonly Vec[],target?:Pick<ConstructionDefinition,'kind'|'id'>,sheet?:Frame){
  if(!d.tool||!cursor.every(Number.isFinite))return;
  const points='points' in scene?scene.points:scene;
  const guide:ConstructionGuide={cursor,kind:target?'object':kind,strokes:[],dots:[]};
  if(!target&&axes?.length){
    const previous=d.inputs.slice(-2).flatMap(p=>{
      const pos=d.positions?.get(p.id)??points.find(q=>q.id===p.id)?.position;
      return pos?[pos]:[];
    });
    guide.helpers=guideHelpers(cursor,previous,axes);
  }
  if(d.personal||!d.inputs.length)return target?undefined:guide;
  const vertices:Vec[]=[];
  const byId=d.inputs.length>4?new Map(points.map(p=>[p.id,p.position])):undefined;
  for(const input of d.inputs){
    if(input.kind!=='point')continue;
    const position=d.positions?.get(input.id)??(byId?byId.get(input.id):points.find(p=>p.id===input.id)?.position);
    if(!position?.every(Number.isFinite))return target?undefined:guide;
    vertices.push(position);
  }
  if(target||vertices.length!==d.inputs.length){
    if(!target)vertices.push(cursor);
    if('points' in scene)carrierGuide(guide,d.tool,scene,target?[...d.inputs,target]:d.inputs,vertices);
    return target&&!guide.strokes.length?undefined:guide;
  }
  if(d.tool==='CompletePentahedron'){
    // The last three picks mark the cuts on the tetrahedron. They must
    // never extend its edge graph or replace one of its four vertices.
    guide.helpers=undefined;
    guide.dots.push(...vertices);
    if(vertices.length<4&&!vertices.at(-1)!.every((x,i)=>x===cursor[i]))vertices.push(cursor);
    for(let i=1;i<Math.min(vertices.length,4);i++)for(let j=0;j<i;j++)guide.strokes.push({a:vertices[j],b:vertices[i]});
    return guide;
  }
  if(d.tool==='PolygonArea'||d.tool==='Polygon'){
    // Returning to the first vertex closes the ring once. Do not draw a
    // zero-length closing leg on top of the snap point.
    const at=(p:Vec)=>p.every((x,i)=>x===cursor[i]);
    if(!at(vertices[0])&&!at(vertices.at(-1)!))vertices.push(cursor);
    chain(guide,vertices,true);
    if(guide.helpers)guide.helpers=guide.helpers.filter(({a,b})=>a.some((x,i)=>x!==b[i]));
    return guide;
  }
  vertices.push(cursor);
  if(interpolationGuide(guide,d.tool,vertices,sheet))return guide;
  if(['Angle','DihedralAngle','AngleBisector','AngleBisectorPlane'].includes(d.tool)){
    angleGuide(guide,vertices,d.tool==='DihedralAngle'||d.tool==='AngleBisectorPlane',d.tool.startsWith('AngleBisector'));
    return guide;
  }
  if(d.tool==='Ellipse'||d.tool==='Hyperbola'){
    focalConic(guide,vertices,d.tool==='Hyperbola');
    return guide;
  }
  const group=descriptor(d.tool)?.group;
  if(d.tool==='CircleThreePoints'){
    const circle=vertices.length===3?circumcircle(vertices[0],vertices[1],cursor):undefined;
    if(circle)guide.dots.push(circle.center);
    chain(guide,circle?.path??vertices,!!circle);
    return guide;
  }
  if(vertices.length<=3&&(group==='triangle'||d.tool==='SpecialTetrahedron'||d.tool==='TriangleCubic'||d.tool==='AutoPlane'||d.tool==='Plane')){
    chain(guide,vertices,true);
    return guide;
  }
  if(d.tool==='SphereFourPoints'){
    sphereThroughPoints(guide,vertices);
    return guide;
  }
  if(vertices.length<=4&&(group==='tetrahedron'||d.tool===centerPicker.id||group==='tetraTransform'||d.tool==='Frame'||d.tool==='Tetrahedron')){
    for(let i=1;i<vertices.length;i++)for(let j=0;j<i;j++)guide.strokes.push({a:vertices[j],b:vertices[i]});
    return guide;
  }
  if(vertices.length!==2)return guide;
  const a=vertices[0];
  const b=cursor;
  if(d.tool==='CircleCenterPointPlane'&&sheet){
    circleGuide(guide,sheet,a,b);
    return guide;
  }
  if(d.tool==='Line')guide.strokes.push({a,b,extent:'line'});
  if(d.tool==='Ray')guide.strokes.push({a,b,extent:'ray'});
  if(d.tool==='Vector')guide.strokes.push({a,b,arrow:true});
  if(['Segment','Midpoint','Distance','SphereCenterPoint','CircleCenterPointPlane'].includes(d.tool))guide.strokes.push({a,b});
  if(d.tool==='SphereCenterPoint'){
    const radius=Math.hypot(...sub(b,a));
    if(radius>0&&Number.isFinite(radius))guide.sphere={center:a,radius};
  }
  if(d.tool==='Midpoint')guide.dots.push(midpoint(a,b));
  return guide;
}
