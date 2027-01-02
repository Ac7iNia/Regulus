import {defaults as initialInfinity,type Settings as InfinitySettings} from './infinityGeometry';
import {InfinityFocus} from './InfinityFocus';
import {keepGeneratedSelection} from './dragSelection';
import './algebraComputeWorker';
import {hoverSelect} from './wheelSelect';
import {initialViewOptions} from '@projective3d/contracts';
import {ConstructionHint} from './ConstructionHint';
import {StylePreviewContext,TraceContext} from './StyleControls';
import {centerPicker,isTetraLocus} from './toolShelf';
import {LineProperties} from './LineProperties';
import type {Guides3D} from './lineField';
import type {SavedViews} from './workspaceViews';
import {Precision} from './Precision';
import {Workspace,useWorkspaceLayout} from './Workspace';
import {isWorkspaceView} from './windowLayout';
import {WorkspaceScene} from './workspaceScene';
import {CursorObjectBadge,type HoverTargets} from './CursorObjectBadge';
import {useAppearance} from './useAppearance';
import {useGeometryRelations} from './GeometryRelations';
import {TetraCompletion} from './TetraCompletion';
import {PasteBindings} from './PasteBindings';
import {OverlapPicker} from './OverlapPicker';
import type {PickCandidates,Viewport} from '@projective3d/render';
import {ViewTools} from './viewToolState';
import {ViewToolParameters} from './ViewToolParameters';
import {DrawingPrompt,WorkspaceDraftControls} from './WorkspaceSnap';
import {CardSelection,WorkspaceSelection} from './WorkspaceSelection';
import {WorkspaceTracks} from './WorkspaceTracks';
import {bindTracks} from './workspacePlayback';
import {CollectionProperties,WorkspaceGroups,useWorkspaceGroups} from './WorkspaceGroups';
import {applyMemberStyle,type ApplySelectionStyle} from './memberStyles';
import {applyPartStyle} from '@projective3d/document';
import type {FrameDirection} from '@projective3d/contracts';
import {hasDrawing,lineSpaceLayer,selectObject} from './selectionIds';
import {isolateSnapshot,labelSnapshot,lockedSnapshot,toggleLocks} from './workspaceVisibility';
import {LocalVisibility} from './LocalVisibility';
import {useWorkspaceHover} from './useWorkspaceHover';
import {WorkspaceCamera} from './WorkspaceCamera';
import {workspaceControls} from './workspaceHistoryFile';
import {CameraTree,CameraProperties} from './CameraObjects';
import {captureViews} from './workspaceViews';
import type {PlaneSettings} from './workspacePlanes';
import {type WindowRect} from './workspaceLayout';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {MapProperties} from './MapProperties';
import {nextKinds} from './personalDispatch';
import {useDrafts} from './useDrafts';
import {readDraft} from './drafts';
import {lazy,memo,type ReactNode,Suspense,useCallback,useEffect,useLayoutEffect,useMemo,useReducer,useRef,useState} from 'react';
import type {ConstructionDefinition,DisplaySnapshot,DragMode,ViewOptions} from '@projective3d/contracts';
import {DocumentSession} from '@projective3d/document';
import {objectStyleDefaults} from './objectTypes';
import {LocalPointBinding} from './LocalPointBinding';
import {FaceRegionActions} from './FaceRegionActions';
import {ExchangeDialog,type ExchangeSource} from './ExchangeDialog';
import {PersonalExpandButton} from './PersonalExpandButton';
import {AlgebraBridgeContext,AlgebraPullAction,useWorksheetBridge} from './AlgebraPlotAction';
import {plotRow} from './algebraBridge';
import {confirmBridgeDeletion} from './algebraBridgeGraph';
import {BASIC_IMPORT,objectColors} from '@projective3d/basic';
import {hasLibrary,buildDefinition} from './toolkit';
import {editExpressions} from './propertyExpressions';
import {ProjectNameDialog,WorkspaceHeader,type HeaderMenu} from './WorkspaceHeader';
import {Icon} from './Icon';
import {CanvasControls} from './CanvasControls';
import {baryDragData,bindingMode} from '@projective3d/basic/tetrahedron';
import {PointCoordinates} from './PointCoordinates';
import {FrameProperties} from './FrameProperties';
import {canvasLabels,frameLabels} from '@projective3d/library';
import {supportsAlgebraicDiagnostics} from './AlgebraicDiagnostics';
import {buildAlgebraicExtraction} from './curveTools';
import {ObjectPanel} from './ObjectPanel';
import {SectionHandle,useSectionPreview} from './SurfaceSectionControls';
import {LabelRename} from './ObjectFields';
import {focusTreeMatch,ObjectTree,revealTreeObject} from './ObjectTree';
import {ObjectBrowser,ObjectProperties} from './AlgebraObjects';
import {treeModes,type TreeMode} from './objectBranches';
import {Toolbar,useToolShelf} from './Toolbar';
import type {MathInputHandle} from './MathInput';
import {CommandBar} from './CommandBar';
import type {ProgramMode} from './ProgramWindow';
import {PageTextLayer,usePageTexts} from './PageText';
import {CanvasWidgets} from './CanvasWidgets';
import {CanvasSliders} from './CanvasSliders';
import {PageTextProperties,PageTextTree} from './PageTextObjects';
import {CommandWindow,useCommandWindow} from './CommandWindow';
import {createCommandCatalog} from './commandCatalog';
import {frameCenter} from '@projective3d/document';
import {SelectionToolbar} from './SelectionToolbar';
import {applyStyleBrushToDefinitions,canBrushObject,extractBrushStyle,type BrushStyle} from './styleBrush';
import {useMathSession,useSessionState} from './useMathSession.ts';
import {editPlaneLabels,movePlaneLabel} from './planeLabels';
import {useProjectTabs} from './useProjectTabs.ts';
import {useWorkspaceCameras,useCameraState} from './useWorkspaceCameras.ts';
import {useWorkspaceShortcuts,useSelectionState} from './useWorkspaceShortcuts.ts';
import {createToolPicks,ToolPickContext} from './ToolWindow';
import {ConstructionMethodPanel,SphereToolPanel} from './SphereToolPanel';
import {constructionMethods} from './constructionMethods';
import {variableSphereTool} from './sphereToolInputs';
import {ConstructionTools,WorkspaceModals,useModalActions,useModalState} from './WorkspaceModals.tsx';
import {constructionEntry} from './toolMenus';

const PlaneView=lazy(()=>import('./PlaneView').then(m=>({default:m.PlaneView})));
const LineSpace=lazy(()=>import('./LineSpace').then(m=>({default:m.LineSpace})));
const SphereSpace=lazy(()=>import('./SphereSpace').then(m=>({default:m.SphereSpace})));
const AlgebraWindow=lazy(()=>import('./AlgebraWindow').then(m=>({default:m.AlgebraWindow})));
const InfinityPlaneWindow=lazy(()=>import('./InfinityPlaneWindow').then(m=>({default:m.InfinityPlaneWindow})));
const DependencyWindow=lazy(()=>import('./DependencyWindow').then(m=>({default:m.DependencyWindow})));

const empty:DisplaySnapshot={revision:0,points:[],segments:[],faces:[]};

