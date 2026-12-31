import {Group} from 'three/webgpu';
import type {DisplayMap,DisplaySurface,DisplayRegion,DisplayVector3 as Vec} from '@projective3d/contracts';
import type {ViewportState} from './viewport.ts';
import {curveStroke,styleStroke} from './strokes.ts';
import {disposeCurve} from './strokePatterns.ts';
import {hessianContours,rulingNet,type Span} from './surfaceTexture.ts';

type Sheet=DisplayMap|DisplaySurface;
function clippedRegions(s:Sheet){
  if(!s.cut)return s.clip;
  const {axis,offset,side}=s.cut;
  const normal:Vec=[axis===0?side:0,axis===1?side:0,axis===2?side:0];
  const region:DisplayRegion={shape:'plane',normal,offset:side*offset};
  return [...s.clip??[],region];
}
function textureCurve(s:Sheet,radius:number){
  const ruled='coefficients' in s;
  const spans:Span[]=ruled?rulingNet(s.coefficients,Math.min(s.bounds??Infinity,radius)):hessianContours(s);
  if(!spans.length)return;
  const vertices=new Float64Array(spans.length*6);
  for(let i=0;i<spans.length;i++){
    vertices.set(spans[i][0],6*i);
    vertices.set(spans[i][1],6*i+3);
  }
  const indices=Uint32Array.from({length:spans.length*2},(_,i)=>i);
  const curve:DisplayMap={id:s.id,kind:'curve',overlay:true,carriers:[s.id],vertices,indices,normals:[],
    clip:clippedRegions(s),size:ruled?.42:.72,color:ruled?'#237992':'#b54820'};
  const mesh=curveStroke(curve,Math.min(s.bounds??Infinity,radius));
  styleStroke(mesh,curve,false);
  return mesh;
}

// Keep inspection strokes outside the object maps used for picking,
// occlusion queries and export. Only the clipping group is shared.
export function viewportTexture(view:ViewportState,parent:Group){
  const group=new Group();
  parent.add(group);
  const meshes=new Map<Sheet,ReturnType<typeof textureCurve>>();
  let last:ViewportState['currentSnapshot']|undefined,radius=0,dark=false;
  function release(s:Sheet){
    const mesh=meshes.get(s);
    if(mesh){mesh.removeFromParent();mesh.dispose();disposeCurve(mesh);mesh.geometry.dispose();}
    meshes.delete(s);
  }
  function clear(){
    for(const s of meshes.keys())release(s);
    last=undefined;
  }
  function update(paper=false){
    const {currentSnapshot:s,options:o}=view;
    group.visible=!paper&&!!o.surfaceTexture&&o.faces;
    if(paper)return;
    if(!group.visible){if(last)clear();return;}
    // Expand the display chart in powers of two to follow distant
    // cameras without reallocating buffers on every pan or zoom tick.
    const target=view.controls?.target;
    const reach=target?target.length()+view.camera.position.distanceTo(target)*2/view.camera.zoom:0;
    const limit=o.region==='unlimited'?2**Math.ceil(Math.log2(Math.max(reach,32))):o.regionSize??10;
    const graphite=view.scene.background===view.graphite;
    if(last===s&&radius===limit&&dark===graphite)return;
    const live=new Set<Sheet>([...s.surfaces??[],...(s.maps??[]).filter(m=>m.kind==='surface'&&m.polynomial?.length)]);
    for(const item of meshes.keys())if(radius!==limit||!live.has(item))release(item);
    for(const item of live){
      if(item.opacity===0)continue;
      if(!meshes.has(item)){
        const mesh=textureCurve(item,limit);
        meshes.set(item,mesh);
        if(mesh)group.add(mesh);
      }
      const mesh=meshes.get(item);
      if(mesh)mesh.material.color.set('coefficients' in item?graphite?'#81d7ed':'#237992':graphite?'#ffab77':'#b54820');
    }
    last=s;radius=limit;dark=graphite;
  }
  return {update,dispose(){clear();group.removeFromParent();}};
}
