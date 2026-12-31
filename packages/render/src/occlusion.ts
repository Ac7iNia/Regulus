import {Line,Mesh,Vector3,type Camera,type Material,type Raycaster,type Scene,type WebGPURenderer} from 'three/webgpu';
import type {DisplayFace,DisplayMap,DisplayOverlay,DisplaySegment,DisplaySurface,DisplaySurfaceStyle,DisplayVector3} from '@projective3d/contracts';
import {quadricRayHit} from './quadric.ts';
import {MeshQuery} from './pointVisibility.ts';
import {insideClips} from '@projective3d/contracts';
import {depthSlack,pickThrough} from './pickLayers.ts';
import type {StrokeDepth} from './strokeDepth.ts';
import {StrokeContact} from './strokeContact.ts';

// One instanced draw per distinct set of supporting planes. Compute this
// once per snapshot, before f32 packing and camera-dependent line extension.
// This is a display-only roundoff test, never a construction predicate.
export function planeStrokeGroups(edges:readonly DisplaySegment[],faces:readonly DisplayFace[],maps:readonly DisplayMap[]=[]){
  const groups=[{carriers:[] as string[],indices:[] as number[]}];
  const patches=maps.flatMap(m=>{const p=planarPatch(m);return p?[p]:[];});
  const planes=[...faces,...patches].flatMap(face=>{
    if(face.wireframe||face.opacity===0)return [];
    const [a,b,c]=face.vertices.map(p=>new Vector3(...p));
    const n=b.sub(a).cross(c.sub(a)).normalize();
    if(!n.lengthSq())return [];
    const d=n.dot(a);
    return [{id:face.id,contains:([x,y,z]:readonly number[])=>{
      const u=x*n.x,v=y*n.y,w=z*n.z;
      return Math.abs(u+v+w-d)<=64*Number.EPSILON*Math.max(1,Math.abs(u)+Math.abs(v)+Math.abs(w),Math.abs(d));
    }}];
  });
  const byPlanes=new Map<string,typeof groups[number]>();
  edges.forEach((edge,i)=>{
    const carriers:string[]=[];
    if(!edge.overlay)for(const plane of planes)
      if(plane.contains(edge.endpoints[0])&&plane.contains(edge.endpoints[1]))carriers.push(plane.id);
    if(!carriers.length){groups[0].indices.push(i);return;}
    const key=JSON.stringify(carriers);
    let group=byPlanes.get(key);
    if(!group){group={carriers,indices:[]};groups.push(group);byPlanes.set(key,group);}
    group.indices.push(i);
  });
  return groups;
}

// For contact depth only, a triangulated planar region has one carrier.
// Hits and filled coverage still use the original, possibly concave mesh.
function planarPatch(map:DisplayMap):DisplayFace|undefined{
  if(map.kind!=='surface'||!map.plane||!map.patch||map.indices.length<3)return;
  const point=(i:number):DisplayVector3=>{
    const k=map.indices[i]*3;
    return [map.vertices[k],map.vertices[k+1],map.vertices[k+2]];
  };
  return {id:map.id,vertices:[point(0),point(1),point(2)],opacity:map.opacity,
    wireframe:map.wireframe,occlude:map.occlude};
}

interface Surface extends DisplaySurfaceStyle {
  id:string;
  ownerId?:string;
  wireframe?:boolean;
  occlude?:boolean;
}
interface Blocker {
  mesh:Mesh;
  depth:Material;
  analytic?:DisplaySurface;
  sampled?:DisplayMap;
  passThrough:boolean;
}
interface Group {
  blockers:Blocker[];
  strokes:Mesh[];
  hidden:Map<Mesh,Material>;
}
// Built once per display snapshot. Depth-only passes share the current
// geometry, local clipping groups and analytic fragment depth with the view.
export class SurfaceLayers {
  private readonly contacts=new StrokeContact();
  private readonly curved=new Map<Mesh,Material>();
  private readonly ribbons:Mesh[]=[];
  private readonly depthSurfaces=new Map<string,Blocker>();
  private readonly translucent=new Map<Mesh,number>();
  private readonly groups=new Map<string,Group>();
  private readonly byStroke=new Map<Mesh,Group>();
  private readonly meshQuery=new MeshQuery();

  private readonly dashed:boolean;
  private readonly center?:StrokeDepth;
  constructor(dashed=false,center?:StrokeDepth){this.dashed=dashed;this.center=center;}

