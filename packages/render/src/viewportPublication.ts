import {coverageKey,coverageSlot} from './publicationReuse.ts';
import {publicationMarkers} from './publicationMarkers.ts';
import {ownProjection} from './publicationPacked.ts';
import {freezeCamera,paperProjection,projectInWorker,type CaptureVector} from './publicationJob.ts';
import {graphiteInk} from './drawingInk';
import {checkPublication,copyFrame,labelPosition,publicationSource,rasterCrop,type PublicationArt,type PublicationOptions,type PublicationFrame} from './publication.ts';
import {projectLinework} from './publicationLines';
import {illustration} from './publicationProjection';
import {artSnapshot} from './artScene.ts';
import {WebGPURenderer} from 'three/webgpu';
import {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {strokePositions} from './strokes.ts';
import {patternBuffers} from './strokePatterns.ts';
import {publicationCircle} from './publicationDetail.ts';
import type {ViewportState} from './viewport.ts';
import type {viewportBatches} from './viewportBatches.ts';
import type {viewportLabels} from './viewportLabels.ts';

export function viewportPublication(view:ViewportState,batches:ReturnType<typeof viewportBatches>,
  annotations:ReturnType<typeof viewportLabels>,draw:(gpu:WebGPURenderer,art?:PublicationArt)=>void){
  const {interaction,hasSky,scene,graphite}=view;
  const {axes,plane,preview,axisLines,gridSpacing,background,setupLayers,updateSelection,updateScreenGeometry}=batches;
  const {labels,projected,labelVisible,updateLabels}=annotations;
  const publication=publicationSource();
  function publishSize(){
    publication.update(view.ready&&view.device&&!view.disposed?{width:view.width,height:view.height,maxDimension:view.device.limits.maxTextureDimension2D,options:view.options}:undefined);
  }
  function collectLabels(settings:PublicationOptions){
    const names=publicationMarkers(view.camera,view.width,view.height,
      view.options.region==='unlimited'?Infinity:view.options.regionSize??10,
      view.currentSnapshot.points,annotations.idealMarkers,settings);
    for(const item of labels){
      projected.copy(item.position).project(view.camera);
      if(!labelVisible(item,settings.labels,settings.axes,false))continue;
      const color=settings.art?.preset==='mint'&&!settings.transparent?
        graphiteInk(item.element.style.getPropertyValue('--label-ink')):item.element.style.color;
      names.push({text:item.text,color,axis:item.axis,objectId:item.id,direction:item.direction,
        ...labelPosition(projected.x,projected.y,item.offset,view.width,view.height,settings.crop)});
    }
    return names;
  }

  const outlines=coverageSlot();
  let active:AbortController|undefined;
  const captureVector:CaptureVector=async(settings,refine,signal,progress)=>{
    signal.throwIfAborted();
    checkPublication(view.currentSnapshot.points,!!interaction?.toolActive?.()||!!view.guide||preview.visible);
    if(!publication.read()||annotations.dragging||view.dragPreview)throw Error('请等待当前视图更新完成');
    const {width,height,options}=view,{crop,scale,pointScale}=settings;
    const saved=batches.sourceSnapshot,target=(view.controls?.target??scene.position).clone();
    const {focus,radius}=paperProjection(view.camera,target,width,height,crop,scale);
    const camera=freezeCamera(view.camera),spacing=gridSpacing(),names=collectLabels(settings);
    const current=()=>!view.disposed&&view.ready&&saved===batches.sourceSnapshot&&options===view.options&&
      width===view.width&&height===view.height&&target.equals(view.controls?.target??scene.position)&&
      camera.world.every((x,i)=>x===view.camera.matrixWorld.elements[i])&&
      camera.projection.every((x,i)=>x===view.camera.projectionMatrix.elements[i]);
    active?.abort();
    const controller=active=new AbortController();
    const abort=()=>controller.abort(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    const watch=setInterval(()=>{if(!current())controller.abort(Error('视图已变化, 请重新导出'));},80);
    try{
      // Use the unsplit CPU geometry. GPU chunks and synthetic overlay lines
      // are unnecessary here. Circle tessellation is done at publication scale.
      const scope=options.region==='unlimited'?radius:options.regionSize??10;
      const snapshot=await refine?.(saved,focus,scope,controller.signal)??saved;
      controller.signal.throwIfAborted();
      progress?.(.2);
      const request={snapshot,camera,width,height,axes:axisLines,spacing,coordinated:settings.coordinated,
        options:{...options,axes:settings.axes,plane:settings.plane},target:target.toArray(),crop,scale,pointScale,lighting:settings.lighting};
      const key=coverageKey({...request,light:settings.light});
      const {coverage,...result}=await projectInWorker({...request,
        light:{...settings.light,coverage:outlines.get(key)}},controller.signal,undefined,fraction=>progress?.(.2+.8*fraction));
      controller.signal.throwIfAborted();
      if(!current())throw Error('视图已变化, 请重新导出');
      outlines.set(key,coverage);
      if(settings.coordinated)ownProjection(result.ink);
      return {...result,labels:names,current};
    }finally{
      clearInterval(watch);signal.removeEventListener('abort',abort);
      if(active===controller)active=undefined;
    }
  };
  function capture(settings:PublicationOptions):PublicationFrame{
    checkPublication(view.currentSnapshot.points,!!interaction?.toolActive?.()||!!view.guide||preview.visible);
    const info=publication.read(),gpu=view.renderer;
    if(!info||!gpu||annotations.dragging||view.dragPreview)throw new Error('请等待当前视图更新完成');
    const size=rasterCrop(info,settings.scale,settings.crop);
    const canvas=document.createElement('canvas');
    canvas.width=size.width;canvas.height=size.height;
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('无法创建导出画布, 请降低倍率');
    if(settings.illustration){
      const ink=illustration(batches.materialSource,view.camera,view.width,view.height,{...view.options,axes:settings.axes,plane:settings.plane},
        axisLines,gridSpacing(),view.controls?.target??scene.position,settings.crop,settings.scale);
      const names=collectLabels(settings);
      return {canvas,labels:names,scale:settings.scale,ink};
    }
    if(settings.vector&&!view.options.lineGaps&&!settings.art&&!batches.liveMaterials&&!hasSky()){
      const ink=projectLinework(view.currentSnapshot,view.camera,view.width,view.height,
        {...view.options,axes:settings.axes,plane:settings.plane},axisLines,settings.crop,settings.scale);
      if(ink){
        const names=collectLabels(settings);
        return {canvas,labels:names,scale:settings.scale,ink};
      }
    }
    const saved={selectedId:view.selectedId,hover:view.hover,constructionSelection:view.constructionSelection,background:scene.background,axes:axes.visible,plane:plane.visible,
      preview:preview.visible,alpha:gpu.getClearAlpha(),snapshot:view.currentSnapshot};
    const restoreCircles:(()=>void)[]=[];
    let names:PublicationFrame['labels']=[];
    copyFrame(gpu,settings.scale,ctx,()=>{
      view.publishing=true;
      view.printRim=!!settings.surfaceRim;
      view.selectedId=null;view.hover=null;view.constructionSelection=new Set();preview.visible=false;
      axes.visible=settings.axes;plane.visible=settings.plane;
      background(settings.art?.preset==='mint'&&!settings.transparent);
      if(settings.transparent){scene.background=null;gpu.setClearAlpha(0);}
      if(settings.art)view.currentSnapshot=artSnapshot(batches.materialSource,settings.art);
      if(view.currentSnapshot!==saved.snapshot)setupLayers(view.currentSnapshot);
      // Use the same projected chord bound for raster output. Swap only
      // the geometry during capture, leaving viewport caches untouched.
      view.camera.updateMatrixWorld();
      for(const c of view.currentSnapshot.circles??[]){
        const mesh=batches.mapMeshes.get(c.id);
        if(!(mesh instanceof LineSegments2))continue;
        const limit=view.options.region==='unlimited'?Infinity:view.options.regionSize??10;
        const m=publicationCircle(c,view.camera,view.width,view.height,settings.scale,limit);
        const positions=strokePositions(m,Math.min(limit,c.bounds??Infinity),undefined,mesh.position);
        const original=mesh.geometry,visible=mesh.visible,geometry=new LineSegmentsGeometry();
        restoreCircles.push(()=>{mesh.geometry=original;mesh.visible=visible;geometry.dispose();});
        mesh.visible=!!positions.length;
        if(!mesh.visible)continue;
        geometry.setPositions(positions);
        if(original.hasAttribute('dashFrame'))patternBuffers(geometry,positions.length/6);
        mesh.geometry=geometry;
      }
      updateSelection();updateScreenGeometry(true);
      draw(gpu,settings.art);
      names=collectLabels(settings);
    },()=>{
      view.publishing=false;
      view.printRim=false;
      for(const restore of restoreCircles)restore();
      view.selectedId=saved.selectedId;view.hover=saved.hover;view.constructionSelection=saved.constructionSelection;
      if(view.currentSnapshot!==saved.snapshot){view.currentSnapshot=saved.snapshot;setupLayers(view.currentSnapshot);}
      axes.visible=saved.axes;plane.visible=saved.plane;preview.visible=saved.preview;
      background(saved.background===graphite);gpu.setClearAlpha(saved.alpha);
      updateSelection();updateScreenGeometry();draw(gpu);updateLabels();
    },size);
    return {canvas,labels:names,scale:settings.scale};
  }
  return {capture,captureVector,publishSize,publication,dispose(){outlines.clear();active?.abort();publication.update(undefined);}};
}
