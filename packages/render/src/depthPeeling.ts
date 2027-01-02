import {Color,DepthTexture,FloatType,GreaterDepth,HalfFloatType,LessDepth,Line,Mesh,MeshBasicNodeMaterial,
  NearestFilter,NoBlending,OrthographicCamera,QuadMesh,RenderTarget,Scene,Vector2,Vector3,Vector4,type Camera,type Node,type NodeMaterial,type WebGPURenderer} from 'three/webgpu';
import {bool,depth,screenCoordinate,textureLoad,positionLocal,uniform,uniformArray,userData,output,vec4,select} from 'three/tsl';

export type Sheets=ReadonlyMap<Mesh,number>;

// Orthographic print captures can quantize two cubic sheets to the
// same f32 depth on opposite sides of a grazing contact. Reserve 1/8
// of the peel range for the slab |z-focus| <= 2^-16. The relative
// plane is formed on the CPU before adding the large eye translation.
// Do not warp analytic ray hits or mix coordinate systems within a pass.
const halfBand=1/16, slope=1-2*halfBand, reach=1/65536;
export function focusPlane(matrix:readonly number[],camera:OrthographicCamera,target:Vector3){
  const m=camera.matrixWorldInverse.elements;
  const x=-m[2],y=-m[6],z=-m[10];
  const axis=(i:number)=>x*matrix[i]+y*matrix[i+1]+z*matrix[i+2];
  return new Vector4(axis(0),axis(4),axis(8),x*(matrix[12]-target.x)+
    y*(matrix[13]-target.y)+z*(matrix[14]-target.z)).multiplyScalar(1/((camera.far-camera.near)*reach));
}

// The two targets exchange roles after each draw. No readback and no
// per-object render targets. Keep the true depth (also for analytic hits)
// so the final blend can test each sample against opaque geometry.
function buffer(opacities:number[],focus:ReturnType<typeof focusUniform>){
  const z=new DepthTexture(1,1,FloatType);
  const target=new RenderTarget(1,1,{type:HalfFloatType,depthTexture:z,minFilter:NearestFilter,magFilter:NearestFilter});
  const rgba=textureLoad(target.texture,screenCoordinate);
  const layer=textureLoad(z,screenCoordinate).r;
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false});
  // When both triangles share a render pass, QuadMesh.render() does not
  // install its clip-space vertex node. Use the same fullscreen geometry.
  material.vertexNode=vec4(positionLocal.xy,0,1);
  material.colorNode=rgba.rgb;
  // A negative half-float alpha is an exact sheet index. Varying
  // alpha (grid, fading planes) retains its unmodified positive value.
  const table=uniformArray<'float'>(opacities,'float');
  const index=rgba.a.negate().max(0);
  material.opacityNode=select(rgba.a.lessThan(0),table.element(index.toInt()),rgba.a);
  // Undo the monotone map before testing against opaque geometry.
  const fraction=layer.sub(focus.mul(slope)).sub(halfBand).div(halfBand+reach*slope).clamp(-1,1);
  material.depthNode=select(focus.lessThan(0),layer,layer.sub(fraction.add(1).mul(halfBand)).div(slope).clamp(0,1));
  material.maskNode=rgba.a.notEqual(0);
  const quad=new QuadMesh(material);
  return {target,layer,index,quad,dispose(){target.dispose();material.dispose();}};
}
const focusUniform=()=>uniform(-1);
type Buffer=ReturnType<typeof buffer>;
type Variant={version:number;passes:NodeMaterial[]};

// One instance per viewport, reusable across snapshot changes, selections
// and publication captures. Never install a peel shader on a shared material.
export class DepthPeeling{
  private buffers?:[Buffer,Buffer];
  private pair?:Scene;
  private readonly size=new Vector2();
  private readonly focus=focusUniform();
  private origin?:Vector3;
  private readonly plane=uniform(new Vector4()).onObjectUpdate(({object,camera})=>{
    if(object&&camera instanceof OrthographicCamera&&this.origin)
      return focusPlane(object.matrixWorld.elements,camera,this.origin);
  });
  private readonly opacities=Array<number>(129).fill(0);
  private readonly variants=new Map<NodeMaterial,Variant>();

  private material(source:NodeMaterial,pass:number,previous:Buffer){
    let variant=this.variants.get(source);
    if(!variant||variant.version!==source.version){
      variant?.passes.forEach(m=>m.dispose());
      this.variants.set(source,variant={version:source.version,passes:[]});
    }
    const slot=pass+(this.origin?5:0);
    let m=variant.passes[slot];
    if(!m){
      m=source.clone();
      m.contextNode=source.contextNode;
      m.blending=NoBlending;
      m.transparent=false;
      m.depthTest=m.depthWrite=true;
      m.depthFunc=pass>=3?LessDepth:GreaterDepth;
      // Use exactly the same f32 value for comparison and depth output.
      // The far clear value is 0. After a miss no further layer can pass.
      const original=(source.depthNode as typeof depth|null)??depth;
      const z=this.origin?original.mul(slope).add(
        this.plane.dot(vec4(positionLocal,1)).clamp(-1,1).add(1).mul(halfBand)):original;
      m.depthNode=z;
      // UserDataNode's declaration erases the input type to unknown.
      const rank=userData('peelRank','float') as unknown as Node<'float'>;
      if(!source.outputNode&&!source.fragmentNode){
        m.outputNode=vec4(output.rgb,select(rank.greaterThan(0),rank.negate(),output.a));
      }
      if(pass){
        // Equal f32 depths are common near tangencies. Strict hardware
        // depth testing picks the first draw, so resume after its rank.
        // Use the same monotone mapping in the two peel buffers.
        const tie=z.equal(previous.layer).and(previous.layer.greaterThan(0)).and(rank.greaterThan(previous.index));
        const nearer=z.lessThan(previous.layer).or(tie);
        m.maskNode=source.maskNode?nearer.and(source.maskNode as ReturnType<typeof bool>):nearer;
      }
      variant.passes[slot]=m;
    }
    m.opacity=source.opacity;
    return m;
  }

