import type {DisplayFace,DisplayMap,DisplaySnapshot,DisplaySphere,DisplaySurface,DisplaySurfaceStyle} from '@projective3d/contracts';
import type {PublicationArt} from './publication.ts';
import {materialSnapshot,type surfacePaint} from './surfaceMaterials.ts';
import {quadricCut,splitRegions} from './quadric.ts';

// The material and point/line occlusion passes must agree. Only the
// disposable publication snapshot changes, never the construction styles.
export function artSnapshot(source:DisplaySnapshot,art:PublicationArt):DisplaySnapshot{
  return materialSnapshot(source,art);
}

// The lighting pass works in logical camera pixels. It stays the same
// when exporting at 1x and 4x, independent of DPR and the final crop.
export function probeSize(width:number,height:number){
  const k=Math.min(1,1536/Math.max(width,height));
  return {width:Math.max(1,Math.round(k*width)),height:Math.max(1,Math.round(k*height))};
}
export function studioSettings({rotation=0,gloss=.8,preset}:PublicationArt){
  const angle=Number.isFinite(rotation)?(rotation%360)*Math.PI/180:0;
  return [Math.cos(angle),Math.sin(angle),Number.isFinite(gloss)?Math.max(0,Math.min(1,gloss)):.8,
    preset==='mint'?1:0] as const;
}

// The studio's soft finish traces purely analytic still lifes. An explicit
// mirror also includes the triangle hierarchy and translucent surfaces.
export const rayLimit=24;
export const rayColumns=20;
type Analytic=DisplaySphere|DisplaySurface;
type Reflector=Analytic|DisplayMap|DisplayFace;
type Paint=ReturnType<typeof surfacePaint>;
const filled=(s:DisplaySurfaceStyle)=>!s.wireframe&&s.opacity!==0;
export function reflectionScene(scene:DisplaySnapshot,mirror:boolean){
  const sampled=[...scene.faces,...(scene.maps??[]).filter(m=>m.kind==='surface')].filter(filled);
  const analytic=[...scene.spheres??[],...scene.surfaces??[]].filter(filled);
  if(analytic.length+sampled.length>rayLimit)return;
  if(!mirror&&(sampled.length||analytic.some(s=>(s.opacity??1)<1||(s.clip?.length??0)>1)))return;
  return {analytic,sampled};
}

function packModel(buffer:Float32Array,i:number,s:Reflector,limit:number,paint:readonly number[]|Paint){
  const at=i*4*rayColumns;
  if('center' in s){
    const [x,y,z]=s.center;
    buffer.set([1,1,1,x*x+y*y+z*z-s.radius*s.radius,0,0,-2*x,0,-2*y,-2*z],at);
  }else if('coefficients' in s)buffer.set(s.coefficients,at);
  // Local clip regions replace a mesh's legacy bounds. Analytic quadrics
  // always intersect the display box with the local region.
  const bounds=!('coefficients' in s)&&s.clip?Infinity:s.bounds??Infinity;
  const opacity=s.opacity??('vertices' in s&&!('kind' in s)?.28:1);
  buffer.set([Math.min(1e15,limit,bounds),opacity],at+10);
  buffer.set(quadricCut('coefficients' in s?s.cut:undefined),at+4*(rayColumns-1));
  const {flags,ranges,planes}=splitRegions(s.clip);
  buffer.set(flags,at+40);
  planes.forEach((p,j)=>buffer.set([...p.normal,p.offset],at+44+j*4));
  for(const [j,col] of [3,8,9].entries()){
    const r=ranges[j];
    buffer.set(r?[...r.center,r.shape==='sphere'?Math.max(1e-12,r.radius):-r.radius]:[0,0,0,-1e15],at+col*4);
  }
  if('middle' in paint){
    buffer.set(paint.middle,at+16);
    buffer.set(paint.low,at+20);
    buffer[at+23]=paint.roughness;
    buffer.set(paint.high,at+24);
    buffer.set(paint.coating,at+28);
  }else buffer.set(paint,at+16);
}

export function packReflectors(buffer:Float32Array,scene:DisplaySnapshot|NonNullable<ReturnType<typeof reflectionScene>>,
  limit:number,ink:(s:Reflector)=>readonly number[]|Paint){
  const objects='analytic' in scene?scene:reflectionScene(scene,false);
  if(!objects)return 0;
  const rows=[...objects.analytic,...objects.sampled];
  for(const [i,s] of rows.entries())packModel(buffer,i,s,limit,ink(s));
  return rows.length;
}
