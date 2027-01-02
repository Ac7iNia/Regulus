import {keepGeneratedSelection} from './dragSelection';
import {compositeRole} from '@projective3d/document';
import {DetailQueue,ViewDetail} from './viewDetail.ts';
import {TraceMotion} from './traceMotion.ts';
import {PlaneDragController} from './planeDragController';
import {freezeDefinition} from '@projective3d/library';
import {LINE_GEOMETRY_IMPORT} from '@projective3d/basic/line-geometry';
import {labelContent} from './formulaMath';
import {type ShapeGuideReply} from './workspaceScene';
import type {SnapReply} from './snapEvaluation';
import {type TrackChange} from './workspacePlayback';
import {hiddenCarrierSnapshot,labelSnapshot} from './workspaceVisibility';
import {type CameraController} from './WorkspaceCamera';
import {rewireDefinition,type RewireRequest} from './workspaceRewire';
import {compactQuery} from './workspaceLayout';
import {emptyCatalog,loadPersonalTools,storeInstallation,type InstallPlan} from './personalTools';
import {personalChoices} from './personalSelection';
import {installTool} from '@projective3d/document';
import {useCallback,useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {PointEditReply,BindPointReply,DetachReply,DetachSlotReply,ConstructionDefinition,DisplayPoint,DisplaySnapshot,EvaluationReply,EvaluationTask,ViewportStatus,PowerPreference} from '@projective3d/contracts';
import {unpackWeightReply} from './weightTransfer.ts';
import {createViewport} from '@projective3d/render';
import type {Viewport} from '@projective3d/render';
import {DocumentSession,incrementalRequests,dragCoordinate,freePointMove} from '@projective3d/document';
import {prepareApexDrag} from './specialDrag';
import {movedAttachment} from './workspaceConstruction.ts';
import type {SessionState} from '@projective3d/document';
import {detachLabel,detachRestriction,BASIC_IMPORT} from '@projective3d/basic';
import {metricReference,hasLibrary,createMetadataRegistry,parseAction} from './toolkit';
import {orientCompass} from './CanvasControls';
import {type Family,TETRA_IMPORT,movedBaryPoint,fixedBaryPoint,inspectFrame,type Inspection} from '@projective3d/basic/tetrahedron';
import type {PointInfoReply,InspectReply} from './math.worker';
import {baryBasis,basisParameters,DragCoordinator} from '@projective3d/interaction';
import {newReference} from '@projective3d/basic/reference-tetrahedron';
import {commitProgram,requestProgram,type ProgramReply} from './commandProgramClient';
import type {StagedGeogebra} from './ExchangeDialog';
import {diagnose,type CommandLine} from './commandEditing';
import {loadGlobalDefaultStyles} from './defaultStyleStorage';
import type {WorkspaceModel} from './App.tsx';

const empty:DisplaySnapshot={revision:0,points:[],segments:[],faces:[]};
const initial:SessionState={definitions:[],results:new Map(),snapshot:empty,pending:true,canUndo:false,canRedo:false};

export function useSessionState(){
  const [controller,setController]=useState<CameraController>();
  const retainedCamera=useRef<ReturnType<Viewport['cameraState']>>(undefined);
  const session=useRef<DocumentSession|null>(null);
  const mathWorker=useRef<Worker|null>(null),inspectionId=useRef(0);
  const [pointInfo,setPointInfo]=useState<PointInfoReply>();
  const [inspection,setInspection]=useState<{id:number;result:Inspection}|null>(null);
  const [state,setState]=useState(initial);
  const [status,setStatus]=useState<ViewportStatus>({state:'initializing'});
  const [ready,setReady]=useState(false);
  const [dragging,setDragging]=useState(false),[error,setError]=useState('');
  const lineDragging=useRef(false);
  const memberDragging=useCallback((active:boolean)=>{
    lineDragging.current=active;setDragging(active);
  },[]);
  const [library,setLibrary]=useState(emptyCatalog);
  const choices=useMemo(()=>personalChoices(library.tools,state.imports),[library.tools,state.imports]);
  const registry=useRef<ReturnType<typeof createMetadataRegistry>|null>(null);
  const [power,setPower]=useState<PowerPreference>('auto');
  const refineTimer=useRef<number|undefined>(undefined);
  const dragCoordinator=useRef<DragCoordinator|null>(null);
  const tetraEnabled=hasLibrary(state.imports,TETRA_IMPORT);
  const frame=state.definitions.find(d=>d.id===state.frameId);
  return {controller,setController,retainedCamera,session,mathWorker,pointInfo,setPointInfo,inspection,setInspection,state,
    setState,status,setStatus,ready,setReady,dragging,setDragging,lineDragging,memberDragging,library,setLibrary,
    choices,registry,power,setPower,refineTimer,dragCoordinator,tetraEnabled,frame,inspectionId,error,setError};
}

// Both the live edit and optional trace replay must use the original drag
// definition, including locked axes and the carrier's parameter convention.
function moveDefinition(state:SessionState,point:DisplayPoint,p:DisplayPoint['position'],mode:import('@projective3d/contracts').DragMode){
  const d=state.definitions.find(d=>d.id===point.id);
  if(!d)return;
  if(point.bary){
    const {basis,kind}=baryBasis(point,mode);
    return movedBaryPoint(d,point.bary,basisParameters(p,basis,kind).map(dragCoordinate));
  }
  if(point.attached)return movedAttachment(d,p,state.results.get(d.inputs[0]),state.definitions.find(o=>o.id===d.inputs[0]));
  if(point.constraint){
    const scalars=basisParameters(p,point.constraint.basis,point.constraint.kind).map(dragCoordinate);
    return {...d,parameters:{...d.parameters,scalars}};
  }
  return freePointMove(d,p,mode,state.results.get(point.id));
}
export function useMathSession(workspace:WorkspaceModel){
  const motion=useRef<TraceMotion|null>(null);
  const planeDrag=useRef<PlaneDragController|null>(null);
  const {scene,modes,preselect,setSearch,commandInput,setPickingCommand,lockRef,command,setCommand,options,drafts,renameAtLabel,
    chooseCandidates,toolPicks,select,extend,toggle,inspected,inspectedResult,labelMove,setController,retainedCamera,
    session,mathWorker,setPointInfo,setInspection,state,setState,setStatus,ready,setReady,dragging,setDragging,lineDragging,
    library,setLibrary,registry,power,refineTimer,dragCoordinator,tetraEnabled,frame,inspectionId,setError,
    host,viewObstacles,compass,viewport,hoverTargets,multipleRef,setCollapsed,perform,choose,handlers}=workspace;
  // Parameter-only moves in an ordinary drawing do not change names,
  // bindings or the command UI. Deliver the coherent revision to every
  // plane and camera directly. Decorated views still use full composition.
  const preserveSelectionOnDrag=useEffectEvent((id:string)=>keepGeneratedSelection(state.definitions,workspace.selected,id));
  const deliverPlane=useEffectEvent((next:SessionState)=>{
    if(!dragging||!ready||workspace.projectiveBall||workspace.dependencies||workspace.lineSpace||
       workspace.sphereSpace||workspace.algebra||workspace.isolation||workspace.section.draft||
       workspace.previewStyle||workspace.locks.size||workspace.bary.size||
       workspace.pinId||workspace.selected&&inspected?.kind!=='point'||next.canvasWidgets?.length||next.pageTexts?.length||next.frameId||
       next.definitions.length!==state.definitions.length||next.snapshot.revision<=state.snapshot.revision||
       next.definitions.some(d=>next.results.get(d.id)?.status!==state.results.get(d.id)?.status))return false;
    if(!scene.planeMotion.publish(next))return false;
    scene.setSnapshot(labelSnapshot(next.snapshot,workspace.shortLabels));
    return true;
  });
  useLayoutEffect(()=>{
    if(!dragging||state.snapshot.revision>=(scene.planeMotion.read()?.snapshot.revision??Infinity))
      scene.planeMotion.clear();
  },[scene,dragging,state.snapshot]);
  const updateTicks:TrackChange=(updates,key,playing)=>{
    const model=session.current;
    if(!model||dragging||model.document.editing||playing&&model.dragPending)return false;
    let applied=false;
    perform(m=>{m.change(doc=>doc.setSliderTicks(updates,key),true);applied=true;});
    if(applied){
      window.clearTimeout(refineTimer.current);
      refineTimer.current=window.setTimeout(()=>model.finishPreview(),160);
    }
    return applied;
  };
  function reconnectInput(request:RewireRequest){
    const model=session.current,tools=registry.current;
    if(!model||!tools||model.document.editing)throw new Error('请先结束当前编辑');
    model.change(d=>d.redefine(request.source.id,rewireDefinition(d.definitions,tools,request)));
    setError('');
  }
  function detachSlot(id:string,slot:number){
    perform(model=>{
      if(!mathWorker.current||!ready)throw new Error('数学内核尚未就绪');
      mathWorker.current.postMessage(model.detachSlotRequest(id,slot));
    });
  }
  function requestDetach(id:string){
    perform(model=>{
      const request=model.detachRequest(id);
      if(!mathWorker.current||!ready)throw new Error('数学内核尚未就绪');
      mathWorker.current.postMessage(request);
    });
  }
  function requestBinding(model:DocumentSession,id:string,frameId:string){
    if(!mathWorker.current||!ready)throw new Error('数学内核尚未就绪');
    mathWorker.current.postMessage(model.bindingRequest(id,frameId));
  }
  function detachFor(target?:ConstructionDefinition){
    if(!target)return;
    const label=fixedBaryPoint(target)?'解除标架绑定':detachLabel(target);
    const outcome=state.results.get(target.id);
    const canFreeze=(d:ConstructionDefinition|undefined)=>{
      const r=d&&state.results.get(d.id);
      return !!(d&&!d.internal&&r?.status==='valid'&&freezeDefinition(d,r.value,state.frameId));
    };
    const freeze=canFreeze(target)?()=>perform(model=>model.freezeNumeric(target.id)):undefined;
    if(label||freeze)return {
      label:label??'冻结数值',run:()=>label?requestDetach(target.id):freeze?.(),freeze,onlyFreeze:!label,
      freezeSlot:(i:number)=>!target.parameters.inputMembers?.[i]&&canFreeze(state.definitions.find(d=>d.id===target.inputs[i]))
        ?()=>perform(model=>model.freezeNumeric(target.id,i)):undefined,
      reason:state.pending?'计算中':!label?undefined:outcome?.status!=='valid'?'请先恢复有效构造':
        target.kind==='lineFamily'?!hasLibrary(state.imports,LINE_GEOMETRY_IMPORT)?'请先导入 basic':detachRestriction(target,outcome.value):
        !hasLibrary(state.imports,BASIC_IMPORT)?'请先导入 basic':detachRestriction(target,outcome.value)
    };
  }
  const inspecting=inspected?.kind==='tetrahedron'?inspected:frame;
  useEffect(()=>{
    const inspect=++inspectionId.current;
    setInspection(null);
    setPointInfo(undefined);
    if(inspected?.kind==='point'&&inspectedResult?.status==='valid'&&inspectedResult.value.coordinates&&!inspectedResult.value.approximate&&!state.pending&&!dragging){
      const frameValue=tetraEnabled&&frame?state.results.get(frame.id):undefined;
      mathWorker.current?.postMessage({inspectPoint:inspect,point:inspectedResult.value,frame:frameValue?.status==='valid'?frameValue.value:undefined});
      return;
    }
    if(!tetraEnabled||!inspecting||!inspected||state.pending||dragging)return;
    const source=state.results.get(inspecting.id),target=state.results.get(inspected.id);
    if(source?.status!=='valid'||target?.status!=='valid'||target.value.approximate||!['vector','tetrahedron','point','plane','line','segment','quadric','sphere'].includes(target.value.kind))return;
    const request=inspectFrame(source.value,target.value.kind==='tetrahedron'?undefined:target.value);
    mathWorker.current?.postMessage({inspect,request});
  },[inspected,inspecting,tetraEnabled,state.results,state.pending,dragging]);
  useEffect(()=>{
    if(!host.current)return;let alive=true;
    const worker=new Worker(new URL('./math.worker.ts',import.meta.url),{type:'module'});
    mathWorker.current=worker;
    scene.requestShape=task=>worker.postMessage(task);
    scene.snaps.send=task=>worker.postMessage(task);
    const hostRegistry=createMetadataRegistry();
    registry.current=hostRegistry;
    const request=incrementalRequests(hostRegistry);
    const traces=motion.current=new TraceMotion(scene.traces);
    const model=new DocumentSession(hostRegistry,(task:EvaluationTask)=>{
      scene.interruptDetail();
      worker.postMessage({...request(task),compactWeights:true});
    },next=>{
      // During a member gesture only scalar parameters change. Keep the last
      // coherent snapshot while a sample runs, then publish the complete reply.
      if(alive)traces.publish(next);
      const moving=lineDragging.current||planeDrag.current?.moving;
      if(!alive||moving&&next.pending&&session.current?.document.editing)return;
      if(planeDrag.current?.moving&&session.current?.document.editing&&deliverPlane(next))return;
      setState(next);
    },loadGlobalDefaultStyles(),cancelRefinement=>worker.postMessage({cancelRefinement}));session.current=model;
    const sheet=planeDrag.current=new PlaneDragController({
      busy:()=>model.dragPending,
      begin:(id,screen)=>{
        model.document.begin();setDragging(true);
        const point=model.state.snapshot.points.find(p=>p.id===id);
        if(point)traces.begin(model,point,screen);
        return model.state;
      },
      sample:(p,build)=>traces.input(p,build),
      apply:d=>model.change(doc=>doc.redefine(d.id,d),true),
      end:cancel=>{
        try{if(alive)model.change(doc=>doc.end(cancel));}
        finally{if(alive){traces.end(cancel,model);setState(model.state);setDragging(false);}}
        return model.document.revision;
      },
      preview:(id,p,revision)=>scene.setDragPreview(id,p,revision),
      onError:e=>setError(e instanceof Error?e.message:String(e))
    });
    const detail=new ViewDetail(new DetailQueue(()=>new Worker(new URL('./viewDetail.worker.ts',import.meta.url),{type:'module'})),()=>model.state);
    scene.detail=detail;
    scene.requestRadius=(radius,scale,focus)=>{if(alive)model.viewRadius(radius,scale,focus);};
    // Installation is separate from the new drawing's built-in imports.
    const installed=loadPersonalTools().then(local=>{
      if(!alive)return;
      for(const tool of local.tools){
        installTool(hostRegistry,tool);
        worker.postMessage({install:tool});
      }
      setLibrary(local);
      if(local.tools.length)model.change(d=>{for(const tool of local.tools)d.libraryInstalled(tool.library);});
    });
    worker.onmessage=(e:MessageEvent<EvaluationReply|PointEditReply|PointInfoReply|BindPointReply|DetachReply|DetachSlotReply|InspectReply|ProgramReply|ShapeGuideReply|SnapReply|{ready:true}>)=>{
      if('snapBatch' in e.data){
        if(!model.state.pending&&e.data.revision===model.document.revision)scene.receiveSnaps(e.data);
        return;
      }
      if('shapeGuide' in e.data){
        if(!model.state.pending&&e.data.revision===model.document.revision)scene.receiveShape(e.data);
        return;
      }
      if('program' in e.data)return;
      if('inspectPoint' in e.data){if(e.data.inspectPoint===inspectionId.current)setPointInfo(e.data);return;}
      if('editPoint' in e.data){const reply=e.data;perform(m=>m.commitPointEdit(reply));return;}
      if('bind' in e.data){
        const reply=e.data;
        perform(m=>m.commitBinding(reply));
        return;
      }
      if('detachSlot' in e.data){const reply=e.data;perform(m=>m.commitDetachSlot(reply));return;}
      if('detach' in e.data){
        const reply=e.data;
        perform(m=>m.commitDetach(reply));
        return;
      }
      if('inspect'in e.data){if(e.data.inspect===inspectionId.current)setInspection({id:e.data.inspect,result:e.data.result});return;}if('ready'in e.data)void installed.then(()=>{if(alive)setReady(true);});else{model.receive(unpackWeightReply(e.data));dragCoordinator.current?.idle();sheet.idle();}};
    worker.onerror=()=>{model.fail('数学线程失败, 请重新加载页面');setReady(false);};
    return()=>{sheet.dispose();traces.dispose();motion.current=null;scene.planeMotion.clear();planeDrag.current=null;alive=false;scene.interruptDetail();scene.detail=undefined;detail.dispose();
      window.clearTimeout(refineTimer.current);worker.terminate();scene.snaps.send=undefined;scene.requestShape=undefined;scene.requestRadius=undefined;mathWorker.current=null;session.current=null;};
  },[]);
  useEffect(()=>{
    if(!host.current||!session.current)return;let alive=true;const model=session.current;
    let dragOrigin:DisplayPoint|undefined,dragState:SessionState|undefined;
    let apex:ReturnType<typeof prepareApexDrag>|undefined;
    const coordinator=new DragCoordinator({busy:()=>model.dragPending,
      begin:()=>{model.document.begin();setDragging(true);},
      apply:({id,position:p,mode:m})=>perform(s=>s.change(doc=>{
        if(!dragOrigin)return;
        const next=dragOrigin.specialApex?apex?.definition():moveDefinition(s.state,dragOrigin,p,m);
        if(next)doc.redefine(id,next);
      })),
      end:cancel=>{
        if(dragOrigin?.specialApex){scene.setPreview(null);apex=undefined;}
        dragState=undefined;
        if(alive){
          model.change(doc=>doc.end(cancel));
          motion.current?.end(cancel,model);
          setDragging(false);
        }
        return model.document.revision;
      },
      preview:(input,revision)=>{if(dragOrigin?.specialApex||!dragOrigin?.attached||dragOrigin.surfaceId||dragOrigin.curveId)scene.setDragPreview(input?.id??'',input?.position??null,revision);},
    });dragCoordinator.current=coordinator;
    function pickSlot(key:string,commit=false){
      const pick=commit?toolPicks.pick:toolPicks.accepts;
      if(pick(key))return true;
      const part=model.state.definitions.find(d=>d.id===key);
      return !!part&&!!compositeRole(part)&&pick(part.inputs[0]);
    }
    const interaction:CameraController['interaction']=id=>({
      preselect,
      onHoverTarget:hit=>hoverTargets.get(id)?.(hit),
      apexDrag:(point,project,radius)=>{
        apex=undefined;
        const d=model.document.definitions.find(d=>d.id===point.id);
        if(!d||model.state.pending)return;
        try{
          const base=d.inputs.map(key=>{
            const r=model.state.results.get(key);
            if(r?.status!=='valid'||!r.display?.[0])throw Error('底面顶点不可用');
            return r.display[0];
          });
          apex=prepareApexDrag(d,base,project,radius);
          return apex.pick;
        }catch(e){setError(e instanceof Error?e.message:'无法定位顶点');}
      },
      hiddenCarrier:(key,revision)=>hiddenCarrierSnapshot(model,key,revision),
      precise:(ids,probe,click)=>!toolPicks.active&&(handlers.current(id)?.precise(ids,probe,click)??false),
      toggleReference:key=>{if(toolPicks.active)pickSlot(key,true);else handlers.current(id)?.toggleReference(key);},
      chooseCandidates,acceptsHit:(key,alt)=>toolPicks.active?pickSlot(key):handlers.current(id)?.acceptsHit(key,alt)??false,
      extendSelection:extend,multiple:()=>multipleRef.current,leaveConstruction:()=>{
        if(handlers.current(id)?.parameterTool!=='SphereRadius')scene.leavePointer();
        preselect(null);
      },
      locked:id=>lockRef.current.has(id),
      cameraChanged:()=>{hoverTargets.get(id)?.(null);scene.cameraChanged();drafts.schedule();},
      samplingRange:(radius,scale,center,clip,viewport)=>scene.samplingRange(id,radius,scale,center,clip,viewport),
      requestPickDetail:(target,center,revision)=>scene.requestPickDetail(id,target,center,revision),
      orientation:matrix=>orientCompass(compass.current,matrix),
      labelContent,
      labelMove,rename:renameAtLabel,
      mode:id=>modes.current.get(id)??'horizontal',select,toggle,preserveSelectionOnDrag,toolActive:()=>toolPicks.active||!!handlers.current(id)?.slot.draft.tool,
      pointer:(s,c,alt=false)=>{
        if(toolPicks.active){
          const key=s.hit?.id;
          if(c){preselect(null);if(key)pickSlot(key,true);}
          else preselect(key??null);
          return;
        }
        if(c){scene.leavePointer();handlers.current(id)?.pointer(s,true,alt);}
        else scene.trackPointer(alt,held=>handlers.current(id)?.pointer(s,false,held));
      },
      tracing:()=>scene.traces.tracking,
      traceInput:(p,mode)=>{
        const point=dragOrigin,state=dragState;
        if(point&&state&&!point.specialApex)motion.current?.input(p,q=>moveDefinition(state,point,q,mode));
      },
      begin:(_,point)=>{
        dragOrigin=point;
        if(point.specialApex&&apex)scene.setPreview(null,false,apex.guide);
        coordinator.begin();
        dragState=scene.traces.tracking?model.state:undefined;
        motion.current?.begin(model,point,scene.traceProjection(id));
      },move:(id,position,mode)=>coordinator.move({id,position,mode}),end:cancel=>coordinator.end(cancel),error:setError,
    });
    const view=createViewport(host.current,scene.viewSnapshot('view'),setStatus,interaction('view'),power);
    viewport.current=view;view.setOptions(options);
    const savedObstacles=viewObstacles.current.get('view');
    if(savedObstacles?.length)view.setObstacleRects(savedObstacles);
    setController({interaction,power});
    if(retainedCamera.current)view.restoreCamera(retainedCamera.current);
    const disconnect=scene.connect('view',view);
    return()=>{alive=false;retainedCamera.current=view.cameraState();dragCoordinator.current=null;disconnect();view.dispose();viewport.current=null;};
  },[power]);
  useEffect(()=>{viewport.current?.setOptions(options);},[options]);
  useEffect(()=>{session.current?.setPrecisionMode(options.precisionMode,options.odeSolver,options.requireDD,options.allowNumericFallback);},
    [options.precisionMode,options.odeSolver,options.requireDD,options.allowNumericFallback,ready]);
  async function executeProgram(lines:readonly CommandLine[],signal?:AbortSignal,importMode?:StagedGeogebra|'latex'){
    const model=session.current;
    if(!model||!mathWorker.current||!ready)throw new Error('数学内核尚未就绪');
    const doc=model.document;
    setError('');setPickingCommand(false);
    let result:ProgramReply;
    if(typeof importMode==='object'){
      const {base,reply}=importMode;
      // Revisions can coincide across projects. Use the exact records that
      // supplied the preview's name exclusions and library configuration.
      if(model.state.pending||doc.definitions!==base.definitions||doc.imports!==base.imports||
        doc.defaultStyles!==base.defaultStyles||doc.frameId!==base.frameId)
        throw new Error('绘图已更改, 请重新打开导入窗口');
      result=reply;
    }else{
      // A single uninterruptible kernel call must not block the drawing worker.
      const worker=new Worker(new URL('./math.worker.ts',import.meta.url),{type:'module'});
      try{
        result=await requestProgram(worker,{program:crypto.randomUUID(),lines,revision:doc.revision,importMode,
          definitions:doc.definitions,imports:doc.imports,frameId:doc.frameId,personal:library.tools,defaultStyles:doc.defaultStyles},signal);
      }finally{worker.terminate();}
    }
    if(signal?.aborted)throw new Error('已取消执行');
    if(model!==session.current||doc.revision!==result.revision)throw new Error('绘图已更改, 请重新执行');
    if('error' in result)return result.error;
    let failure:string|undefined;
    model.change(d=>{failure=commitProgram(d,result);});
    if(failure)throw new Error(failure);
  }
  function execute(algebraSource?:string){
    let accepted=false;
    perform(m=>{
      const source=algebraSource??commandInput.current?.getValue()??command;
      if(!source.trim())return;
      let result:ReturnType<typeof parseAction>;
      try{result=parseAction(source,m.document.definitions,m.document.imports,m.document.frameId,library.tools);}
      catch(error){
        if(algebraSource!==undefined)throw error;
        const d=diagnose({text:source,offset:0,column:1,line:1},error);
        commandInput.current?.mark(d.offset,d.length);
        throw new Error('第 '+d.column+' 列有误, '+d.message);
      }
      if(algebraSource===undefined)choose(null);
      if('bind' in result){requestBinding(m,result.bind,result.frameId);select(result.bind);}
      else if('detach' in result){requestDetach(result.detach);select(result.detach);}
      else if('replacement' in result){
        const d=result.replacement;
        m.change(doc=>doc.redefine(d.id,d));select(d.id);
      }else if('definitions' in result){
        m.change(d=>d.add(result.definitions));
        const main=result.definitions[0].tool.name==='Slider'?result.definitions.at(-1)!:result.definitions[0];
        if(main.kind!=='line')select(main.id);
      }else m.change(d=>d.setImports(result.imports));
      accepted=true;
      if(algebraSource===undefined)setCommand('');
    });
    return accepted;
  }
  function install(plan:InstallPlan){
    const model=session.current!;
    if(plan.catalog!==library||model.document.editing)throw new Error('工具库或绘图已变化, 请重试');
    storeInstallation(plan);
    for(const tool of plan.added){
      installTool(registry.current!,tool);
      mathWorker.current!.postMessage({install:tool});
    }
    setLibrary(plan.next);
    model.change(d=>{for(const tool of plan.added)d.libraryInstalled(tool.library);});
  }
  function createReference(metric?:{family:Family;rows:string[][]}){
    perform(m=>{
      if(!tetraEnabled||!hasLibrary(m.document.imports,BASIC_IMPORT))throw new Error('请先导入 basic');
      const existing=m.document.definitions;
      const reference=metric?metricReference(existing,metric):newReference(existing);
      m.change(doc=>{
        doc.begin();
        try{doc.add(reference.definitions);doc.setFrame(reference.id);doc.end();}
        catch(e){doc.end(true);throw e;}
      });
      setSearch(null);choose(null);viewport.current?.resetCamera();
      setCollapsed(window.matchMedia(compactQuery).matches);
    });
  }
  return {planeDrag,updateTicks,detachSlot,reconnectInput,requestBinding,detachFor,inspecting,executeProgram,execute,install,createReference};
}
