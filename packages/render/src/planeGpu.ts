import type {LineStyle,PointShape} from '@projective3d/contracts';
import {OrthographicCamera,Scene,WebGPURenderer} from 'three/webgpu';
import {planeBatches} from './planeGpuBatches.ts';
type XY=readonly [number,number];
type Wire={x:number;y:number;spacing:number;lineStyle?:LineStyle};
export type PlaneGpuPrimitive={color:string;opacity?:number}&(
  |{kind:'path';d:string;width:number;lineStyle?:LineStyle}
  |{kind:'circle';x:number;y:number;r:number;width:number;lineStyle?:LineStyle}
  |{kind:'fill';d:string;wire?:Wire}
  |{kind:'polygon';points:readonly XY[];wire?:Wire}
  |{kind:'point';x:number;y:number;r:number;shape?:PointShape;facets?:readonly {color:string;path:readonly XY[]}[]}
);
export interface PlaneGpuFrame{
  width:number;height:number;dark:boolean;items:readonly PlaneGpuPrimitive[];
  /** Separate immutable line and fill layer for point-only previews. */
  base?:readonly PlaneGpuPrimitive[];
  /** Projected point history. Only the last block changes on append. */
  history?:readonly (readonly PlaneGpuPrimitive[])[];
}
export interface PlaneGpu{
  draw(frame:PlaneGpuFrame):boolean;
  dispose():void;
}

// Effect replay can request two devices for the same still-mounted canvas.
// The abandoned request must never configure the live canvas context.
const opening=new WeakMap<HTMLCanvasElement,symbol>();
// The plane camera projects distances in CSS pixels. The host provides the
// plane-to-pixel transform once, shared with picking and vector publication.
export async function createPlaneGpu(canvas:HTMLCanvasElement,fallback:()=>void):Promise<PlaneGpu>{
  const token=Symbol();
  opening.set(canvas,token);
  const adapter=await navigator.gpu?.requestAdapter();
  if(!adapter)throw new Error('未找到平面视图的 WebGPU 适配器');
  if(opening.get(canvas)!==token)throw new Error('平面视图已重新初始化');
  const device=await adapter.requestDevice();
  if(opening.get(canvas)!==token){device.destroy();throw new Error('平面视图已重新初始化');}
  let renderer:WebGPURenderer|undefined,batches:ReturnType<typeof planeBatches>|undefined;
  let closed=false,ready=false;
  function dispose(){
    if(closed)return;
    closed=true;
    device.removeEventListener('uncapturederror',fail);
    batches?.dispose();batches=undefined;
    if(renderer){
      renderer.onDeviceLost=()=>{};
      void renderer.dispose().catch(()=>{}).finally(()=>device.destroy());
      renderer=undefined;
    }else device.destroy();
  }
  function fail(){
    if(closed)return;
    dispose();
    if(ready)fallback();
  }
  try{
    const gpu=renderer=new WebGPURenderer({canvas,device,antialias:true,alpha:true});
    gpu.onDeviceLost=fail;
    device.addEventListener('uncapturederror',fail);
    await gpu.init();
    if(closed||!('isWebGPUBackend' in gpu.backend)||!gpu.backend.isWebGPUBackend)
      throw new Error('平面视图的 WebGPU 初始化失败');
    const scene=new Scene(),camera=new OrthographicCamera(0,1,0,1,.1,4);
    camera.position.z=1;
    camera.coordinateSystem=gpu.coordinateSystem;
    camera.updateProjectionMatrix();
    gpu.setClearColor(0,0);
    batches=planeBatches(scene);
    await gpu.compileAsync(scene,camera);
    if(closed)throw new Error('平面绘制资源不可用');
    ready=true;
    let w=0,h=0,ratio=0;
    function draw(frame:PlaneGpuFrame){
      const gpu=renderer;
      const {width,height}=frame;
      if(!gpu||!batches||closed||!(width>0&&height>0&&Number.isFinite(width+height)))return false;
      try{batches.update(frame);}catch{return false;}
      try{
        const dpr=Math.min(3,window.devicePixelRatio||1);
        if(w!==width||h!==height||ratio!==dpr){
          w=width;h=height;ratio=dpr;
          gpu.setDrawingBufferSize(w,h,dpr);
          camera.right=w;camera.bottom=h;camera.updateProjectionMatrix();
        }
        gpu.render(scene,camera);
        return !closed;
      }catch{fail();return false;}
    }
    return {draw,dispose};
  }catch(error){dispose();throw error;}
}
