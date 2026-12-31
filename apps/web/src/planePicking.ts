import {clipSegments,insideClips,type DisplayCircle,type DisplayMap,type DisplayPoint,type DisplayRegion,
  type DisplaySegment,type DisplayVector3 as Vec} from '@projective3d/contracts';
import {pointPickRadiusPx,strokePickRadiusPx} from '@projective3d/interaction';
import {planeChoices} from '@projective3d/render/pick-layers';
import type {XY} from './planeGeometry.ts';

type Screen=(p:Vec)=>XY;
type Shapes={points:readonly DisplayPoint[];segments:readonly DisplaySegment[];circles:readonly DisplayCircle[];maps?:readonly DisplayMap[]};
type Query={
  objects:Shapes;points:readonly DisplayPoint[];screen:Screen;world:(xy:XY)=>Vec;xy:XY;
  reference:boolean;accept:(id:string)=>boolean;fallback:()=>readonly string[];
  passThrough:ReadonlySet<string>;fills:ReadonlySet<string>;
};
type Hit={p:Vec;distance:number};
const delta=(p:Vec,q:Vec):Vec=>[p[0]-q[0],p[1]-q[1],p[2]-q[2]];
const offset=(p:Vec,v:Vec,t:number):Vec=>[p[0]+t*v[0],p[1]+t*v[1],p[2]+t*v[2]];
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const distance=([x,y]:XY,[u,v]:XY)=>Math.hypot(x-u,y-v);
const axes:Vec[]=[[1,0,0],[0,1,0],[0,0,1]];
const tolerance=(s:{size?:number})=>Math.max(strokePickRadiusPx,s.size??1);
const regions=(s:{clip?:readonly DisplayRegion[];bounds?:number}):readonly DisplayRegion[]|undefined=>
  s.bounds!==undefined&&Number.isFinite(s.bounds)?[...s.clip??[],{shape:'box',center:[0,0,0],radius:s.bounds}]:s.clip;

function project(a:Vec,b:Vec,p:Vec,extent:DisplaySegment['extent']){
  const v=delta(b,a),length=Math.hypot(...v);
  if(!length||!Number.isFinite(length))return;
  const u=offset([0,0,0],v,1/length);
  let t=dot(delta(p,a),u);
  if(extent!=='line')t=Math.max(0,t);
  if(extent!=='line'&&extent!=='ray')t=Math.min(length,t);
  return offset(a,u,t);
}

// The sheet camera is an isometry followed by a uniform CSS scale. A
// world-space foot is therefore also the screen-space orthogonal foot.
function edgeFoot(edge:DisplaySegment,p:Vec){
  const [a,b]=edge.endpoints;
  const q=project(a,b,p,edge.extent);
  if(q&&insideClips(q,regions(edge)))return q;
}
function circleFoot(circle:DisplayCircle,p:Vec){
  const v=delta(p,circle.center),r=Math.hypot(...v);
  if(!(r>0)||!(circle.radius>0))return;
  const q=offset(circle.center,v,circle.radius/r);
  if(insideClips(q,regions(circle)))return q;
}

// Bound batches of actual index pairs once per immutable display map. The
// bounds stay valid across camera changes, including flips. Very large SVG
// paths remain native hit targets instead of blocking a pointer event.
const batch=64;
const nativeOnly=(m:DisplayMap)=>m.indices.length>65536;
const boxes=new WeakMap<DisplayMap,Float64Array>();
function curveBoxes(m:DisplayMap){
  let bounds=boxes.get(m);
  if(bounds)return bounds;
  bounds=new Float64Array(Math.ceil(m.indices.length/batch)*6);
  for(let start=0,k=0;start<m.indices.length;start+=batch,k+=6){
    bounds.fill(Infinity,k,k+3);bounds.fill(-Infinity,k+3,k+6);
    const end=Math.min(start+batch,m.indices.length);
    for(let i=start;i<end;i++){
      const v=3*m.indices[i];
      for(let j=0;j<3;j++){
        const x=m.vertices[v+j];
        if(x<bounds[k+j])bounds[k+j]=x;
        if(x>bounds[k+j+3])bounds[k+j+3]=x;
      }
    }
  }
  boxes.set(m,bounds);
  return bounds;
}
function curveFoot(m:DisplayMap,p:Vec,screen:Screen,xy:XY){
  if(nativeOnly(m)||m.indices.length<2)return;
  const bounds=curveBoxes(m),clips=regions(m);
  const at=(i:number):Vec=>[m.vertices[i*3],m.vertices[i*3+1],m.vertices[i*3+2]];
  const x=screen(p)[0],scale=Math.hypot(...axes.map(e=>screen(offset(p,e,1))[0]-x));
  const radius=scale?tolerance(m)/scale:Infinity;
  let hit:Hit|undefined;
  for(let k=0,i=0;k<bounds.length;k+=6,i+=batch){
    if(p.some((x,j)=>x<bounds[k+j]-radius||x>bounds[k+j+3]+radius))continue;
    const end=Math.min(i+batch,m.indices.length);
    for(let j=i;j+1<end;j+=2){
      const a=at(m.indices[j]),b=at(m.indices[j+1]);
      for(const [u,v] of clipSegments(a,b,clips)){
        const q=project(u,v,p,'segment');
        if(!q)continue;
        const d=distance(screen(q),xy);
        if(d<(hit?.distance??tolerance(m)))hit={distance:d,p:q};
      }
    }
  }
  return hit;
}

