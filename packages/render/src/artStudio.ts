import {relativeView} from './relative-view.ts';
import {Color,DataTexture,DoubleSide,FloatType,HalfFloatType,Line,Mesh,MeshBasicNodeMaterial,PlaneGeometry,RenderTarget,RGBAFormat,SphereGeometry,Vector3,Vector4,
  type Camera,type Scene,type WebGPURenderer} from 'three/webgpu';
import {cameraProjectionMatrix,cameraWorldMatrix,mix,modelViewMatrix,normalView,positionLocal,positionView,texture,textureLoad,uniform,varying,vec3,vec4} from 'three/tsl';
import type {CameraEnvironment,DisplaySnapshot,DisplaySurfaceStyle} from '@projective3d/contracts';
import type {createQuadric} from './quadric.ts';
import {applyLocalMask,installPlaneOutline} from './surface-style.ts';
import {publicationArtBackground,type PublicationArt} from './publication.ts';
import {packReflectors,probeSize,rayColumns,rayLimit,reflectionScene,studioSettings} from './artScene.ts';
import {studioBackground,studioLight,studioBounce} from './artLighting.ts';
import {hasFinish,lightingSettings,surfacePaint} from './surfaceMaterials.ts';
import {MirrorGeometry} from './mirrorGeometry.ts';

type Quadric=ReturnType<typeof createQuadric>;
type Objects={
  faceMeshes:ReadonlyMap<string,Mesh>;
  surfaceMeshes:ReadonlyMap<string,Mesh>;
  quadrics:ReadonlyMap<string,Quadric>;
  mapMeshes:ReadonlyMap<string,Mesh>;
};
type Surface=DisplaySurfaceStyle&{id:string;color?:string;ownerId?:string};
type Highlight=(id:string)=>'selected'|'hover'|undefined;
const hover=new Color('#7352d8');

/** Allocated on demand for an art publication or live material preview.
 * One logical-resolution surface layer is shared by every output scale. */
export class ArtStudio{
  private readonly layer=new RenderTarget(1,1,{type:HalfFloatType});
  private readonly probe=texture(this.layer.texture);
  private readonly rig=uniform(new Vector4());
  private readonly environment=uniform(new Vector4());
  private readonly offset=uniform(0);
  private readonly buffer=new Float32Array(rayLimit*rayColumns*4);
  private readonly models=new DataTexture(this.buffer,rayColumns,rayLimit,RGBAFormat,FloatType);
  private readonly modelData=textureLoad(this.models);
  private readonly counts=uniform(new Vector3());
  private readonly tree=new MirrorGeometry();
  private readonly triangles=textureLoad(this.tree.texture);
  private readonly paper=uniform(new Color());
  private readonly halo=uniform(new Color());
  private readonly sphere=new SphereGeometry(1,160,112).rotateX(Math.PI/2);
  private readonly background=new Mesh(new PlaneGeometry(2,2),
    new MeshBasicNodeMaterial({depthTest:false,depthWrite:false}));
  private readonly surfaces=new Map<Mesh,ReturnType<ArtStudio['build']>>();
  private current?:{snapshot:DisplaySnapshot;settings?:PublicationArt;limit:number;items:ReturnType<ArtStudio['prepare']>};

  constructor(){
    const {background}=this;
    background.material.vertexNode=vec4(positionLocal.xy,0,1);
    const ndc=varying(positionLocal.xy);
    background.material.colorNode=studioBackground(ndc,this.paper.rgb,this.halo.rgb,this.environment,
      cameraProjectionMatrix,cameraWorldMatrix) as ReturnType<typeof vec3>;
    background.renderOrder=-1000;
    background.frustumCulled=false;
  }

