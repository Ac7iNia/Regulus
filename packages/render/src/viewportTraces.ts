import {BufferGeometry,Color,Float32BufferAttribute,Group,InstancedMesh,Matrix4,Mesh,StaticDrawUsage,Vector3,type BufferAttribute,
  type Material,type PlaneGeometry} from 'three/webgpu';
import type {DisplayFace,DisplayMap,DisplayPoint,DisplaySegment,DisplaySnapshot,PlaneStyle,WireStyle} from '@projective3d/contracts';
import type {ViewportState} from './viewport.ts';
import {graphiteInk} from './drawingInk.ts';
import {splitOrigins} from './local-origins.ts';
import {corners,pointRadius,screenLine,strokeRadius} from './screen-size.ts';
import {glyphMatrix,pointBuffer,pointGeometry,pointMode} from './pointGlyph.ts';
import {circlePath,disposeCurve,patternBuffers,patternIndex,strokeProjector} from './strokePatterns.ts';
import {curveStroke,styleStroke} from './strokes.ts';
import {setBounds,removeBounded} from './surface-style.ts';
import {createQuadric} from './quadric.ts';

interface Shared{
  pointMaterial:Material;
  lineMaterial:Material;
  patternedLine:Material;
  sphereGeometry:BufferGeometry;
  quadricGeometry:PlaneGeometry;
  objectMaterial(hex:string,opacity:number,shading:string|undefined,wire:WireStyle&PlaneStyle,selected:boolean,coords:'world'|'plane'|'sphere'):Material;
  updateFaceGeometry(mesh:Mesh,face:DisplayFace,limit:number):void;
  updateSurfaceGeometry(mesh:Mesh,m:DisplayMap,geometries:Set<BufferGeometry>):void;
}

// The first allocation uploads the whole buffer. After that several appends
// may precede one GPU submission, so retain the union of their dirty spans.
function upload(attribute:BufferAttribute,from:number,to:number){
  if(from>=to)return;
  if(attribute.version){
    let start=from*attribute.itemSize,end=to*attribute.itemSize;
    for(const r of attribute.updateRanges){
      start=Math.min(start,r.start);
      end=Math.max(end,r.start+r.count);
    }
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(start,end-start);
  }
  attribute.needsUpdate=true;
}

// DynamicDrawUsage would trigger an upload on every WebGPU draw, even
// without a version change. Only history owns these particular buffers.
function staticPatterns(geometry:BufferGeometry){
  for(const key of ['dashFrame','dashParams','gapRange'])
    (geometry.getAttribute(key) as BufferAttribute).setUsage(StaticDrawUsage);
}

