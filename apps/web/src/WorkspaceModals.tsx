import {CollectionEditor} from './WorkspaceGroups';
import type {ConstructionEntry} from './toolMenus';
import {RouteCache,type RouteDrafts,type ToolDestination} from './ToolRoutes';
import type {ConstructionDefinition} from '@projective3d/contracts';
import {modalTool} from './ViewToolParameters';
import {backupName,type BackupRequest,type RestoreRequest} from './workspaceHistoryFile';
import {cameraPose} from './workspaceCameras';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {mapToolFor,type MapTool} from './projectiveMethods';
import {validateImages} from './projectiveValidation';
import {planMap,type MapTab,type MapRequest,type MapOperation} from './projectiveActions';
import {preparePersonalTool,planInstallation,updatePresentation,presentTool} from './personalTools';
import type {Transfer} from './ToolTransfer';
import {callTool,type PersonalTool} from '@projective3d/document';
import {lazy,Suspense,useEffect,useMemo,useState} from 'react';
import {importPersonal,suggestedAlias,hasLibrary} from './toolkit';
import {PageTextEditor} from './PageText';
import {saveGlobalDefaultStyles} from './defaultStyleStorage';
import {applyBatchRename} from './batchRename';
import {collectAlgebraBookReferencedIds} from './projectCleanup';
import {readDraft} from './drafts';
import {shouldAutoOpenStartupDialog} from './startupTemplates';
import {ProjectNameDialog} from './WorkspaceHeader';
import type {WorkspaceModel} from './App.tsx';
import type {useMathSession} from './useMathSession.ts';
import type {useProjectTabs} from './useProjectTabs.ts';

import {UnnamedButton} from './WorkspaceSnap';
const ConstructionDialog=lazy(()=>import('./ConstructionDialog').then(m=>({default:m.ConstructionDialog})));
const PublicationDialog=lazy(()=>import('./PublicationDialog').then(m=>({default:m.PublicationDialog})));
const WorkspaceDependencies=lazy(()=>import('./WorkspaceDependencies').then(m=>({default:m.WorkspaceDependencies})));
const WorkspaceBackup=lazy(()=>import('./WorkspaceHistory').then(m=>({default:m.WorkspaceBackup})));
const WorkspaceRestore=lazy(()=>import('./WorkspaceHistory').then(m=>({default:m.WorkspaceRestore})));
const LineToolPanel=lazy(()=>import('./LineToolPanel').then(m=>({default:m.LineToolPanel})));
const ProjectiveDialog=lazy(()=>import('./ProjectiveDialog').then(m=>({default:m.ProjectiveDialog})));
const TetraQuarticDialog=lazy(()=>import('./TetraQuarticDialog').then(m=>({default:m.TetraQuarticDialog})));
const CremonaDialog=lazy(()=>import('./CremonaDialog').then(m=>({default:m.CremonaDialog})));
const SpatialDialog=lazy(()=>import('./SpatialDialog').then(m=>({default:m.SpatialDialog})));
const ToolTransfer=lazy(()=>import('./ToolTransfer').then(m=>({default:m.ToolTransfer})));
const MigrationDialog=lazy(()=>import('./MigrationDialog').then(m=>({default:m.MigrationDialog})));
const PersonalToolPanel=lazy(()=>import('./PersonalDialog').then(m=>({default:m.PersonalToolPanel})));
const PersonalDialog=lazy(()=>import('./PersonalDialog').then(m=>({default:m.PersonalDialog})));
const LayoutPresets=lazy(()=>import('./LayoutPresets').then(m=>({default:m.LayoutPresets})));
const OptionsMenu=lazy(()=>import('./OptionsMenu').then(m=>({default:m.OptionsMenu})));
const CleanupDialog=lazy(()=>import('./CleanupDialog').then(m=>({default:m.CleanupDialog})));
const BatchRenameDialog=lazy(()=>import('./BatchRenameDialog').then(m=>({default:m.BatchRenameDialog})));
const StartupDialog=lazy(()=>import('./StartupDialog').then(m=>({default:m.StartupDialog})));

type ToolRequest={routeDrafts?:RouteDrafts}&(({kind:'map'}&MapRequest)|{kind:'personal';tool:PersonalTool}|
  {kind:'spatial';tool:ConstructionEntry;ids:readonly string[];collection?:string;seed?:readonly string[]}|{kind:'line';tool:string;ids:readonly string[];integrated?:boolean;seed?:readonly string[]});
