import {DepthTexture,FloatType,Line2NodeMaterial,MeshBasicNodeMaterial,RenderTarget,Vector2,
  type Camera,type Material,type Scene,type WebGPURenderer} from 'three/webgpu';
import {attribute,bool,clipSpace,mix,screenCoordinate,screenDPR,screenSize,select,textureLoad,vec2} from 'three/tsl';

// Each ribbon is wider than its mathematical line. Project back onto the
// finite centre segment (also on its round caps) before sampling the sheet.
// The dash frame and interval are in CSS pixels, depth texels are physical.
function frontDepth(texture:DepthTexture){
  const frame=attribute('dashFrame','vec4'),interval=attribute('dashParams','vec4').zw;
  const pixel=screenCoordinate.div(screenDPR),normal=vec2(frame.y.negate(),frame.x);
  const arc=pixel.dot(frame.xy).add(frame.z);
  const center=pixel.sub(normal.mul(pixel.dot(normal).add(frame.w)))
    .add(frame.xy.mul(arc.clamp(interval.x,interval.y).sub(arc)));
  // Depth is affine on a projected triangle. Interpolate at the subpixel
  // centre instead of rounding onto the wrong side of a steep sheet.
  const p=center.mul(screenDPR).sub(.5).clamp(vec2(0),screenSize.sub(1));
  const base=p.floor(),f=p.fract();
  const z=(x:number,y:number)=>textureLoad(texture,base.add(vec2(x,y)).min(screenSize.sub(1))).r;
  const a=z(0,0),b=z(1,0),c=z(0,1),d=z(1,1);
  const gradient=vec2(mix(b.sub(a),d.sub(c),f.y),mix(c.sub(a),d.sub(b),f.x));
  return {center:mix(mix(a,b,f.x),mix(c,d,f.x),f.y),
    change:gradient.dot(screenCoordinate.sub(center.mul(screenDPR))),
    near:a.min(b).min(c).min(d),far:a.max(b).max(c).max(d)};
}

type Ink=Line2NodeMaterial|MeshBasicNodeMaterial;
// One front-depth target for all groups in a viewport. The regular materials
// remain usable when faces are off or the group has no blocking surfaces.
export class StrokeDepth{
  private readonly texture=new DepthTexture(1,1,FloatType);
  private readonly target=new RenderTarget(1,1,{depthTexture:this.texture});
  private readonly front=frontDepth(this.texture);
  private readonly size=new Vector2();
  private readonly variants=new Map<Ink,{ink:Ink;version:number;contact:boolean;release:()=>void}>();

  capture(gpu:WebGPURenderer,scene:Scene,camera:Camera){
    const previous=gpu.getRenderTarget(),size=gpu.getDrawingBufferSize(this.size);
    this.target.setSize(size.x,size.y);
    try{
      gpu.setRenderTarget(this.target);
      gpu.render(scene,camera);
    }finally{gpu.setRenderTarget(previous);}
  }

  material(source:Material|Material[],hidden:boolean,contact=false){
    if(!(source instanceof Line2NodeMaterial||source instanceof MeshBasicNodeMaterial))
      throw new Error('Unsupported stroke material');
    let cached=this.variants.get(source);
    if(!cached||cached.version!==source.version||cached.contact!==contact){
      cached?.release();
      // Line2.copy enumerates the deprecated lineColorNode alias. Only
      // transfer the fields used by the custom ribbon vertex shader.
      const ink=source instanceof Line2NodeMaterial?new Line2NodeMaterial({
        alphaToCoverage:source.alphaToCoverage,transparent:source.transparent,
        depthWrite:source.depthWrite,opacity:source.opacity
      }):source.clone();
      ink.vertexNode=source.vertexNode;
      ink.opacityNode=source.opacityNode;
      ink.depthNode=source.depthNode;
      ink.contextNode=source.contextNode;
      const z=(source.depthNode as typeof clipSpace.x|null)??clipSpace.z.div(clipSpace.w);
      // Raster interpolation and the division above can round in opposite
      // directions on coincident primitives. Allow a few f32 depth ulps.
      const ulps=4*2**-24;
      const covered=z.greaterThan(this.front.center.add(ulps));
      if(contact){
        // Only move a ribbon edge when the centre touches the front sheet.
        // The four samples bound the local slope. A silhouette bordering
        // the clear value, or the back arc of a solid, cannot opt in.
        const raw=clipSpace.z.div(clipSpace.w);
        const touches=covered.not().and(this.front.far.lessThan(1))
          .and(raw.greaterThanEqual(this.front.near.sub(ulps)))
          .and(raw.lessThanEqual(this.front.far.add(ulps)));
        // A different object may occlude just the edge. Never pull it
        // forward beyond the local tangent extrapolated from the centre.
        const tangent=raw.add(this.front.change);
        const edge=textureLoad(this.texture,screenCoordinate).r.max(tangent);
        ink.depthNode=select(touches,z.min(edge.sub(ulps).max(0)),z);
        ink.maskNode=source.maskNode;
      }else{
        const keep=hidden?covered:covered.not();
        ink.maskNode=source.maskNode?keep.and(source.maskNode as ReturnType<typeof bool>):keep;
        ink.depthTest=!hidden;
      }
      const release=()=>{
        source.removeEventListener('dispose',release);
        this.variants.delete(source);
        ink.dispose();
      };
      source.addEventListener('dispose',release);
      this.variants.set(source,cached={ink,version:source.version,contact,release});
    }
    cached.ink.color.copy(source.color);
    if(source instanceof Line2NodeMaterial&&cached.ink instanceof Line2NodeMaterial)cached.ink.linewidth=source.linewidth;
    return cached.ink;
  }

  dispose(){
    for(const v of this.variants.values())v.release();
    this.target.dispose();
  }
}
