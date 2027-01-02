import type {ProgramReply} from './commandProgramClient';
import {encodeProject} from './algebraProject';
import type {AlgebraBook} from './algebraSheets';
import {readWorkspaceFile,restoreChecked,type RestoreRequest} from './workspaceHistoryFile';
import {mainView,restoreViews} from './workspaceViews';
import {compactQuery} from './workspaceLayout';
import {type PersonalTool} from '@projective3d/document';
import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {DocumentSession,encodeDrawing,decodeDrawing} from '@projective3d/document';
import {namedProject,blankProjectFile,blankProjectTab,closeProjectTab,newProjectTab,openedProjectTab,projectTitle,type ProjectTab} from './projectTabs';
import {loadGlobalDefaultStyles} from './defaultStyleStorage';
import {
  loadCustomTemplateDrawing,
  readRecentProjectDrawing,
  recordRecentProject,
  referenceTetrahedronDrawing,
  saveCustomTemplate,
  type BuiltinTemplateId,
  type CustomStartupTemplate,
  type RecentProjectEntry,
} from './startupTemplates';
import type {WorkspaceModel} from './App.tsx';

export function useProjectTabs(workspace:WorkspaceModel){
  const {scene,switchDrawing,showDependencies,showProjectiveBall,setInfinityView,setInfinityFocus,modes,panes,setSearch,setAlgebra,algebra,setLineSettings,focusLine,requestTool,
    setSphereSettings,focusSphere,
    setLineGuides,store,redraw,locks,setLocks,swapControls,isolate,setOptions,setPinId,setTreeMode,drafts,select,
    anchors,setAnchors,session,state,ready,dragging,setError,setBases,setBookmarks,setCameras,hideMainGuide,
    host,planeWindows,restoreHidden,viewport,setRecovery,inspectDependencies,requestRename,menu,setMenu,
    setCollapsed,active,choose,parameterTool}=workspace;
  const [initialProject]=useState(()=>newProjectTab(blankProjectFile(loadGlobalDefaultStyles()),{placeholder:true}));
  const [projects,setProjectsState]=useState<readonly ProjectTab[]>([initialProject]);
  const projectsRef=useRef<readonly ProjectTab[]>(projects);projectsRef.current=projects;
  const [activeProjectId,setActiveProjectIdState]=useState(initialProject.id);
  const activeProjectIdRef=useRef(activeProjectId);activeProjectIdRef.current=activeProjectId;
  const cleanRevisions=useRef(new Map<string,number>([[initialProject.id,0]]));
  const opening=useRef(0);
  const algebraBook=projects.find(project=>project.id===activeProjectId)!.algebraBook;
  useLayoutEffect(()=>{
    scene.traces.select(activeProjectId,projects);
  },[scene,activeProjectId,projects]);
  useSyncExternalStore(algebraBook.watchContent,algebraBook.unsaved,algebraBook.unsaved);
  useEffect(()=>{
    function protectProjects(event:BeforeUnloadEvent){
      const id=activeProjectIdRef.current,doc=session.current?.document;
      if(projectsRef.current.some(project=>project.dirty||project.algebraBook.unsaved())||
        doc&&doc.contentRevision!==cleanRevisions.current.get(id))event.preventDefault();
    }
    window.addEventListener('beforeunload',protectProjects);
    return ()=>window.removeEventListener('beforeunload',protectProjects);
  },[]);
  // Source labels follow file-load undo and redo without being serialized.
  const sources=useRef(new WeakMap<object,string>());
  const [sourceTitle,setSourceTitle]=useState('');
  useEffect(()=>{
    const model=session.current;
    if(!model)return;
    const id=activeProjectIdRef.current,baseline=cleanRevisions.current.get(id);
    const dirty=baseline!==undefined&&model.document.contentRevision!==baseline;
    setProjectsState(previous=>{
      let changed=false;
      const next=previous.map(project=>{
        if(project.id!==id)return project;
        const nextDirty=project.dirty||dirty;
        const nextPlaceholder=dirty?false:project.placeholder;
        if(nextDirty===project.dirty&&nextPlaceholder===project.placeholder)return project;
        changed=true;return {...project,dirty:nextDirty,placeholder:nextPlaceholder};
      });
      if(!changed)return previous;
      projectsRef.current=next;return next;
    });
  },[state,activeProjectId]);
  function perform(action:(model:DocumentSession)=>void,focusOnLoad?:string){
    try{
      const model=session.current;
      if(!model)return;
      setError('');
      const previous=model.document.workspace;
      action(model);
      const next=model.document.workspace;
      if(previous!==next){
        workspace.editText(undefined);setNaming(undefined);
        store.clear();redraw();scene.leavePointer();
        setSourceTitle(sources.current.get(next)??'');
        setPinId(undefined);
        previous.view=drafts.getView();
        const local=swapControls(previous,next,{modes:modes.current,anchors,locks});
        modes.current=local.modes;setAnchors(local.anchors);setLocks(local.locks);
        const views=restoreViews(next.view);
        panes.restore(views.layout,views.active);
        setBases(new Map());
        setBookmarks(views.bookmarks??[]);
        workspace.setPinnedObjects(model.document.definitions.length?views.pinnedObjects??[]:[]);
        restoreHidden(model.document.definitions.length?views.localHidden:undefined);
        if(views.algebra!==undefined&&(views.algebra||algebra))setAlgebra(views.algebra);
        if(views.algebraActive)panes.raise('algebra');
        planeWindows.restore(views.planes);
        setCameras(views.cameras);focusLine(0);setLineSettings(views.lineSpace);setLineGuides({segments:[],faces:[]});
        focusSphere(0);setSphereSettings(views.sphereSpace);
        showDependencies(!!views.dependencies);showProjectiveBall(!!views.projectiveBall);setInfinityView(views.infinityView);setInfinityFocus(undefined);inspectDependencies(undefined);
        hideMainGuide(!!views.mainGuideHidden);
        switchDrawing(n=>n+1);requestRename(undefined);
        requestTool(undefined);isolate(null);
        select(focusOnLoad?model.document.definitions.find(d=>d.name===focusOnLoad)?.id??null:null);
        if(next.view){
          setOptions(next.view.options);setTreeMode(next.view.grouped?'kind':'order');
          viewport.current?.setOptions(next.view.options);
          if(next.view.camera)viewport.current?.restoreCamera(next.view.camera);
        }
      }
      return true;
    }catch(e){setError(e instanceof Error?e.message:String(e));return false;}
  }
  function download(name:string,source:string){
    const url=URL.createObjectURL(new Blob([source],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);setMenu(null);
  }
  function captureActiveProjects(){
    const current=projectsRef.current,model=session.current,id=activeProjectIdRef.current;
    if(!model||!current.some(project=>project.id===id))return current;
    const drawing=decodeDrawing(encodeDrawing(model.document.definitions,model.document.imports,
      model.document.defaultStyles,model.document.frameId,drafts.getView(),model.document.pageTexts,model.document.collections,model.document.objectNotes,model.document.canvasWidgets));
    const baseline=cleanRevisions.current.get(id);
    const dirty=baseline!==undefined&&model.document.contentRevision!==baseline;
    const next=current.map(project=>{
      if(project.id!==id)return project;
      const isDirty=project.dirty||dirty;
      return {...project,drawing,dirty:isDirty,...isDirty&&{placeholder:false}};
    });
    projectsRef.current=next;return next;
  }
  function loadProjectTab(tab:ProjectTab,nextProjects:readonly ProjectTab[],focus?:string,recovery?:RestoreRequest){
    ++opening.current;
    drafts.flush();
    const loaded=perform(m=>{
      const snapshot=tab.drawing;
      m.change(d=>{
        // Only keep history when the outgoing tab survives the switch.
        // A closed tab or a replaced placeholder never lends it to the new file.
        const outgoing=nextProjects.find(p=>p.id===activeProjectIdRef.current);
        if(outgoing&&outgoing.id!==tab.id)d.rememberProjectHistory(outgoing.drawing);
        if(recovery)restoreChecked(d,recovery,drafts.getView());
        else d.load(snapshot.definitions,snapshot.imports,snapshot.defaultStyles,snapshot.frameId,
          snapshot.view??mainView(drafts.getView()),snapshot.pageTexts,snapshot.collections,snapshot.objectNotes,snapshot.canvasWidgets);
        d.isolateProjectHistory(recovery?undefined:snapshot);
      });
      sources.current.set(m.document.workspace,tab.source);
      setSearch(null);choose(null);setMenu(null);
    },focus);
    if(!loaded)return;
    cleanRevisions.current.set(tab.id,tab.dirty?-1:session.current?.document.contentRevision??0);
    // Bind before the new worker reply, even if React has not committed this tab yet.
    if(activeProjectIdRef.current===tab.id)scene.traces.reset();
    scene.traces.select(tab.id,nextProjects);
    projectsRef.current=nextProjects;activeProjectIdRef.current=tab.id;
    setProjectsState(nextProjects);setActiveProjectIdState(tab.id);setError('');
    if(!session.current?.document.workspace.view?.camera)requestAnimationFrame(()=>{
      if(activeProjectIdRef.current===tab.id)viewport.current?.resetCamera();
    });
  }
  const [naming,setNaming]=useState<{project:ProjectTab;mode:'save'|'saveAs'|'rename'}>();
  function renameProject(id:string){
    const project=projectsRef.current.find(p=>p.id===id);
    if(project&&!dragging)setNaming({project,mode:'rename'});
  }
  function save(as=false){
    setMenu(null);
    const project=projectsRef.current.find(p=>p.id===activeProjectIdRef.current);
    if(!project||dragging)return;
    if(as||!project.source)setNaming({project,mode:as?'saveAs':'save'});
    else try{writeProject();}catch(reason){setError(reason instanceof Error?reason.message:'工程保存失败');}
  }
  function confirmName(input:string){
    if(!naming||naming.project.id!==activeProjectIdRef.current)throw new Error('当前工程已切换');
    writeProject(namedProject(input),naming.mode==='rename');
    setNaming(undefined);
  }
  function writeProject(name?:ReturnType<typeof namedProject>,renameOnly=false){
    const model=session.current,id=activeProjectIdRef.current;
    if(!model)return;
    const latest=captureActiveProjects();
    const tab=latest.find(project=>project.id===id);
    if(!tab)return;
    if(!renameOnly){
      const drawing=encodeDrawing(model.document.definitions,model.document.imports,
        model.document.defaultStyles,model.document.frameId,drafts.getView(),model.document.pageTexts,model.document.collections,model.document.objectNotes,model.document.canvasWidgets);
      const savedFileName=name?.fileName??tab.fileName;
      const savedTitle=name?.title??tab.title;
      download(savedFileName,encodeProject(drawing,tab.algebraBook));
      try{recordRecentProject(window.localStorage,{name:savedTitle,source:savedFileName,snapshot:drawing});}catch{/* private session */}
      cleanRevisions.current.set(id,model.document.contentRevision);
      tab.algebraBook.markSaved();
    }
    if(name){setSourceTitle(name.source);sources.current.set(model.document.workspace,name.source);}
    const next=latest.map(project=>project.id===id?{...project,...name,dirty:renameOnly,placeholder:false}:project);
    projectsRef.current=next;setProjectsState(next);
  }
  const exportTool=(tool:PersonalTool)=>download(tool.library.alias+'-'+tool.library.version+'-'+tool.library.package.slice(-10)+'.rgltool',JSON.stringify(tool));
  const range=menu==='file'&&ready&&!active&&!parameterTool&&!state.pending&&!dragging?session.current?.document.historyRange():undefined;
  async function openGrace(){
    const model=session.current,attempt=++opening.current;
    setMenu(null);
    try{
      const {graceSphere}=await import('./graceSphere');
      const drawing=await graceSphere(host.current?.clientWidth??0,host.current?.clientHeight??0);
      if(model===session.current&&attempt===opening.current)openDrawing(drawing,'Grace 球.rgl');
    }catch(e){
      if(model===session.current&&attempt===opening.current)setError(e instanceof Error?e.message:String(e));
    }
  }
  async function openFile(file:File):Promise<boolean>{
    const model=session.current,attempt=++opening.current;
    if(!model){setError('当前绘图尚未就绪');return false;}
    try{
      const input=await readWorkspaceFile(file,model.document);
      if(model!==session.current||attempt!==opening.current)return false;
      if(input.kind==='history')setRecovery(input.request);
      else{
        const targetSource=input.kind==='project'?file.name.replace(/\.(?:p3project|p3a)\.json$/i,'.rgl'):file.name;
        openDrawing(input.drawing,targetSource,undefined,input.kind==='project'?input.book:undefined);
        try{
          const snapshot=encodeDrawing(input.drawing.definitions,input.drawing.imports,input.drawing.defaultStyles,
            input.drawing.frameId,input.drawing.view,input.drawing.pageTexts,input.drawing.collections,input.drawing.objectNotes,input.drawing.canvasWidgets);
          recordRecentProject(window.localStorage,{name:projectTitle(targetSource),source:targetSource,snapshot});
        }catch{/* private session */}
      }
      return true;
    }catch(e){
      if(model===session.current&&attempt===opening.current)setError(e instanceof Error?e.message:String(e));
      return false;
    }
  }
  async function openFiles(files:readonly File[]){
    for(const file of files)await openFile(file);
  }
  function openDrawing(drawing:ReturnType<typeof decodeDrawing>|RestoreRequest,source:string,focus?:string,restoredBook?:AlgebraBook){
    if(!ready||dragging||session.current?.document.editing){setError('请先结束拖动或等待视图就绪');return;}
    const latest=captureActiveProjects();
    // History files only contain geometry. Never inherit bindings from the
    // previous tab, even if both files use the same construction IDs.
    const recovery='summary' in drawing?drawing:undefined;
    const opened=openedProjectTab(latest,activeProjectIdRef.current,'summary' in drawing?blankProjectFile():drawing,source);
    if(recovery)opened.tabs=opened.tabs.map(tab=>tab.id===opened.activeId?{...tab,dirty:true}:tab);
    if(restoredBook)opened.tabs=opened.tabs.map(tab=>tab.id===opened.activeId?{...tab,algebraBook:restoredBook}:tab);
    const target=opened.tabs.find(project=>project.id===opened.activeId)!;
    loadProjectTab(target,opened.tabs,focus,recovery);
  }
  function openGgb(reply:Extract<ProgramReply,{changes:unknown}>,name:string){
    if(!ready||dragging||session.current?.document.editing)throw new Error('请先结束拖动或等待视图就绪');
    const base=blankProjectFile(loadGlobalDefaultStyles());
    const drawing=decodeDrawing(encodeDrawing(reply.changes,base.imports,base.defaultStyles,undefined,
      reply.ggbView??base.view,reply.ggbTexts));
    const opened=openedProjectTab(captureActiveProjects(),activeProjectIdRef.current,drawing,
      (name.replace(/\.ggb$/i,'').trim()||'GeoGebra')+'.rgl');
    const tabs=opened.tabs.map(t=>t.id===opened.activeId?{...t,dirty:true}:t);
    loadProjectTab(tabs.find(t=>t.id===opened.activeId)!,tabs);
  }
  function newDrawing(){
    if(!ready||dragging||session.current?.document.editing){setError('请先结束拖动或等待视图就绪');return;}
    const latest=captureActiveProjects();
    const created=blankProjectTab(latest,blankProjectFile(loadGlobalDefaultStyles()));
    const target=created.tabs.find(project=>project.id===created.activeId)!;
    loadProjectTab(target,created.tabs);
  }
  function selectProject(id:string){
    if(id===activeProjectIdRef.current)return;
    if(!ready||dragging||session.current?.document.editing){setError('请先结束拖动');return;}
    const latest=captureActiveProjects();
    const target=latest.find(project=>project.id===id);if(!target)return;
    loadProjectTab(target,latest);
  }
  function closeProject(id:string){
    if(!ready||dragging||session.current?.document.editing){setError('请先结束拖动');return;}
    if(projectsRef.current.length<=1)return;
    const latest=captureActiveProjects();
    const closing=latest.find(project=>project.id===id);if(!closing)return;
    if((closing.dirty||closing.algebraBook.unsaved())&&!window.confirm('工程 "'+closing.title+'" 有未保存的修改, 关闭后会丢失. 是否继续?'))return;
    const closed=closeProjectTab(latest,activeProjectIdRef.current,id);if(!closed)return;
    if(id===activeProjectIdRef.current){
      const target=closed.tabs.find(project=>project.id===closed.activeId)!;
      loadProjectTab(target,closed.tabs);
    }else{
      projectsRef.current=closed.tabs;setProjectsState(closed.tabs);
    }
    if(activeProjectIdRef.current!==id)cleanRevisions.current.delete(id);
  }
  function clearScene(){
    drafts.flush();
    setSearch(null);choose(null);
    perform(m=>m.change(d=>d.load([],d.imports,d.defaultStyles,undefined,drafts.getView())));
    if(window.matchMedia(compactQuery).matches)setCollapsed(true);
  }
  function activeProjectIsEmptyPlaceholder(){
    const current=projectsRef.current.find(p=>p.id===activeProjectIdRef.current);
    const doc=session.current?.document;
    if(!current||!current.placeholder||current.dirty||current.algebraBook.hasContent)return false;
    if(doc&&(doc.definitions.length||doc.pageTexts.length||doc.collections.length))return false;
    return true;
  }
  function openStartupBuiltin(id:BuiltinTemplateId){
    if(id==='blank'){
      if(!activeProjectIsEmptyPlaceholder())newDrawing();
      return;
    }
    if(id==='reference-tetrahedron'){
      openDrawing(referenceTetrahedronDrawing(loadGlobalDefaultStyles()),'参考四面体.rgl');
      return;
    }
    void openGrace();
  }
  function openStartupCustom(template:CustomStartupTemplate){
    openDrawing(loadCustomTemplateDrawing(template),template.name+'.rgl');
  }
  function openRecentProject(entry:RecentProjectEntry){
    openDrawing(readRecentProjectDrawing(window.localStorage,entry),entry.source||entry.name+'.rgl');
  }
  function saveCurrentAsTemplate(name:string){
    const model=session.current;
    if(!model)throw new Error('当前绘图尚未就绪');
    const drawing=encodeDrawing(model.document.definitions,model.document.imports,
      model.document.defaultStyles,model.document.frameId,drafts.getView(),model.document.pageTexts,model.document.collections,model.document.objectNotes,model.document.canvasWidgets);
    saveCustomTemplate(window.localStorage,name,drawing);
  }
  const displayed=projects.map(project=>!project.dirty&&project.algebraBook.unsaved()?{...project,dirty:true}:project);
  return {projects:displayed,activeProjectId,algebraBook,sourceTitle,download,save,renameProject,naming,confirmName,cancelName:()=>setNaming(undefined),exportTool,range,openGrace,openFiles,openDrawing,openGgb,newDrawing,
    selectProject,closeProject,clearScene,perform,openStartupBuiltin,openStartupCustom,openRecentProject,saveCurrentAsTemplate};
}
