import {usePlaneWindows} from './usePlaneWindows';
import {canOpenPlane} from './planeGeometry';
import {LINE_GEOMETRY_IMPORT} from '@projective3d/basic/line-geometry';
import {WorkspaceScene} from './workspaceScene';
import {viewTool} from './viewTool';
import {intersectionMode} from './snapIndex';
import {usableSphere} from './viewToolState';
import {constructionGuide} from './workspaceGuide';
import {useLocalVisibility} from './LocalVisibility';
import {type CameraController} from './WorkspaceCamera';
import {StudyCamera,type Bookmarks} from './StudyCamera';
import {applyPose,cameraPose,newCamera,closeCamera,type CameraWindow} from './workspaceCameras';
import {useCameraGuides} from './CameraObjects';
import {maxExtraCameras,maxPlaneWindows} from './workspaceViews';
import {compactQuery,type WindowRect} from './workspaceLayout';
import {isCarrierPoint} from './idealPoints';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {ConstructionDefinition,DisplayPoint} from '@projective3d/contracts';
import {stageDisplayPoint} from '@projective3d/render';
import type {ObstacleRect,Viewport} from '@projective3d/render';
import {DocumentSession} from '@projective3d/document';
import type {SessionState} from '@projective3d/document';
import {formulaText,objectColors} from '@projective3d/basic';
import {hasLibrary,buildDefinition} from './toolkit';
import {arrangePreset,type WorkspacePreset} from './workspacePresets';
import {type CameraStudy} from './CanvasControls';
import type {WorkspaceCore} from './App.tsx';
import {createElement} from 'react';

function toggleLayer(previous:{hidden?:readonly string[]}|undefined,id:string){
  const hidden=previous?.hidden??[];
  return {...(previous??{closed:true}),hidden:hidden.includes(id)?hidden.filter(x=>x!==id):[...hidden,id]};
}

export function useCameraState(scene:WorkspaceScene,state:SessionState,session:React.RefObject<DocumentSession|null>){
  const [bases,setBases]=useState<ReadonlyMap<string,{id:string;visible:boolean}>>(()=>new Map());
  const [bookmarks,setBookmarks]=useState<Bookmarks>([]);
  const [cameraObjects,setCameras]=useState<CameraWindow[]>([]);
  const cameras=useMemo(()=>cameraObjects.filter(c=>!c.closed),[cameraObjects]);
  const [selectedCameraId,pickCamera]=useState<string>();
  const [mainGuideHidden,hideMainGuide]=useState(false);
  const host=useRef<HTMLDivElement>(null),viewport=useRef<Viewport|null>(null);
  const viewObstacles=useRef(new Map<string,readonly ObstacleRect[]>());
  const [planeObstacles,setPlaneObstacles]=useState<ReadonlyMap<string,readonly ObstacleRect[]>>(()=>new Map());
  const sameRects=(a:readonly ObstacleRect[]|undefined,b:readonly ObstacleRect[])=>
    !!a&&a.length===b.length&&a.every((r,i)=>
      Math.abs(r.left-b[i].left)<.5&&Math.abs(r.top-b[i].top)<.5&&
      Math.abs(r.right-b[i].right)<.5&&Math.abs(r.bottom-b[i].bottom)<.5);
  const reportToolbarBounds=useCallback((id:string,bounds:ObstacleRect)=>{
    const rects=bounds.width>0&&bounds.height>0?[bounds]:[];
    if(sameRects(viewObstacles.current.get(id),rects))return;
    viewObstacles.current.set(id,rects);
    if(id.startsWith('plane-')){
      setPlaneObstacles(prev=>{
        if(sameRects(prev.get(id),rects))return prev;
        const next=new Map(prev);
        if(rects.length)next.set(id,rects);else next.delete(id);
        return next;
      });
      return;
    }
    scene.get(id)?.setObstacleRects(rects);
    if(id==='view')viewport.current?.setObstacleRects(rects);
  },[scene]);
  const compass=useRef<HTMLDivElement>(null);
  const planeWindows=usePlaneWindows(state.definitions),planeIds=planeWindows.ids;
  useEffect(()=>{session.current?.viewPlanes(planeIds);},[planeIds]);
  const {localHidden,restoreHidden,masks,changeVisibility}=useLocalVisibility(scene,state.definitions,cameraObjects,planeIds);
  const cameraIds=useMemo(()=>['view',...cameras.map(c=>c.id)],[cameras]);
  const viewIds=useMemo(()=>[...cameraIds,...planeIds.map(id=>'plane-'+id)],[cameraIds,planeIds]);
  return {bases,setBases,bookmarks,setBookmarks,cameraObjects,setCameras,cameras,selectedCameraId,pickCamera,mainGuideHidden,
    hideMainGuide,host,viewObstacles,planeObstacles,reportToolbarBounds,compass,planeWindows,localHidden,restoreHidden,
    masks,changeVisibility,cameraIds,viewIds,planeIds,viewport};
}

