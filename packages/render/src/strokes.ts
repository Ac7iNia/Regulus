import {relativeView} from './relative-view.ts';
import {focusOrigin} from './local-origins.ts';
import type {StrokeGapMask} from './strokeGapMask.ts';
import {Box3,Color,Line2NodeMaterial,Vector3,type BufferGeometry,type OrthographicCamera,type PerspectiveCamera} from 'three/webgpu';
import {attribute,cameraFar,cameraNear,cameraProjectionMatrix,clipSpace,materialLineWidth,modelViewMatrix,
  positionGeometry,screenDPR,screenSize,vec4,viewport,wgslFn} from 'three/tsl';
import {hiddenCurve,patternBuffers,patternIndex,patternMaterial} from './strokePatterns.ts';
import {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {clipSegments,type DisplayRegion,type DisplayMap} from '@projective3d/contracts';

// Wide strokes use screen-facing quads. Clip their source segments in
// world space, before the vertex shader replaces the quad positions.
type Camera=PerspectiveCamera|OrthographicCamera;
export function strokePositions(m:Pick<DisplayMap,'vertices'|'indices'|'clip'>,radius:number,sourceSegments?:number[],origin?:Vector3,camera?:Camera,
  retained?:{world?:Float64Array}){
  const {vertices:v,indices}=m;
  const count=Math.max(0,indices.length?indices.length/2:v.length/3-1);
  const spans=count*(1+(m.clip?.filter(r=>r.shape==='sphere'&&r.outside).length??0));
  const out=new Float32Array(6*spans);
  const world=retained?(retained.world?.length===out.length?retained.world:retained.world=new Float64Array(out.length)):undefined;
  let clips:readonly DisplayRegion[]|undefined=Number.isFinite(radius)
    ?[...m.clip??[],{center:[0,0,0],radius,shape:'box'}]:m.clip;
  if(camera){
    // A line through the eye has no finite projected chord. Clip it in
    // f64 before either endpoint is rounded or divided by camera W.
    const d=camera.getWorldDirection(new Vector3()),eye=d.dot(camera.position);
    clips=[{shape:'plane',normal:d.toArray(),offset:eye+camera.near},
      {shape:'plane',normal:d.negate().toArray(),offset:-eye-camera.far},...clips??[]];
  }
  const x=origin?.x??0,y=origin?.y??0,z=origin?.z??0;
  const r=camera?.matrixWorldInverse.elements;
  function pack(k:number,a:number,b:number,c:number){
    if(world){world[k]=a;world[k+1]=b;world[k+2]=c;}
    a-=x;b-=y;c-=z;
    if(!r){out[k]=a;out[k+1]=b;out[k+2]=c;return;}
    // Keep the origin local in depth, but project the displacement onto
    // the camera axes before packing. Endpoints nearly collinear with
    // the view direction can differ by less than one world-space ulp.
    out[k]=a*r[0]+b*r[4]+c*r[8];
    out[k+1]=a*r[1]+b*r[5]+c*r[9];
    out[k+2]=a*r[2]+b*r[6]+c*r[10];
  }
  // Compare packed positions in this draw call only. Both parameter
  // preimages remain in the source mesh, the first owns the picking id.
  const seen=new Map<number,number>(),prior=new Int32Array(spans);
  const bits=new Uint32Array(out.buffer);
  const same=(a:number,b:number)=>out[a]===out[b]&&out[a+1]===out[b+1]&&out[a+2]===out[b+2];
  function repeated(i:number){
    function hash(k:number){
      let h=0;
      for(let j=k;j<k+3;j++)h=Math.imul(16777619,h^(out[j]?bits[j]:0));
      return h;
    }
    const key=hash(i)+hash(i+3);
    for(let k=seen.get(key)??-1;k>=0;k=prior[k/6]){
      if(same(i,k)&&same(i+3,k+3)||same(i,k+3)&&same(i+3,k))return true;
    }
    prior[i/6]=seen.get(key)??-1;
    seen.set(key,i);
    return false;
  }
  let end=0;
  function emit(i:number){
    if(out[end]!==out[end+3]||out[end+1]!==out[end+4]||out[end+2]!==out[end+5]){
      if(repeated(end))return;
      sourceSegments?.push(i);
      end+=6;
    }
  }
  for(let i=0;i<count;i++){
    const a=3*(indices[2*i]??i),b=3*(indices[2*i+1]??i+1);
    if(!Number.isFinite(v[a]+v[a+1]+v[a+2]+v[b]+v[b+1]+v[b+2]))continue;
    if(clips?.length){
      const clipped=clipSegments([v[a],v[a+1],v[a+2]],[v[b],v[b+1],v[b+2]],clips);
      for(const [p,q] of clipped){
        pack(end,...p);pack(end+3,...q);
        emit(i);
      }
    }else{
      pack(end,v[a],v[a+1],v[a+2]);pack(end+3,v[b],v[b+1],v[b+2]);
      emit(i);
    }
  }
  return out.subarray(0,end);
}

// An affine branch near infinity can have endpoints millions of units
// beyond the view. Line2's clip -> local -> clip round trip loses the
// homogeneous divisor at those depths. Work in view space, clip before
// division and send the expanded corners straight to the rasterizer.
const strokeVertex=wgslFn(`fn strokeVertex(a:vec3f,b:vec3f,corner:vec2f,proj:mat4x4f,
  near:f32,far:f32,size:vec2f,width:f32)->vec4f{
  let depths=vec2f(-a.z,-b.z);
  if(max(depths.x,depths.y)<near || min(depths.x,depths.y)>far){
    return vec4f(0,0,-1,1);
  }
  let d=clamp(depths,vec2f(near),vec2f(far));
  var p=a;
  var q=b;
  if(d.x!=depths.x || d.y!=depths.y){
    // Compute both weights directly to preserve a short visible tail.
    let u=(depths.y-d)/(depths.y-depths.x);
    let v=(d-depths.x)/(depths.y-depths.x);
    p=vec3f(a.xy*u.x+b.xy*v.x,-d.x);
    q=vec3f(a.xy*u.y+b.xy*v.y,-d.y);
  }
  let ca=proj*vec4f(p,1);
  let cb=proj*vec4f(q,1);
  let dir=(cb.xy/cb.w-ca.xy/ca.w)*size;
  let len=length(dir);
  var tangent=vec2f(1,0);
  if(len>0.0){tangent=dir/len;}
  let normal=vec2f(tangent.y,-tangent.x);
  let cap=corner.y-clamp(corner.y,0.0,1.0);
  let clip=select(ca,cb,corner.y>0.5);
  let offset=(corner.x*normal+cap*tangent)*width/size;
  return clip+vec4f(offset*clip.w,0,0);
}`);
const endpoint=(name:string)=>modelViewMatrix.mul(vec4(attribute(name,'vec3'),1)).xyz;
const curveVertex=strokeVertex(endpoint('instanceStart'),endpoint('instanceEnd'),positionGeometry.xy,
  cameraProjectionMatrix,cameraNear,cameraFar,viewport.zw,materialLineWidth.mul(screenDPR)) as ReturnType<typeof vec4>;

export function curveStroke(m:DisplayMap,radius:number,hidden=false,gaps?:StrokeGapMask,focus?:Vector3){
  // Raycast faceIndex addresses the compacted GPU buffer. Keep the
  // source segment number even when a previous interval was clipped out.
  const source=m.curveParameters?[] as number[]:undefined;
  // Shift only translated axes. A distant pole on a different axis
  // must not cost precision near zero. Ignore unused atlas vertices.
  const anchor=focusOrigin(m,focus);
  const origin=anchor??new Vector3();
  if(!anchor&&!(m.vertices instanceof Float32Array)){
    const box=new Box3(),p=new Vector3();
    const count=m.indices.length||m.vertices.length/3;
    for(let i=0;i<count;i++){
      p.fromArray(m.vertices,3*(m.indices[i]??i));
      if(Number.isFinite(p.x+p.y+p.z))box.expandByPoint(p);
    }
    box.getCenter(origin);box.getSize(p);
    for(let j=0;j<3;j++)if(Math.abs(origin.getComponent(j))<=4*p.getComponent(j))origin.setComponent(j,0);
  }
  const positions=strokePositions(m,radius,source,origin);
  const geometry=new LineSegmentsGeometry().setPositions(positions);
  const mesh=new LineSegments2(geometry,new Line2NodeMaterial());
  mesh.position.copy(origin);
  mesh.userData.usesFocus=!!anchor;
  const patterned=!!patternIndex(m.lineStyle);
  if(source)mesh.userData.sourceSegments=Uint32Array.from(source);
  mesh.userData.patterned=patterned;
  mesh.userData.gaps=!!gaps;
  if(patterned||hidden||gaps)patternBuffers(geometry,positions.length/6);
  if(patterned)patternMaterial(mesh.material);
  gaps?.apply(mesh.material);
  mesh.material.contextNode=relativeView;
  mesh.material.vertexNode=curveVertex;
  if(hidden){
    const ink=hiddenCurve();
    gaps?.apply(ink);
    ink.contextNode=relativeView;
    ink.vertexNode=curveVertex;
    mesh.userData.hiddenInk=ink;
  }
  mesh.visible=positions.length>0;
  // MSAA coverage on very short adjacent caps leaves a visible seam.
  mesh.material.alphaToCoverage=false;
  mesh.userData.clipRadius=radius;
  mesh.userData.strokeClip=JSON.stringify(m.clip);
  mesh.userData.vertices=m.vertices;mesh.userData.indices=m.indices;mesh.userData.objectId=m.ownerId??m.id;
  return mesh;
}

// Only exceptional, connected, mixed-scale paths reach this function.
// Rebuild from the immutable doubles, never the previous packed segment.
export function rebaseStroke(mesh:LineSegments2,m:DisplayMap,focus:Vector3,camera:Camera,owned:Set<BufferGeometry>){
  const origin=focusOrigin(m,focus);
  if(!origin)return false;
  const data=mesh.userData,eye=camera.matrixWorld.elements;
  const key=[camera.near,camera.far,...eye].join(',');
  if(mesh.position.equals(origin)&&data.viewKey===key)return false;
  data.viewKey=key;
  const source=m.curveParameters?[] as number[]:undefined;
  const positions=strokePositions(m,data.clipRadius,source,origin,camera,data);
  const visible=!!positions.length,changed=mesh.visible!==visible;
  mesh.visible=visible;mesh.position.copy(origin);
  mesh.quaternion.copy(camera.quaternion);
  if(source)data.sourceSegments=Uint32Array.from(source);
  const old=mesh.geometry,start=old.getAttribute('instanceStart');
  if(start.count*6===positions.length){
    start.array.set(positions);
    start.needsUpdate=true;
    old.computeBoundingBox();old.computeBoundingSphere();
  }else{
    const geometry=new LineSegmentsGeometry().setPositions(positions);
    if(old.hasAttribute('dashFrame'))patternBuffers(geometry,positions.length/6);
    mesh.geometry=geometry;
    owned.delete(old);old.dispose();owned.add(geometry);
  }
  return changed;
}
// Keep the line on the sheet it touches without exempting the entire
// carrier. Bias in view units per CSS pixel so zoom and projection changes
// don't make the back arc of a section appear through a solid front wall.
const lift=clipSpace.w.mul(screenDPR).mul(5).div(screenSize.y.mul(cameraProjectionMatrix.mul(vec4(0,1,0,0)).y));
const lifted=clipSpace.add(cameraProjectionMatrix.mul(vec4(0,0,lift,0)));
const contactDepth=lifted.z.div(lifted.w).clamp(0,1);
export function styleStroke(mesh:LineSegments2,m:DisplayMap,selected:boolean){
  const contact=m.overlay&&!!m.carriers?.length;
  const overlay=m.overlay&&!contact;
  mesh.userData.overlay=overlay;
  mesh.userData.contact=contact?m.carriers:undefined;
  const mat=mesh.material;
  mat.color.set(m.color);if(selected)mat.color.lerp(white,.55);
  mat.linewidth=2.5*(m.size??1);
  const hidden=mesh.userData.hiddenInk as Line2NodeMaterial|undefined;
  if(hidden){hidden.color.copy(mat.color);hidden.linewidth=mat.linewidth;}
  for(const ink of [mat,hidden])if(ink&&!!ink.depthNode!==!!contact){
    ink.depthNode=contact?contactDepth:null;
    ink.needsUpdate=true;
  }
  mat.depthTest=!overlay;mat.depthWrite=!overlay;
  mat.transparent=!!overlay;mesh.renderOrder=overlay?12:2;
}
const white=new Color('#fff');