function useWorkspaceCore(perform:(action:(model:DocumentSession)=>void,focusOnLoad?:string)=>void){
  const [scene]=useState(()=>new WorkspaceScene(empty));
  const appearance=useAppearance(scene);
  const hoverTargets=useRef<HoverTargets>(new Map()).current;
  const model=useSessionState();
  const {session,state,dragging,choices,frame,setError}=model;
  const views=useCameraState(scene,state,session);
  const {bookmarks,cameraObjects,pickCamera,mainGuideHidden,planeWindows,localHidden,masks,viewport}=views;
  const panels=useModalState();
  const {inspectDependencies,renameAt,requestRename}=panels;
  const [drawingKey,switchDrawing]=useState(0);
  const [selectedTextId,setSelectedText]=useState<string>();
  const [dependencies,showDependencies]=useState(false);
  const [projectiveBall,showProjectiveBall]=useState(false);
  const [infinityView,setInfinityView]=useState<InfinitySettings>();
  const [infinityFocus,setInfinityFocus]=useState<{id:string;index?:number}>();
  const modes=useRef(new Map<string,DragMode>());
  const shelf=useToolShelf();
  const recallTool=useRef<(()=>boolean)|null>(null);
  const panes=useWorkspaceLayout(),{collapsed,setCollapsed}=panes;
  const [styleEditor,setStyleEditor]=useState<HTMLElement|null>(null);
  const previewStyle=!!styleEditor;
  const preselect=useWorkspaceHover(panes.host,scene,previewStyle);
  useLayoutEffect(()=>scene.setStylePreview(previewStyle),[scene,previewStyle]);
  const [search,setSearch]=useState<string|null>(null);
  const fileInput=useRef<HTMLInputElement>(null);
  // Keep the manuscript mounted after first use, even while hidden.
  const [algebraOpen,setAlgebra]=useState<boolean>();
  const algebra=algebraOpen===true;
  const [lineSettings,setLineSettings]=useState<SavedViews['lineSpace']>();
  const lineSpace=lineSettings?.closed?undefined:lineSettings;
  const [sphereSettings,setSphereSettings]=useState<SavedViews['sphereSpace']>();
  const sphereSpace=sphereSettings?.closed?undefined:sphereSettings;
  const [sphereFocus,focusSphere]=useState(0);
  const [lineFocus,focusLine]=useState(0);
  const [toolPicks]=useState(createToolPicks);
  const [lineGuides,setLineGuides]=useState<Guides3D>({segments:[],faces:[]});
  const commandWindow=useCommandWindow();
  const commandInput=useRef<MathInputHandle>(null);
  const commandInsert=useRef<((name:string)=>void)|null>(null);
  const [pickingCommand,setPickingCommand]=useState(false);
  const [programMode,setProgramMode]=useState<ProgramMode>('closed');
  const [store]=useState(()=>new ViewTools());
  const [toolRevision,redraw]=useReducer(n=>n+1,0);
  const groups=useWorkspaceGroups(state,drawingKey,collections=>perform(m=>m.change(d=>d.setCollections(collections))));
  const [locks,setLocks]=useState<ReadonlySet<string>>(new Set());
  const [swapControls]=useState(workspaceControls);
  const lockRef=useRef(locks);lockRef.current=locks;
  const [isolation,isolate]=useState<ReadonlySet<string>|null>(null);
  const section=useSectionPreview(drawingKey,state.snapshot);
  const viewSnapshot=useMemo(()=>isolateSnapshot(section.snapshot,isolation,state.definitions),[section.snapshot,isolation,state.definitions]);
  const displayState={...state,snapshot:viewSnapshot};
  useEffect(()=>{
    if(isolation&&!state.definitions.some(d=>isolation.has(d.id)))isolate(null);
  },[state.definitions,isolation]);
  const selectionState=useSelectionState(state,groups,drawingKey,modes);
  const {selected,setPickMany,setSelection}=selectionState;
  const [command,setCommand]=useState(''),[menu,setMenu]=useState<HeaderMenu>(null);
  const [options,setOptions]=useState<ViewOptions>(initialViewOptions);
  const [pinnedObjects,setPinnedObjects]=useState<readonly string[]>([]);
  const [pinId,setPinId]=useState<string>();
  // The v1 drawing stores just the original order/type preference.
  const [grouped,setGrouped]=useState(true);
  const [relationMode,setRelationMode]=useState<TreeMode>();
  const treeMode=relationMode??(grouped?'kind':'order');
  function setTreeMode(mode:TreeMode){
    if(mode==='kind'||mode==='order'){setGrouped(mode==='kind');setRelationMode(undefined);}
    else setRelationMode(mode);
  }
  const {arrangement,view:mainRect,dockTree,desktop}=panes.layout;
  const readViews=useCallback(()=>captureViews({arrangement,view:mainRect,dockTree,desktop},panes.active,cameraObjects,
    planeWindows.snapshot(true),id=>scene.get(id)?.cameraState(),{dependencies,projectiveBall,infinityView,lineSpace:lineSettings,sphereSpace:sphereSettings,mainGuideHidden,bookmarks,localHidden,pinnedObjects,algebra,algebraActive:panes.algebraActive}),
    [arrangement,mainRect,dockTree,desktop,panes.active,cameraObjects,planeWindows.snapshot,scene,bookmarks,localHidden,pinnedObjects,algebra,panes.algebraActive,mainGuideHidden,dependencies,projectiveBall,infinityView,lineSettings,sphereSettings]);
  const drafts=useDrafts(session,viewport,state,dragging,options,grouped,menu==='file'||panels.showStartup,readViews,!!cameraObjects.length);
  const rememberPlane=useCallback((id:string,settings:PlaneSettings)=>{
    planeWindows.remember(id,settings);
    drafts.schedule();
  },[planeWindows.remember,drafts.schedule]);
  const renameTarget=renameAt&&state.definitions.find(d=>d.id===renameAt.id);
  function renameAtLabel(id:string,at:{clientX:number;clientY:number}){
    requestRename({id,x:at.clientX,y:at.clientY});
  }
  const overlap=useRef<PickCandidates>(null);
  const chooseCandidates:PickCandidates=(at,ids,confirm)=>overlap.current?.(at,ids,confirm);
  const [styleBrush,setStyleBrush]=useState<BrushStyle|null>(null);
  const styleBrushRef=useRef(styleBrush);styleBrushRef.current=styleBrush;
  useEffect(()=>setStyleBrush(null),[drawingKey]);
  function select(id:string|null){
    if(styleBrushRef.current){
      const brush=styleBrushRef.current;
      if(!id){setStyleBrush(null);return;}
      perform(m=>m.change(doc=>{
        const next=applyStyleBrushToDefinitions(doc.definitions,brush,id);
        if(next!==doc.definitions)doc.replace(next);
      }));
      return;
    }
    pickCamera(undefined);setSelectedText(undefined);groups.choose(undefined);setPickMany(false);setSelection(selectObject([],id));
  }
  function selectCamera(id?:string){
    select(null);pickCamera(id);
    if(id){setPinId(undefined);panes.showWindow('properties');}
  }
  function selectText(id?:string){
    select(null);setSelectedText(id);
    if(id&&panes.compact)setCollapsed(false);
  }
  function selectMembers(ids:readonly string[]){
    pickCamera(undefined);setSelectedText(undefined);
    groups.choose(undefined);setSelection(ids);setPickMany(false);setSearch(null);
  }
  function openCollection(id:string){
    if(toolPicks.collection){toolPicks.collection(id);return;}
    pickCamera(undefined);setSelectedText(undefined);
    groups.choose(id);setSearch(null);setPickMany(false);
    if(panes.compact)setCollapsed(false);
  }
  const applySelectionStyle:ApplySelectionStyle=(ids,patch,key)=>{
    perform(m=>m.change(d=>d.replace(applyMemberStyle(d.definitions,ids,patch),key)));
  };
  function locateDependency(id:string){
    inspectDependencies(undefined);
    setSearch(null);
    select(id);
    if(panes.maximized!=='objects')panes.maximize(undefined);
    setCollapsed(false);
    requestAnimationFrame(()=>{
      const card=revealTreeObject(panes.host.current,id);
      const title=card?.querySelector<HTMLElement>('.card-toggle, .card-rename input');
      title?.focus({preventScroll:true});
    });
  }
  function extend(id:string){
    if(commandInsert.current){
      const item=session.current?.document.definitions.find(d=>d.id===id);
      if(item)commandInsert.current(item.name);
      return;
    }
    groups.choose(undefined);
    pickCamera(undefined);setSelectedText(undefined);
    setSelection(ids=>selectObject(ids,id,true));
  }
  function toggle(id:string){if(styleBrushRef.current){select(id);return;}modes.current.set(id,(modes.current.get(id)??'horizontal')==='horizontal'?'vertical':'horizontal');select(id);}
  const [anchors,setAnchors]=useState<ReadonlyMap<string,number>>(new Map());
  const names=useMemo(()=>frameLabels(state.definitions,frame,options.frameNotation),[state.definitions,frame,options.frameNotation]);
  const shortLabels=useMemo(()=>canvasLabels(state.definitions,names,frame,appearance.shortCenterLabels),[state.definitions,names,frame,appearance.shortCenterLabels]);
  const bary=useMemo(()=>baryDragData(state.definitions,state.results,names,anchors,options.frameNotation),[state.definitions,state.results,names,anchors,options.frameNotation]);
  const snapshot=useMemo(()=>lockedSnapshot(labelSnapshot({...viewSnapshot,
    segments:lineGuides.segments.length?[...viewSnapshot.segments,...lineGuides.segments]:viewSnapshot.segments,
    faces:lineGuides.faces.length?[...viewSnapshot.faces,...lineGuides.faces]:viewSnapshot.faces,
  },shortLabels,bary),locks),[viewSnapshot,shortLabels,bary,locks,lineGuides]);
  const catalogVisible=!dragging&&(!commandWindow.layout.collapsed||programMode==='floating');
  const commandCatalog=useMemo(createCommandCatalog,[]);
  const catalog=useMemo(()=>catalogVisible?
    commandCatalog(state.definitions,state.imports??[],choices,state.frameId,options.frameNotation,state.results):[],
    [commandCatalog,catalogVisible,state.definitions,state.imports,choices,state.frameId,options.frameNotation,state.results]);
  const selectedObject=state.definitions.find(d=>d.id===selected);
  const page=usePageTexts(state,names,options.precision??8,(texts,key)=>perform(m=>m.change(d=>d.setPageTexts(texts,key))));
  const selectedText=page.texts.find(t=>t.id===selectedTextId);
  useEffect(()=>{if(selectedTextId&&!selectedText)setSelectedText(undefined);},[selectedTextId,selectedText]);
  const inspected=(pinId?state.definitions.find(d=>d.id===pinId):undefined)??selectedObject;
  const inspectedResult=inspected&&state.results.get(inspected.id);
  useEffect(()=>{
    if(section.draft&&section.draft.target!==inspected?.id)section.set(undefined);
  },[section.draft,section.set,inspected?.id]);
  const chosenBary=inspected?bary.get(inspected.id):undefined;
  useEffect(()=>{
    if(pinId&&inspected?.id!==pinId)setPinId(undefined);
  },[inspected,pinId]);
  const binding=inspected&&frame&&!frame.inputs.includes(inspected.id)&&bindingMode(inspected,frame);
  const result=selectedObject&&state.results.get(selectedObject.id);
  const focusable=selected&&(viewSnapshot.maps?.some(m=>(m.ownerId??m.id)===selected&&(m.kind==='curve'||options.faces))||
    viewSnapshot.circles?.some(c=>c.id===selected)||options.faces&&viewSnapshot.spheres?.some(s=>s.id===selected));
  const canFocus=(id:string)=>!!focusable&&!!selected&&!masks.get(id)?.has(selected);
  const redefineObject=(d:ConstructionDefinition,key?:symbol)=>perform(m=>m.change(doc=>doc.redefine(d.id,d,key)));
  function labelMove(id:string,labelOffset:readonly [number,number],direction?:FrameDirection){
    perform(m=>m.change(doc=>{
      const d=doc.definitions.find(o=>o.id===id);
      if(!d)return;
      const patch=direction?{frameLabels:{...d.appearance?.frameLabels,[direction]:{visible:true,offset:labelOffset}}}:{labelOffset};
      doc.redefine(id,{...d,appearance:{...d.appearance,...patch}});
    }));
  }
  function renameObject(id:string,name:string){
    // The name editor reports validation failures without discarding the draft.
    session.current?.change(doc=>doc.rename(id,name,'release'));setError('');
  }
  const query=search?.trim().toLocaleLowerCase();
  const showSelection=selectedObject&&(collapsed||!!query||hasDrawing(selectedObject.kind));

  return {...model,...views,...panels,...selectionState,
    scene,appearance,hoverTargets,drawingKey,switchDrawing,selectedTextId,setSelectedText,dependencies,showDependencies,projectiveBall,showProjectiveBall,infinityView,setInfinityView,infinityFocus,setInfinityFocus,modes,
    shelf,recallTool,panes,setStyleEditor,previewStyle,preselect,search,setSearch,fileInput,algebraOpen,setAlgebra,algebra,
    lineSettings,setLineSettings,lineSpace,lineFocus,focusLine,toolPicks,setLineGuides,commandWindow,commandInput,
    sphereSettings,setSphereSettings,sphereSpace,sphereFocus,focusSphere,
    commandInsert,pickingCommand,setPickingCommand,programMode,setProgramMode,store,toolRevision,redraw,groups,locks,
    setLocks,swapControls,lockRef,isolation,isolate,viewSnapshot,displayState,section,command,setCommand,options,setOptions,
    pinnedObjects,setPinnedObjects,pinId,setPinId,treeMode,setTreeMode,dockTree,desktop,drafts,rememberPlane,renameTarget,renameAtLabel,overlap,
    chooseCandidates,select,styleBrush,setStyleBrush,selectCamera,selectText,selectMembers,openCollection,applySelectionStyle,locateDependency,
    extend,toggle,anchors,setAnchors,names,shortLabels,bary,snapshot,catalog,selectedObject,page,selectedText,inspected,inspectedResult,
    chosenBary,binding,result,canFocus,redefineObject,labelMove,renameObject,query,showSelection,menu,setMenu,collapsed,
    setCollapsed,perform} as const;
}
export type WorkspaceCore=ReturnType<typeof useWorkspaceCore>;