export function useWorkspaceCameras(core:WorkspaceCore){
  const {scene,drawingKey,dependencies,showDependencies,projectiveBall,showProjectiveBall,panes,preselect,setSearch,setAlgebra,algebra,setLineSettings,
    lineSpace,focusLine,requestTool,setLineGuides,commandWindow,pickingCommand,setPickingCommand,programMode,store,toolRevision,
    sphereSpace,setSphereSettings,
    redraw,isolation,isolate,viewSnapshot,displayState,selection,selected,pickMany,options,setOptions,drafts,select,
    selectCamera,names,snapshot,selectedObject,result,controller,state,ready,dragging,choices,power,tetraEnabled,
    frame,setError,bases,setBases,bookmarks,setBookmarks,cameraObjects,setCameras,cameras,selectedCameraId,mainGuideHidden,
    hideMainGuide,viewObstacles,planeWindows,masks,cameraIds,viewIds,planeIds,setShowPresets,multipleRef,
    multiple,mode,setMenu,setCollapsed,perform}=core;
  // Navigating an auxiliary window keeps reference picks bound to the last drawing pane.
  const drawingView=panes.active==='dependencies'||panes.active==='projective-ball'?panes.lastDrawing.current:panes.active;
  const sphereOpen=!!sphereSpace;
  const toolIds=useMemo(()=>sphereOpen?[...viewIds,'sphere-space']:viewIds,[viewIds,sphereOpen]);
  const viewId=toolIds.includes(drawingView)?drawingView:'view';
  const viewTools=new Map(toolIds.map(id=>[id,viewTool(id,{
    store,state,current:()=>core.session.current?.state,scene,frame,choices,tetraEnabled,ready,multiView:toolIds.length>1,selection,
    redraw,perform,setError,select,setCollapsed,setSearch,preselect,raise:panes.raise,onFamily:inspectLineSpace,
    onChoose(tool){
      setMenu(null);
      requestTool(undefined);
      if(tool){
        isolate(null);
        if(window.matchMedia(compactQuery).matches)setCollapsed(true);
      }
    }
  })]));
  const forView=(id:string)=>viewTools.get(store.owner(id))??viewTools.get(id)!;
  const currentTool=forView(viewId);
  const {active,picked,draft,choose,parameterTool,controls}=currentTool;
  const anyTool=[...viewTools.values()].some(t=>t.active);
  const canInsert=ready&&!core.toolRequest&&!anyTool&&!dragging&&(!commandWindow.layout.collapsed||programMode==='floating');
  const insertActive=canInsert&&pickingCommand;
  multipleRef.current=pickMany||insertActive;
  useEffect(()=>{setPickingCommand(false);},[drawingKey,canInsert,programMode,commandWindow.layout.collapsed]);
  useEffect(()=>{
    if(!insertActive)return;
    const cancel=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.isComposing&&!document.querySelector('dialog.overlap-picker[open]')){
        e.stopPropagation();e.preventDefault();setPickingCommand(false);
      }
    };
    window.addEventListener('keydown',cancel,true);
    return()=>window.removeEventListener('keydown',cancel,true);
  },[insertActive]);
  const handlers=useRef(forView);
  useLayoutEffect(()=>{handlers.current=forView;});
  useLayoutEffect(()=>{
    if(store.reconcile(toolIds,state.definitions,state.imports,state.frameId))redraw();
  },[toolIds,state.definitions,state.imports,state.frameId,store]);
  useEffect(()=>{
    if(!anyTool)return;
    const leave=()=>{scene.leavePointer();preselect(null);};
    function alt(e:KeyboardEvent){
      if(e.key==='Alt'&&!e.repeat&&!e.isComposing)scene.modifier(e.type==='keydown');
    }
    window.addEventListener('keydown',alt);window.addEventListener('keyup',alt);window.addEventListener('blur',leave);
    return()=>{
      window.removeEventListener('keydown',alt);window.removeEventListener('keyup',alt);window.removeEventListener('blur',leave);
      leave();
    };
  },[scene,preselect,anyTool,toolRevision,state.definitions,parameterTool,panes.active]);
  function createLineObject(id:string,inputs:ConstructionDefinition[],values:string[],showLineSpace=false){
    perform(model=>{
      if(!hasLibrary(model.document.imports,LINE_GEOMETRY_IMPORT))throw new Error('请先导入 basic');
      const defs=buildDefinition(id,inputs,values.map(v=>formulaText(v,false)),model.document.definitions,undefined,model.document.frameId);
      model.change(doc=>doc.add(defs));requestTool(undefined);select(defs[0].id);
      if(showLineSpace&&(['lineFamily','kleinQuadric'].includes(defs[0].kind)||id==='FreeLine'))openLineSpace();
    });
  }
  function toggleAuxiliary(id:'dependencies'|'projective-ball',open:boolean,show:(value:boolean)=>void){
    if(!open)panes.openSheet.current?.(id);
    setMenu(null);
    if(!open||panes.maximized===id)panes.maximize(undefined);
    if(!open)panes.raise(id);
    else if(panes.active===id)panes.raise(panes.lastWorkspace.current);
    show(!open);
  }
  const toggleDependencyWindow=()=>toggleAuxiliary('dependencies',dependencies,showDependencies);
  const toggleProjectiveBall=()=>toggleAuxiliary('projective-ball',projectiveBall,showProjectiveBall);
  function showSpace(id:'line-space'|'sphere-space',beside:boolean){
    if(beside&&!(id==='line-space'?lineSpace:sphereSpace))panes.openSheet.current?.(id);
    setMenu(null);panes.maximize(undefined);panes.raise(id);
  }
  function openLineSpace(beside=true){
    showSpace('line-space',beside);
    setLineSettings(previous=>({...previous,closed:undefined}));
  }
  function openSphereSpace(beside=true){
    showSpace('sphere-space',beside);
    setSphereSettings(previous=>({...previous,closed:undefined}));
  }
  function inspectLineSpace(id:string){
    select(id);focusLine(n=>n+1);openLineSpace();
  }
  function toggleLineVisibility(id:string){
    setLineSettings(previous=>toggleLayer(previous,id));
  }
  function toggleSphereVisibility(id:string){
    setSphereSettings(previous=>toggleLayer(previous,id));
  }
  function dismissSpace(id:'line-space'|'sphere-space'){
    setMenu(null);if(panes.maximized===id)panes.maximize(undefined);
    if(panes.active===id)panes.raise('view');
  }
  function closeLineSpace(){
    dismissSpace('line-space');
    setLineSettings(s=>({...s,closed:true,rect:undefined}));setLineGuides({segments:[],faces:[]});
  }
  function closeSphereSpace(){
    const camera=scene.get('sphere-space')?.cameraState();
    dismissSpace('sphere-space');
    setSphereSettings(s=>({...s,closed:true,rect:undefined,camera:camera??s?.camera}));
  }
  function toggleAlgebra(beside=true){
    setMenu(null);
    if(algebra){
      if(panes.maximized==='algebra')panes.maximize(undefined);
      if(panes.algebraActive)panes.raise(panes.active);
    }else{
      if(beside)panes.openSheet.current?.('algebra');
      panes.maximize(undefined);
      if(panes.compact)setCollapsed(true);
      panes.raise('algebra');
    }
    setAlgebra(!algebra);
  }
  const view3D=cameraIds.includes(drawingView)&&!(drawingView==='view'&&panes.layout.desktop?.closed.includes('view'));
  const cameraTool=view3D?viewTools.get(drawingView):undefined;
  const sphereFrames=cameraTool&&store.sphereFrames(state,cameraTool.sphere?.id);
  function switchFrame(id?:string){
    const target=id?state.definitions.find(d=>d.id===id):undefined;
    if(target?.kind==='sphere'){
      if(sphereFrames?.choices.some(s=>s.id===id&&!s.disabled))activateSphere(drawingView,target)?.();
      return;
    }
    if(id&&target?.kind!=='tetrahedron')return;
    if(cameraTool?.sphere)cameraTool.setSphere();
    else if(active)choose(null);
    if(id!==state.frameId)perform(m=>m.change(d=>d.setFrame(id)));
    setMenu(null);
  }
  useEffect(()=>{
    for(const camera of cameras){
      const rects=viewObstacles.current.get(camera.id);
      if(rects?.length)scene.get(camera.id)?.setObstacleRects(rects);
    }
  },[cameras,power,scene]);
  useLayoutEffect(()=>{
    const staged=new Map<string,DisplayPoint[]>();
    for(const id of cameraIds){
      const d=forView(id).slot.draft;
      if(d.points.length)staged.set(id,d.points.filter(p=>!isCarrierPoint(p)).map(p=>stageDisplayPoint({
        id:p.id,label:p.name,color:objectColors.point,
        position:d.positions?.get(p.id)??p.parameters.coordinates!.slice(0,3).map(Number) as [number,number,number]
      })));
    }
    scene.setViewDrafts(staged,snapshot);
  },[snapshot,scene,cameraIds,toolRevision,power]);
  useEffect(()=>{
    const local=new Map(cameraIds.map(id=>{
      const tool=forView(id);
      return [id,[...tool.picked,...tool.references]] as const;
    }));
    scene.setConstructionSelection(multiple?selection:[],local);
  },[multiple,selection,cameraIds,toolRevision,scene]);
  useEffect(()=>{scene.setSelection(selected,mode);},[selected,mode,scene]);
  useEffect(()=>{
    const previews=new Map<string,readonly string[]>();
    if(!ready||state.pending||state.error||dragging){
      scene.invalidateSnaps();
      scene.setCayleyPreviews(previews);
      return;
    }
    if(!viewIds.some(id=>forView(id).controls.enabled)){scene.snaps.clear();scene.setCayleyPreviews(previews);return;}
    for(const id of viewIds){
      const tool=forView(id);
      if(!tool.controls.enabled||tool.draft.anchor)continue;
      const intersection=intersectionMode(tool.active);
      scene.snaps.warm(state,intersection?tool.picked:tool.slot.snapSelection,tool.active==='Point',!!tool.references.length,intersection);
      if(tool.active==='Point'&&tool.references.length===7&&cameraIds.includes(id))
        previews.set(id,tool.references);
    }
    scene.setCayleyPreviews(previews);
  },[scene,viewIds,cameraIds,ready,state.pending,state.error,state.snapshot,dragging,toolRevision]);
  useEffect(()=>{preselect(null);},[state.definitions,panes.active,active,preselect]);
  useLayoutEffect(()=>{
    const lines=new Map<string,Parameters<Viewport['setGenerators']>>();
    if(ready&&!dragging)for(const id of cameraIds){
      const {generators,chooseGenerator}=forView(id);
      if(generators&&!masks.get(id)?.has(generators.point.id)&&(!isolation||isolation.has(generators.point.id)))
        lines.set(id,[generators.lines.filter(l=>!l.imaginary||!masks.get(id)?.has(l.carrierId)),chooseGenerator]);
    }
    scene.setViewGenerators(lines);
  },[scene,state.definitions,state.results,state.imports,state.pending,toolRevision,cameraIds,masks,dragging,ready,isolation]);
  useLayoutEffect(()=>{
    const markers=new Map<string,Parameters<Viewport['setIdealMarkers']>>();
    if(ready&&!dragging&&hasLibrary(state.imports,PROJECTIVE_IMPORT)){
      for(const id of cameraIds)markers.set(id,forView(id).markers(displayState,names,selected,isolation));
    }
    scene.setViewMarkers(markers);
  },[viewSnapshot,state.definitions,state.results,state.imports,state.defaultStyles,names,toolRevision,cameraIds,selected,dragging,ready,options.idealMarkers,power,isolation]);
  useEffect(()=>{
    if(draft.anchor&&!parameterTool)scene.setPreview(draft.anchor,true,constructionGuide(draft,scene.snapshot,draft.anchor,'height'));
    else if(draft.tool==='CompletePentahedron'&&draft.inputs.length>=4)currentTool.previewEdges();
    else if(draft.tool==='SphereFourPoints'&&draft.inputs.length===3){
      const third=draft.inputs[2].id;
      const point=draft.positions?.get(third)??scene.snapshot.points.find(p=>p.id===third)?.position;
      if(point)scene.setPreview(null,false,constructionGuide({...draft,inputs:draft.inputs.slice(0,2)},scene.snapshot,point,'point'));
    }
  },[scene,toolRevision,parameterTool,panes.active]);
  useEffect(()=>{
    if(parameterTool==='SphereRadius')currentTool.previewRadius();
  },[scene,toolRevision,parameterTool,panes.active,state.snapshot.revision,state.pending]);
  function openPlane(){
    if(!selectedObject||result?.status!=='valid'||!canOpenPlane(selectedObject.kind,result.display)){setError('需要可显示的有限实平面');return;}
    const id=selectedObject.id;
    if(!planeIds.includes(id)&&planeIds.length>=maxPlaneWindows){setError('请先关闭一个平面窗口');return;}
    if(!planeIds.includes(id))panes.openSheet.current?.('plane-'+id);
    planeWindows.setOpen(id,true);
    panes.maximize(undefined);panes.raise('plane-'+id);select(null);setError('');
    if(panes.compact)setCollapsed(true);
  }
  const cameraKey=cameras.find(c=>c.id===drawingView)?.id??'view';
  const allCameras=useMemo<CameraWindow[]>(()=>[
    {id:'view',title:'主摄像机',projection:options.projection,environment:options.environment,hidden:mainGuideHidden},
    ...cameraObjects
  ],[cameraObjects,options.projection,options.environment,mainGuideHidden]);
  const selectedCamera=allCameras.find(c=>c.id===selectedCameraId);
  useCameraGuides(scene,allCameras,selectedCameraId,selectCamera,!active&&!dragging&&!insertActive);
  function applyPreset(preset:WorkspacePreset){
    const carriers=new Set(state.definitions.filter(d=>d.kind==='plane'||d.kind==='triangle'||d.kind==='polygon').map(d=>d.id));
    const next=arrangePreset(preset,cameraObjects,planeIds,carriers,cameraPose(cameraKey,scene,cameras,options));
    if(new Set([...planeIds,...next.planes.map(p=>p.id)]).size>maxPlaneWindows){
      setError('请先关闭一个平面窗口');setShowPresets(false);return;
    }
    setCameras(next.cameras);
    if(next.lineSpace)setLineSettings(s=>({...s,closed:undefined}));
    if(next.sphereSpace)setSphereSettings(s=>({...s,closed:undefined}));
    showDependencies(!!next.dependencies);
    showProjectiveBall(!!next.projectiveBall);
    planeWindows.applyPlacement(next.planes);
    if(next.algebra||algebra)setAlgebra(next.algebra);
    commandWindow.setLayout(next.command);
    panes.applyLayout(next.layout);
    panes.raise(next.active);
    setError('');setShowPresets(false);
  }
  const cameraSources=cameraObjects.length&&cameraKey===panes.active?
    allCameras.filter(c=>c.id!==cameraKey):[];
  function restorePose(id:string,pose:ReturnType<typeof cameraPose>){
    const environment=allCameras.find(c=>c.id===id)?.environment;
    if(!pose||!applyPose(scene.get(id),pose,{...options,environment})){setError('机位尚未就绪');return;}
    if(id==='view')setOptions({...options,projection:pose.projection});
    else setCameras(current=>current.map(c=>c.id===id?{...c,camera:pose.camera,projection:pose.projection}:c));
    drafts.schedule();setError('');setMenu(null);
  }
  function copyCamera(source:string){
    restorePose(cameraKey,cameraPose(source,scene,cameraObjects,options));
  }
  function setBase(key:string,id?:string,visible=true){
    setBases(old=>{
      const next=new Map(old);
      if(id)next.set(key,{id,visible});else next.delete(key);
      return next;
    });
  }
  function activateSphere(id:string,target=selectedObject){
    const tool=viewTools.get(id);
    if(target?.kind!=='sphere'||target.internal||!tool||!cameraIds.includes(id)||tool.sphere?.id===target.id||
      !ready||dragging||!usableSphere(state,target.id))return;
    return ()=>{
      if(drawingView!==id)panes.raise(id);
      store.rememberSphere(target.id);
      tool.setSphere(target.id,tool.slot.sphereGrid??options.plane);
    };
  }
  function localGrid(id:string):CameraStudy['grid']{
    const tool=viewTools.get(id);
    if(tool?.sphere){
      const {slot,sphere}=tool,result=state.results.get(sphere.id);
      const ball=result?.status==='valid'?result.sphere:undefined;
      const visible=slot.sphereGrid??options.plane;
      return {label:'球面网格',visible,sphere:{visible,ball:ball&&ball.radius>0?ball:undefined},
        toggle(){slot.sphereGrid=!visible;redraw();}};
    }
    const base=bases.get(id);
    return base&&{label:'基准面网格',visible:base.visible,toggle:()=>setBase(id,base.id,!base.visible)};
  }
  function study(id:string){
    const base=bases.get(id);
    const button=createElement(StudyCamera,{key:drawingKey,scene,state,selected:selectedObject,id,
      properties:()=>selectCamera(id),base:base?.id,visible:base?.visible??true,setBase:next=>setBase(id,next),
      disabled:!ready||dragging,projection:(id==='view'?options.projection:cameras.find(c=>c.id===id)?.projection)??'perspective',
      bookmarks,change:list=>{setBookmarks(list);drafts.schedule();},restore:pose=>restorePose(id,pose)});
    return {button,grid:localGrid(id)};
  }
  function openCamera(source:string){
    if(cameraObjects.length>=maxExtraCameras){setMenu(null);setError('最多保存 8 台附加摄像机, 请打开已有机位或删除不用的摄像机');return;}
    const pose=cameraPose(source,scene,cameras,options);
    if(!pose?.camera){setError('机位尚未就绪');return;}
    forView(source).choose(null);setPickingCommand(false);
    const camera=newCamera(cameraObjects,pose.projection,pose.camera);
    camera.environment=allCameras.find(c=>c.id===source)?.environment;
    panes.openSheet.current?.(camera.id);
    setCameras([...cameraObjects,camera]);selectCamera(camera.id);panes.maximize(undefined);panes.raise(camera.id);setMenu(null);
    if(panes.compact)setCollapsed(true);
  }
  function reopenCamera(id:string){
    if(id==='view')panes.showWindow('view');
    else if(cameraObjects.some(c=>c.id===id&&c.closed)){
      panes.openSheet.current?.(id);
      setCameras(old=>old.map(c=>c.id===id?{...c,closed:false}:c));
    }
    panes.maximize(undefined);panes.raise(id);setMenu(null);
  }
  function changeCamera(id:string,patch:Partial<CameraWindow>){
    if(id==='view'){
      if('hidden' in patch)hideMainGuide(!!patch.hidden);
      if('projection' in patch||'environment' in patch)setOptions(old=>({...old,
        ...(patch.projection&&{projection:patch.projection}),...('environment' in patch&&{environment:patch.environment})}));
    }else setCameras(old=>old.map(c=>c.id===id?{...c,...patch}:c));
    if(patch.camera)scene.get(id)?.restoreCamera(patch.camera);
    scene.cameraChanged();drafts.schedule();
  }
  function dismissCamera(id:string,remove=false){
    const pose=scene.get(id)?.cameraState();
    if(panes.maximized===id)panes.maximize(undefined);
    if(panes.active===id)panes.raise('view');
    setBase(id);
    setCameras(old=>remove?old.filter(c=>c.id!==id):closeCamera(old,id,pose));
    if(remove)select(null);
  }
  const cameraControls={scene,cameras:allCameras,disabled:dragging||!!active||insertActive,change:changeCamera,reveal:reopenCamera};
  function cameraSheets(content:(camera:CameraWindow,controller:CameraController)=>React.ReactNode){
    return controller?cameras.map(camera=>({
    id:camera.id,title:camera.title,camera:true,rect:camera.rect,
    saveRect:(rect?:WindowRect)=>setCameras(current=>current.map(c=>c.id===camera.id?{...c,rect}:c)),
    close:()=>dismissCamera(camera.id),
      content:content(camera,controller)
    })):[];
  }
  return {viewId,viewTools,forView,currentTool,active,picked,draft,choose,parameterTool,controls,canInsert,insertActive,
    handlers,createLineObject,toggleDependencyWindow,toggleProjectiveBall,openLineSpace,toggleLineVisibility,closeLineSpace,toggleAlgebra,
    openSphereSpace,toggleSphereVisibility,closeSphereSpace,
    switchFrame,view3D,sphereFrames,openPlane,cameraKey,selectedCamera,applyPreset,cameraSources,copyCamera,activateSphere,localGrid,
    study,openCamera,reopenCamera,changeCamera,dismissCamera,cameraControls,cameraSheets};
}
