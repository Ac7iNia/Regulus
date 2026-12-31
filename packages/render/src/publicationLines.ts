import {Matrix4,Vector3,type OrthographicCamera,type PerspectiveCamera} from 'three/webgpu';
import type {DisplaySegment,DisplaySnapshot,ViewOptions} from '@projective3d/contracts';
import {corners,pointRadius,screenArrow,screenLine,strokeRadius} from './screen-size.ts';
import {strokeDashArray} from '@projective3d/contracts';
import type {Crop} from './publication';
import {diskSteps} from './publicationDetail.ts';
import {hollowRadius,pointFacets} from './pointGlyph.ts';

type Camera=PerspectiveCamera|OrthographicCamera;
type Polygon=Vector3[];
type Ink={vertices:Polygon;color:string;left:number;right:number;top:number;bottom:number;depth:HalfSpace};
export type VectorInk={
  /** Projected tangent at each sample of a single, uninterrupted curve.
   * Null marks an uncertified derivative or clipping event. */
  tangents?:([number,number]|null)[];
  gradient?:import('@projective3d/contracts').PublicationGradient;
  mesh?:import('@projective3d/contracts').PublicationMesh;
  /** Optional unquantised constant lighting. Older frames only have color. */
  linearRGB?:[number,number,number];
  color:string;paths:[number,number][][];stroke?:number;dash?:string;opacity?:number;wire?:number;
  /** Positive distance already traversed in the original CSS-pixel dash pattern. */
  dashOffset?:number;
  originId?:string;
  layer?:number;
  /** A single compound even-odd clip in the same coordinates as paths. */
  clips?:[number,number][][];
};
type HalfSpace=(point:Vector3)=>number;

// Clip convex display polygons only. No value here feeds a construction.
function clip(vertices:Polygon,inside:HalfSpace):Polygon{
  if(!vertices.length)return [];
  const result:Polygon=[];
  let previous=vertices.at(-1)!,a=inside(previous);
  for(const point of vertices){
    const b=inside(point);
    if(a<0&&b>0||a>0&&b<0)result.push(previous.clone().lerp(point,a/(a-b)));
    if(b>=0)result.push(point);
    previous=point;a=b;
  }
  return result;
}