export function useModalState(){
  const [publication,publish]=useState<{id:string}>();
  const [toolRequest,requestTool]=useState<ToolRequest>();
  const [editingText,editText]=useState<string>();
  const [backup,setBackup]=useState<BackupRequest>();
  const [recovery,setRecovery]=useState<RestoreRequest>();
  const [dependencyRoot,inspectDependencies]=useState<string>();
  const [transfer,setTransfer]=useState<Transfer|null>(null);
  const [showPresets,setShowPresets]=useState(false);
  const [migration,setMigration]=useState<PersonalTool|null>(null);
  const [creatingTool,setCreatingTool]=useState(false);
  const [settings,setSettings]=useState<boolean|'tools'>(false);
  const [renameAt,requestRename]=useState<{id:string;x:number;y:number}>();
  const [cleanupOpen,setCleanupOpen]=useState(false);
  const [batchRenameIds,setBatchRenameIds]=useState<readonly string[]>();
  const [showStartup,setShowStartup]=useState(()=>shouldAutoOpenStartupDialog());
  const [savingTemplate,setSavingTemplate]=useState(false);
  return {publication,publish,toolRequest,requestTool,editingText,editText,backup,setBackup,recovery,setRecovery,dependencyRoot,
    inspectDependencies,transfer,setTransfer,showPresets,setShowPresets,migration,setMigration,creatingTool,setCreatingTool,
    settings,setSettings,renameAt,requestRename,cleanupOpen,setCleanupOpen,batchRenameIds,setBatchRenameIds,
    showStartup,setShowStartup,savingTemplate,setSavingTemplate};
}

export function useModalActions(workspace:WorkspaceModel){
  const {panes,setPickingCommand,selection,selectMembers,session,state,ready,dragging,setError,requestTool,setMenu,setCollapsed,
    choose,parameterTool}=workspace;
  const constructionDialog=modalTool(parameterTool);
  const projectiveEnabled=ready&&!dragging&&hasLibrary(state.imports,PROJECTIVE_IMPORT);
  function openMap(tab:MapTab,map?:string,tool?:MapTool){
    const ids=selection;
    const existing=state.definitions.find(d=>d.id===map);
    tool??=existing&&mapToolFor(existing)||'MapCreate';
    if(tool==='MapCreate'&&!map){
      const selected=ids.map(id=>state.definitions.find(d=>d.id===id)).map(d=>d&&mapToolFor(d,'MapCreate'))
        .filter(t=>t==='MapCreate'||t==='CorrelationCreate');
      if(selected.length===1)tool=selected[0];
    }
    choose(null);setPickingCommand(false);setMenu(null);
    requestTool({kind:'map',tool,tab,map,ids});
  }
  async function commitDefinitions(added:ConstructionDefinition[],out:string[],signal?:AbortSignal){
    const model=session.current;
    if(!model||model.state.pending||model.document.editing)throw new Error('请等待当前作图完成');
    const before=model.state;
    if(signal){
      const worker=workspace.mathWorker.current;
      if(!worker)throw Error('请等待当前作图完成');
      await validateImages(worker,before,added,signal);
      if(signal?.aborted||session.current!==model||worker!==workspace.mathWorker.current||
        model.document.editing||model.state.pending||model.document.revision!==before.snapshot.revision)
        throw Error('图形已更改, 请重新选择对象');
    }
    model.change(doc=>doc.add(added));
    setError('');requestTool(undefined);selectMembers(out);
    if(panes.compact)setCollapsed(false);
  }
  function submitMap(operation:MapOperation,signal:AbortSignal){
    const model=session.current;
    if(!model)throw Error('请等待当前作图完成');
    const {added,out}=planMap(model.state,operation);
    return commitDefinitions(added,out,operation.kind==='image'?signal:undefined);
  }
  return {constructionDialog,projectiveEnabled,openMap,submitMap,commitDefinitions};
}

type ModalProps={workspace:WorkspaceModel;projects:ReturnType<typeof useProjectTabs>;math:ReturnType<typeof useMathSession>;actions:ReturnType<typeof useModalActions>;onDeleteObjects:(ids:readonly string[])=>void};