export type WorkspaceModel=WorkspaceCore & ReturnType<typeof useWorkspaceCameras>;

// The pointer is captured and these controls are disabled for the whole
// gesture. Reconcile them once on release with the final document.
const DragControls=memo(({children}:{children:ReactNode;dragging:boolean})=>children,
  (prev,next)=>prev.dragging&&next.dragging);

export function App(){
  // Callbacks run after all hooks have installed their project and session state.
  function perform(action:(model:DocumentSession)=>void,focusOnLoad?:string){tabs.perform(action,focusOnLoad);}
  const core=useWorkspaceCore(perform);
  const workspace={...core,...useWorkspaceCameras(core)};
  const tabs=useProjectTabs(workspace);
  useWorksheetBridge(tabs.algebraBook,core.state,core.session,core.setError);
  const math=useMathSession(workspace);
  const sheetCameraSource=useRef('view');
  const dialogs=useModalActions(workspace);
  const {scene,appearance,drawingKey,selectedTextId,dependencies,projectiveBall,shelf,recallTool,panes,setStyleEditor,previewStyle,search,setSearch,
    fileInput,algebraOpen,algebra,lineSettings,setLineSettings,lineSpace,lineFocus,toolRequest,requestTool,toolPicks,setLineGuides,
    sphereSettings,setSphereSettings,sphereSpace,sphereFocus,openSphereSpace,toggleSphereVisibility,closeSphereSpace,
    commandWindow,commandInput,commandInsert,setPickingCommand,programMode,setProgramMode,groups,locks,setLocks,
    isolation,isolate,displayState,selection,selected,pickMany,setPickMany,command,setCommand,options,setOptions,
    pinId,setPinId,treeMode,setTreeMode,dockTree,desktop,drafts,rememberPlane,renameTarget,renameAtLabel,overlap,
    chooseCandidates,select,styleBrush,setStyleBrush,selectCamera,selectText,selectMembers,openCollection,applySelectionStyle,locateDependency,
    extend,anchors,setAnchors,names,catalog,selectedObject,page,selectedText,inspected,inspectedResult,chosenBary,
    binding,canFocus,redefineObject,labelMove,renameObject,query,showSelection,session,mathWorker,pointInfo,
    inspection,state,status,ready,dragging,memberDragging,library,choices,tetraEnabled,frame,inspectionId,
    error,setError,bases,cameraObjects,setCameras,cameras,selectedCameraId,host,planeObstacles,reportToolbarBounds,
    compass,planeWindows,masks,changeVisibility,planeIds,viewport,publish,editText,setBackup,inspectDependencies,
    setTransfer,setShowPresets,setMigration,setCreatingTool,setSettings,setCleanupOpen,setBatchRenameIds,renameAt,requestRename,allSelected,multiple,
    drawingIds,tracksOpen,showTracks,trackButton,tracks,sliders,menu,setMenu,collapsed,setCollapsed,viewId,viewTools,
    forView,currentTool,active,picked,draft,choose,parameterTool,canInsert,insertActive,createLineObject,
    toggleDependencyWindow,toggleProjectiveBall,openLineSpace,toggleLineVisibility,closeLineSpace,toggleAlgebra,switchFrame,openPlane,
    cameraKey,selectedCamera,cameraSources,copyCamera,activateSphere,localGrid,study,openCamera,reopenCamera,changeCamera,
    dismissCamera,cameraControls,cameraSheets}=workspace;
  // Sidebars, commands and auxiliary windows leave manual category choices alone.
  useLayoutEffect(()=>{
    if(!isWorkspaceView(panes.front))return;
    const category=panes.front==='algebra'?'algebra':'geometry';
    if(tabs.algebraBook.category!==category)tabs.algebraBook.browse(category);
  },[panes.front,tabs.algebraBook]);
  useLayoutEffect(()=>{
    if(panes.active===cameraKey)sheetCameraSource.current=cameraKey;
  },[cameraKey,panes.active]);
  const {projects,activeProjectId,sourceTitle,save,exportTool,range,openGrace,openFiles,openDrawing,newDrawing,selectProject,
    closeProject,clearScene}=tabs;
  const [completion,setCompletion]=useState<{key:number;id:string}>();
  const completionHost=completion?.key===drawingKey&&!active&&!insertActive&&!styleBrush&&ready
    ?state.definitions.find(d=>d.id===completion.id&&d.kind==='tetrahedron'&&!d.internal):undefined;
  useEffect(()=>{if(completion&&!completionHost)setCompletion(undefined);},[completion,completionHost]);
  function requestCompletion(id:string){
    // Pinned properties may refer to a different object than the current selection.
    setMenu(null);select(id);setCompletion({key:drawingKey,id});
  }
  const relations=useGeometryRelations({state,selection,names,byId:groups.byId,projects,activeProjectId,dragging});
  const {updateTicks,requestBinding,detachFor,inspecting,executeProgram,execute}=math;
  const ggbFile=useRef<HTMLInputElement>(null);
  const [exchange,setExchange]=useState<ExchangeSource>();
  useLayoutEffect(()=>setExchange(undefined),[drawingKey]);
  const {projectiveEnabled,openMap}=dialogs;
  const [lineDisplay,setLineDisplay]=useState<Pick<ViewOptions,'faces'|'hiddenLines'>>();
  useEffect(()=>setLineDisplay(undefined),[drawingKey]);
  useEffect(()=>{if(active||dragging||styleBrush&&selected!==styleBrush.sourceId)setStyleBrush(null);},[active,dragging,styleBrush,selected,setStyleBrush]);
  useEffect(()=>{
    if(!styleBrush)return;
    const cancel=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.isComposing&&!document.querySelector('dialog.overlap-picker[open]')){
        e.stopPropagation();e.preventDefault();setStyleBrush(null);
      }
    };
    window.addEventListener('keydown',cancel,true);
    return()=>window.removeEventListener('keydown',cancel,true);
  },[styleBrush,setStyleBrush]);
  const lineView=useMemo<ViewOptions>(()=>({...options,...lineDisplay,lineGaps:false,environment:{preview:'geometry'}}),[options,lineDisplay]);
  const sphereView=useMemo<ViewOptions>(()=>({...options,lineGaps:false,environment:{preview:'geometry'},
    projection:sphereSpace?.projection??'perspective',plane:sphereSpace?.grid??true,
    axes:sphereSpace?.axes??true,labels:sphereSpace?.labels??true,
    faces:sphereSpace?.faces??options.faces,hiddenLines:sphereSpace?.hiddenLines??options.hiddenLines}),
    [options,sphereSpace?.projection,sphereSpace?.grid,sphereSpace?.axes,sphereSpace?.labels,sphereSpace?.faces,sphereSpace?.hiddenLines]);
  const sphereActive=panes.active==='sphere-space'&&!panes.algebraActive&&!!sphereSpace;
  function changeSphereView(next:ViewOptions){
    const {axes,plane:grid,labels,faces,hiddenLines,projection}=next;
    if(next.frameNotation!==options.frameNotation||next.idealMarkers!==options.idealMarkers)
      setOptions({...options,frameNotation:next.frameNotation,idealMarkers:next.idealMarkers});
    else setSphereSettings(s=>({...s,axes,grid,labels,faces,hiddenLines,projection}));
  }
  const visibility=(id:string)=><LocalVisibility disabled={dragging} hidden={masks.get(id)} selected={drawingIds}
    names={names} definitions={state.definitions} change={(ids,hide)=>changeVisibility(id,ids,hide)}/>;
  const planes=planeIds.flatMap(id=>{
    const parent=state.definitions.find(d=>d.id===id);
    if(!parent)return [];
    const key='plane-'+id;
    const tool=forView(key);
    return [{
      id:'plane-'+id,title:'平面视图 | '+(names.get(id)??parent.name),close:()=>{
        if(panes.maximized==='plane-'+id)panes.maximize(undefined);
        planeWindows.setOpen(id,false);
      },
      rect:planeWindows.get(id)?.rect,saveRect:(rect?:WindowRect)=>planeWindows.saveRect(id,rect),
      content:<Suspense fallback={null}><PlaneView projectionDisabled={!!toolRequest} mathWorker={mathWorker}
        create={defs=>perform(m=>{
          if(!defs.length||m.state.pending||!m.document.definitions.some(d=>d.id===id))throw new Error('平面已更新, 请重新选择');
          m.change(doc=>doc.add(defs));select(defs.at(-1)!.id);
        })} preselect={workspace.preselect} selectionTools={multiple?selectionTools(key):undefined} labelFontSize={options.labelFontSize} key={drawingKey} id={id} toolbar={tools(key,true)} pageLayer={pageLayer(key)} state={displayState} locks={locks} selected={previewStyle?null:selected}
        hoverTargets={appearance.cursorBadge?workspace.hoverTargets:undefined}
        obstacles={planeObstacles.get(key)}
        picked={previewStyle?[]:[...tool.picked,...tool.references,...(multiple?selection:[])]} extend={extend} toggleReference={tool.toggleReference} active={tool.active} names={workspace.shortLabels}
        showAxes={options.axes}
        showIdeal={options.idealMarkers!==false} showMultiplicity={options.multiplicityMarkers}
        ideal={ready&&!dragging&&hasLibrary(state.imports,PROJECTIVE_IMPORT)?tool.markers(displayState,names,selected,isolation):undefined}
        visibility={visibility('plane-'+id)} hidden={masks.get('plane-'+id)} chooseCandidates={chooseCandidates} acceptsHit={tool.acceptsHit} precise={tool.precise}
        initial={planeWindows.get(id)?.settings} remember={rememberPlane} focusTargets={planeWindows.focus} scene={scene} preview={tool.sheetPreview} controls={tool.controls} multiple={pickMany||insertActive}
        generators={tool.generators} chooseGenerator={tool.chooseGenerator}
        draft={tool.draft.points.flatMap(o=>{
          const position=tool.draft.positions?.get(o.id);
          return position?[{id:o.id,label:o.name,position,color:objectColors.point}]:[];
        })} endTool={()=>tool.choose(null)} showFaces={options.faces} disabled={dragging||!ready||!!tool.parameterTool}
        error={key===viewId?error:''} prompt={tool.prompt&&<ConstructionHint text={tool.prompt} inputs={tool.draft.inputs}/>}
        click={(key,p)=>{
          if(key&&toolPicks.active){
            if(!toolPicks.pick(key))setError('请选择兼容的空位, 或先点要替换的输入栏');
          }else tool.sheetClick(parent,key,p);
        }} dark={appearance.tones.canvas==='dark'}
        spaceCamera={()=>scene.get(sheetCameraSource.current)?.cameraState()??viewport.current?.cameraState()}
        labelMove={(owner,offset,direction)=>perform(m=>m.change(doc=>movePlaneLabel(doc,id,owner,offset,direction)))}
        labelLayout={(action,targets)=>perform(m=>m.change(doc=>editPlaneLabels(doc,id,action,targets)))}
        begin={(key,screen)=>{if(!keepGeneratedSelection(state.definitions,selected,key))select(key);math.planeDrag.current?.begin(key,screen);}}
        change={(build,p)=>math.planeDrag.current?.change(build,p)}
        end={cancel=>math.planeDrag.current?.end(cancel)}/></Suspense>
    }];
  });
  const otherViews=[...planes,...cameras,...lineSpace?[{id:'line-space'}]:[],...sphereSpace?[{id:'sphere-space'}]:[],...dependencies?[{id:'dependencies'}]:[],...projectiveBall?[{id:'projective-ball'}]:[]];
  const {deleteObjects,deleteObject,editActions,travelHistory,pasteBindings}=useWorkspaceShortcuts(workspace,otherViews,tabs.save,activeProjectId,
    ids=>confirmBridgeDeletion(tabs.algebraBook,state.definitions,ids));
  function cursorBadge(id:string){
    return appearance.cursorBadge&&ready&&!dragging&&<CursorObjectBadge key={'badge-'+drawingKey} pane={id}
      targets={workspace.hoverTargets} byId={groups.byId} state={state} dark={appearance.tones.canvas==='dark'}/>;
  }
  function pageLayer(id:string){return <>
    {relations}
    {id==='view'&&workspace.section.draft&&<SectionHandle section={workspace.section} scene={scene}/>}
    {cursorBadge(id)}
    <PageTextLayer key={drawingKey} {...page} disabled={dragging||!!forView(id).active||insertActive}
      allSelected={allSelected} selected={selectedTextId} select={selectText} edit={editText}/>
    <CanvasWidgets key={'widgets-'+drawingKey} state={state} disabled={dragging||!ready||insertActive||!!state.error}
      change={f=>perform(m=>m.change(f))} updateTicks={updateTicks}/>
    <CanvasSliders key={'sliders-'+drawingKey} items={sliders} selection={selection} select={select}
      disabled={dragging||!ready||insertActive||!!state.error}
      onTick={(id,tick,key,playing)=>updateTicks([{id,tick}],key,playing)}
      place={(id,sliderPosition)=>perform(m=>m.change(doc=>{
        const d=doc.definitions.find(d=>d.id===id);
        if(d)doc.redefine(id,{...d,appearance:{...d.appearance,sliderPosition}});
      }))}/>
  </>;
  }
  function tools(id:string,planar=false){
    const tool=viewTools.get(id)!;
    const active=toolRequest?.kind==='map'?toolRequest.tool??'MapCreate':toolRequest?.kind==='personal'?toolRequest.tool.library.package:
      toolRequest?.tool??forView(id).active;
    return <DragControls dragging={dragging}><Toolbar planar={planar} spherical={!!tool.sphere} onSphereAngles={tool.parameterTool?undefined:tool.sphereAngles}
    shelf={shelf} personal={choices} imports={state.imports}
    drawingKey={drawingKey} recallTool={panes.active!=='line-space'&&panes.active!=='sphere-space'&&currentTool.owner===id?recallTool:null}
    active={active==='LineStar'?'LinePencil':isTetraLocus(active)?centerPicker.id:active}
    onBounds={bounds=>reportToolbarBounds(id,bounds)}
    onCamera={planar?undefined:()=>openCamera(id)} cameraDisabled={!ready||dragging||status.state!=='ready'}
    onMap={tool=>openMap('define',undefined,tool)} onLineTool={key=>{
      if(planar&&['LineStar','LineField','LinePencil'].includes(key)){viewTools.get(id)!.choose(key);return;}
      forView(id).choose(null);setPickingCommand(false);setMenu(null);
      if(key==='KleinQuadric')createLineObject(key,[],[]);else requestTool({kind:'line',tool:key,ids:selection});
    }}
    onText={ready&&!dragging?()=>{forView(id).choose(null);setPickingCommand(false);editText(selectedText?.id??'');}:undefined}
    disabled={!ready||dragging||!state.imports?.length||planar&&!!forView(id).parameterTool}
    onSelect={(key,repeat)=>{
      if(!constructionEntry(key)){tool.choose(key,variableSphereTool(key),repeat);return;}
      tool.choose(null);setPickingCommand(false);setMenu(null);
      requestTool({kind:'spatial',tool:key,ids:selection,collection:groups.current?.id});
    }}/></DragControls>;
  }
  // Keep every visible header stable from pointerdown to click, including when
  // activating another view. The focus action belongs to the clicked camera.
  function selectionTools(id:string,chart?:{viewport:React.RefObject<Viewport|null>;focusable:boolean}){
    if(!chart&&forView(id).active)return null;
    const includesTexts=allSelected&&page.texts.length>0;
    if(chart&&includesTexts)return null;
    if(multiple)return <WorkspaceSelection key={JSON.stringify(selection)} state={state} byId={groups.byId} ids={selection}
          apply={applySelectionStyle} chart={!!chart} frameCenter={frameCenter(state.results,state.frameId)}
          locked={drawingIds.every(id=>locks.has(id))}
          disabled={dragging||!!active}
          lock={drawingIds.length?()=>setLocks(current=>toggleLocks(current,drawingIds)):undefined}
          show={drawingIds.length?()=>{isolate(new Set(drawingIds));select(null);}:undefined}
          includesTexts={includesTexts} onDelete={selection.length?()=>deleteObjects(selection,includesTexts):undefined}>
          {tracks&&<button title="同步滑动条" aria-label="同步滑动条" aria-expanded={tracksOpen}
            aria-controls={tracksOpen?'workspace-tracks':undefined} disabled={dragging||!tracksOpen&&state.pending}
            onClick={e=>{trackButton.current=e.currentTarget;showTracks(!tracksOpen);}}><Icon name="play" size={16}/><span>同步播放</span></button>}
          {selection.length>1&&<button title="批量重命名 (F2)" aria-label="批量重命名" disabled={dragging||!!active}
            onClick={()=>setBatchRenameIds(selection)}><Icon name="edit" size={16}/><span>批量重命名</span></button>}
          <button title="将所选对象存为集合" aria-label="新建集合" disabled={dragging||!!active}
            onClick={()=>groups.create(selection)}><Icon name="layers" size={16}/><span>新建集合</span></button>
        </WorkspaceSelection>;
    if(!selectedObject)return null;
    if(!showSelection&&!(id==='line-space'&&lineSpaceLayer(selectedObject.kind)))return null;
    const focus=chart?chart.focusable&&(id==='sphere-space'||selectedObject.kind==='lineFamily'):canFocus(id);
    const defaults=objectStyleDefaults(selectedObject,state);
    const member=id==='line-space'&&(selectedObject.kind==='line'||selectedObject.kind==='segment');
    const result=state.results.get(selectedObject.id);
    const family=result?.status==='valid'?result.value.lineFamily:undefined;
    return <SelectionToolbar lineSurface={!family||family.dimension>=2} frameCenter={frameCenter(state.results,state.frameId)} onPlane={['plane','triangle','polygon'].includes(selectedObject.kind)?openPlane:undefined}
          lieSphere={result?.status==='valid'?result.value.lieSphere:undefined}
          detach={collapsed||query||pinId&&pinId!==selected?detachFor(selectedObject):undefined} key={selected} definition={selectedObject}
          label={names.get(selectedObject.id)} defaults={member?{...defaults,labelVisible:true}:defaults} disabled={dragging}
          onSphere={chart?undefined:activateSphere(id)} onFocus={!focus?undefined:id==='sphere-space'?
            ()=>workspace.focusSphere(n=>n+1):()=>(chart?chart.viewport.current:scene.get(id))?.focusObject(selectedObject.id)}
          locked={locks.has(selectedObject.id)} onLock={()=>setLocks(prev=>toggleLocks(prev,[selectedObject.id]))}
          brushActive={styleBrush?.sourceId===selectedObject.id}
          onBrush={canBrushObject(selectedObject)?()=>setStyleBrush(current=>current?.sourceId===selectedObject.id?null:extractBrushStyle(selectedObject,{defaults:state.defaultStyles,definitions:state.definitions})):undefined}
          onIsolate={()=>{isolate(new Set([selectedObject.id]));select(null);}}
          onChange={(patch,key)=>perform(m=>m.change(doc=>{const d=doc.definitions.find(d=>d.id===selected)!;doc.redefine(d.id,{...d,appearance:{...d.appearance,...patch}},key);}))}
          includesTexts={includesTexts} onDelete={()=>includesTexts?deleteObjects(selection,true):deleteObject(selectedObject.id)}/>;
  }
  function actions(id:string){
    const {prompt:regular,active,draft,controls,choose,references}=forView(id);
    if(variableSphereTool(active))return null;
    const prompt=bases.has(id)&&!forView(id).sphere&&active==='Point'&&!draft.anchor&&!references.length?'点击基准面可创建自由点, 点击其他对象可创建附着点':regular;
    return prompt&&<DrawingPrompt toolKey={active??undefined}><span role="status"><ConstructionHint text={prompt} inputs={draft.inputs}/></span>
      <WorkspaceDraftControls {...controls}/>
      <button aria-label="取消作图" title="取消作图 (Esc)" onClick={()=>choose(null)}><Icon name="close" size={17}/></button>
    </DrawingPrompt>;
  }
  const sheets=cameraSheets((camera,controller)=>(
    <WorkspaceCamera key={drawingKey} frameId={state.frameId} study={study(camera.id)} scene={scene} controller={controller} camera={camera} options={options} onOptions={setOptions}
      visibility={visibility(camera.id)}
      onProjection={projection=>setCameras(current=>current.map(c=>c.id===camera.id?{...c,projection}:c))}
      onEnvironment={environment=>changeCamera(camera.id,{environment})}
      dragging={dragging} tools={tools(camera.id)} selection={actions(camera.id)||selectionTools(camera.id)}>
      {pageLayer(camera.id)}
    </WorkspaceCamera>
  ));
  const chartProps={multiple:pickMany||insertActive,extend,rename:renameAtLabel,hoverTargets:appearance.cursorBadge?workspace.hoverTargets:undefined,
    labelMove,state,selected,select,names,locked:locks,scene,selection,previewStyle,setDragging:memberDragging,
    chooseCandidates,dark:appearance.tones.canvas==='dark',power:workspace.power,isolation,disabled:dragging||!ready,perform};
  function openProgram(){
    setMenu(null);setProgramMode('floating');
    panes.host.current?.querySelector<HTMLTextAreaElement>('.program-floating textarea')?.focus();
  }
  return <InfinityFocus value={(id,index)=>{
    if(!projectiveBall)toggleProjectiveBall();else panes.raise('projective-ball');
    workspace.setInfinityFocus({id,index});
  }}><ToolPickContext value={toolPicks}><StylePreviewContext value={setStyleEditor}><TraceContext value={scene.traces}><Precision value={options.precision??8}><div className="app-shell" onDoubleClickCapture={e=>{
    if(dragging||active||insertActive||e.ctrlKey||e.metaKey||!(e.target instanceof Element))return;
    const id=e.target.closest('[data-rename-object]')?.getAttribute('data-rename-object');
    if(id){e.stopPropagation();renameAtLabel(id,e);}
  }}>
    {renameAt&&renameTarget&&<LabelRename definitions={state.definitions} names={names} x={renameAt.x} y={renameAt.y} definition={renameTarget}
      disabled={dragging} onRename={renameObject} close={()=>requestRename(undefined)}/>}
    <OverlapPicker preselect={workspace.preselect} key={drawingKey} api={overlap} definitions={state.definitions} names={names} results={state.results} revision={state.snapshot.revision}/>
    {completionHost&&<TetraCompletion key={drawingKey} state={state} host={completionHost}
      target={!dragging&&selectedObject!==completionHost&&!selectedObject?.internal?selectedObject:undefined}
      names={names} perform={perform} select={select} close={()=>setCompletion(undefined)}/>}
    {pasteBindings&&<PasteBindings {...pasteBindings}/>}
    {tabs.naming&&<ProjectNameDialog title={tabs.naming.mode==='rename'?'重命名工程':tabs.naming.mode==='saveAs'?'另存为':'保存工程'}
      icon={tabs.naming.mode==='rename'?'edit':tabs.naming.mode==='saveAs'?'saveAs':'save'}
      initial={tabs.naming.project.title} close={tabs.cancelName} confirm={tabs.confirmName}/>}
    <WorkspaceHeader onRenameProject={tabs.renameProject} title={sourceTitle} projects={projects} activeProjectId={activeProjectId} projectsDisabled={dragging||!ready}
      onSelectProject={selectProject} onCloseProject={closeProject}
      localGrid={sphereActive?undefined:localGrid(cameraKey)} appearance={appearance} onCommand={()=>{setMenu(null);panes.maximize(undefined);panes.raise('command');commandWindow.reveal();}}
      programMode={programMode} onProgram={next=>{setMenu(null);setProgramMode(next);}}
      onCloseView={()=>{setMenu(null);panes.closeView.current?.();}} sheets={[...sheets,...planes]}
      onPlane={selectedObject&&['plane','triangle','polygon'].includes(selectedObject.kind)&&!planeIds.includes(selectedObject.id)?openPlane:undefined}
      onPresets={()=>{setMenu(null);setShowPresets(true);}} customLayout={!!dockTree||!!desktop}
       storedCameras={cameraObjects.filter(c=>c.closed)} reopenCamera={reopenCamera}
       cameraSources={cameraSources} onCopyCamera={copyCamera} lineSpace={!!lineSpace} onLineSpace={lineSpace?closeLineSpace:()=>openLineSpace()} algebra={algebra} onAlgebra={()=>toggleAlgebra()} onMigrate={tool=>{choose(null);setMigration(tool);}} waiting={library.waiting}
      dependencies={dependencies} onDependencyWindow={toggleDependencyWindow}
      projectiveBall={projectiveBall} onProjectiveBall={toggleProjectiveBall}
      sphereSpace={!!sphereSpace} onSphereSpace={sphereSpace?closeSphereSpace:()=>openSphereSpace()}
      onShare={()=>{choose(null);setTransfer({mode:'share'});}}
      onInstall={wanted=>{choose(null);setTransfer({mode:'install',wanted});}}
      onExport={exportTool} onManageTools={()=>{setMenu(null);setSettings('tools');}}
      personal={library.tools} libraryWarning={library.warning} onPersonal={tool=>{choose(null);if(tool)requestTool({kind:'personal',tool});else setCreatingTool(true);}} drafts={drafts.entries} draftWarning={drafts.warning} onRestore={key=>{
      try{openDrawing(readDraft(window.localStorage,key),'本机草稿');}
      catch(e){setError(e instanceof Error?e.message:'草稿无效');setMenu(null);}
    }} state={state} status={status} ready={ready} dragging={dragging} tetraEnabled={tetraEnabled}
      windows={panes.layout} onShowWindow={key=>{panes.showWindow(key);setMenu(null);}}
      onNewCollection={state.definitions.length&&!dragging&&!active&&!insertActive?()=>groups.create(selection):undefined}
      onCleanup={state.definitions.length&&!dragging&&!active&&!insertActive?()=>setCleanupOpen(true):undefined}
      arrangement={otherViews.length||algebra?panes.layout.arrangement??'windows':undefined}
      onArrange={mode=>{panes.arrange(mode);setMenu(null);}}
      pair={otherViews.length+Number(algebra)===1?{direction:panes.layout.tileDirection??'auto',set:panes.setTileDirection}:undefined}
      onBackup={range&&(range.undo||range.redo)?()=>{
        setMenu(null);setBackup({revision:session.current!.document.revision,range});
      }:undefined}
      onPublish={status.state==='ready'&&!active&&!forView(cameraKey).active&&!state.pending&&!dragging?
        ()=>{setMenu(null);publish({id:panes.active==='projective-ball'?'projective-ball':selectedCamera?.id??cameraKey});}:undefined}
      dock={panes.layout.dock} onDock={side=>{panes.dockAt(side);setMenu(null);}} onLayoutReset={()=>{
        panes.reset();planeWindows.resetPlacement();commandWindow.reset();
        setSphereSettings(s=>s?.rect?{...s,rect:undefined}:s);
        shelf.update(s=>({...s,hidden:false,only:false}));
        setCameras(current=>current.map(camera=>camera.rect?{...camera,rect:undefined}:camera));setMenu(null);
      }}
      menu={menu} setMenu={setMenu} view={sphereActive?sphereView:options} onView={sphereActive?changeSphereView:setOptions}
      onNew={newDrawing} onGrace={openGrace}
      onExchange={kind=>{
        choose(null);
        if(kind==='ggb')ggbFile.current?.click();
        else setExchange({kind});
      }}
      onStartup={()=>{setMenu(null);workspace.setShowStartup(true);}}
      onSaveTemplate={()=>{setMenu(null);workspace.setSavingTemplate(true);}}
      editActions={editActions}
      onUndo={()=>travelHistory('undo')} onRedo={()=>travelHistory('redo')}
      onFrame={switchFrame} view3D={workspace.view3D} sphereFrames={workspace.sphereFrames} onClear={clearScene}
      onImport={imports=>{choose(null);perform(m=>m.change(d=>d.setImports(imports)));setMenu('library');}}
      onSettings={()=>{setMenu(null);setSettings(true);}}
      onOpen={()=>{setMenu(null);fileInput.current?.click();}} onSave={save}/>
    <input ref={ggbFile} aria-label="导入 GeoGebra 文件" type="file" accept=".ggb,.ggt" hidden onChange={e=>{
      const file=e.target.files?.[0];
      e.target.value='';
      if(file)setExchange({kind:'ggb',file});
    }}/>
    {exchange&&<ExchangeDialog options={options} input={exchange} state={state} openGgb={tabs.openGgb} download={tabs.download} execute={executeProgram} close={()=>setExchange(undefined)}/>}
    <input ref={fileInput} type="file" accept=".rgl,.rglhistory,.json" multiple hidden aria-label="打开工程文件" onChange={e=>{
      const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';if(files.length)void openFiles(files);
    }}/>

    <Workspace panes={panes} command={{model:commandWindow,content:
      <CommandWindow model={commandWindow} error={error||state.error}>
        <DragControls dragging={dragging}><CommandBar input={commandInput} catalog={catalog} value={command} onChange={s=>{setCommand(s);if(s!==command)setError('');}}
          disabled={!ready||dragging} onEnter={execute} onRun={executeProgram} insert={commandInsert}
          mode={programMode} setMode={setProgramMode} host={panes.host}
          picking={insertActive} canPick={canInsert} onPick={setPickingCommand}/></DragControls>
      </CommandWindow>}} onLineSpace={()=>openLineSpace(false)} onSphereSpace={()=>openSphereSpace(false)} onDependencyWindow={toggleDependencyWindow}
      onProjectiveBall={toggleProjectiveBall} onProgram={openProgram} onAlgebra={()=>toggleAlgebra(false)} sheets={[...planes,...sheets,...lineSpace?[{
        id:'line-space',title:'直线空间',rect:lineSpace.rect,close:closeLineSpace,saveRect:(rect?:WindowRect)=>setLineSettings(s=>({...s,rect})),
        content:<Suspense fallback={null}>{cursorBadge('line-space')}<LineSpace {...chartProps} key={drawingKey} settings={lineSpace} configure={patch=>setLineSettings(s=>({...s,...patch}))} focus={lineFocus}
          recallTool={panes.active==='line-space'?recallTool:null}
          selectionTools={(viewport,focusable)=>selectionTools('line-space',{viewport,focusable})}
          lineView={lineView} onLineView={({faces,hiddenLines})=>setLineDisplay({faces,hiddenLines})}
          preview={setLineGuides}/></Suspense>
      }]:[],...sphereSpace?[{
        id:'sphere-space',title:'球空间',rect:sphereSpace.rect,close:closeSphereSpace,saveRect:(rect?:WindowRect)=>setSphereSettings(s=>({...s,rect})),
        content:<Suspense fallback={null}>{cursorBadge('sphere-space')}<SphereSpace {...chartProps} key={drawingKey} settings={sphereSpace} configure={patch=>setSphereSettings(s=>({...s,...patch}))} focus={sphereFocus}
          recallTool={panes.active==='sphere-space'?recallTool:null}
          selectionTools={(viewport,focusable)=>selectionTools('sphere-space',{viewport,focusable})}
          sphereView={sphereView} onSphereView={changeSphereView} tool={forView('sphere-space')} actions={actions('sphere-space')}/></Suspense>
      }]:[],...projectiveBall?[{
        id:'projective-ball',title:'无穷远平面',close:toggleProjectiveBall,
        rect:workspace.infinityView?.rect,saveRect:(rect?:WindowRect)=>workspace.setInfinityView(s=>({...s??initialInfinity,rect})),
        content:<Suspense fallback={null}><InfinityPlaneWindow key={drawingKey} state={state} scene={scene} recallTool={panes.active==='projective-ball'?recallTool:undefined}
          options={options} dark={appearance.tones.canvas==='dark'} disabled={dragging||!ready} names={workspace.shortLabels}
          selection={selection} selected={selected} select={select} extend={extend} multiple={pickMany||insertActive}
          settings={workspace.infinityView??initialInfinity} configure={patch=>{workspace.setInfinityView(s=>({...s??initialInfinity,...patch}));drafts.schedule();}}
          drag={math.planeDrag.current} preselect={workspace.preselect} locks={locks} focus={workspace.infinityFocus}
          stage={input=>!toolPicks.active&&currentTool.infinityInput(input)} picking={!!active||toolPicks.active} pick={id=>toolPicks.active?toolPicks.pick(id):currentTool.card(id)}
          add={defs=>perform(model=>{model.change(doc=>doc.add(defs));select(defs.at(-1)!.id);})}/></Suspense>
      }]:[],...dependencies?[{
        id:'dependencies',title:'依赖窗口',close:()=>toggleDependencyWindow(),
        content:<Suspense fallback={null}><DependencyWindow key={drawingKey} definitions={state.definitions} results={state.results} styles={state.defaultStyles}
          names={names} selection={active&&currentTool.references.length?[...currentTool.references,...selection]:selection}
          locate={dragging?undefined:(id,multi)=>{
            if(multi&&active)currentTool.toggleReference(id);
            else if(multi||pickMany||insertActive)extend(id);
            else select(id);
          }}/></Suspense>
      }]:[]]} algebra={algebraOpen!==undefined?{
      close:toggleAlgebra,hidden:!algebra,
      content:<Suspense fallback={null}><AlgebraBridgeContext.Provider value={{
        disabled:dragging||!ready||state.pending,error:setError,plot:(sheet,row)=>perform(model=>{
          if(model.state.pending||sheet.book!==tabs.algebraBook)throw new Error('请等待绘图更新');
          model.change(doc=>plotRow(doc,sheet,row));
          tabs.algebraBook.browse('geometry');
        })
      }}><AlgebraWindow key={tabs.algebraBook.id} book={tabs.algebraBook}
        state={state} selected={selected} onSelect={select}
        disabled={dragging||!ready} onExecute={execute}/></AlgebraBridgeContext.Provider></Suspense>
    }:undefined} tools={<>
        {toolRequest?<Suspense fallback={null}><ConstructionTools workspace={workspace} math={math} actions={dialogs}/></Suspense>:
          constructionMethods(active)?<ConstructionMethodPanel key={currentTool.owner+active} tool={currentTool} state={state} names={names} disabled={!ready||dragging}/>:
          variableSphereTool(active)&&<SphereToolPanel tool={currentTool} state={state} names={names} disabled={!ready||dragging}/>}

        {tracksOpen&&tracks&&<WorkspaceTracks key={JSON.stringify(tracks.map(t=>[t.id,t.ticks]))}
          tracks={tracks} disabled={!ready||dragging||!!state.error||!!menu} change={bindTracks(()=>session.current,tracks,updateTicks)}
          close={()=>{showTracks(false);trackButton.current?.focus({preventScroll:true});}}/>}
        {isolation&&<button className="end-isolation floating" onClick={()=>isolate(null)}><Icon name="close" size={16}/>退出隔离</button>}
        {[...viewTools.values()].map(tool=>tool.parameterTool&&<div key={tool.owner} hidden={tool!==currentTool}>
          <ViewToolParameters tool={tool} state={state} frame={frame} tetraEnabled={tetraEnabled}
            perform={perform} select={select} setCollapsed={setCollapsed} setSearch={setSearch}/>
        </div>)}
    </>} objects={
      <ObjectBrowser key={tabs.algebraBook.id} book={tabs.algebraBook} definitions={state.definitions}
        reveal={algebra?undefined:toggleAlgebra} selectMatrix={id=>{setPinId(undefined);select(id);}} controls={<>
          <select ref={hoverSelect} className="tree-mode" aria-label="对象排列" value={treeMode}
            onChange={e=>setTreeMode(e.target.value as TreeMode)}>
            {Object.entries(treeModes).map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select>
          {state.definitions.length>1&&<button className="icon-button" aria-label="多选对象" aria-pressed={pickMany}
            title="多选对象 (Ctrl+单击)" disabled={!!active||dragging} onClick={()=>{setPickingCommand(false);setPickMany(!pickMany);}}><Icon name="multiple" size={16}/></button>}
          {(state.definitions.length>0||page.texts.length>0||cameraObjects.length>0||search!==null)&&<button className="icon-button" aria-pressed={search!==null} aria-label="搜索对象" title="搜索对象" onClick={()=>setSearch(search===null?'':null)}><Icon name="search" size={16}/></button>}
        </>}>
        {search!==null&&<div className="object-search"><Icon name="search" size={16}/>
          <input autoFocus placeholder="按名称或类型搜索" aria-label="按名称或类型搜索" value={search} onChange={e=>setSearch(e.target.value)}
            onKeyDown={e=>{
              if(e.nativeEvent.isComposing)return;
              if(e.key==='Escape'){
                e.preventDefault();setSearch(null);
                panes.host.current?.querySelector<HTMLElement>('[aria-label="搜索对象"]')?.focus();
              }else if(['ArrowDown','ArrowUp','Enter'].includes(e.key)){
                e.preventDefault();focusTreeMatch(panes.host.current,e.key);
              }
            }}/>
          <button aria-label="关闭搜索" onClick={()=>setSearch(null)}><Icon name="close" size={16}/></button>
        </div>}
        <CardSelection value={dragging||parameterTool?null:active?
          {ids:currentTool.references,extend:currentTool.toggleReference,multiple:false,references:true}:
          {ids:selection,extend,multiple:pickMany||insertActive}}>
          <ObjectTree pinnedObjects={workspace.pinnedObjects} onAxis={!ready||dragging||state.pending||active||insertActive?undefined:(id,axis)=>{
            if(axis){select(axis);return;}
            const family=state.definitions.find(d=>d.id===id);
            const r=state.results.get(id);
            if(family&&r?.status==='valid'&&r.value.lineFamily?.type==='special')createLineObject('FirstAxis',[family],[]);
          }} onPin={id=>{
            const pins=workspace.pinnedObjects;
            if(pins.includes(id))workspace.setPinnedObjects(pins.filter(key=>key!==id));
            else if(pins.length<10000)workspace.setPinnedObjects([...pins,id]);
            else setError('置顶对象上限为 10000');
          }} names={names} shortLabels={workspace.shortLabels} state={state} query={query} mode={treeMode} locks={locks} localHidden={masks.get(viewId)}
            selectedId={selected} dragging={dragging} onSelect={id=>{
              if(id&&toolPicks.active){
                if(!toolPicks.pick(id))setError('请选择兼容的空位, 或先点要替换的输入栏');
                return;
              }
              currentTool.card(id);
            }} lineHidden={lineSettings?.hidden} onLineSpace={lineSpace?toggleLineVisibility:undefined}
            sphereHidden={sphereSettings?.hidden} onSphereSpace={sphereSpace?toggleSphereVisibility:undefined}
            picking={draft.personal?{ids:picked,kinds:nextKinds(draft.personal,draft.inputs,currentTool.owner.startsWith('plane-'))}:undefined}
            onNote={(id,text)=>{if(!session.current)throw new Error('当前绘图尚未就绪');session.current.change(d=>d.setObjectNote(id,text));setError('');}}
            onRedefine={redefineObject} onRename={renameObject}>
            <WorkspaceGroups model={groups} selection={selection} disabled={dragging||!!active||insertActive}
              open={openCollection} query={query} apply={applySelectionStyle}/>
            <PageTextTree allSelected={allSelected} page={page} selected={selectedTextId} select={selectText} edit={editText}
              disabled={dragging||!!active||insertActive} query={query}/>
            <CameraTree {...cameraControls} selected={selectedCameraId} select={selectCamera} query={query}/>
          </ObjectTree>
        </CardSelection>
      </ObjectBrowser>
    } properties={<ObjectProperties book={tabs.algebraBook} reveal={algebra?undefined:toggleAlgebra} matrix={inspected?.kind==='matrix'?inspected.id:undefined}><ObjectPanel key={drawingKey} names={names} notation={options.frameNotation} personal={choices}
          selectionPanel={selectedCamera?<CameraProperties key={selectedCamera.id} {...cameraControls} item={selectedCamera}
            remove={()=>dismissCamera(selectedCamera.id,true)} close={()=>dismissCamera(selectedCamera.id)}/>:
            selectedText?<PageTextProperties key={selectedText.id} page={page} item={selectedText}
            disabled={dragging||!!active} edit={editText} locate={locateDependency}/>:
            groups.current||multiple?<CollectionProperties key={groups.current?.id??'selection'}
            model={groups} selection={selection} state={state} names={names} locate={locateDependency}
            disabled={dragging||!!active} apply={applySelectionStyle} onBatchRename={setBatchRenameIds}/>:undefined}
          partActions={{save:groups.create,select:selectMembers,apply:(id,role,patch,keep,key)=>
            perform(m=>m.change(d=>d.replace(applyPartStyle(d.definitions,id,role,patch,keep),key)))}}
          object={inspected} pinned={!!pinId} pin={setPinId} onDependencies={inspectDependencies} onLocate={active?undefined:locateDependency}
          detach={detachFor(inspected)} detachSlot={math.detachSlot} registry={workspace.registry.current??undefined} rewire={math.reconnectInput}
          onBranch={(source,action,i)=>perform(m=>{
            if(m.state.pending||!m.document.definitions.includes(source))throw new Error('方程已更新, 请重新选择分支');
            if(!hasLibrary(m.document.imports,BASIC_IMPORT))throw new Error('请先导入 basic');
            const defs=buildDefinition(action+'_'+source.kind,[source],[String(i)],m.document.definitions,undefined,m.document.frameId);
            m.change(doc=>doc.add(defs));choose(null);setSearch(null);select(defs[0].id);
          })}
          onTick={(id,tick,key,playing)=>updateTicks([{id,tick}],key,playing)}
          section={inspected?.kind==='surface'&&!inspected.internal?{
            stage:workspace.section,
            disabled:!ready||state.pending||dragging||!!active||insertActive||!!styleBrush,
            apply:build=>perform(m=>{
              if(m.state.pending||!m.document.definitions.includes(inspected))throw new Error('曲面已更新, 请重新选择');
              const next=build(m.document.definitions);
              m.change(doc=>doc.replace(next.definitions));select(next.selection);
            })}:undefined}
          worksheetAction={inspected&&<>
            {inspected.worksheet&&<button className="apply-button" disabled={dragging||state.pending||inspectedResult?.status!=='valid'}
              onClick={()=>perform(m=>m.change(doc=>doc.releaseWorksheet(inspected.id)))}>
              <Icon name="detach"/>解除工作表关联</button>}
            <AlgebraPullAction book={tabs.algebraBook} d={inspected} error={setError}
              reveal={()=>{if(!algebra)toggleAlgebra();}}
              disabled={!ready||state.pending||dragging||!!active||insertActive||!!styleBrush}/>
          </>}
          basicAction={inspected?.kind==='tetrahedron'&&!inspected.internal?
            <button type="button" className="prop-action-bar"
              disabled={!ready||state.pending||dragging||!!active||insertActive||!!styleBrush||!!completionHost}
              onClick={()=>requestCompletion(inspected.id)}>
              <Icon name="symmetry" size={15}/>
              <span>对称补全</span>
              <Icon name="right" size={13}/>
            </button>:undefined}
          extra={<>
          {inspected&&!inspected.internal&&inspected.tool.package.startsWith('projective3d.personal.')&&
            <PersonalExpandButton key={'expand:'+inspected.id} id={inspected.id} session={session} personal={library.tools}
              disabled={!ready||state.pending||dragging||!!active||insertActive||!!styleBrush}/>}
          {inspected&&<FaceRegionActions key={'face-region:'+inspected.id} d={inspected} state={state} select={select}
            disabled={!ready||state.pending||dragging||!!active||insertActive||!!styleBrush||!!completionHost}
            create={(tool,owner,scalars,indices)=>perform(m=>{
              if(m.state.pending||!m.document.definitions.includes(owner))throw new Error('多面体已更新, 请重新选择');
              const defs=buildDefinition(tool,[owner],scalars,m.document.definitions,undefined,m.document.frameId);
              if(indices)defs[0]={...defs[0],parameters:{...defs[0].parameters,indices}};
              m.change(doc=>doc.add(defs));
              select(defs[0].id);
            })}/>}
          {inspected&&<LocalPointBinding point={inspected} names={names}/>}
          {inspected&&<LineProperties d={inspected} state={state}/>}
          {inspected&&(inspected.kind==='projectiveMap'||inspected.kind==='matrix')&&<MapProperties key={inspected.id} state={state} d={inspected}
            open={openMap} disabled={!projectiveEnabled} generate={()=>{
              choose(null);setPickingCommand(false);setMenu(null);
              requestTool({kind:'spatial',tool:'JoinLocus',ids:[inspected.id]});
            }}/>}
          {inspected&&/^Map(Strict)?Image/.test(inspected.tool.name)&&inspected.tool.package===PROJECTIVE_IMPORT.package&&
            <button type="button" className="card-link" disabled={!projectiveEnabled} onClick={()=>openMap('compare',inspected.inputs[0])}>原像与像</button>}
          {inspected?.kind==='point'&&inspectedResult?.status==='valid'&&inspectedResult.value.coordinates&&!inspectedResult.value.approximate&&
            <PointCoordinates motion={scene.planeMotion} revision={state.snapshot.revision} dragging={dragging} key={inspected.id+'-'+frame?.id} point={inspected} coordinates={inspectedResult.value.coordinates}
              info={pointInfo?.inspectPoint===inspectionId.current?pointInfo.result:undefined}
              disabled={dragging||state.pending} frame={tetraEnabled?frame:undefined} binding={binding||undefined}
              onBind={()=>perform(m=>requestBinding(m,inspected.id,frame!.id))}
              onEdit={(chart,values)=>perform(m=>mathWorker.current?.postMessage(m.pointEditRequest(inspected.id,chart,values)))}/>}
          {chosenBary&&inspected&&<div className="bary-movement">
            <label className="field-label">基准顶点<select value={chosenBary.index} disabled={dragging} onChange={e=>setAnchors(new Map(anchors).set(inspected.id,Number(e.target.value)))}>
              {chosenBary.labels.map((name,i)=><option key={i} value={i} disabled={chosenBary.weights[i]==='1'}>{name}{chosenBary.weights[i]==='1'?' (权重为 1)':''}</option>)}
            </select></label>
          </div>}
          {inspected?.kind!=='point'&&inspecting&&inspection&&inspection.id===inspectionId.current&&!state.pending&&!dragging&&
            !('coordinates' in inspection.result)?
            <FrameProperties vertices={inspecting.inputs.map(id=>state.definitions.find(o=>o.id===id)?.name??'?')}
              editable={inspected?.tool.name.startsWith('Bary')&&inspected.parameters.scalars?inspected.parameters.scalars:undefined}
              data={inspection.result} notation={options.frameNotation} frameName={inspecting.name}/>:null}</>}
          algebraic={inspected&&inspectedResult?.status==='valid'&&supportsAlgebraicDiagnostics(inspected.kind,inspectedResult.value)?{
            revision:state.snapshot.revision,
            paused:dragging||state.pending,
            extract:(source,value,revision,action,chosen)=>perform(m=>{
              if(m.state.pending||m.state.snapshot.revision!==revision)
                throw new Error('对象已更新, 请重新选择');
              const current=m.document.definitions.find(o=>o.id===source.id);
              const currentResult=m.state.results.get(source.id);
              if(!current||currentResult?.status!=='valid'||currentResult.value!==value)
                throw new Error('对象已更新, 请重新选择');
              if(!hasLibrary(m.document.imports,BASIC_IMPORT))throw new Error('请先导入 basic');
              const defs=buildAlgebraicExtraction(current,action,m.document.definitions,chosen,m.document.frameId);
              m.change(doc=>doc.add(defs));
              choose(null);setSearch(null);select(defs[0].id);
            })
          }:undefined}
          frameData={inspected?.kind!=='point'&&inspecting&&inspection&&inspection.id===inspectionId.current&&!state.pending&&!dragging&&
            'coordinates' in inspection.result?{frameName:inspecting.name,coordinates:inspection.result.coordinates,vector:'vector' in inspection.result&&inspection.result.vector}:undefined}
          state={state} dragging={dragging}
          onDelete={deleteObject} onRedefine={redefineObject}
          onExpressions={(d,values)=>perform(m=>m.change(doc=>{
            doc.redefine(d.id,editExpressions(d,values,doc.definitions,doc.frameId));
          }))} onRename={renameObject}/></ObjectProperties>}>
        <div className="viewport" ref={host}/>
        <CanvasControls frameId={state.frameId} study={study('view')} viewport={viewport} view={options} onView={setOptions} compass={compass} visibility={visibility('view')}
          tools={tools('view')} selection={actions('view')||selectionTools('view')} disabled={status.state!=='ready'||dragging} collapsed={collapsed} expand={()=>setCollapsed(false)}/>
        {pageLayer('view')}
      {status.state!=='ready'&&<div className="view-message" role={status.state==='error'?'alert':undefined}><h2>{status.state==='error'?'无法启动三维视图':'正在初始化'}</h2>{status.state==='error'&&<><p>{status.message}</p><button onClick={()=>window.location.reload()}>重新加载</button></>}</div>}

    </Workspace>
    <WorkspaceModals workspace={workspace} projects={tabs} math={math} actions={dialogs} onDeleteObjects={deleteObjects}/>
  </div></Precision></TraceContext></StylePreviewContext></ToolPickContext></InfinityFocus>;
}
