import {focusOrigin,splitOrigins,updateEyePositions} from './local-origins.ts';
import {viewportTraces} from './viewportTraces.ts';
import {viewportTexture} from './viewportTexture.ts';
import {relativeView} from './relative-view.ts';
import {shadeCorners} from './surface-corners.ts';
import {applyAccent,meshSign} from './surface-accent.ts';
import {lambert} from './surface-light.ts';
import {radialFade} from './radial-fade.ts';
import {normalViewGeometry,positionViewDirection} from 'three/tsl';
import {canvasInk} from './drawingInk.ts';
import {pieceOwners,preselectionColor,selectedPointRadius} from './preselection.ts';
import {gridStep,gridPosition} from './constructionGuide.ts';
import {pointGuide} from './pointGuide.ts';
import {constraintBadge,renderMovementBadge} from './movementBadge.ts';
import {glyphMaterial,glyphMatrix,pointBuffer,pointGeometry,pointMode} from './pointGlyph.ts';
import {referencePlane,referenceSphere} from './referencePlane.ts';
import {gridAxes} from './referenceGrid.ts';
import {planeStrokeGroups,SurfaceLayers} from './occlusion.ts';
import {StrokeDepth} from './strokeDepth.ts';
import {StrokeGapMask} from './strokeGapMask.ts';
import {DepthPeeling} from './depthPeeling.ts';
import {PointVisibility} from './pointVisibility.ts';
import {setPlaneStyle,planeExtent,planePatch} from './planePatch.ts';
import {previewSnapshot} from './surfaceMaterials.ts';
import {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import {curveStroke,rebaseStroke,styleStroke} from './strokes.ts';
import {spaceGridLayer} from './spaceGrid.ts';
import {circlePath,disposeCurve,patternBuffers,patternIndex,patternMaterial,strokeProjector,uploadPatterns} from './strokePatterns.ts';
import {applySurfaceStyle,applyLocalMask,setBounds,removeBounded} from './surface-style.ts';
import {fitDepth} from './cameraScale.ts';
import {insideClips,surfaceRimEnabled,type WireStyle,type PlaneStyle} from '@projective3d/contracts';
import {Box3,Sphere,Uint32BufferAttribute,AmbientLight,CircleGeometry,Matrix4,BufferGeometry,Color,CylinderGeometry,DoubleSide,Float32BufferAttribute,Group,InstancedBufferAttribute,Mesh,MeshBasicNodeMaterial,MeshLambertNodeMaterial,PerspectiveCamera,OrthographicCamera,ClippingGroup,Scene,SphereGeometry,Vector3,PlaneGeometry,Line,LineDashedNodeMaterial,InstancedMesh,DynamicDrawUsage} from 'three/webgpu';
import {corners,pointRadius,screenLine,screenPoint,screenArrow,unitsPerPixel} from './screen-size.ts';
import {attribute,color,mix,normalWorld} from 'three/tsl';
import {baryBasis} from '@projective3d/interaction';
import {createQuadric} from './quadric.ts';
import type {DisplayFace,DisplayMap,DisplayPoint,DisplaySnapshot,DisplaySegment,DisplaySurface,DisplaySurfaceStyle,DisplayVector3,DragMode} from '@projective3d/contracts';
import {passThroughSurfaces} from './pickLayers.ts';
import type {ViewportState,Viewport} from './viewport.ts';
import type {viewportLabels} from './viewportLabels.ts';

// Capacity is counted in whole vertices and triangles. Keep the attributes
// versioned: DynamicDrawUsage would upload even unchanged WebGPU frames.
const capacity=(n:number)=>2**Math.ceil(Math.log2(Math.max(n,1)));
// A worker transfer creates fresh buffers even when a moving level only
// changes the vertex positions. Compare every live word, including signed
// zeros, before deciding that an existing GPU attribute remains current.
function sameWords(a:Float32Array|Uint32Array,b:Float32Array|Uint32Array){
  if(a.length<b.length)return false;
  const left=new Uint32Array(a.buffer,a.byteOffset,b.length);
  const right=new Uint32Array(b.buffer,b.byteOffset,b.length);
  for(let j=0;j<right.length;j++)if(left[j]!==right[j])return false;
  return true;
}
export function updateSurfaceGeometry(mesh:Mesh,m:Pick<DisplayMap,'vertices'|'indices'|'normals'>,
    geometries:Set<BufferGeometry>,focus?:Vector3,camera?:PerspectiveCamera|OrthographicCamera){
  const prev=mesh.userData;
  const anchor=focusOrigin(m,focus);
  const unchanged=prev.vertices===m.vertices&&prev.indices===m.indices&&prev.normals===m.normals;
  const precise=!!(anchor&&camera);
  if(unchanged&&precise===!!prev.precise&&(anchor?mesh.position.equals(anchor):!prev.usesFocus)){
    if(precise)updateEyePositions(mesh,prev.eyeSource,camera);
    return;
  }
  prev.precise=precise;
  prev.eyeSource=prev.eyeKey=undefined;
  prev.usesFocus=!!anchor;
  const {vertices,indices,normals}=shadeCorners(m);
  let geo=mesh.geometry;
  const vertexCount=vertices.length/3,indexCount=indices.length||vertexCount;
  const size=geo.getAttribute('position')?.count??0,slots=geo.index?.count??0;
  const retained=24*size+4*slots;
  const shrink=retained>4*1024*1024&&retained>8*(24*vertexCount+4*indexCount);
  if(vertexCount>size||indexCount>slots||shrink||precise!==geo.hasAttribute('eyePosition')){
    if(size){
      geometries.delete(geo);
      geo.dispose();
      mesh.geometry=geo=new BufferGeometry();
      geometries.add(geo);
    }
    const length=3*Math.max(shrink?0:size,capacity(vertexCount));
    geo.setAttribute('position',new Float32BufferAttribute(length,3));
    geo.setAttribute('normal',new Float32BufferAttribute(length,3));
    if(precise)geo.setAttribute('worldLow',new Float32BufferAttribute(length,3));
    geo.setIndex(new Uint32BufferAttribute(Math.max(shrink?0:slots,3*capacity(indexCount/3)),1));
  }
  const position=geo.getAttribute('position') as Float32BufferAttribute;
  const normal=geo.getAttribute('normal') as Float32BufferAttribute;
  const index=geo.index!;
  // Model-view multiplication subtracts this origin on the CPU in
  // double precision before sending the matrix to the GPU.
  mesh.position.set(0,0,0);
  if(m.vertices instanceof Float64Array&&vertexCount){
    const origin=anchor?mesh.position.copy(anchor):mesh.position.fromArray(vertices);
    let error=0;
    for(let i=0;i<vertices.length;i+=3){
      position.array[i]=vertices[i]-origin.x;
      position.array[i+1]=vertices[i+1]-origin.y;
      position.array[i+2]=vertices[i+2]-origin.z;
      error=Math.max(error,Math.abs(vertices[i]-origin.x-position.array[i]),
        Math.abs(vertices[i+1]-origin.y-position.array[i+1]),Math.abs(vertices[i+2]-origin.z-position.array[i+2]));
    }
    prev.packingError=error;
  }else{position.array.set(vertices);prev.packingError=0;}
  if(precise){
    const low=geo.getAttribute('worldLow') as Float32BufferAttribute;
    for(let i=0;i<vertices.length;i++)low.array[i]=vertices[i]-mesh.position.getComponent(i%3)-position.array[i];
    low.clearUpdateRanges();low.addUpdateRange(0,vertices.length);low.needsUpdate=true;
    updateEyePositions(mesh,vertices,camera);
  }
  const sameIndex=index.version>0&&indices.length>0&&indexCount===geo.drawRange.count&&
    indices instanceof Uint32Array&&index.array instanceof Uint32Array&&sameWords(index.array,indices);
  if(!sameIndex){
    if(indices.length)index.array.set(indices);
    else for(let i=0;i<vertexCount;i++)index.array[i]=i;
  }
  // Three's normal generator reads the entire index allocation. Make
  // inactive triangles degenerate even after a shrink with supplied normals.
  index.array.fill(0,indexCount,geo.drawRange.count);
  geo.setDrawRange(0,indexCount);
  // A generated normal can zero the unused CPU tail without uploading it.
  // Compare only when both versions cover exactly the same live range.
  const sameNormal=normal.version>0&&prev.normalCount===vertexCount&&normals.length===vertices.length&&
    normals instanceof Float32Array&&normal.array instanceof Float32Array&&sameWords(normal.array,normals);
  if(!sameNormal){
    if(normals.length===vertices.length)normal.array.set(normals);
    else geo.computeVertexNormals();
  }
  for(const attr of [position,normal,index]){
    if(attr===index&&sameIndex||attr===normal&&sameNormal)continue;
    attr.clearUpdateRanges();
    attr.addUpdateRange(0,attr===index?indexCount:vertices.length);
    attr.needsUpdate=true;
  }
  // Exclude unused and stale vertices from the view and ray bounds.
  const box=geo.boundingBox??=new Box3(),p=position.array;
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
  for(let i=0;i<vertices.length;i+=3){
    const x=p[i],y=p[i+1],z=p[i+2];
    x0=Math.min(x0,x);y0=Math.min(y0,y);z0=Math.min(z0,z);
    x1=Math.max(x1,x);y1=Math.max(y1,y);z1=Math.max(z1,z);
  }
  box.min.set(x0,y0,z0);box.max.set(x1,y1,z1);
  box.getBoundingSphere(geo.boundingSphere??=new Sphere());
  prev.normalCount=vertexCount;
  prev.vertices=m.vertices;prev.indices=m.indices;prev.normals=m.normals;
}

function updateFaceGeometry(mesh:Mesh,face:DisplayFace,limit:number){
  setPlaneStyle(mesh,face,limit);
  const signature = JSON.stringify([face.vertices,face.region,planeExtent(face)]);
  if (mesh.userData.signature === signature) return;
  mesh.userData.signature = signature;
  let vertices=face.vertices.flatMap(point=>[...point]);
  if(face.region&&face.region!=='patch'){
    const {u,v,polygon}=planePatch(face);
    const coords:number[]=[];
    for(let i=1;i+1<polygon.length;i++)for(const vertex of [polygon[0],polygon[i],polygon[i+1]])coords.push(vertex.dot(u),vertex.dot(v));
    mesh.geometry.setAttribute('uv',new Float32BufferAttribute(coords,2));
    vertices=[];for(let i=1;i+1<polygon.length;i++)vertices.push(...polygon[0].toArray(),...polygon[i].toArray(),...polygon[i+1].toArray());
  }
  if(mesh.geometry.getAttribute('position')?.count!==vertices.length/3)mesh.geometry.deleteAttribute('normal');
  mesh.geometry.setAttribute('position',new Float32BufferAttribute(vertices,3));
  mesh.geometry.computeVertexNormals();
  mesh.geometry.computeBoundingSphere();
}

export function viewportBatches(view:ViewportState,annotations:ReturnType<typeof viewportLabels>,
  revealSelection:()=>void,peeling:DepthPeeling,releaseStudio:()=>void){
  const {scene,inside,invalidate,isSelected,inSelection,snapshot,graphite,paper,hasSky}=view;
  const {label,movementBadge,pointLabels,updateOutlines,syncLabels}=annotations;
  const projected=new Vector3();
  let graticule:ReturnType<typeof referenceSphere>|undefined;
  const axes = new Group();
  const plane = new Group();
  const faces = new Group();
  const objects = new ClippingGroup();
  const strokes=new Group();
  objects.add(faces);
  // Analytic proxies clip their actual ray hit, not the back of the box.
  // Clipping a proxy face lying on the region boundary causes precision holes.
  const analyticFaces=new Group();
  scene.add(axes, plane, objects,analyticFaces,strokes);
  scene.add(new AmbientLight(0xffffff, lambert.ambient));
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<MeshBasicNodeMaterial | MeshLambertNodeMaterial>();
  function keepGeometry<T extends BufferGeometry>(geometry: T): T {
    geometries.add(geometry);
    return geometry;
  }
  function material(hex: string, diffuse = false) {
    const result = diffuse ? new MeshLambertNodeMaterial() : new MeshBasicNodeMaterial();
    // Lambert has no specular term. TSL controls the subtle face tint.
    result.colorNode = diffuse
      ? mix(color(hex), color(lambert.tint), normalWorld.z.abs().mul(lambert.amount))
      : color(hex);
    materials.add(result);
    return result;
  }
  const edgeGeometry = keepGeometry(new CylinderGeometry(1, 1, 1, 10));
  const sphere = keepGeometry(new SphereGeometry(0.065, 20, 12));
  function segment(a: DisplayVector3, b: DisplayVector3, radius: number,
    appearance: MeshBasicNodeMaterial | MeshLambertNodeMaterial, group: Group | Scene) {
    const from = new Vector3(...a);
    const to = new Vector3(...b);
    const direction = to.clone().sub(from);
    const mesh = new Mesh(edgeGeometry, appearance);
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.scale.set(radius, direction.length(), radius);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize());
    group.add(mesh);
    return mesh;
  }

  const faceMeshes = new Map<string, Mesh>();
  const surfaceMeshes=new Map<string,Mesh>();
  const sphereGeometry=keepGeometry(new SphereGeometry(1,48,32).rotateX(Math.PI/2));
  const colorMaterials=new Map<string,MeshBasicNodeMaterial|MeshLambertNodeMaterial>();
  const fade=radialFade();
  const infiniteOverlays=new Set<string>();
  function objectMaterial(hex:string,opacity=1,shading='diffuse',wire:WireStyle&PlaneStyle={},selected=false,coords:'world'|'plane'|'sphere'='world',precise=false){
    const tint=new Color(hex);
    if(selected)tint.lerp(new Color('#fff'),.55);
    const map='kind' in wire&&wire.kind==='surface'?wire as DisplayMap:undefined;
    const active=!wire.wireframe&&opacity>0&&(coords==='sphere'||map&&!map.plane);
    const orientation=active&&!view.publishing&&view.options.twoSidedColor?(map?meshSign(map):1):0;
    const rim=!!(active&&(view.publishing?view.printRim:surfaceRimEnabled(view.options)));
    const radial=!view.publishing&&!!view.options.fadeCenter&&'region' in wire&&wire.region==='full';
    const key=[tint.getHexString(),opacity,shading,wire.wireframe,wire.wireStyle,wire.wireDensity,wire.planeGrid,wire.planeFade,wire.planeBorder,coords,orientation,rim,radial,precise].join(':');
    if(!colorMaterials.has(key)){
      const ink='#'+tint.getHexString(),m=material(ink,shading==='diffuse');
      m.side=DoubleSide;m.transparent=opacity<1;m.opacity=opacity;m.depthWrite=opacity>=1&&!wire.wireframe;
      m.contextNode=relativeView;
      applySurfaceStyle(m,ink,shading,wire,coords,precise);
      if(orientation||rim)applyAccent(m,normalViewGeometry.dot(positionViewDirection),orientation,rim);
      if(radial)fade.install(m);
      applyLocalMask(m,precise);
      colorMaterials.set(key,m);
    }
    return colorMaterials.get(key)!;
  }
  const quadricGeometry=keepGeometry(new PlaneGeometry(2,2));
  const quadrics=new Map<string,ReturnType<typeof createQuadric>>();
  // Share the analytic ray shader and screen rectangle, but keep the hint
  // out of construction, picking, depth blockers and publication batches.
  let guideQuadric:ReturnType<typeof createQuadric>|undefined;
  const guideLimit=()=>view.options.region==='unlimited'?Infinity:view.options.regionSize??10;
  let guideBounds:number;
  function setGuideQuadric(coefficients?:readonly number[]){
    if(!coefficients){
      if(!guideQuadric)return;
      guideQuadric.mesh.removeFromParent();
      guideQuadric.mesh.dispose();guideQuadric.material.dispose();guideQuadric.depth.dispose();
      guideQuadric=undefined;
      return;
    }
    guideBounds=guideLimit();
    // The translucent quadric uses construction ink independently of point styling.
    const surface={id:'',coefficients,color:'#267c70',opacity:.24,pickOpacity:0,bounds:guideBounds};
    if(guideQuadric)guideQuadric.update(surface,false);
    else{
      guideQuadric=createQuadric(surface,quadricGeometry);
      scene.add(guideQuadric.mesh);
    }
  }
  const circleCache=new Map<string,{key:string;path:ReturnType<typeof circlePath>}>();

  const mapMeshes=new Map<string,Mesh>();
  function releaseMap(mesh:Mesh){
    removeBounded(mesh);
    // Drop per-object bindings too when a chart switches wire/fill. The
    // diffuse material may still be shared with other live surfaces.
    mesh.dispose();
    geometries.delete(mesh.geometry);
    mesh.geometry.dispose();
    if(mesh instanceof LineSegments2)disposeCurve(mesh);
  }
  // Optional depth prepass. Reuse the indexed surface buffer and clip
  // volume, without introducing another selectable or owned geometry.
  const occluders=new Map<string,Mesh>();
  let layers=new SurfaceLayers();
  let strokeDepth:StrokeDepth|undefined;
  let centerStrokes=false;
  let liveMaterials=false;
  function depthMaterial(precise=false){
    const m=material('#ffffff');
    m.contextNode=relativeView;
    applyLocalMask(m,precise);
    m.side=DoubleSide;m.colorWrite=false;m.depthWrite=true;
    return m;
  }
  const depthOnly=depthMaterial(),preciseDepth=depthMaterial(true);
  const disk=keepGeometry(pointGeometry());
  const arrowHead=keepGeometry(new BufferGeometry());
  arrowHead.setAttribute('position',new Float32BufferAttribute([0,0,0,-1,.42,0,-1,-.42,0],3));
  let arrows:readonly DisplaySegment[]=[],arrowBatch:InstancedMesh|undefined;
  const ribbon=keepGeometry(new BufferGeometry());
  ribbon.setAttribute('position',new Float32BufferAttribute(corners,3));
  ribbon.setIndex([0,1,2,0,2,3]);
  const pointMaterial=new MeshBasicNodeMaterial({color:0xffffff,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-4});
  const markerMaterial=new MeshBasicNodeMaterial({color:0xffffff,transparent:true,depthTest:false,depthWrite:false});
  glyphMaterial(pointMaterial);glyphMaterial(markerMaterial);
  markerMaterial.opacityNode=attribute('transmissionAtPoint','float');
  materials.add(markerMaterial);
  let pointVisibility=new PointVisibility(snapshot);
  const markers:{point:DisplayPoint;tint:Color;position:Vector3;depth:number}[]=[];
  const blockedPoints=new Set<string>();
  const lineMaterial=new MeshBasicNodeMaterial({color:0xffffff,side:DoubleSide,polygonOffset:true,polygonOffsetUnits:-1});
  const patternedLine=new MeshBasicNodeMaterial({color:0xffffff,side:DoubleSide,polygonOffset:true,polygonOffsetUnits:-1});
  const hiddenLine=new MeshBasicNodeMaterial({color:0xffffff,side:DoubleSide,polygonOffset:true,polygonOffsetUnits:-1});
  patternMaterial(patternedLine);patternMaterial(hiddenLine,true);
  const fadingLine=patternedLine.clone(),fadingHidden=hiddenLine.clone();
  fade.install(fadingLine,true);fade.install(fadingHidden,true);
  materials.add(fadingLine);materials.add(fadingHidden);
  materials.add(patternedLine);materials.add(hiddenLine);
  let patternedEdges=false;
  let gaps:StrokeGapMask|undefined;
  let lineGroups:ReturnType<typeof planeStrokeGroups>=[];
  const lineBatches:{mesh:InstancedMesh;buffers:ReturnType<typeof patternBuffers>}[]=[];
  function releaseLineBatch(){
    const {mesh}=lineBatches.pop()!;
    mesh.removeFromParent();mesh.dispose();mesh.geometry.dispose();
  }
  materials.add(pointMaterial);materials.add(lineMaterial);
  const traceGroup=new Group();
  objects.add(traceGroup);
  const traces=viewportTraces(view,traceGroup,{pointMaterial,lineMaterial,patternedLine,sphereGeometry,
    quadricGeometry,objectMaterial,updateFaceGeometry,updateSurfaceGeometry});
  const texture=viewportTexture(view,traceGroup);
  let pointBatch:InstancedMesh|undefined;
  // One extra instance for the live line-space cursor. Never add this to the
  // document snapshot, picking list, published drawing or math worker input.
  let linePreview:DisplaySegment|undefined,previewSource:string|undefined;
  const previewTint=new Color();
  function syncBatch(kind:'point'|'line'|'arrow',slot=0){
    const entries=kind==='point'?view.currentSnapshot.points:kind==='arrow'?arrows:view.currentSnapshot.segments;
    const indices=kind==='line'?lineGroups[slot].indices:undefined;
    let batch=kind==='point'?pointBatch:kind==='arrow'?arrowBatch:lineBatches[slot]?.mesh;
    const count=indices?.length??entries.length;
    const required=count+Number(kind==='line'&&slot===0);
    if(!batch||batch.instanceMatrix.count<required){
      if(batch){batch.removeFromParent();batch.dispose();}
      const capacity=2**Math.ceil(Math.log2(Math.max(1,required)));
      if(kind==='point'){
        if(batch)disk.dispose();
        pointBuffer(disk,capacity);
        disk.setAttribute('transmissionAtPoint',new InstancedBufferAttribute(new Float32Array(capacity),1).setUsage(DynamicDrawUsage));
      }
      if(kind==='line')batch?.geometry.dispose();
      batch=new InstancedMesh(kind==='point'?disk:kind==='arrow'?arrowHead:ribbon.clone(),kind==='point'?pointMaterial:lineMaterial,capacity);
      // WebGPU compiles the material for the initial attribute layout, even on an empty drawing.
      batch.setColorAt(0,new Color(0xffffff));
      batch.instanceColor!.setUsage(DynamicDrawUsage);
      batch.instanceMatrix.setUsage(DynamicDrawUsage);
      batch.frustumCulled=false;batch.renderOrder=kind==='point'?3:2;
      (kind==='point'?scene:objects).add(batch);
      if(kind==='point')pointBatch=batch;else if(kind==='arrow')arrowBatch=batch;
      else{
        batch.geometry.setAttribute('infiniteLine',new InstancedBufferAttribute(new Float32Array(capacity),1));
        lineBatches[slot]={mesh:batch,buffers:patternBuffers(batch.geometry,capacity)};
      }
    }
    batch.count=count;
    if(kind==='line')batch.material=patternedEdges||gaps?patternedLine:lineMaterial;
    if(kind==='point')markers.length=0;
    for(let i=0;i<count;i++){
      const record=entries[indices?.[i]??i],tint=new Color(tintFor(record.id,record.color??'#4b638e',true));
      if(indices)batch.geometry.getAttribute('infiniteLine').setX(i,Number('extent' in record&&record.extent==='line'));
      if(isSelected(record.id))tint.lerp(new Color('#fff'),.55);
      if('position' in record)markers.push({point:record,tint,
        position:pointLabels.get(record.id)!.position,depth:0});
      else batch.setColorAt(i,tint);
    }
    batch.instanceColor!.needsUpdate=true;
    if(indices){
      const attr=batch.geometry.getAttribute('infiniteLine');
      if(slot===0)attr.setX(count,0);
      attr.needsUpdate=true;
    }
  }
  const instance=new Matrix4();
  function updateScreenGeometry(paper=false){
    if(view.controls){
      fitDepth(view.camera,view.controls.target);
      view.controls.panSpeed=view.camera instanceof PerspectiveCamera?1/view.camera.zoom:1;
    }
    view.camera.updateMatrixWorld();
    const fading=!paper&&view.options.fadeCenter;
    fade.update(fading||undefined,view.camera,view.controls?.target??scene.position,view.currentSnapshot.frameCenter,view.height);
    let layersChanged=false;
    for(const m of view.currentSnapshot.maps??[]){
      const mesh=mapMeshes.get(m.id);
      if(!mesh?.userData.usesFocus)continue;
      const focus=view.controls?.target??view.camera.position;
      if(mesh instanceof LineSegments2){
        if(rebaseStroke(mesh,m,focus,view.camera,geometries))layersChanged=true;
        continue;
      }
      updateSurfaceGeometry(mesh,m,geometries,focus,view.camera);
      occluders.get(m.id)?.position.copy(mesh.position);
    }
    if(layersChanged)setupLayers(view.currentSnapshot);
    traces.update(paper);
    if(guideQuadric){
      // Camera options can change without a new pointer sample.
      if(view.guide?.quadric&&guideBounds!==guideLimit())setGuideQuadric(view.guide.quadric);
      guideQuadric.mesh.visible=!paper&&view.options.faces;
    }
    texture.update(paper);
    if(!paper)plane.visible=view.sphereGrid?.visible??view.workPlane?.visible??view.options.plane;
    grid.mesh.visible=!view.sphereGrid;
    if(graticule){
      graticule.visible=!!view.sphereGrid?.ball;
      graticule.material.color.set(scene.background===graphite?'#ced8e3':'#42556c');
    }
    const base=paper?undefined:view.workPlane;
    const flat=plane.visible&&grid.mesh.visible;
    // The XY shader already draws both axes across the whole grid. Keep the
    // X/Y strokes for other reference surfaces and exact side views.
    const ortho=view.camera instanceof OrthographicCamera;
    const xyAxes=gridAxes(flat&&!base,axes.visible,ortho?view.camera.matrixWorld.elements[10]:Math.sign(view.camera.position.z));
    if(flat)grid.update(gridSpacing(),view.renderer?.getPixelRatio()??1,xyAxes,scene.background===graphite,ortho,base);
    if(axes.visible)for(const {mesh,edge} of axisStrokes){
      mesh.visible=!xyAxes||edge.id==='z';
      if(!mesh.visible)continue;
      screenLine(mesh.matrix,view.camera,view.height,edge);
      mesh.matrixWorldNeedsUpdate=true;
    }
    const points=pointBatch;
    if(points){
      const composite=faces.visible&&pointVisibility.active;
      const limit=view.options.region==='unlimited'?Infinity:view.options.regionSize??10;
      const transmission=disk.getAttribute('transmissionAtPoint');
      const modes=disk.getAttribute('pointMode');
      points.material=composite?markerMaterial:pointMaterial;
      points.renderOrder=composite?14:3;
      if(composite){
        for(const marker of markers)marker.depth=-projected.copy(marker.position).applyMatrix4(view.camera.matrixWorldInverse).z;
        markers.sort((a,b)=>b.depth-a.depth);
      }
      // The overlay is a single instanced draw. Keep its far-to-near order
      // local to this camera; the display snapshot and picking order are shared.
      blockedPoints.clear();
      points.count=0;
      for(const {point:p,tint,position,depth} of markers){
        if(!inSelection(p.id)&&Math.max(Math.abs(position.x),Math.abs(position.y),Math.abs(position.z))>limit+1e-6)continue;
        if(composite){
          const unit=unitsPerPixel(view.camera,view.height,depth);
          const opacity=pointVisibility.opacity(view.camera,position,limit,p.surfaceId,unit);
          if(!opacity){
            if(!pointVisibility.faintOccluders||!pointVisibility.opacity(view.camera,position,limit,p.surfaceId,unit,true))blockedPoints.add(p.id);
            continue;
          }
          transmission.setX(points.count,opacity);
        }
        points.setColorAt(points.count,tint);
        const radius=pointRadius*(p.size??1);
        modes.setX(points.count,pointMode(p.pointShape));
        points.setMatrixAt(points.count++,glyphMatrix(instance,view.camera,view.height,position,isSelected(p.id)?selectedPointRadius(radius):radius,p.pointShape));
      }
      if(composite)transmission.needsUpdate=true;
      modes.needsUpdate=true;
      points.instanceColor!.needsUpdate=true;
      points.instanceMatrix.needsUpdate=true;
    }
    if(lineBatches.length||mapMeshes.size){
      const moving=paper||previewSource&&!view.currentSnapshot.segments.some(s=>s.id===previewSource)?undefined:linePreview;
      const patterned=!!gaps||patternedEdges||!!patternIndex(moving?.lineStyle);
      let projector:ReturnType<typeof strokeProjector>|undefined;
      lineBatches.forEach(({mesh:edges,buffers},slot)=>{
        const {indices}=lineGroups[slot];
        const dash=fading||patterned||view.options.hiddenLines||centerStrokes?buffers:undefined;
        edges.material=fading?fadingLine:patterned?patternedLine:lineMaterial;
        edges.count=indices.length+Number(!!moving&&slot===0);
        const writeEdge=(e:DisplaySegment,i:number)=>{
          if(e.overlay||moving&&e.id===previewSource)instance.makeScale(0,0,0);
          else screenLine(instance,view.camera,view.height,e);
          edges.setMatrixAt(i,instance);
          if(dash){
            projector??=strokeProjector(view.camera,view.width,view.height,gaps);
            projector.edge(dash,i,instance,e.lineStyle,1.35*(e.size??1));
          }
        };
        indices.forEach((index,i)=>writeEdge(view.currentSnapshot.segments[index],i));
        if(moving&&slot===0){
          const i=indices.length;
          writeEdge(moving,i);
          edges.setColorAt(i,previewTint.set(tintFor(moving.id,moving.color??'#4b638e',true)));
          edges.instanceColor!.needsUpdate=true;
        }
        if(dash)uploadPatterns(dash);
        edges.instanceMatrix.needsUpdate=true;
      });
      for(const m of view.currentSnapshot.maps??[]){
        if(m.kind!=='curve'||(!gaps&&!view.options.hiddenLines&&!centerStrokes&&!patternIndex(m.lineStyle)))continue;
        const mesh=mapMeshes.get(m.id);
        if(mesh instanceof LineSegments2&&mesh.visible){
          projector??=strokeProjector(view.camera,view.width,view.height,gaps);
          projector.curve(mesh,m.lineStyle);
        }
      }
      gaps?.flush(view.camera instanceof PerspectiveCamera);
    }
    if(arrowBatch?.count){
      const heads=arrowBatch;
      arrows.forEach((e,i)=>heads.setMatrixAt(i,insideClips(e.endpoints[1],e.clip)?screenArrow(instance,view.camera,view.height,e):instance.makeScale(0,0,0)));
      heads.instanceMatrix.needsUpdate=true;
    }
    if(selectionGuide.visible){
      screenPoint(instance,view.camera,view.height,selectionGuide.position,pointGuide.scale);
      selectionGuide.scale.setScalar(new Vector3().setFromMatrixColumn(instance,0).length());
    }
    for(const [mesh,size] of [[preview,1],[projectionPoint,pointGuide.footScale]] as const){
      screenPoint(instance,view.camera,view.height,mesh.position,pointRadius*size);
      mesh.scale.setScalar(new Vector3().setFromMatrixColumn(instance,0).length()/.065);
    }
  }
  const tintFor=(id:string,color:string,stroke=false)=>{
    const ink=stroke?canvasInk(color,scene.background===graphite,view.options.protectContrast!==false,!!view.publishing):color;
    return view.stylePreview||view.hover===null?ink:preselectionColor(ink,id,view.owners.get(id),view.hover,isSelected(id));
  };
  const preview=new Mesh(sphere,material(pointGuide.preview));preview.visible=false;scene.add(preview);
  const selectionGuide = new Group();
  const horizontalGuide = new Group();
  const verticalGuide = new Group();
  const guideMaterial = material(pointGuide.ink);
  guideMaterial.depthTest = false;
  for(const {a,b,radius} of pointGuide.horizontal)segment(a,b,radius,guideMaterial,horizontalGuide);
  for(const {a,b,radius} of pointGuide.vertical)segment(a,b,radius,guideMaterial,verticalGuide);
  const baryPatch=new Mesh(keepGeometry(new CircleGeometry(.48,48)),material('#8078ec'));
  Object.assign(baryPatch.material,{transparent:true,opacity:.18,depthWrite:false,side:DoubleSide});
  selectionGuide.add(horizontalGuide, verticalGuide,baryPatch);
  scene.add(selectionGuide);
  const projectionGuide=new Group(),projectionPoint=new Mesh(sphere,material(pointGuide.foot));
  projectionPoint.scale.setScalar(pointGuide.footScale);projectionGuide.add(projectionPoint);
  const projectionGeometry=keepGeometry(new BufferGeometry());projectionGeometry.setAttribute('position',new Float32BufferAttribute([0,0,0,0,0,0],3));
  const projectionDistance=new Float32BufferAttribute([0,0],1);
  projectionGeometry.setAttribute('lineDistance',projectionDistance);
  const dashedMaterial=new LineDashedNodeMaterial({color:pointGuide.ink,dashSize:pointGuide.dash,gapSize:pointGuide.gap});
  const projectionLine=new Line(projectionGeometry,dashedMaterial);projectionGuide.add(projectionLine);scene.add(projectionGuide);
  dashedMaterial.depthTest=false;dashedMaterial.depthWrite=false;dashedMaterial.transparent=true;projectionLine.renderOrder=20;
  const projectionMaterial=projectionPoint.material as MeshBasicNodeMaterial;projectionMaterial.depthTest=false;projectionMaterial.depthWrite=false;projectionMaterial.transparent=true;projectionPoint.renderOrder=20;
  function updateProjection(position?:DisplayVector3,up=false,anchor?:DisplayVector3){
    const end=position&&pointGuide.projection(position,up,anchor);
    projectionGuide.visible=!!end;
    if(!position||!end)return;
    projectionPoint.visible=!anchor;
    projectionPoint.position.set(...end);
    const positions=projectionGeometry.getAttribute('position');
    positions.setXYZ(0,...position);positions.setXYZ(1,...end);positions.needsUpdate=true;
    // Reuse the two distances while dragging instead of replacing a GPU attribute.
    projectionDistance.setX(1,Math.hypot(position[0]-end[0],position[1]-end[1],position[2]-end[2]));
    projectionDistance.needsUpdate=true;projectionGeometry.computeBoundingSphere();
  }
  let guidePoint:DisplayPoint|undefined,badgeKey='';
  function updateDragGuide(point?:DisplayPoint){
    selectionGuide.visible = point?.draggable === true&&!point.attached;
    movementBadge.hidden = !selectionGuide.visible||!(point?.constraint||point?.bary);
    const position=point&&view.dragPreview?.id===point.id?view.dragPreview.position:point?.position;
    if (position) selectionGuide.position.set(...position);
    horizontalGuide.visible = !point?.constraint&&view.selectedMode === 'horizontal';
    verticalGuide.visible = !point?.constraint&&view.selectedMode === 'vertical';
    let badgeSpec=point?.constraint?constraintBadge(point.constraint):null;
    baryPatch.visible=!!point?.bary&&horizontalGuide.visible;
    selectionGuide.quaternion.identity();
    if(point?.bary){
      const {index,labels}=point.bary;
      const {basis,kind}=baryBasis(point,view.selectedMode);
      const direction=new Vector3(...basis[1]).sub(new Vector3(...basis[0]));
      if(kind==='plane')direction.cross(new Vector3(...basis[2]).sub(new Vector3(...basis[0])));
      if(direction.lengthSq())selectionGuide.quaternion.setFromUnitVectors(new Vector3(0,0,1),direction.normalize());
      badgeSpec={mode:'bary',text:kind==='plane'?'平行于 '+labels.filter((_,i)=>i!==index).join(''):'沿 '+labels[index]+point.label};
    }
    badgeKey=renderMovementBadge(movementBadge,badgeSpec,badgeKey);
    updateProjection(selectionGuide.visible&&!point?.constraint?position:undefined,
      view.selectedMode==='vertical',point?.bary?.vertices[point.bary.index]);
  }
  function updateSelection() {
    updateOutlines();
    guidePoint=view.stylePreview?undefined:view.currentSnapshot.points.find(point=>point.id===view.selectedId);
    updateDragGuide(guidePoint);
    for(const f of view.currentSnapshot.faces){
      const mesh=faceMeshes.get(f.id);
      if(!mesh)continue;
      const selected=!view.publishing&&isSelected(f.id);
      // Reuse the plane's own depth-tested pixel border. Selection may
      // change without rebuilding geometry, so initialize its bounds here.
      mesh.userData.planeSelection=selected&&(view.selectedId===f.id||view.constructionSelection.has(f.id));
      const outline=mesh.userData.planeSelection&&!f.planeBorder;
      const style=outline?{...f,planeBorder:true}:f;
      if(outline&&!f.planeFade)setPlaneStyle(mesh,style,view.options.region==='unlimited'?Infinity:view.options.regionSize??10);
      mesh.material=objectMaterial(tintFor(f.id,f.color??'#7797c7'),f.opacity??.28,f.shading,style,selected,f.region==='patch'?'world':'plane');
    }
    for(const s of view.currentSnapshot.spheres??[]){const mesh=surfaceMeshes.get(s.id);if(mesh)mesh.material=objectMaterial(tintFor(s.id,s.color),s.opacity??1,s.shading,s,isSelected(s.id),'sphere');}
    for(const s of view.currentSnapshot.surfaces??[])quadrics.get(s.id)?.update({...s,color:tintFor(s.id,s.color),bounds:view.options.region==='unlimited'?s.bounds:Math.min(s.bounds,view.options.regionSize??10)},isSelected(s.id),view.publishing?{surfaceRim:view.printRim}:view.options);

    for(const m of view.currentSnapshot.maps??[]){
      const mesh=mapMeshes.get(m.id),tint=tintFor(m.id,m.color,mesh instanceof LineSegments2);
      if(mesh instanceof LineSegments2){
        styleStroke(mesh,tint===m.color?m:{...m,color:tint},isSelected(m.ownerId??m.id));
        if(infiniteOverlays.has(m.id)){
          const radial=!view.publishing&&!!view.options.fadeCenter;
          fade.stroke(mesh.material,radial);
          if(mesh.userData.hiddenInk)fade.stroke(mesh.userData.hiddenInk,radial);
        }
      }
      else if(mesh)mesh.material=objectMaterial(tint,m.opacity??1,m.shading,m,isSelected(m.id),'world',mesh.userData.precise);
    }
    syncBatch('point');lineGroups.forEach((_,i)=>syncBatch('line',i));if(arrows.length||arrowBatch)syncBatch('arrow');
  }
  let sourceSnapshot=snapshot,materialSource=snapshot;
  function setSnapshot(next: DisplaySnapshot) {
    sourceSnapshot=next;
    if(!!gaps!==!!view.options.lineGaps){
      gaps?.dispose();
      gaps=view.options.lineGaps?new StrokeGapMask():undefined;
      patternMaterial(patternedLine);patternMaterial(hiddenLine,true);
      gaps?.apply(patternedLine);gaps?.apply(hiddenLine);
      patternedLine.needsUpdate=hiddenLine.needsUpdate=true;
      patternMaterial(fadingLine);patternMaterial(fadingHidden,true);
      gaps?.apply(fadingLine);gaps?.apply(fadingHidden);
      fadingLine.needsUpdate=fadingHidden.needsUpdate=true;
    }
    patternedEdges=next.segments.some(e=>!!patternIndex(e.lineStyle));
    // Circles share screen-space width, clipping, picking and depth with the other curves.
    const circles=next.circles??[];
    const retained=new Set(circles.map(c=>c.id));
    for(const id of circleCache.keys())if(!retained.has(id))circleCache.delete(id);
    if(circles.length){
      const maps=[...next.maps??[]];
      for(const c of circles){
        const key=JSON.stringify([c.center,c.normal,c.radius]);
        let entry=circleCache.get(c.id);
        if(!entry||entry.key!==key){
          entry={key,path:circlePath(c)};
          circleCache.set(c.id,entry);
        }
        const {vertices,indices,normals,kind}=entry.path;
        maps.push({...c,vertices,indices,normals,kind});
      }
      next={...next,maps};
    }
    if(view.dragPreview&&next.revision>=view.dragPreview.untilRevision)view.dragPreview=null;
    infiniteOverlays.clear();
    if(next.segments.some(e=>e.overlay)){
      const maps=[...next.maps??[]];
      for(const {id,endpoints:[a,b],size,bounds,clip,lineStyle,color,overlay,carriers,extent} of next.segments){
        if(!overlay||maps.some(m=>m.id===id+'#line'))continue;
        const u=b.map((x,i)=>x-a[i]),len=Math.hypot(...u);
        if(!len)continue;
        const v=u.map(x=>x/len),t=-v.reduce((s,x,i)=>s+x*a[i],0);
        const span=Math.max(250,Math.sqrt(3)*(Number.isFinite(bounds)?bounds!:0));
        const vertices=[t-span,t+span].flatMap(d=>v.map((x,i)=>a[i]+d*x));
        if(extent==='line')infiniteOverlays.add(id+'#line');
        maps.push({id:id+'#line',ownerId:id,kind:'curve',vertices,normals:[],indices:[0,1],color:color??'#345',size,lineStyle,overlay,carriers,bounds,clip});
      }
      next={...next,maps};
    }
    next=splitOrigins(next);
    materialSource=next;
    const appearance=previewSnapshot(next,view.options.environment?.preview);
    view.currentSnapshot=next=appearance.snapshot;
    liveMaterials=appearance.materials;
    if(!liveMaterials&&!hasSky())releaseStudio();
    view.passThrough=passThroughSurfaces(next);
    revealSelection();
    arrows=next.segments.filter(edge=>edge.arrow);
    view.owners=pieceOwners(next.points,next.segments,next.faces,next.maps??[]);
    syncLabels(next);
    const faceIds = new Set(next.faces.map(face => face.id));
    for (const [id, mesh] of faceMeshes) if (!faceIds.has(id)) { removeBounded(mesh); geometries.delete(mesh.geometry); mesh.geometry.dispose(); faceMeshes.delete(id); }
    for (const face of next.faces) {
      let mesh = faceMeshes.get(face.id);
      if (!mesh) {
        const geometry = keepGeometry(new BufferGeometry());
        mesh = new Mesh(geometry); faces.add(mesh); faceMeshes.set(face.id, mesh);
      }
      mesh.userData.objectId=face.id;
      mesh.userData.patch=face.region==='patch';
      setBounds(mesh,faces,face.bounds,face.clip);
      updateFaceGeometry(mesh,face,view.options.region==='unlimited'?Infinity:view.options.regionSize??10);
    }
    const surfaceIds=new Set((next.spheres??[]).map(s=>s.id));
    for(const[id,mesh]of surfaceMeshes)if(!surfaceIds.has(id)){removeBounded(mesh);if(mesh.geometry!==sphereGeometry){geometries.delete(mesh.geometry);mesh.geometry.dispose();}surfaceMeshes.delete(id);}
    for(const s of next.spheres??[]){let mesh=surfaceMeshes.get(s.id);if(!mesh){mesh=new Mesh(sphereGeometry);surfaceMeshes.set(s.id,mesh);faces.add(mesh);}setBounds(mesh,faces,s.bounds,s.clip);mesh.position.set(...s.center);mesh.scale.setScalar(s.radius);mesh.material=objectMaterial(s.color);mesh.userData.objectId=s.id;}
    const quadricIds=new Set(next.surfaces?.map(s=>s.id));
    for(const[id,q]of quadrics)if(!quadricIds.has(id)){analyticFaces.remove(q.mesh);q.mesh.dispose();q.material.dispose();q.depth.dispose();quadrics.delete(id);}
    for(const s of next.surfaces??[]){let q=quadrics.get(s.id);if(!q){q=createQuadric(s,quadricGeometry);analyticFaces.add(q.mesh);quadrics.set(s.id,q);}q.update({...s,bounds:view.options.region==='unlimited'?s.bounds:Math.min(s.bounds,view.options.regionSize??10)},isSelected(s.id),view.publishing?{surfaceRim:view.printRim}:view.options);}


    const mapIds=new Set(next.maps?.map(m=>m.id));
    const filled=(s:DisplaySurfaceStyle)=>!s.wireframe&&(s.opacity??1)>0;
    centerStrokes=!view.options.hiddenLines&&!!(next.segments.length||next.maps?.some(m=>m.kind==='curve'))&&
      !!(next.spheres?.some(filled)||next.surfaces?.some(filled)||next.maps?.some(m=>m.kind==='surface'&&filled(m)));
    for(const[id,mesh]of mapMeshes)if(!mapIds.has(id)){releaseMap(mesh);mapMeshes.delete(id);}
    for(const m of next.maps??[]){
      let mesh=mapMeshes.get(m.id);
      const curve=m.kind==='curve';
      const clipRadius=Math.min(m.bounds??Infinity,view.options.region==='unlimited'?Infinity:view.options.regionSize??10);
      if(mesh&&(curve!==(mesh instanceof LineSegments2)||curve&&(!!mesh.userData.gaps!==!!gaps||mesh.userData.patterned!==!!patternIndex(m.lineStyle)||!!mesh.userData.hiddenInk!==!!view.options.hiddenLines||mesh.userData.strokeClip!==JSON.stringify(m.clip)||mesh.userData.clipRadius!==clipRadius||mesh.userData.vertices!==m.vertices||mesh.userData.indices!==m.indices))){
        releaseMap(mesh);mesh=undefined;
      }
      if(!mesh){
        mesh=curve?curveStroke(m,clipRadius,!!view.options.hiddenLines,gaps,view.controls?.target??view.camera.position):new Mesh(new BufferGeometry());
        keepGeometry(mesh.geometry);mapMeshes.set(m.id,mesh);
      }
      setBounds(mesh,curve?strokes:faces,curve?undefined:m.bounds,curve?undefined:m.clip);
      if(curve){
        if(centerStrokes&&!mesh.geometry.hasAttribute('dashFrame'))
          patternBuffers(mesh.geometry,mesh.geometry.getAttribute('instanceStart').count);
        continue;
      }
      updateSurfaceGeometry(mesh,m,geometries,view.controls?.target??view.camera.position,view.camera);
      mesh.userData.objectId=m.ownerId??m.id;
    }
    lineGroups=planeStrokeGroups(next.segments,next.faces,next.maps);
    while(lineBatches.length>lineGroups.length)releaseLineBatch();
    updateSelection();
    setupLayers(next);
    invalidate();
  }
  function setupLayers(next:DisplaySnapshot){
    if(view.options.hiddenLines||centerStrokes)strokeDepth??=new StrokeDepth();
    else{strokeDepth?.dispose();strokeDepth=undefined;}
    layers=new SurfaceLayers(view.options.hiddenLines,strokeDepth);
    pointVisibility=new PointVisibility(next);
    const depthIds=new Set<string>();
    function register(s:DisplaySurfaceStyle & {id:string;bounds?:number},mesh:Mesh,depth=depthOnly,
      opacity=1,analytic?:DisplaySurface){
      layers.surface(s,mesh,depth,opacity,analytic);
      if(!s.occlude||s.wireframe||(s.opacity??opacity)>=1)return;
      depthIds.add(s.id);
      const prepass=occluders.get(s.id)??new Mesh(mesh.geometry,depth);
      prepass.geometry=mesh.geometry;prepass.material=depth;prepass.renderOrder=-20;
      prepass.frustumCulled=mesh.frustumCulled;
      prepass.position.copy(mesh.position);prepass.quaternion.copy(mesh.quaternion);prepass.scale.copy(mesh.scale);
      // Analytic quadrics already clip the ray hit in the depth shader.
      if(analytic)analyticFaces.add(prepass);
      else setBounds(prepass,faces,s.bounds,s.clip);
      occluders.set(s.id,prepass);
    }
    for(const f of next.faces)register(f,faceMeshes.get(f.id)!,depthOnly,.28);
    for(const s of next.spheres??[])register(s,surfaceMeshes.get(s.id)!);
    for(const s of next.surfaces??[]){
      const q=quadrics.get(s.id)!;
      register(s,q.mesh,q.depth,1,s);
    }
    for(const m of next.maps??[])if(m.kind==='surface'){
      const mesh=mapMeshes.get(m.id)!;
      register(m,mesh,mesh.userData.precise?preciseDepth:depthOnly);
    }
    for(const [id,mesh] of occluders)if(!depthIds.has(id)){removeBounded(mesh);occluders.delete(id);}
    for(const m of next.maps??[])if(m.kind==='curve'){
      const mesh=mapMeshes.get(m.id)!;
      const info=mesh.userData.contact?{id:m.id,carriers:view.options.hiddenLines?undefined:m.carriers}:m;
      layers.stroke(info,mesh,mesh.userData.hiddenInk);
    }
    if(!layers.needsPeeling)peeling.dispose();
    lineBatches.forEach(({mesh},i)=>{
      const carriers=lineGroups[i].carriers;
      if(mesh.count&&(view.options.hiddenLines||centerStrokes||carriers.length))
        layers.stroke({id:'',carriers},mesh,view.options.hiddenLines?(view.options.fadeCenter?fadingHidden:hiddenLine):undefined);
    });
    if(view.options.hiddenLines&&arrowBatch?.count)layers.stroke({id:'',overlay:true},arrowBatch);
  }
  const grid=referencePlane();
  keepGeometry(grid.mesh.geometry);materials.add(grid.mesh.material);
  plane.add(grid.mesh);
  function snapGrid(p:DisplayVector3,stage:DragMode){
    if(view.gridSnap==='none'||!inside(p))return;
    const q=gridPosition(p,gridSpacing(),view.gridSnap,stage);
    if(q&&inside(q))return q;
  }
  function gridSpacing(){
    const depth=view.camera instanceof PerspectiveCamera?view.camera.position.distanceTo(view.controls?.target??scene.position):1;
    return gridStep(2*depth/(view.height*view.camera.projectionMatrix.elements[5]));
  }
  // Canvas contrast is transient. The publication pass always uses paper colors.
  function background(dark:boolean){
    scene.background=dark?graphite:paper;
  }
  const axisColors = ['#b96453', '#5c8363', '#557baf'];
  let spaceGrid:ReturnType<typeof spaceGridLayer>|undefined;
  const axisEnds: DisplayVector3[] = [[4.2, 0, 0], [0, 4.2, 0], [0, 0, 3.8]];
  const axisStarts: DisplayVector3[] = [[-4, 0, 0], [0, -4, 0], [0, 0, -0.4]];
  const axisLines=axisEnds.map((end,i)=>({
    id:['x','y','z'][i],endpoints:[axisStarts[i],end],size:.49,color:axisColors[i],
    // The endpoints anchor labels and define directions. The camera clips all three axes.
    extent:'line'
  } satisfies DisplaySegment));
  const axisStrokes=axisLines.map(edge => {
    const {id,endpoints:[,end],color}=edge;
    const mesh=new Mesh(ribbon,material(color));
    mesh.material.side=DoubleSide;
    mesh.matrixAutoUpdate=false;mesh.frustumCulled=false;
    axes.add(mesh);
    label(id,end,true,color);
    return {mesh,edge};
  });

  axes.visible=view.options.axes;
  plane.visible = view.options.plane;
  function snapVisible(p:DisplayVector3){
    const limit=view.options.region==='unlimited'?Infinity:view.options.regionSize??10;
    return inside(p)&&(!view.options.faces||!pointVisibility.active||
      pointVisibility.opacity(view.camera,projected.set(...p),limit,undefined,0,true)>0);
  }
  const api:Pick<Viewport,'setTraces'|'setDragPreview'|'setSpaceGrid'|'setLinePreview'|'setWorkPlane'|'setSphereGrid'|'setPreview'|'setGridSnap'>={
    setTraces(pictures){traces.set(pictures);invalidate();},
    setDragPreview(id,position,untilRevision=Infinity){
      const previous=view.dragPreview;
      view.dragPreview=position&&untilRevision>view.currentSnapshot.revision?{id,position,untilRevision}:null;
      // The marker, outline and label share one mutable display vector.
      // A cursor sample does not change selection, materials or geometry.
      if(previous&&previous.id!==view.dragPreview?.id){
        const original=view.currentSnapshot.points.find(p=>p.id===previous.id);
        if(original)pointLabels.get(original.id)?.position.set(...original.position);
      }
      if(view.dragPreview)pointLabels.get(id)?.position.set(...view.dragPreview.position);
      if(guidePoint&&!guidePoint.attached)updateDragGuide(guidePoint);
      invalidate();
    },
    setGridSnap(mode){view.gridSnap=mode;},
    setSpaceGrid(rows){
      if(rows)spaceGrid??=spaceGridLayer(strokes,axisColors);
      spaceGrid?.set(rows);invalidate();
    },
    setLinePreview(edge,replace){
      if(linePreview===edge&&previewSource===replace)return;
      linePreview=edge;previewSource=replace;
      invalidate();
    },
    setWorkPlane(next){view.workPlane=next;invalidate();},
    setSphereGrid(next){
      view.sphereGrid=next;
      if(next?.ball){
        if(!graticule){
          graticule=referenceSphere(sphereGeometry);
          materials.add(graticule.material);
          plane.add(graticule);
        }
        graticule.position.set(...next.ball.center);
        graticule.scale.setScalar(next.ball.radius);
      }
      invalidate();
    },
    setPreview(position,vertical=false,nextGuide){
      const previous=preview.visible;
      if(!previous&&!position&&!view.guide&&!nextGuide)return;
      if(guideQuadric||nextGuide?.quadric){
        setGuideQuadric(nextGuide?.quadric);
        invalidate();
      }
      // A cursor-only change must not run another transparency pass. Use
      // the existing construction layer and reproject it on camera changes.
      const data=view.currentSnapshot;
      if(!previous&&(!position||nextGuide&&(data.maps?.length||data.surfaces?.length))){
        view.guide=position&&nextGuide?{...nextGuide,livePoint:{position,vertical}}:nextGuide;
        annotations.updateGuide();
        return;
      }
      view.guide=nextGuide;
      preview.visible=!!position;
      if(position){
        preview.position.set(...position);
        selectionGuide.quaternion.identity();baryPatch.visible=false;
        selectionGuide.visible=true;selectionGuide.position.set(...position);
        horizontalGuide.visible=!vertical;verticalGuide.visible=vertical;
        updateProjection(vertical?position:undefined,vertical);
      }else if(previous)updateSelection();
      invalidate();
    },
  };
  function dispose(){
    setGuideQuadric();
    traces.dispose();
    texture.dispose();
    gaps?.dispose();
    strokeDepth?.dispose();
    for(const mesh of mapMeshes.values())releaseMap(mesh);
    mapMeshes.clear();
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(appearance => appearance.dispose());
    while(lineBatches.length)releaseLineBatch();
    pointBatch?.dispose();arrowBatch?.dispose();
    spaceGrid?.dispose();
    dashedMaterial.dispose();quadrics.forEach(q=>{q.mesh.dispose();q.material.dispose();q.depth.dispose();});
  }
  return {axes,objects,plane,faces,analyticFaces,faceMeshes,surfaceMeshes,quadrics,mapMeshes,occluders,blockedPoints,
    preview,axisLines,gridSpacing,snapGrid,snapVisible,background,setupLayers,updateSelection,updateScreenGeometry,setSnapshot,
    get markers(){return pointBatch?.material===markerMaterial&&pointBatch.count?pointBatch:undefined;},
    get gridMesh(){return view.sphereGrid?graticule:grid.mesh;},
    get layers(){return layers;},get pointVisibility(){return pointVisibility;},get liveMaterials(){return liveMaterials;},
    get sourceSnapshot(){return sourceSnapshot;},get materialSource(){return materialSource;},api,dispose};
}
