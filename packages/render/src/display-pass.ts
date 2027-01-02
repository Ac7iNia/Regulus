import {ColorManagement,HalfFloatType,RenderPipeline,RenderTarget,Vector2,Vector4,type WebGPURenderer} from 'three/webgpu';
import {screenUV,texture} from 'three/tsl';

// A normal screen render converts the renderer's linear image to the
// canvas colour space. Converting after every transparent layer repeats
// the same full-screen draw, although only the last result is presented.
// Accumulate the unchanged passes in a linear MSAA target, then run the
// renderer's output transform exactly once. Publication owns its targets.
export class DisplayPass{
  private readonly size=new Vector2();
  private readonly viewport=new Vector4();
  private buffers?:{target:RenderTarget;pipeline:RenderPipeline};

  draw(gpu:WebGPURenderer,paint:()=>void){
    if(gpu.getRenderTarget()||gpu.getOutputRenderTarget()||!gpu.needsFrameBufferTarget||
        gpu.getScissorTest()||!gpu.autoClear||gpu.getOutputBufferType()!==HalfFloatType)
      return paint();
    const {x:w,y:h}=gpu.getDrawingBufferSize(this.size);
    const rect=gpu.getViewport(this.viewport).multiplyScalar(gpu.getPixelRatio());
    // Cap the extra resident attachment (RGBA16F, depth, MSAA and resolve).
    // Subviewports and oversized displays retain the normal screen path.
    if(rect.x||rect.y||Math.floor(rect.z)!==w||Math.floor(rect.w)!==h||
        12*(gpu.samples+1)*w*h>128*1024*1024){
      this.dispose();
      return paint();
    }
    if(this.buffers&&this.buffers.pipeline.renderer!==gpu)this.dispose();
    if(!this.buffers){
      const target=new RenderTarget(w,h,{type:HalfFloatType,
        samples:gpu.samples,depthBuffer:gpu.depth,stencilBuffer:gpu.stencil,generateMipmaps:false});
      target.texture.colorSpace=ColorManagement.workingColorSpace;
      this.buffers={target,pipeline:new RenderPipeline(gpu,texture(target.texture,screenUV))};
    }
    const {target,pipeline}=this.buffers;
    target.setSize(w,h);
    target.viewport.copy(rect);
    const {autoClear,toneMapping,outputColorSpace}=gpu,xr=gpu.xr.enabled;
    try{
      gpu.setRenderTarget(target);
      paint();
      gpu.setRenderTarget(null);
      gpu.autoClear=false;
      pipeline.render();
    }finally{
      gpu.setRenderTarget(null);
      gpu.autoClear=autoClear;
      gpu.toneMapping=toneMapping;
      gpu.outputColorSpace=outputColorSpace;
      gpu.xr.enabled=xr;
    }
  }
  dispose(){
    if(!this.buffers)return;
    this.buffers.pipeline.dispose();
    this.buffers.target.dispose();
    this.buffers=undefined;
  }
}