export function ConstructionTools({workspace,math,actions}:Pick<ModalProps,'workspace'|'math'|'actions'>){
  const {toolRequest:request,requestTool,state,names,scene,cameras,cameraKey,options,power,mathWorker,panes}=workspace;
  // Legacy Regulus panels accept a wider signature than a fixed route.
  // Keep a separate generation draft for each source correspondence.
  const key=request?.kind==='line'&&!request.integrated&&['LineSpan','OppositeRegulus'].includes(request.tool)?'legacy/'+request.tool:
    request?.kind==='spatial'&&request.tool==='JoinLocus'&&request.seed?'JoinLocus/'+JSON.stringify(request.seed):
    request&&request.kind!=='personal'?request.tool??'MapCreate':'';
  const cache=useMemo(()=>request?.routeDrafts?.get(key)??new Map<string,unknown>(),[request,key]);
  if(!request)return null;
  const close=()=>{
    requestTool(undefined);
    if(request.kind==='map'||request.kind==='spatial'&&request.tool==='TetrahedronQuartics'){
      const present=new Set(state.definitions.map(d=>d.id));
      if(request.kind==='spatial'&&request.collection&&state.collections?.some(g=>g.id===request.collection))
        workspace.groups.choose(request.collection);
      else workspace.selectMembers(request.ids.filter(id=>present.has(id)));
    }
  };
  if(request.kind==='personal')return <PersonalToolPanel key={request.tool.library.package} tool={request.tool}
    alias={workspace.choices.find(c=>c.tool===request.tool)?.alias} names={names} definitions={state.definitions}
    disabled={workspace.dragging||state.pending} close={close} apply={(tool,inputs)=>{
      const model=workspace.session.current!;
      const result=callTool(tool,inputs,model.document.definitions,model.document.imports);
      model.change(d=>d.add(result));workspace.setSearch(null);workspace.select(result[0].id);workspace.setCollapsed(false);
    }}/>;
  const navigate=(target:ToolDestination,seed?:readonly string[])=>{
    if(state.pending||workspace.dragging)return;
    const routeDrafts=new Map(request.routeDrafts).set(key,cache);
    const shared={routeDrafts,ids:request.ids};
    if(target.kind==='map')requestTool({...target,...shared,tab:'define'});
    else if(target.kind==='line')requestTool({...target,...shared,integrated:true,seed});
    else requestTool({...target,...shared,seed});
  };
  const props={state,names,ids:request.ids,close,navigate};
  const routed=(panel:React.ReactNode)=><RouteCache.Provider value={cache}>{panel}</RouteCache.Provider>;
  if(request.kind==='line')return routed(<LineToolPanel key={request.tool+!!request.integrated} {...props} ids={request.seed??request.ids} id={request.tool} integrated={request.integrated}
    disabled={!workspace.ready||workspace.dragging} submit={workspace.createLineObject}/>);
  if(request.kind==='map')return routed(<ProjectiveDialog key={request.tool+'-'+request.tab+'-'+(request.map??'')} {...props}
    request={request} power={power} worker={mathWorker.current} commit={actions.submitMap}
    options={{...options,projection:cameraPose(cameraKey,scene,cameras,options)?.projection}}
    camera={scene.get(cameraKey)?.cameraState()} onTick={(id,tick,key,playing)=>math.updateTicks([{id,tick}],key,playing)}/>);
  function commit(added:ConstructionDefinition[]){
    const model=workspace.session.current;
    if(!model||model.state.pending||model.document.editing)throw Error('请等待当前作图完成');
    model.change(doc=>doc.add(added));
    workspace.setError('');close();workspace.selectMembers(added.map(d=>d.id));
    if(panes.compact)workspace.setCollapsed(false);
  }
  if(request.tool==='TetrahedronQuartics')return <TetraQuarticDialog {...props}
    commit={(added,signal)=>actions.commitDefinitions(added,[added[0].id],signal)}/>;
  return request.tool==='Cremona'?<CremonaDialog {...props} commit={(added,signal)=>actions.commitDefinitions(added,[added.at(-1)!.id],signal)}/>:
    routed(<SpatialDialog key={key} {...props} ids={request.seed??request.ids} tool={request.tool} commit={commit}/>);
}

