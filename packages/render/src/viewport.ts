import {samplingProjection} from './cameraScale.ts';
import {graphiteInk} from './drawingInk';
import {type CameraGuide} from './cameraGuides';
import {pieceSelected} from './preselection';
import {type SnapProbe,type GridSnap,type ConstructionGuide} from './constructionGuide.ts';
import {pointGuide} from './pointGuide.ts';
import {DepthPeeling} from './depthPeeling.ts';
import {DisplayPass} from './display-pass.ts';
import {type PublicationArt,type PublicationOptions,type PublicationInfo,type PublicationFrame} from './publication.ts';
import {ArtStudio} from './artStudio.ts';
import {previewArt} from './surfaceMaterials.ts';
import {clippingBox} from './surface-style';
import {idealMarkerLayer,type IdealMarker} from './ideal-markers';
import {selectionArrowLayer,type ObstacleRect} from './selectionArrow.ts';
import {initialViewOptions,type CameraState,type FrameDirection} from '@projective3d/contracts';
import {Color,DirectionalLight,PerspectiveCamera,OrthographicCamera,Scene,WebGPURenderer} from 'three/webgpu';
import {lambert} from './surface-light.ts';
import {pointRadius} from './screen-size';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import type {PointerSample} from '@projective3d/interaction';
import type {DisplayPoint,DisplaySnapshot,DisplaySegment,DisplaySpaceGrid,DisplayVector3,DragMode,ViewOptions,ViewportStatus,PowerPreference} from '@projective3d/contracts';
import {type WorkPlane} from './workPlane.ts';
import {passThroughSurfaces} from './pickLayers.ts';
import {generatorLayer,type GeneratorLine} from './generatorLayer.ts';
import {viewportCamera} from './viewportCamera.ts';
import {viewportLabels} from './viewportLabels.ts';
export {geometryLabel,labelDrag,pointOutline,setGeometryLabel,setLabelHighlight} from './geometryLabel.ts';
import {viewportBatches} from './viewportBatches.ts';
import {viewportPublication} from './viewportPublication.ts';
import {viewportPicking} from './viewportPicking.ts';
export type {ChartProjection} from './chartProjection.ts';
export {chartSnapshots} from './chartSnapshot.ts';
export {projectiveScene} from './projectiveScene.ts';
export {pointFacets,hollowRadius} from './pointGlyph.ts';
export {createPlaneGpu,type PlaneGpu,type PlaneGpuFrame,type PlaneGpuPrimitive} from './planeGpu.ts';
export {graphiteInk};
export {extendPick,pickChoices,pieceOwners,pieceSelected,referencePick} from './preselection';
export {pointGuide,pointRadius};
export {guidePaths,snapDistance,type SnapProbe} from './constructionGuide.ts';
export {createGuideLayer,sheetGridHit,gridStep,gridPosition,type GridSnap,type ConstructionGuide,type GuideStroke} from './constructionGuide.ts';
export type {PublicationOptions,PublicationArt,PublicationInfo,PublicationFrame,PublicationLabel} from './publication.ts';
export {rasterSize,stageDisplayPoint,publicationArtBackground} from './publication.ts';
export {publicationMarkers} from './publicationMarkers.ts';
export {sheetProjection} from './cameraScale.ts';
export {idealMarkerLayer,selectionArrowLayer};
export type {ObstacleRect};
export type {IdealMarker} from './ideal-markers';
export {passThroughSurfaces};
export {planeChoices} from './pickLayers.ts';
export {generatorLayer};
export type {WorkPlane,GeneratorLine};
export type SphereGrid={visible:boolean;ball?:{center:DisplayVector3;radius:number}};