const side=(a:Vector3,b:Vector3,p:Vector3)=>(b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
function area(vertices:Polygon){
  let sum=0;
  for(let i=2;i<vertices.length;i++)sum+=side(vertices[0],vertices[i-1],vertices[i]);
  return sum;
}

// Each ribbon, arrow or disk is planar, so projected depth is affine in
// pixel coordinates even in perspective. Use a large triangle for the fit.
function ink(vertices:Polygon,color:string):Ink|undefined{
  if(vertices.length<3)return;
  if(area(vertices)<0)vertices.reverse();
  const [a]=vertices;
  let det=0,dx=0,dy=0;
  for(let i=2;i<vertices.length;i++){
    const b=vertices[i-1],c=vertices[i],d=side(a,b,c);
    if(d<=det)continue;
    det=d;
    dx=((b.z-a.z)*(c.y-a.y)-(c.z-a.z)*(b.y-a.y))/d;
    dy=((c.z-a.z)*(b.x-a.x)-(b.z-a.z)*(c.x-a.x))/d;
  }
  if(!det)return;
  const x=vertices.map(p=>p.x),y=vertices.map(p=>p.y);
  return {color,vertices,left:Math.min(...x),right:Math.max(...x),top:Math.min(...y),bottom:Math.max(...y),
    depth:p=>a.z+(p.x-a.x)*dx+(p.y-a.y)*dy};
}

function subtract(piece:Polygon,cover:Polygon):Polygon[]{
  let rest=piece;
  const outside:Polygon[]=[];
  for(let i=0;i<cover.length;i++){
    const a=cover[i],b=cover[(i+1)%cover.length];
    if(a.x===b.x&&a.y===b.y)continue;
    const inside=clip(rest,p=>side(a,b,p));
    if(!area(inside))return [piece];
    const part=clip(rest,p=>side(b,a,p));
    if(area(part))outside.push(part);
    rest=inside;
  }
  return outside;
}

// Keep original draw order for equal depths. Subtract just the parts of
// earlier shapes in front of each later shape. A single depth sort would
// get crossing, skew or nearly end-on segments wrong.
function visible(shapes:Ink[]):VectorInk[]|undefined{
  const result:VectorInk[]=[];
  let budget=50000;
  for(const [i,s] of shapes.entries()){
    let pieces=[s.vertices];
    for(let j=0;j<i&&pieces.length;j++){
      const prev=shapes[j];
      if(prev.right<=s.left||prev.bottom<=s.top||prev.left>=s.right||prev.top>=s.bottom)continue;
      const nearer=(p:Vector3)=>s.depth(p)-p.z;
      if(!prev.vertices.some(p=>nearer(p)>0))continue;
      const cover=clip(prev.vertices,nearer);
      if(!area(cover))continue;
      budget-=cover.length*pieces.length;
      if(budget<0)return;
      pieces=pieces.flatMap(piece=>subtract(piece,cover));
    }
    if(pieces.length)result.push({color:s.color,paths:pieces.map(ps=>ps.map(p=>[p.x,p.y]))});
  }
  return result;
}

const arrow=[0,0,0,-1,.42,0,-1,-.42,0];
export function projectLinework(snapshot:DisplaySnapshot,camera:Camera,width:number,height:number,
  options:ViewOptions,axes:readonly DisplaySegment[],crop:Crop={left:0,top:0,width,height},scale=1):VectorInk[]|undefined{
  // Keep shaded, sampled, overlay and very large scenes on the depth-tested
  // raster path. Never paint projected strokes over that raster.
  if(options.plane||snapshot.circles?.length||snapshot.maps?.length||
    options.faces&&(snapshot.faces.length||snapshot.spheres?.length||snapshot.surfaces?.length)||
    snapshot.segments.some(e=>e.overlay||e.bounds!==undefined||e.clip?.length)||
    snapshot.segments.length+snapshot.points.length>256)return;
  camera.updateMatrixWorld();
  const shapes:Ink[]=[],matrix=new Matrix4();
  const bound=options.region==='unlimited'?Infinity:options.regionSize??10;
  function project(p:Vector3){
    p.project(camera);
    p.x=(1+p.x)*width/2-crop.left;p.y=(1-p.y)*height/2-crop.top;
    return p;
  }
  let invalid=false;
  function add(poly:Polygon,color:string){
    if(poly.some(p=>![p.x,p.y,p.z].every(Number.isFinite))){invalid=true;return;}
    for(const plane of [(p:Vector3)=>p.x,(p:Vector3)=>p.y,(p:Vector3)=>crop.width-p.x,(p:Vector3)=>crop.height-p.y])
      poly=clip(poly,plane);
    const shape=ink(poly,color);
    if(shape)shapes.push(shape);
  }
  function ribbon(edge:DisplaySegment,reference=false,head=false){
    const vertices=head?arrow:corners;
    (head?screenArrow:screenLine)(matrix,camera,height,edge);
    let polygon:Polygon=[];
    for(let i=0;i<vertices.length;i+=3)polygon.push(new Vector3().fromArray(vertices,i).applyMatrix4(matrix));
    // Match the clipping box on the drawable group. Reference axes are not
    // members of that group. A line parallel to a box face still has width.
    if(!reference&&Number.isFinite(bound)){
      for(let axis=0;axis<3;axis++)for(const sign of [-1,1])
        polygon=clip(polygon,p=>bound+1e-5-sign*p.getComponent(axis));
    }
    const tint=edge.color??'#4b638e',dash=!head&&strokeDashArray(edge.lineStyle,edge.size);
    const shape=polygon.map(project);
    if(!dash){add(shape,tint);return;}
    if(!shape.length||invalid)return;
    // Split the projected ribbon, preserving the depth plane at every cap.
    // Bound the iteration to the crop even for a line crossing the near plane.
    const a=project(new Vector3(0,-1,0).applyMatrix4(matrix));
    const b=project(new Vector3(0,1,0).applyMatrix4(matrix));
    const length=Math.hypot(b.x-a.x,b.y-a.y);
    if(!length||!Number.isFinite(length))return;
    const dx=(b.x-a.x)/length,dy=(b.y-a.y)/length;
    const along=(p:Vector3)=>(p.x-a.x)*dx+(p.y-a.y)*dy;
    const across=(p:Vector3)=>(p.y-a.y)*dx-(p.x-a.x)*dy;
    const limits=[0,crop.width].flatMap(x=>[0,crop.height].map(y=>along(new Vector3(x,y))));
    const lengths=dash.split(' ').map(Number),period=lengths.reduce((s,x)=>s+x,0);
    const r=strokeRadius*(edge.size??1);
    const first=Math.floor((Math.min(...limits)-r)/period),last=Math.ceil((Math.max(...limits)+r)/period);
    if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||last-first>2048){invalid=true;return;}
    for(let k=first;k<=last;k++){
      let start=k*period;
      for(let i=0;i<lengths.length;i+=2){
        const finish=start+lengths[i];
        let part=clip(clip(shape,p=>along(p)-start+r),p=>finish+r-along(p));
        for(let j=1;j<12&&part.length;j++){
          const x=Math.cos(j*Math.PI/6),y=Math.sin(j*Math.PI/6);
          part=clip(part,p=>r-x*(along(p)-(x<0?start:finish))-y*across(p));
        }
        if(part.length)add(part,tint);
        if(shapes.length>2048){invalid=true;return;}
        start=finish+lengths[i+1];
      }
    }
  }
  if(options.axes)for(const edge of axes)ribbon(edge,true);
  for(const edge of snapshot.segments)ribbon(edge);
  for(const edge of snapshot.segments)if(edge.arrow)ribbon(edge,false,true);
  for(const point of snapshot.points){
    if(point.position.some(v=>Math.abs(v)>bound+1e-6))continue;
    const center=new Vector3(...point.position);
    const depth=-center.clone().applyMatrix4(camera.matrixWorldInverse).z;
    if(depth<camera.near||depth>camera.far)continue;
    project(center);
    const radius=pointRadius*(point.size??1);
    if(point.pointShape==='octahedron'){
      const axis=(i:number)=>new Vector3().setFromMatrixColumn(camera.matrixWorld,i).toArray();
      for(const f of pointFacets(center.x,center.y,radius,point.color,axis(0),axis(1),axis(2)))
        add(f.path.map(([x,y])=>new Vector3(x,y,center.z)),f.color);
      continue;
    }
    const count=diskSteps(radius,scale);
    const circle=(r:number)=>Array.from({length:count},(_,i)=>{
      const t=i*2*Math.PI/count;
      return new Vector3(center.x+r*Math.cos(t),center.y+r*Math.sin(t),center.z);
    });
    const outer=circle(radius);
    if(point.pointShape==='hollow'){
      // The fast depth subtraction path requires convex polygons. Leave the
      // centre open, including any crossing line behind the marker.
      if(shapes.length+count>2048)return;
      const inner=circle(radius*hollowRadius);
      for(let i=0;i<count;i++){
        const next=(i+1)%count;
        add([outer[i],outer[next],inner[next],inner[i]],point.color);
      }
    }else add(outer,point.color);
  }
  return invalid?undefined:visible(shapes);
}