  surface(s:Surface|DisplayMap,mesh:Mesh,depth:Material,defaultOpacity=1,analytic?:DisplaySurface) {
    if(!this.dashed&&'vertices' in s&&!('kind' in s))this.contacts.plane(s as DisplayFace);
    const opacity=s.opacity??defaultOpacity;
    const sampled='kind' in s&&s.kind==='surface'?s:undefined;
    const patch=sampled&&planarPatch(sampled);
    if(!this.dashed&&patch)this.contacts.plane(patch);
    if(!this.dashed&&this.center&&!s.wireframe&&opacity>0&&(sampled&&!patch||analytic||'radius' in s))
      this.curved.set(mesh,depth);
    // The dashed view needs the front depth of every filled sheet. A
    // translucent sheet still blends normally and does not block picking.
    const solid=opacity>=1||!!s.occlude;
    if(!s.wireframe&&(solid||this.dashed&&opacity>0))
      this.depthSurfaces.set(s.id,{mesh,depth,analytic,sampled,passThrough:!solid||pickThrough(s)});
    mesh.renderOrder=0;
    // The explicit occluder's color must use the very same MSAA samples
    // as its depth-only prepass, otherwise it rejects part of itself.
    if(opacity<=0||!s.wireframe&&solid)return;
    // A planar patch can be crossed once, a sphere or quadric twice.
    // Allow multiple sheets for folded or self-intersecting triangle meshes.
    const sheets=sampled&&!patch?Math.min(8,Math.ceil(sampled.indices.length/3)):analytic||'radius' in s?2:1;
    if(sheets)this.translucent.set(mesh,sheets);
  }

  get needsPeeling(){return this.translucent.size>0;}

  stroke(s:DisplayOverlay & {id:string;ownerId?:string},mesh:Mesh,hiddenInk?:Material){
    if(!this.dashed&&!s.overlay&&s.carriers?.length)this.contacts.attach(mesh,s.carriers);
    if(!this.dashed&&this.center&&!s.overlay&&mesh.visible&&mesh.geometry.hasAttribute('dashFrame'))
      this.ribbons.push(mesh);
    if((!s.overlay&&!hiddenInk)||!mesh.visible||!this.depthSurfaces.size)return;
    const skip=new Set([s.ownerId??s.id,...s.carriers??[]]);
    const excluded=[...this.depthSurfaces].filter(([id,b])=>skip.has(id)||skip.has(b.mesh.userData.objectId));
    // Arrowheads have no stroke frame. Keep their hardware depth test.
    const key=JSON.stringify(excluded.map(([id])=>id))+(this.center&&hiddenInk?'stroke':'');
    let group=this.groups.get(key);
    if(!group){
      const blockers=[...this.depthSurfaces].filter(([id,b])=>!skip.has(id)&&!skip.has(b.mesh.userData.objectId)).map(([,b])=>b);
      // Even with no remaining blockers, composite the contact ink after
      // the carrier. Its hardware depth would otherwise hide the line again.
      if(!blockers.length&&!(this.center&&hiddenInk))return;
      group={blockers,strokes:[],hidden:new Map()};
      this.groups.set(key,group);
    }
    // Leave no continuous stroke underneath the gaps of a hidden dash.
    // Draw its visible and covered fragments against the same surface depth.
    if(s.overlay||this.dashed){
      group.strokes.push(mesh);
      this.byStroke.set(mesh,group);
    }
    if(hiddenInk)group.hidden.set(mesh,hiddenInk);
  }

  // Match visual depth picks, including clipped surfaces and the true hit
  // of a quadric rather than its proxy box. This only runs on stroke hits.
  blocked(mesh:Mesh,raycaster:Raycaster,distance:number,limit:number){
    const group=this.byStroke.get(mesh);
    if(!group)return false;
    const {origin,direction}=raycaster.ray;
    const near=distance-depthSlack(distance);
    return group.blockers.some(({mesh,analytic,sampled,passThrough})=>{
      if(passThrough)return false;
      if(sampled)return this.meshQuery.blocked(sampled,raycaster.ray,limit,near);
      const bound=Math.min(limit,analytic?.bounds??mesh.userData.bounds??Infinity);
      if(analytic){
        const p=quadricRayHit(analytic.coefficients,origin.toArray(),direction.toArray(),bound,analytic.clip,undefined,analytic.cut);
        return !!p&&origin.distanceTo(new Vector3(...p))<near;
      }
      return raycaster.intersectObject(mesh,false).some(hit=>hit.distance<near&&insideClips(hit.point.toArray(),mesh.userData.clip,1e-5)&&
        hit.point.toArray().every(v=>Math.abs(v)<=bound+1e-5));
    });
  }