  private build(analytic?:Quadric,round=false){
    const tint=uniform(new Vector4());
    const low=uniform(new Vector4()),high=uniform(new Vector3());
    const coating=uniform(new Vector4()),highlight=uniform(new Vector4());
    const base=new MeshBasicNodeMaterial();
    const finish=new MeshBasicNodeMaterial();
    // Interpolated sphere triangles lie just inside the real sphere.
    // Start secondary rays on its surface to avoid reflecting the same
    // sphere back on itself at grazing angles.
    const {position,normal}=analytic?.studio()??{normal:normalView,
      position:round?modelViewMatrix.mul(vec4(positionLocal.normalize(),1)).xyz:positionView};
    const lit=studioLight(position,normal,tint,low,high,coating,this.rig,this.environment,
      cameraProjectionMatrix,cameraWorldMatrix) as ReturnType<typeof vec3>;
    for(const m of [base,finish]){
      if(analytic){
        m.vertexNode=analytic.material.vertexNode;
        m.depthNode=analytic.depth.depthNode;
      }else{
        m.contextNode=relativeView;
        m.side=DoubleSide;
        applyLocalMask(m);
      }
    }
    base.outputNode=vec4(lit,position.z.add(this.offset));
    const radiance=studioBounce(position,normal,lit,coating,low.w,this.rig,this.environment,cameraProjectionMatrix,
      this.probe,this.offset,this.modelData,this.counts,cameraWorldMatrix,this.triangles) as ReturnType<typeof vec3>;
    finish.colorNode=mix(radiance,highlight.xyz,highlight.w);
    return {base,finish,tint,low,high,coating,highlight,outline:undefined as ReturnType<typeof installPlaneOutline>|undefined};
  }

  // Hide all non-surface geometry just for the depth/lighting pass.
  // Strokes and labels are drawn once, at the requested output scale.
  private illuminate(gpu:WebGPURenderer,scene:Scene,camera:Camera,opaque:Set<Mesh>){
    const before=gpu.getRenderTarget(),clear=gpu.getClearColor(new Color()),alpha=gpu.getClearAlpha();
    const background=scene.background,hidden:(Mesh|Line)[]=[];
    try{
      scene.traverseVisible(o=>{
        if(o instanceof Line||o instanceof Mesh&&!opaque.has(o))hidden.push(o);
      });
      for(const o of hidden)o.visible=false;
      scene.background=null;
      gpu.setClearColor(0,0);
      gpu.setRenderTarget(this.layer);
      gpu.render(scene,camera);
    }finally{
      for(const o of hidden)o.visible=true;
      scene.background=background;
      gpu.setClearColor(clear,alpha);
      gpu.setRenderTarget(before);
    }
  }

  private prepare(snapshot:DisplaySnapshot,meshes:Objects,settings:PublicationArt|undefined,limit:number){
    const palette=new Map<string,number>(),paints=new Map<string,ReturnType<typeof surfacePaint>>();
    const items=new Map<Mesh,{id:string;round:boolean;enabled:boolean}>();
    let mirror=false;
    const add=(s:Surface,m:Mesh,analytic?:Quadric,round=false)=>{
      if(s.wireframe||s.opacity===0)return;
      const owner=s.ownerId??s.id;
      if(!palette.has(owner))palette.set(owner,palette.size);
      const paint=surfacePaint(s,palette.get(owner)!*2.4,settings);
      paints.set(s.id,paint);
      mirror||=paint.coating[1]>0;
      let entry=this.surfaces.get(m);
      if(!entry){
        entry=this.build(analytic,round);
        this.surfaces.set(m,entry);
      }
      const {finish,tint,low,high,coating}=entry;
      tint.value.fromArray(paint.middle);
      low.value.set(paint.low[0],paint.low[1],paint.low[2],paint.roughness);
      high.value.fromArray(paint.high);
      coating.value.fromArray(paint.coating);
      const opacity=s.opacity??1;
      const transparent=opacity<1;
      if(transparent!==finish.transparent){
        finish.transparent=transparent;
        finish.depthWrite=!transparent;
        finish.needsUpdate=true;
      }
      finish.opacity=opacity;
      items.set(m,{id:s.id,round,enabled:!!settings||hasFinish(s)});
    };
    for(const f of snapshot.faces)add({...f,opacity:f.opacity??.28},meshes.faceMeshes.get(f.id)!);
    for(const s of snapshot.spheres??[])add(s,meshes.surfaceMeshes.get(s.id)!,undefined,true);
    for(const s of snapshot.surfaces??[]){
      const quadric=meshes.quadrics.get(s.id)!;
      add(s,quadric.mesh,quadric);
    }
    for(const m of snapshot.maps??[])if(m.kind==='surface')add(m,meshes.mapMeshes.get(m.id)!);
    for(const [mesh,{base,finish}] of this.surfaces)if(!items.has(mesh)){
      base.dispose();finish.dispose();this.surfaces.delete(mesh);
    }
    const objects=reflectionScene(snapshot,mirror);
    const geometry=objects?.sampled.map(s=>('kind' in s?meshes.mapMeshes:meshes.faceMeshes).get(s.id)!.geometry)??[];
    const count=objects?.analytic.length??0;
    const length=this.tree.update(geometry,count);
    if(objects&&length!==undefined)packReflectors(this.buffer,objects,limit,s=>paints.get(s.id)!);
    this.counts.value.set(length===undefined?0:count,length??0,settings?48:12);
    this.models.needsUpdate=true;
    return items;
  }