export function WorkspaceModals({workspace,projects,math,actions,onDeleteObjects}:ModalProps){
  const {scene,dependencies,projectiveBall,panes,algebra,lineSpace,sphereSpace,commandWindow,groups,selection,options,
    setOptions,drafts,selectText,openCollection,locateDependency,names,page,session,state,
    status,ready,dragging,library,setLibrary,registry,power,setPower,error,setError,cameraObjects,cameras,
    planeWindows,publication,publish,editingText,editText,backup,setBackup,recovery,setRecovery,
    dependencyRoot,inspectDependencies,transfer,setTransfer,showPresets,setShowPresets,migration,setMigration,creatingTool,
    setCreatingTool,settings,setSettings,cleanupOpen,setCleanupOpen,batchRenameIds,setBatchRenameIds,showStartup,setShowStartup,savingTemplate,setSavingTemplate,setMenu,perform,viewId,viewTools,currentTool,draft,choose,
    applyPreset}=workspace;
  const {download,exportTool,openDrawing,openStartupBuiltin,openStartupCustom,openRecentProject,saveCurrentAsTemplate}=projects;
  const {install}=math;
  const {constructionDialog}=actions;
  useEffect(()=>{setCleanupOpen(false);setBatchRenameIds(undefined);},[workspace.drawingKey,setCleanupOpen,setBatchRenameIds]);
  return <Suspense fallback={null}>
    {groups.editing&&<CollectionEditor editing={groups.editing} model={groups} selection={selection}
      state={state} names={names} open={openCollection}/>}
    {showPresets&&<LayoutPresets close={()=>setShowPresets(false)} apply={applyPreset} current={{
      layout:panes.layout,command:commandWindow.layout,active:algebra&&panes.algebraActive?'algebra':panes.active,
      algebra,dependencies,projectiveBall,cameras,planes:planeWindows.snapshot(),lineSpace:!!lineSpace,sphereSpace:!!sphereSpace
    }}/>}
    {editingText!==undefined&&<PageTextEditor {...page} initial={editingText} applySelection={selectText} close={()=>editText(undefined)}/>}
    {publication&&<PublicationDialog key={workspace.drawingKey} names={new Map(state.definitions.map(d=>[d.id,names.get(d.id)??d.name]))}
      planes={workspace.planeIds} initialPlane={viewId.startsWith('plane-')?viewId.slice(6):undefined}
      projectTitle={projects.projects.find(tab=>tab.id===projects.activeProjectId)?.title} scene={scene} initial={publication.id} settings={options} power={power} cameras={cameraObjects} page={page} close={()=>publish(undefined)}/>}
    {recovery&&<WorkspaceRestore request={recovery} close={()=>setRecovery(undefined)}
      restore={()=>{setRecovery(undefined);openDrawing(recovery,recovery.name);}}/>}
    {backup&&<WorkspaceBackup range={backup.range} close={()=>setBackup(undefined)} save={steps=>{
      const doc=session.current?.document;
      if(!doc||doc.revision!==backup.revision)throw new Error('绘图已变化, 请重新选择历史范围');
      download(backupName,doc.backupHistory(steps,drafts.getView()));
    }}/>}
    {dependencyRoot&&<WorkspaceDependencies definitions={state.definitions} names={names} styles={state.defaultStyles} results={state.results} initial={dependencyRoot}
      locate={locateDependency} close={()=>inspectDependencies(undefined)}/>}
    {constructionDialog&&<ConstructionDialog key={viewId+constructionDialog} id={constructionDialog} error={error}
      headerAction={<UnnamedButton unnamed={currentTool.controls.unnamed} toggleUnnamed={currentTool.controls.toggleUnnamed}/>}
      fromMap={draft.inputs[0]?.kind==='isoconjugation'} cancel={()=>choose(null)} apply={currentTool.applyConstruction}
      applyMany={items=>currentTool.applyConstructionMany(items,workspace.selectMembers)}/>}
    {transfer&&<ToolTransfer request={transfer} state={state} catalog={library} close={()=>setTransfer(null)}
      save={source=>{download('drawing.rgltools',source);setTransfer(null);}}
      install={plan=>{install(plan);setTransfer(null);setError('');setMenu('library');}}/>}
    {migration&&session.current&&<MigrationDialog source={migration} tools={library.tools} model={session.current}
      close={()=>setMigration(null)}/>}
    {creatingTool&&<PersonalDialog installed={library.tools} definitions={state.definitions} results={state.results}
      close={()=>setCreatingTool(false)}
      create={async (alias,inputs,outputs,replace,version,profile)=>{
        const model=session.current!,doc=model.document;
        if(doc.editing||model.state.pending)throw new Error('请先等待本次操作完成');
        const revision=doc.revision;
        const tool=presentTool(await preparePersonalTool(alias,doc.definitions,inputs,outputs,version,registry.current!),profile,library.tools);
        if(library.tools.some(t=>t.library.alias===alias&&t.library.version===version))throw new Error('同名版本已安装, 请更改版本号');
        const imports=importPersonal(tool,doc.imports,suggestedAlias(tool,doc.imports));
        if(doc.revision!==revision)throw new Error('绘图已变化, 请重新选择');
        install(planInstallation(library,[tool]));
        model.change(d=>{
          d.begin();
          try{
            d.setImports(imports);
            if(replace){
              const args=inputs.map(id=>d.definitions.find(v=>v.id===id)!);
              const result=callTool(tool,args,d.definitions,d.imports);
              d.replace(d.definitions.map(def=>{
                const next=result[outputs.indexOf(def.id)];
                return next?{...next,id:def.id,name:def.name,appearance:def.appearance}:def;
              }));
            }
            d.end();
          }catch(error){d.end(true);throw error;}
        });
      }}/>}
    {cleanupOpen&&<CleanupDialog state={state} names={names} disabled={dragging}
      algebraProtectedIds={collectAlgebraBookReferencedIds(projects.algebraBook)}
      onConfirm={ids=>onDeleteObjects(ids)} close={()=>setCleanupOpen(false)}/>}
    {batchRenameIds&&batchRenameIds.length>0&&<BatchRenameDialog state={state} targetIds={batchRenameIds} names={names}
      disabled={dragging}
      onApply={template=>{
        const model=session.current;
        if(!model||model.document.editing)throw new Error('请先结束当前操作');
        model.change(doc=>applyBatchRename(doc,batchRenameIds,template));
        setError('');
      }}
      close={()=>setBatchRenameIds(undefined)}/>}
    {showStartup&&<StartupDialog
      ready={ready&&!dragging}
      drafts={drafts.entries}
      onSelectBuiltin={id=>{openStartupBuiltin(id);setShowStartup(false);}}
      onSelectCustom={tpl=>{openStartupCustom(tpl);setShowStartup(false);}}
      onOpenLocal={()=>{setShowStartup(false);workspace.fileInput.current?.click();}}
      onOpenRecent={entry=>{openRecentProject(entry);setShowStartup(false);}}
      onOpenDraft={key=>{openDrawing(readDraft(window.localStorage,key),'本机草稿');setShowStartup(false);}}
      onExportTemplate={(fileName,content)=>download(fileName,content)}
      onClose={()=>setShowStartup(false)}
    />}
    {savingTemplate&&<ProjectNameDialog
      title="存为启动模板"
      label="模板名称"
      fallback="无法保存模板"
      icon="templateAdd"
      initial={projects.projects.find(tab=>tab.id===projects.activeProjectId)?.title??'未命名工程'}
      close={()=>setSavingTemplate(false)}
      confirm={name=>{saveCurrentAsTemplate(name);setSavingTemplate(false);}}
    />}
    {settings&&<OptionsMenu cursorBadge={workspace.appearance.cursorBadge} changeCursorBadge={workspace.appearance.changeCursorBadge}
      shortCenterLabels={workspace.appearance.shortCenterLabels} changeShortCenterLabels={workspace.appearance.changeShortCenterLabels}
      openTools={settings==='tools'} manageTools={{
      installed:library.tools,imports:state.imports??[],disabled:dragging||!ready,download:exportTool,
      downloadGroup(name,source){download('工具组-'+name+'.rgltools',source);},
      create(){setSettings(false);choose(null);setCreatingTool(true);},
      install(){setSettings(false);choose(null);setTransfer({mode:'install'});},
      share(){setSettings(false);choose(null);setTransfer({mode:'share'});},
      save(tool,profile){
        const next=updatePresentation(library,tool,profile);
        for(const view of viewTools.values())if(view.draft.personal)view.choose(null);
        setLibrary(next);
      },
      onImport(imports){session.current!.change(d=>d.setImports(imports));}
    }} styles={state.defaultStyles??{}} view={options} power={power} adapter={status.state==='ready'?status.adapter??'':''} disabled={dragging} onStyles={(styles,key)=>{saveGlobalDefaultStyles(styles);perform(m=>m.change(d=>d.setDefaultStyles(styles,key)));}} onView={setOptions} onPower={p=>{choose(null);setPower(p);}} onClose={()=>setSettings(false)}/>}
  </Suspense>;
}