function strokes(shapes:Shapes,screen:Screen,xy:XY,p:Vec,accept:(id:string)=>boolean,selected?:string){
  const results=new Map<string,Hit>(),checked=new Set<string>();
  const test=(id:string)=>selected===undefined||id===selected;
  function record(id:string,q:Vec|undefined,max:number){
    if(!q)return;
    const d=distance(screen(q),xy);
    if(d<(results.get(id)?.distance??max))results.set(id,{p:q,distance:d});
  }
  for(const l of shapes.segments){
    if(!test(l.id))continue;
    checked.add(l.id);
    if(!l.guide&&accept(l.id))record(l.id,edgeFoot(l,p),selected?Infinity:tolerance(l));
  }
  for(const c of shapes.circles){
    if(!test(c.id))continue;
    checked.add(c.id);
    if(accept(c.id))record(c.id,circleFoot(c,p),selected?Infinity:tolerance(c));
  }
  for(const m of shapes.maps??[]){
    const id=m.ownerId??m.id;
    if(m.kind!=='curve'||!test(id)||nativeOnly(m))continue;
    checked.add(id);
    if(!accept(id))continue;
    const hit=curveFoot(m,p,screen,xy);
    if(hit&&hit.distance<(results.get(id)?.distance??Infinity))results.set(id,hit);
  }
  return {results,checked};
}

export function planeStrokeSnap(shapes:Shapes,screen:Screen,xy:XY,p:Vec,id:string){
  const {results,checked}=strokes(shapes,screen,xy,p,()=>true,id);
  const hit=results.get(id);
  if(hit)return {id,p:hit.p};
  return {id:checked.has(id)?null:id,p};
}

export function planeHits({objects,points,screen,world,xy,reference,accept,fallback,passThrough,fills}:Query){
  const near=new Map<string,number>();
  for(const point of reference?objects.points:points){
    const id=point.ownerId??point.id;
    if(reference?!!point.ownerId:!accept(id))continue;
    const d=distance(screen(point.position),xy);
    if(d<(near.get(id)??pointPickRadiusPx))near.set(id,d);
  }
  if(reference||near.size){
    const ids=[...near.keys()].sort((a,b)=>near.get(a)!-near.get(b)!);
    return {ids,hits:ids,point:!!ids.length};
  }
  const {results,checked}=strokes(objects,screen,xy,world(xy),accept);
  const ordered=[...results.keys()].sort((a,b)=>results.get(a)!.distance-results.get(b)!.distance);
  // SVG remains authoritative for painted faces and dense curves. Do not
  // resurrect a clipped stroke or a rejected point via its wide hit path.
  const ids=new Set(ordered),faces:string[]=[];
  for(const id of fallback()){
    if(passThrough.has(id)||!accept(id)||checked.has(id))continue;
    const map=objects.maps?.find(m=>(m.ownerId??m.id)===id);
    if(map?.kind==='curve')ids.add(id);
    else if(map?.kind==='surface'||fills.has(id))faces.push(id);
  }
  for(const id of faces)ids.add(id);
  const hits=[...ids];
  return {ids:planeChoices(hits,id=>fills.has(id)),hits,point:false};
}