export interface Viewport {
  setGenerators(lines:readonly GeneratorLine[],choose?:(id:string)=>void):void;
  setWorkPlane(plane?:WorkPlane):void;
  setSphereGrid(grid?:SphereGrid):void;
  lookAlong(direction:DisplayVector3,target:DisplayVector3):void;
  orbitAt(target:DisplayVector3):void;
  /** Diagnostic only. Never wait on the GPU in the normal interaction loop. */
  submittedResources():Promise<number|undefined>;
  publicationInfo():PublicationInfo|undefined;
  watchPublication(listener:()=>void):()=>void;
  capture(options:PublicationOptions):PublicationFrame;
  captureVector?:import('./publicationJob.ts').CaptureVector;
  captureDetailed?(options:PublicationOptions,refine:(snapshot:DisplaySnapshot,focus:import('@projective3d/contracts').SurfaceFocus,radius:number)=>
    Promise<DisplaySnapshot|undefined>,signal:AbortSignal):Promise<PublicationFrame>;
  setOptions(options: ViewOptions): void;
  setDarkCanvas(enabled:boolean):void;
  setCameraGuides?(guides:readonly CameraGuide[],pick:(id:string)=>void):void;
  setSnapshot(snapshot: DisplaySnapshot): void;
  setTraces?(pictures:readonly DisplaySnapshot[]):void;
  setLinePreview?(edge?:DisplaySegment,replace?:string):void;
  setSpaceGrid?(rows?:DisplaySpaceGrid):void;
  setIdealMarkers(markers:readonly IdealMarker[],pick:(marker:IdealMarker)=>void):void;
  setSelection(id: string | null, mode: DragMode, reveal?:boolean): void;
  setPreselection(id:string|null):void;
  setStylePreview(enabled:boolean):void;
  setConstructionSelection(ids:readonly string[]):void;
  setCayleyPreview(point?:DisplayVector3,ids?:readonly string[]):void;
  setDragPreview(id:string,position:DisplayVector3|null,untilRevision?:number):void;
  setGridSnap(mode:GridSnap):void;
  setObstacleRects(rects:readonly ObstacleRect[]):void;
  resetCamera(): void;
  cameraState():CameraState|undefined;
  restoreCamera(state:CameraState):void;
  alignAxis(axis:number):void;
  focusObject(id:string):void;
  zoomBy(factor:number):void;
  setPreview(position:DisplayVector3|null,vertical?:boolean,guide?:ConstructionGuide):void;
  dispose(): void;
}
export type ConstructionSample=PointerSample&{
  base?:{id:string;point?:(ignoreSnap:boolean)=>DisplayVector3|undefined;grid:boolean};
  distance?:SnapProbe['distance'];
  exact?():boolean;
  snapGrid?:(p:DisplayVector3,stage:DragMode)=>DisplayVector3|undefined};
export type PickCandidates=(at:{clientX:number;clientY:number},ids:readonly string[],confirm:(id:string)=>void)=>void;
export interface ViewportInteraction {
  axisName?(index:number):string;
  preselect?(id:string|null):void;
  onHoverTarget?(hit:{id:string;x:number;y:number}|null):void;
  apexDrag?:import('@projective3d/interaction').PointInteractionOptions['apexDrag'];
  hiddenCarrier?(id:string,revision:number):DisplaySnapshot|undefined;
  chooseCandidates?:PickCandidates;
  precise?(ids:readonly string[],probe:SnapProbe,click:boolean):boolean;
  acceptsHit?(id:string,alt:boolean):boolean;
  locked?(id:string):boolean;
  extendSelection?(id:string):void;
  toggleReference?(id:string):void;
  multiple?():boolean;
  cameraChanged?():void;
  samplingRange?(radius:number,pixelsPerUnit:number,center:DisplayVector3,clip?:readonly number[],viewport?:readonly [number,number]):void;
  requestPickDetail?(id:string,center:DisplayVector3,revision:number):void;
  orientation?(matrix:readonly number[]):void;
  mode(id: string): DragMode;
  preserveSelectionOnDrag?(id:string):boolean;
  select(id: string|null): void;
  labelContent?(text:string):Node|undefined;
  labelMove?(id:string,offset:readonly [number,number],direction?:FrameDirection):void;
  rename?(id:string,at:MouseEvent):void;
  toggle(id: string): void;
  traceInput?:import('@projective3d/interaction').PointInteractionOptions['traceInput'];
  tracing?():boolean;
  begin(id: string,point:DisplayPoint): void;
  move(id: string, position: DisplayVector3, mode: DragMode): void;
  end(cancel: boolean): void;
  error(message: string): void;
  toolActive?():boolean;
  pointer?(sample:ConstructionSample,click:boolean,alt?:boolean):void;
  leaveConstruction?():void;
}