  render(gpu:WebGPURenderer,scene:Scene,camera:Camera,settings:PublicationArt|undefined,
    snapshot:DisplaySnapshot,meshes:Objects,width:number,height:number,distance:number,limit:number,draw:()=>void,
    environment?:CameraEnvironment,highlight?:Highlight,surfaces=true){
    this.environment.value.set(...lightingSettings(environment));
    if(!surfaces){
      if(this.current&&this.current.snapshot!==snapshot){
        this.releaseSurfaces();
        this.tree.update([],0);
        this.layer.setSize(1,1);
      }
      try{
        this.addBackground(scene,settings);
        draw();
      }finally{this.background.removeFromParent();}
      return;
    }
    const size=probeSize(width,height);
    this.layer.setSize(size.width,size.height);
    this.rig.value.set(...studioSettings(settings??{preset:'pearl',gloss:0}));
    this.offset.value=distance;
    const original=new Map<Mesh,{material:Mesh['material'];geometry:Mesh['geometry']}>();
    const opaque=new Set<Mesh>();
    if(this.current?.snapshot!==snapshot||this.current.settings!==settings||this.current.limit!==limit){
      this.current={snapshot,settings,limit,items:this.prepare(snapshot,meshes,settings,limit)};
    }
    const items=this.current.items;
    try{
      for(const [m,{id,round,enabled}] of items){
        if(!m.visible)continue;
        const entry=this.surfaces.get(m)!;
        const state=highlight?.(id);
        const outline=enabled&&state==='selected'&&m.userData.planeSelection;
        if(outline)entry.outline??=installPlaneOutline(entry.finish);
        if(entry.outline)entry.outline.value=outline?1:0;
        if(state==='hover')entry.highlight.value.set(hover.r,hover.g,hover.b,.68);
        else entry.highlight.value.set(1,1,1,state==='selected'?.47:0);
        original.set(m,{material:m.material,geometry:m.geometry});
        if(round)m.geometry=this.sphere;
        m.material=entry.base;
        if(!entry.finish.transparent)opaque.add(m);
      }
      if(original.size){
        this.illuminate(gpu,scene,camera,opaque);
        for(const [m,saved] of original){
          if(items.get(m)!.enabled)m.material=this.surfaces.get(m)!.finish;
          else {m.material=saved.material;m.geometry=saved.geometry;}
        }
      }
      this.addBackground(scene,settings);
      draw();
    }finally{
      this.background.removeFromParent();
      for(const [m,saved] of original){m.material=saved.material;m.geometry=saved.geometry;}
    }
  }

  private addBackground(scene:Scene,settings?:PublicationArt){
    if(!scene.background||(!settings&&this.environment.value.x===0))return;
    if(settings){
      this.paper.value.set(publicationArtBackground(settings));
      this.halo.value.set(settings.preset==='mint'?'#1d2927':'#596063');
    }
    scene.add(this.background);
  }

  private releaseSurfaces(){
    for(const {base,finish} of this.surfaces.values()){base.dispose();finish.dispose();}
    this.surfaces.clear();
    this.current=undefined;
  }

  dispose(){
    this.releaseSurfaces();
    this.layer.dispose();
    this.models.dispose();
    this.tree.dispose();
    this.sphere.dispose();
    this.background.geometry.dispose();
    this.background.material.dispose();
  }
}