  // The ordinary colour pass still submits each ribbon exactly once.
  // A single shared curved-surface depth prepass supplies its contact
  // test, independent of the number of strokes and their carrier sets.
  private contactPass(renderer:WebGPURenderer,scene:Scene,camera:Camera,draw:()=>void){
    if(!this.center||!this.curved.size||!this.ribbons.length)return draw();
    const hidden:(Mesh|Line)[]=[],saved=new Map<Mesh,Mesh['material']>();
    const background=scene.background;
    try{
      scene.background=null;
      scene.traverseVisible(o=>{
        if(!(o instanceof Mesh||o instanceof Line))return;
        const depth=o instanceof Mesh&&this.curved.get(o);
        if(o instanceof Mesh&&depth){
          saved.set(o,o.material);
          o.material=depth;
        }else hidden.push(o);
      });
      for(const o of hidden)o.visible=false;
      if(saved.size)this.center.capture(renderer,scene,camera);
    }finally{
      for(const [o,m] of saved)o.material=m;
      for(const o of hidden)o.visible=true;
      scene.background=background;
    }
    if(!saved.size)return draw();
    saved.clear();
    try{
      for(const mesh of this.ribbons){
        saved.set(mesh,mesh.material);
        mesh.material=this.center.material(mesh.material,false,true);
      }
      draw();
    }finally{
      for(const [o,m] of saved)o.material=m;
    }
  }

  render(renderer:WebGPURenderer,scene:Scene,camera:Camera,faces:boolean,markers?:Mesh,
    blend?:(sheets:ReadonlyMap<Mesh,number>)=>void){
    const base=()=>faces&&blend&&this.translucent.size?blend(this.translucent):renderer.render(scene,camera);
    const draw=()=>faces?this.contacts.draw(camera,()=>this.contactPass(renderer,scene,camera,base)):base();
    if(!faces||!this.groups.size){draw();return;}
    const background=scene.background,clear=renderer.autoClearColor;
    const hidden:(Mesh|Line)[]=[],saved=new Map<Mesh,Mesh['material']>(),tests=new Map<Material,boolean>();
    const visibleMarkers=markers?.visible;
    try{
      if(markers)markers.visible=false;
      for(const stroke of this.byStroke.keys())stroke.visible=false;
      draw();
      // Keep the composited color. Clear only depth for each distinct set
      // of carriers, including when capturing transparent publication frames.
      scene.background=null;
      renderer.autoClearColor=false;
      scene.traverseVisible(o=>{if(o instanceof Mesh||o instanceof Line)hidden.push(o);});
      for(const item of hidden)item.visible=false;
      let remaining=this.groups.size;
      for(const {blockers,strokes,hidden:covered} of this.groups.values()){
        for(const {mesh,depth} of blockers){
          if(!saved.has(mesh))saved.set(mesh,mesh.material);
          mesh.material=depth;
          mesh.visible=true;
        }
        const center=covered.size?this.center:undefined;
        if(center){
          center.capture(renderer,scene,camera);
          for(const {mesh} of blockers)mesh.visible=false;
        }
        for(const mesh of strokes){
          mesh.visible=true;
          if(center){
            saved.set(mesh,mesh.material);
            mesh.material=center.material(mesh.material,false);
            continue;
          }
          if(!Array.isArray(mesh.material)){
            const material=mesh.material;
            if(!tests.has(material))tests.set(material,material.depthTest);
            material.depthTest=true;
          }
        }
        // Both inks compare against the same blockers, never other lines.
        if(strokes.length&&covered.size){
          renderer.render(scene,camera);
          for(const mesh of strokes)mesh.visible=false;
        }
        for(const [mesh,material] of covered){
          if(!saved.has(mesh))saved.set(mesh,mesh.material);
          mesh.material=center?center.material(material,true):material;
          mesh.visible=true;
        }
        // Draw the point layer once, after even the last hidden stroke.
        remaining--;
        if(remaining===0&&markers&&visibleMarkers)markers.visible=true;
        renderer.render(scene,camera);
        for(const {mesh} of blockers)mesh.visible=false;
        for(const mesh of strokes)mesh.visible=false;
        for(const mesh of covered.keys())mesh.visible=false;
      }
    }finally{
      for(const [mesh,material] of saved)mesh.material=material;
      for(const [mat,test] of tests)mat.depthTest=test;
      for(const mesh of this.byStroke.keys())mesh.visible=true;
      for(const mesh of hidden)mesh.visible=true;
      if(markers)markers.visible=!!visibleMarkers;
      scene.background=background;
      renderer.autoClearColor=clear;
    }
  }
}