// One mutable view per canvas. Subsystems read live camera and snapshot
// references even after a projection change or a publication pass.
function createViewState(host:HTMLElement,snapshot:DisplaySnapshot,invalidate:()=>void,interaction?:ViewportInteraction){
  const scene = new Scene();
  const paper=new Color('#ffffff'),graphite=new Color('#33363a');
  scene.background = paper;
  const camera = new PerspectiveCamera(42, 1, 0.05, 150);
  camera.up.set(0, 0, 1);
  const light = new DirectionalLight(0xffffff, lambert.intensity);
  light.position.set(...lambert.position);
  scene.add(light);
  const view={host,snapshot,interaction,scene,graphite,paper,invalidate,
    camera:camera as PerspectiveCamera|OrthographicCamera,width:1,height:1,options:initialViewOptions,
    controls:undefined as OrbitControls|undefined,renderer:undefined as WebGPURenderer|undefined,
    device:undefined as GPUDevice|undefined,initialized:false,ready:false,disposed:false,
    workPlane:undefined as WorkPlane|undefined,sphereGrid:undefined as SphereGrid|undefined,
    guide:undefined as ConstructionGuide|undefined,gridSnap:"none" as GridSnap,
    currentSnapshot:snapshot,owners:new Map<string,string>(),passThrough:new Set<string>(),
    publishing:false,printRim:false,hover:null as string|null,selectedId:null as string|null,constructionSelection:new Set<string>(),
    selectedMode:"horizontal" as DragMode,stylePreview:false,
    dragPreview:null as {id:string;position:DisplayVector3;untilRevision:number}|null,
  };
  const inside=(p:readonly number[])=>view.options.region==='unlimited'||p.every(v=>Math.abs(v)<=(view.options.regionSize??10)+1e-6);
  const inSelection=(id:string)=>pieceSelected(id,view.selectedId,view.constructionSelection,view.owners);
  const isSelected=(id:string)=>!view.stylePreview&&inSelection(id);
  const hasSky=()=>view.options.environment?.preview!=='geometry'&&!!view.options.environment?.sky&&view.options.environment.sky!=='studio';
  return Object.assign(view,{inside,inSelection,isSelected,hasSky});
}
export type ViewportState=ReturnType<typeof createViewState>;