  render(gpu:WebGPURenderer,scene:Scene,camera:Camera,sheets:Sheets,markers?:Mesh,grid?:Mesh,target?:Vector3){
    const surfaces=new Map<Mesh,NodeMaterial>(),base:(Mesh|Line)[]=[],last:(Mesh|Line)[]=[];
    let count=0;
    scene.traverseVisible(o=>{
      if(!(o instanceof Mesh||o instanceof Line))return;
      const n=o===grid?1:o instanceof Mesh?sheets.get(o):undefined;
      if(n&&o instanceof Mesh){
        surfaces.set(o,o.material as NodeMaterial);
        count+=n;
      }else if(o===markers||o.userData.overlay||o.renderOrder>=12)last.push(o);
      else base.push(o);
    });
    if(!count){this.dispose();gpu.render(scene,camera);return;}
    const active=new Set(surfaces.values());
    for(const [m,v] of this.variants)if(!active.has(m)){
      v.passes.forEach(p=>p.dispose());this.variants.delete(m);
    }
    this.origin=undefined;
    this.focus.value=-1;
    if(target&&camera instanceof OrthographicCamera&&surfaces.size>1&&
      [...surfaces].every(([o,m])=>!m.depthNode&&!m.vertexNode&&!m.positionNode&&!('isInstancedMesh' in o))){
      camera.updateMatrixWorld();
      const distance=-target.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const focal=(distance-camera.near)/(camera.far-camera.near);
      if(focal>reach&&focal<1-reach){this.origin=target;this.focus.value=focal;}
    }
    const buffers=this.buffers??=[buffer(this.opacities,this.focus),buffer(this.opacities,this.focus)];
    const saved=new Map<Mesh,{order:number;rank:unknown}>();
    const initial=gpu.getRenderTarget(),background=scene.background;
    const color=gpu.getClearColor(new Color()),alpha=gpu.getClearAlpha(),clearDepth=gpu.getClearDepth();
    const clear=gpu.autoClear;
    const size=gpu.getDrawingBufferSize(this.size);
    for(const {target} of buffers)target.setSize(size.x,size.y);
    try{
      for(const o of last)o.visible=false;
      for(const o of surfaces.keys())o.visible=false;
      gpu.render(scene,camera);
      scene.background=null;
      for(const o of base)o.visible=false;
      let index=0;
      for(const [o,m] of surfaces){
        o.visible=true;
        saved.set(o,{order:o.renderOrder,rank:o.userData.peelRank});
        const tagged=surfaces.size>1&&index+1<this.opacities.length&&
          !m.opacityNode&&!m.outputNode&&!m.fragmentNode;
        const rank=tagged?++index:0;
        o.renderOrder=o.userData.peelRank=rank;
        if(rank)this.opacities[rank]=m.opacity;
      }
      gpu.setClearColor(0,0);
      // A patch has one sheet and a sphere has two. For very deep scenes
      // reserve the last pass for the frontmost remaining fragment.
      const passes=Math.min(count,32);
      // On the linear MSAA display target, B only samples peel A, never the
      // accumulated image. Draw A then B against the same opaque depth in
      // one pass before A is overwritten. Keep both distinct alpha blends.
      const paired=!target&&passes>1&&initial&&initial.samples>1&&initial.texture.type===HalfFloatType;
      if(paired&&!this.pair){
        buffers[1].quad.renderOrder=1;
        this.pair=new Scene().add(buffers[0].quad,buffers[1].quad);
      }
      for(let i=0;i<passes;i++){
        const next=buffers[i%2],previous=buffers[1-i%2];
        const front=i>0&&i===passes-1;
        const pass=i===0?0:(front?3:1)+i%2;
        for(const [o,m] of surfaces)o.material=this.material(m,pass,previous);
        gpu.autoClear=true;
        gpu.setClearDepth(front?1:0);
        gpu.setRenderTarget(next.target);
        gpu.render(scene,camera);
        if(paired&&i%2===0&&i+1<passes)continue;
        gpu.setRenderTarget(initial);
        gpu.autoClear=false;
        if(paired&&i%2===1)gpu.render(this.pair!,next.quad.camera);
        else next.quad.render(gpu);
      }
      if(last.length){
        for(const o of surfaces.keys())o.visible=false;
        for(const o of last)o.visible=true;
        gpu.render(scene,camera);
      }
    }finally{
      for(const [o,m] of surfaces){o.visible=true;o.material=m;}
      for(const [o,{order,rank}] of saved){
        o.renderOrder=order;
        if(rank===undefined)delete o.userData.peelRank;
        else o.userData.peelRank=rank;
      }
      for(const o of base)o.visible=true;
      for(const o of last)o.visible=true;
      scene.background=background;
      gpu.setRenderTarget(initial);
      gpu.autoClear=clear;
      gpu.setClearColor(color,alpha);
      gpu.setClearDepth(clearDepth);
    }
  }
  dispose(){
    this.origin=undefined;
    this.pair?.clear();
    this.pair=undefined;
    this.buffers?.forEach(b=>b.dispose());
    this.buffers=undefined;
    for(const v of this.variants.values())v.passes.forEach(m=>m.dispose());
    this.variants.clear();
  }
}