// Keep all history out of the live mesh indexes, hit tests, occluders and
// publication snapshots. Only the camera and the viewport's style cache are shared.
export function viewportTraces(view:ViewportState,clipped:Group,shared:Shared){
  const strokes=new Group(),faces=new Group(),analytic=new Group();
  clipped.add(strokes,faces);
  view.scene.add(analytic);
  const curves=new Map<ReturnType<typeof curveStroke>,DisplayMap>(),newCurves=new Map<ReturnType<typeof curveStroke>,DisplayMap>();
  const retained=new Map<DisplaySnapshot,()=>void>();
  const matrix=new Matrix4(),position=new Vector3(),color=new Color();
  const points:DisplayPoint[]=[],edges:DisplaySegment[]=[];
  let projectedPoints=0,projectedEdges=0,patterned=0;
  const world=new Matrix4(),projection=new Matrix4();
  let lastCamera:ViewportState['camera']|undefined,lastWidth=0,lastHeight=0,lastNear=0,lastFar=0;
  let dots:InstancedMesh|undefined,lines:InstancedMesh|undefined,dash:ReturnType<typeof patternBuffers>|undefined;
  let pictures:readonly DisplaySnapshot[]=[],limit=Infinity,dark=false;
  const ink=(hex:string)=>dark?graphiteInk(hex):hex;

  function release(batch?:InstancedMesh){
    batch?.removeFromParent();batch?.dispose();batch?.geometry.dispose();
  }
  function resize(batch:InstancedMesh|undefined,count:number,point:boolean){
    if(batch&&count&&count<=batch.instanceMatrix.count&&count>=batch.instanceMatrix.count/4)return batch;
    release(batch);
    if(!point)dash=undefined;
    if(!count)return;
    const capacity=2**Math.ceil(Math.log2(count));
    const geometry=point?pointGeometry():new BufferGeometry();
    if(point){
      pointBuffer(geometry,capacity);
      (geometry.getAttribute('pointMode') as BufferAttribute).setUsage(StaticDrawUsage);
    }else{
      geometry.setAttribute('position',new Float32BufferAttribute(corners,3));
      geometry.setIndex([0,1,2,0,2,3]);
      dash=patternBuffers(geometry,capacity);
      staticPatterns(geometry);
    }
    const mesh=new InstancedMesh(geometry,point?shared.pointMaterial:shared.lineMaterial,capacity);
    mesh.frustumCulled=false;mesh.renderOrder=point?3:2;
    strokes.add(mesh);
    return mesh;
  }
  function retain(picture:DisplaySnapshot){
    const release:(()=>void)[]=[];
    function sheet(mesh:Mesh,s:{bounds?:number;clip?:DisplayFace['clip']}){
      setBounds(mesh,faces,s.bounds,s.clip);
      release.push(()=>{
        // Shared materials and sphere geometry outlive this draw. Release the
        // render object's bindings even when neither resource is being freed.
        removeBounded(mesh);mesh.dispose();
        if(mesh.geometry!==shared.sphereGeometry)mesh.geometry.dispose();
      });
    }
    for(const f of picture.faces){
      const mesh=new Mesh(new BufferGeometry(),shared.objectMaterial(f.color??'#7797c7',f.opacity??.28,f.shading,f,false,f.region==='patch'?'world':'plane'));
      shared.updateFaceGeometry(mesh,f,limit);
      sheet(mesh,f);
    }
    for(const s of picture.spheres??[]){
      const mesh=new Mesh(shared.sphereGeometry,shared.objectMaterial(s.color,s.opacity??1,s.shading,s,false,'sphere'));
      mesh.position.set(...s.center);mesh.scale.setScalar(s.radius);
      sheet(mesh,s);
    }
    for(const s of picture.surfaces??[]){
      const q=createQuadric({...s,bounds:Math.min(limit,s.bounds)},shared.quadricGeometry);
      analytic.add(q.mesh);
      release.push(()=>{q.mesh.removeFromParent();q.mesh.dispose();q.material.dispose();q.depth.dispose();});
    }
    for(const m of [...splitOrigins(picture).maps??[],...picture.circles?.map(circlePath)??[]]){
      if(m.kind==='surface'){
        const mesh=new Mesh(new BufferGeometry(),shared.objectMaterial(m.color,m.opacity??1,m.shading,m,false,'world'));
        shared.updateSurfaceGeometry(mesh,m,new Set());
        sheet(mesh,m);
      }else{
        const mesh=curveStroke(m,Math.min(m.bounds??Infinity,limit));
        styleStroke(mesh,{...m,color:ink(m.color),overlay:false},false);
        if(mesh.userData.patterned){staticPatterns(mesh.geometry);newCurves.set(mesh,m);}
        curves.set(mesh,m);strokes.add(mesh);
        release.push(()=>{curves.delete(mesh);newCurves.delete(mesh);mesh.removeFromParent();mesh.dispose();disposeCurve(mesh);mesh.geometry.dispose();});
      }
    }
    return ()=>{for(const free of release)free();};
  }
  function set(next:readonly DisplaySnapshot[]){
    const radius=view.options.region==='unlimited'?Infinity:view.options.regionSize??10;
    const reclip=radius!==limit,recolor=dark!==(view.scene.background===view.graphite);
    // History snapshots are immutable. Dropping a track or cancelling a
    // gesture invalidates only the suffix after the first different picture.
    let prefix=0;
    while(prefix<pictures.length&&pictures[prefix]===next[prefix])prefix++;
    if(prefix===pictures.length&&prefix===next.length&&!reclip&&!recolor)return;
    if(retained.size&&(prefix<pictures.length||reclip)){
      const live=reclip?undefined:new Set(next);
      for(const [picture,free] of retained)if(!live?.has(picture)){
        free();retained.delete(picture);
      }
    }
    limit=radius;
    dark=view.scene.background===view.graphite;
    for(let i=reclip?0:prefix;i<next.length;i++){
      const p=next[i];
      if((p.faces.length||p.spheres?.length||p.surfaces?.length||p.circles?.length||p.maps?.length)&&!retained.has(p))
        retained.set(p,retain(p));
    }
    if(recolor)for(const [mesh,m] of curves)mesh.material.color.set(ink(m.color));
    for(let i=prefix;i<pictures.length;i++){
      points.length-=pictures[i].points.length;
      edges.length-=pictures[i].segments.length;
      for(const e of pictures[i].segments)if(patternIndex(e.lineStyle))patterned--;
    }
    let pointStart=points.length,edgeStart=edges.length;
    for(let i=prefix;i<next.length;i++){
      for(const p of next[i].points)points.push(p);
      for(const e of next[i].segments){
        edges.push(e);
        if(patternIndex(e.lineStyle))patterned++;
      }
    }
    pictures=next;
    const oldDots=dots,oldLines=lines;
    dots=resize(dots,points.length,true);
    lines=resize(lines,edges.length,false);
    if(dots!==oldDots)pointStart=0;
    if(lines!==oldLines)edgeStart=0;
    projectedPoints=Math.min(projectedPoints,pointStart);
    projectedEdges=Math.min(projectedEdges,edgeStart);
    if(lines)lines.material=patterned?shared.patternedLine:shared.lineMaterial;
    if(dots&&pointStart<points.length){
      const modes=dots.geometry.getAttribute('pointMode') as BufferAttribute;
      for(let i=pointStart;i<points.length;i++)modes.setX(i,pointMode(points[i].pointShape));
      upload(modes,pointStart,points.length);
    }
    for(const [batch,entries,offset] of [[dots,points,pointStart],[lines,edges,edgeStart]] as const)if(batch){
      batch.count=entries.length;
      const start=recolor?0:offset;
      for(let i=start;i<entries.length;i++)batch.setColorAt(i,color.set(ink(entries[i].color??'#4b638e')));
      upload(batch.instanceColor!,start,entries.length);
    }
  }
  function update(paper:boolean){
    strokes.visible=!paper;
    faces.visible=analytic.visible=!paper&&view.options.faces;
    if(paper||!pictures.length)return;
    if(limit!==(view.options.region==='unlimited'?Infinity:view.options.regionSize??10)||dark!==(view.scene.background===view.graphite))set(pictures);
    const {camera,width,height}=view;
    const moved=lastCamera!==camera||lastWidth!==width||lastHeight!==height||lastNear!==camera.near||lastFar!==camera.far||
      !world.equals(camera.matrixWorld)||!projection.equals(camera.projectionMatrix);
    if(moved){
      lastCamera=camera;lastWidth=width;lastHeight=height;lastNear=camera.near;lastFar=camera.far;
      world.copy(camera.matrixWorld);projection.copy(camera.projectionMatrix);
      projectedPoints=projectedEdges=0;
    }
    if(dots&&projectedPoints<points.length){
      for(let i=projectedPoints;i<points.length;i++){
        const p=points[i];
        dots.setMatrixAt(i,glyphMatrix(matrix,camera,height,position.set(...p.position),pointRadius*(p.size??1),p.pointShape));
      }
      upload(dots.instanceMatrix,projectedPoints,points.length);
      projectedPoints=points.length;
    }
    let projector:ReturnType<typeof strokeProjector>|undefined;
    if(lines&&dash&&projectedEdges<edges.length){
      for(let i=projectedEdges;i<edges.length;i++){
        const e=edges[i];
        lines.setMatrixAt(i,screenLine(matrix,camera,height,e));
        if(patternIndex(e.lineStyle))
          (projector??=strokeProjector(camera,width,height)).edge(dash,i,matrix,e.lineStyle,strokeRadius*(e.size??1));
        // Reused slots can switch back to solid before the next patterned draw.
        else dash.params.setX(i,0);
      }
      if(patterned)upload(dash.frames,projectedEdges,edges.length);
      upload(dash.params,projectedEdges,edges.length);
      upload(lines.instanceMatrix,projectedEdges,edges.length);
      projectedEdges=edges.length;
    }
    for(const [mesh,m] of moved?curves:newCurves)if(mesh.visible&&mesh.userData.patterned)
      (projector??=strokeProjector(camera,width,height)).curve(mesh,m.lineStyle);
    newCurves.clear();
  }
  return {set,update,dispose(){
    set([]);
    strokes.removeFromParent();faces.removeFromParent();analytic.removeFromParent();
  }};
}