/** Owns all graphics resources. React only mounts, configures and disposes this. */
export function createViewport(
  host: HTMLElement,
  snapshot: DisplaySnapshot,
  onStatus: (status: ViewportStatus) => void,
  interaction?: ViewportInteraction,
  powerPreference:PowerPreference='auto',
): Viewport {
  const view=createViewState(host,snapshot,invalidate,interaction);
  const {scene,hasSky,isSelected}=view;
  let frame:number|undefined;
  let picking:ReturnType<typeof viewportPicking>|undefined;
  const peeling=new DepthPeeling();
  const displayPass=new DisplayPass();
  let studio:ArtStudio|undefined;
  function releaseStudio(){studio?.dispose();studio=undefined;}
  const navigation=viewportCamera(view,()=>publishSize());
  const annotations=viewportLabels(view,p=>batches.snapVisible(p),()=>batches.preview.visible);
  const batches=viewportBatches(view,annotations,navigation.revealSelection,peeling,releaseStudio);
  const {updateScreenGeometry,updateSelection,background,axes,faces,analyticFaces,objects,setSnapshot,
    faceMeshes,surfaceMeshes,quadrics,mapMeshes}=batches;
  const {overlay,updateLabels}=annotations;
  const output=viewportPublication(view,batches,annotations,draw);
  const {capture,publishSize,publication}=output;
  function draw(gpu:WebGPURenderer,art:PublicationArt|undefined=view.options.environment?.preview==='art'?previewArt:undefined){
    const {markers,layers,liveMaterials}=batches;
    const render=()=>layers.render(gpu,scene,view.camera,faces.visible,markers,
      sheets=>peeling.render(gpu,scene,view.camera,sheets,markers,batches.gridMesh,view.publishing?view.controls?.target:undefined));
    if(!art&&!(liveMaterials&&faces.visible)&&!hasSky()){
      if(!view.publishing){
        if(faces.visible&&layers.needsPeeling&&view.currentSnapshot.maps?.some(m=>m.kind==='surface'))
          return displayPass.draw(gpu,render);
        displayPass.dispose();
      }
      return render();
    }
    if(!view.publishing)displayPass.dispose();
    studio??=new ArtStudio();
    studio.render(gpu,scene,view.camera,art,view.currentSnapshot,{faceMeshes,surfaceMeshes,quadrics,mapMeshes},
      view.width,view.height,view.camera.position.distanceTo(view.controls?.target??scene.position),
      view.options.region==='unlimited'?Infinity:view.options.regionSize??10,render,view.options.environment,
      id=>isSelected(id)?'selected':
        !view.stylePreview&&view.hover!==null&&(view.hover===id||view.hover===view.owners.get(id))?'hover':undefined,
      faces.visible&&(!!art||liveMaterials));
  }
  function fail(error: unknown) {
    if (view.disposed) return;
    view.ready = false;
    publishSize();
    onStatus({ state: 'error', message: error instanceof Error ? error.message : String(error) });
  }
  function invalidate() {
    if (view.disposed || !view.ready || frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (view.disposed || !view.ready || !view.renderer) return;
      try {
        updateScreenGeometry();draw(view.renderer);
        updateLabels();
      } catch (error) { fail(error); }
    });
  }
  async function initialize() {
    onStatus({ state: 'initializing' });
    try {
      if (!window.isSecureContext || !navigator.gpu) {
        throw new Error('当前环境没有提供 WebGPU. 请用支持 WebGPU 的桌面浏览器打开 localhost, 并检查图形驱动与硬件加速.');
      }
      const adapter = await navigator.gpu.requestAdapter(powerPreference==='auto'?{}:{powerPreference});
      if (view.disposed) return;
      if (!adapter) throw new Error('未找到可用的 WebGPU 适配器. 请检查图形驱动与浏览器硬件加速.');
      view.device = await adapter.requestDevice();
      if (view.disposed) { view.device.destroy(); return; }
      // Explicit device acquisition prevents silent adapter fallback.
      view.renderer = new WebGPURenderer({ antialias:true,alpha:true,device:view.device });
      view.renderer.onDeviceLost = info => fail(new Error(`WebGPU 设备已断开: ${info.message}. 请重新加载页面.`));
      await view.renderer.init();
      view.initialized = true;
      if (view.disposed) { releaseRenderer(); return; }
      view.camera.coordinateSystem=view.renderer.coordinateSystem;
      view.camera.updateProjectionMatrix();
      if (!('isWebGPUBackend' in view.renderer.backend) || !view.renderer.backend.isWebGPUBackend) {
        throw new Error('WebGPU 初始化失败. 本版本未启用 WebGL 回退.');
      }
      const canvas=view.renderer.domElement;
      const controls=navigation.attach(view.renderer);
      if(interaction)picking=viewportPicking(view,batches,interaction,canvas,controls);
      canvas.setAttribute('aria-label', '三维绘图视图, 左键旋转, 中键或右键平移, 滚轮缩放, 按住 Shift 精细拖动');
      canvas.setAttribute('role', 'img');
      host.append(canvas,overlay);
      navigation.resize();navigation.restorePending();navigation.revealSelection();
      // Compile and draw before reporting readiness, so shader failures are visible.
      await view.renderer.compileAsync(scene, view.camera);
      if (view.disposed) return;
      view.ready = true;
      updateScreenGeometry();draw(view.renderer);
      canvas.dataset.backend='WebGPU';
      updateLabels();
      publishSize();
      const info=adapter.info;
      onStatus({ state: 'ready', backend: 'WebGPU',adapter:info.description||[info.vendor,info.architecture].filter(Boolean).join(' ')||'浏览器未提供显卡名称' });
    } catch (error) {
      picking?.dispose();picking=undefined;navigation.dispose();
      view.renderer?.domElement.remove();
      overlay.remove();
      releaseRenderer();
      fail(error);
    }
  }
  function releaseRenderer() {
    const previous = view.renderer;
    const previousDevice = view.device;
    view.renderer = undefined;
    view.device = undefined;
    if (previous) previous.onDeviceLost = () => {};
    // dispose is asynchronous in Three.js r187, including a failed init.
    if (previous) void previous.dispose().catch(() => {}).finally(() => previousDevice?.destroy());
    else previousDevice?.destroy();
  }
  setSnapshot(snapshot);
  void initialize();
  return {
    async submittedResources(){
      if(!view.ready||!view.device||!view.renderer)return;
      await view.device.queue.onSubmittedWorkDone();
      return view.renderer?.info.memory.total;
    },
    setSnapshot(next){
      if(next!==batches.sourceSnapshot)picking?.clearCycle();
      setSnapshot(next);
    },
    capture,captureVector:output.captureVector,publicationInfo:publication.read,watchPublication:publication.watch,
    async captureDetailed(options,refine,signal){
      const saved=batches.sourceSnapshot;
      if(!saved.maps?.length||!view.controls)return capture(options);
      const w=view.width*options.scale,h=view.height*options.scale;
      const project=()=>samplingProjection(view.camera,view.controls!.target,w,h);
      const {radius,scale,center,clip}=project();
      const scope=view.options.region==='unlimited'?radius:view.options.regionSize??10;
      // The crop selects a subrectangle of the original projection. It
      // does not change world scale or the optical centre of the camera.
      const next=await refine(saved,{center,clip,viewport:[w,h],unitsPerPixel:1/scale},scope);
      signal.throwIfAborted();
      if(view.disposed||batches.sourceSnapshot!==saved||w!==view.width*options.scale||h!==view.height*options.scale||
        project().clip.some((x,i)=>x!==clip[i]))throw new Error('视图已变化, 请重新导出');
      if(!next)return capture(options);
      try{
        setSnapshot(next);
        return capture(options);
      }finally{
        setSnapshot(saved);
      }
    },
    ...navigation.api,...batches.api,...annotations.api,
    setDarkCanvas(enabled){background(enabled);updateSelection();invalidate();},
    setPreselection(id){if(view.hover!==id){view.hover=id;updateSelection();invalidate();}},
    setStylePreview(enabled){if(view.stylePreview!==enabled){view.stylePreview=enabled;updateSelection();invalidate();}},
    setSelection(id,mode,reveal=true){
      if(id!==view.selectedId)navigation.prepareReveal(reveal?id:null);
      view.selectedId=id;navigation.revealSelection();view.selectedMode=mode;updateSelection();invalidate();
    },
    setConstructionSelection(ids){view.constructionSelection=new Set(ids);updateSelection();invalidate();},
    setOptions(next) {
      if(view.options!==next)picking?.clearCycle();
      navigation.projection(next);
      const boundsChanged=view.options.fadeCenter!==next.fadeCenter||view.options.surfaceTexture!==next.surfaceTexture||view.options.faces!==next.faces||
        view.options.lineGaps!==next.lineGaps||view.options.hiddenLines!==next.hiddenLines||view.options.region!==next.region||view.options.regionSize!==next.regionSize||
        view.options.environment?.preview!==next.environment?.preview;
      view.options = next;
      objects.enabled=next.region!=='unlimited';
      objects.clippingPlanes=clippingBox(next.regionSize??10);
      if(boundsChanged)setSnapshot(batches.sourceSnapshot);else updateSelection();
      axes.visible = next.axes;
      faces.visible = next.faces;analyticFaces.visible=next.faces;
      publishSize();
      invalidate();
    },
    dispose(){
      if(view.disposed)return;
      view.disposed=true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      picking?.dispose();output.dispose();releaseStudio();peeling.dispose();displayPass.dispose();
      batches.dispose();annotations.dispose();navigation.dispose();
      view.renderer?.domElement.remove();
      // Pending initialization remains responsible for its own renderer.
      if(view.initialized)releaseRenderer();
    },
  };
}
