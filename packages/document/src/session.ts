import type { PointEditTask,PointEditReply,PointChart,BindPointTask, BindPointReply, DetachSlotTask, DetachSlotReply, DetachTask, DetachReply, ConstructionDefinition, ConstructionResult, DisplaySnapshot, EvaluationReply, EvaluationTask,EvaluationTiming,LibraryImport,DefaultStyles,ObjectNotes } from '@projective3d/contracts';
import { LatestScheduler } from '@projective3d/graph';
import { ConstructionRegistry,freezeDefinition } from '@projective3d/library';
import type {PageText} from './pageTexts.ts';
import type {ObjectCollection} from './collections.ts';
import type {CanvasWidget} from './canvasWidgets.ts';
import { ConstructionDocument, snapshotBuilder } from './store.ts';
import {isolatedSurface} from './isolated-surface.ts';
import {compareRanges} from './range-edit.ts';
import {displayBounds,refocusSurface,sameSurfaceFocus,samplesParameter,samplesWindow} from './bounds.ts';

export interface SessionState {
  readonly contentRevision?:number;
  readonly definitions: readonly ConstructionDefinition[];
  readonly results: ReadonlyMap<string, ConstructionResult>;
  readonly timings?:ReadonlyMap<string,EvaluationTiming>;
  readonly snapshot: DisplaySnapshot;
  readonly planeViews?:EvaluationReply['planeViews'];
  readonly pending: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly error?: string;
  readonly frameId?:string;
  readonly imports?:readonly LibraryImport[];
  readonly defaultStyles?:DefaultStyles;
  readonly pageTexts?:readonly PageText[];
  readonly collections?:readonly ObjectCollection[];
  readonly objectNotes?:ObjectNotes;
  readonly canvasWidgets?:readonly CanvasWidget[];
}
export class DocumentSession {
  readonly document: ConstructionDocument;
  state: SessionState = { definitions: [], results: new Map(), snapshot: { revision: 0, points: [], segments: [], faces: [] }, pending: true, canUndo: false, canRedo: false };
  private interactive=false;
  private dragRevision?:number;
  private releaseRevision?:number;
  private interruptibleRevision?:number;
  private readonly interrupt?:(revision:number)=>void;
  private slowFrames=0;
  private needsRefinement=false;
  private fullReply=false;
  private readonly snapshot=snapshotBuilder();
  private pendingDisplayOnly=false;
  private liveIds=new Set<string>();
  private readonly scheduler: LatestScheduler<EvaluationTask, EvaluationReply>;
  private readonly notify: (state: SessionState) => void;
  constructor(registry: ConstructionRegistry, send: (task: EvaluationTask) => void, notify: (state: SessionState) => void, initialStyles?: DefaultStyles,
    interrupt?:(revision:number)=>void) {
    this.document = new ConstructionDocument(registry, initialStyles);
    this.notify = notify;
    this.interrupt=interrupt;
    this.scheduler = new LatestScheduler(task=>{
      // Decide at dispatch, after pointer events have been coalesced. An
      // in-flight frame can finish while a newer edit waits in the queue.
      this.dragRevision=task.interactive&&this.interactive?task.revision:undefined;
      this.interruptibleRevision=this.interrupt&&task.definitions.some(d=>task.interactive?isolatedSurface(d):d.kind==='surface')?
        task.revision:undefined;
      send(this.dragRevision!==undefined&&this.slowFrames>=2?{...task,reduceSurfacePreview:true}:task);
    }, reply => {
      const results=new Map(this.state.results),timings=new Map(this.state.timings);
      for(const id of results.keys())if(!this.liveIds.has(id)){results.delete(id);timings.delete(id);}
      reply.results.forEach(([id,value],i)=>{
        results.set(id,value);
        const elapsed=reply.timings?.[i];
        if(elapsed)timings.set(id,elapsed);
        else timings.delete(id);
      });
      if(!reply.error)this.fullReply=false;
      this.needsRefinement=!!reply.needsRefinement;
      this.pendingDisplayOnly=false;
      this.publish({ results,timings, planeViews:reply.planeViews, pending: false, error: reply.error,
        snapshot: reply.error ? this.state.snapshot : this.snapshot(reply.revision, this.document.definitions, results,this.document.defaultStyles,this.document.frameId) });
      if(!this.interactive)this.finishPreview();
    });
    this.request();
  }
  private publish(next: Partial<SessionState>) {
    this.state = { ...this.state, ...next, contentRevision:this.document.contentRevision, definitions: this.document.definitions,frameId:this.document.frameId,imports:this.document.imports,defaultStyles:this.document.defaultStyles,pageTexts:this.document.pageTexts,collections:this.document.collections,objectNotes:this.document.objectNotes,canvasWidgets:this.document.canvasWidgets, canUndo: this.document.canUndo, canRedo: this.document.canRedo };
    this.notify(this.state);
  }
  private planeIds:readonly string[]=[];
  private samplingRadius?:number;
  private magnified=false;
  private surfaceFocus?:EvaluationTask['surfaceFocus'];
  private pendingCamera=false;
  private precisionMode:NonNullable<EvaluationTask['precisionMode']>='f64';
  private odeSolver:NonNullable<EvaluationTask['odeSolver']>='auto';
  private requireDD=false;
  private allowNumericFallback=false;
  get evaluationOptions(){
    return {...(this.precisionMode==='dd'&&{precisionMode:this.precisionMode}),
      ...this.requireDD&&{requireDD:true},...this.allowNumericFallback&&{allowNumericFallback:true},
      ...(this.odeSolver!=='auto'&&{odeSolver:this.odeSolver})};
  }
  setPrecisionMode(mode:EvaluationTask['precisionMode']='f64',solver:EvaluationTask['odeSolver']='auto',strict=false,fallback=false){
    if(mode===this.precisionMode&&solver===this.odeSolver&&strict===this.requireDD&&fallback===this.allowNumericFallback)return;
    this.requireDD=strict;
    this.allowNumericFallback=fallback;
    this.precisionMode=mode;
    this.odeSolver=solver;
    // A parameter-only drag packet cannot change the worker's arithmetic backend.
    this.fullReply=true;
    this.document.advanceDisplayRevision();
    this.request();
  }
  // Only display samplers consume this transient camera hint. Keep revision
  // checks for late replies, without creating undo steps or dirtying inputs.
  viewRadius(radius:number,pixelsPerUnit=0,focus?:EvaluationTask['surfaceFocus']){
    if(!Number.isFinite(radius)||radius<=0)return;
    const magnified=Number.isFinite(pixelsPerUnit)&&pixelsPerUnit>=512;
    const detailChanged=this.magnified!==magnified;
    const radiusChanged=radius!==this.samplingRadius;
    const previous=this.surfaceFocus,focusChanged=!sameSurfaceFocus(focus,previous);
    if(!radiusChanged&&!detailChanged&&!focusChanged)return;
    this.surfaceFocus=focus;
    this.magnified=magnified;
    this.samplingRadius=radius;
    const {definitions,defaultStyles}=this.document;
    const detail=detailChanged&&definitions.some(d=>!d.appearance?.sampling&&(samplesParameter(d)||samplesWindow(d)));
    const refocus=focusChanged&&definitions.some(d=>refocusSurface(d,this.state.pending?undefined:this.state.results.get(d.id),previous,focus));
    if(!detail&&!refocus){
      if(!radiusChanged||!definitions.some(samplesWindow))return;
      const byId=new Map(definitions.map(d=>[d.id,d]));
      if(!definitions.some(d=>samplesWindow(d)&&displayBounds(d,byId,defaultStyles)===undefined))return;
    }
    if(this.document.editing){
      this.pendingCamera=true;
      return;
    }
    this.document.advanceDisplayRevision();
    this.request();
  }
  viewPlanes(ids:readonly string[]){
    if(ids.length===this.planeIds.length&&ids.every((id,i)=>id===this.planeIds[i]))return;
    this.planeIds=[...ids];
    this.document.advanceDisplayRevision();
    this.request();
  }
  private request() {
    const obsolete=this.interruptibleRevision;
    const next=this.document.definitions,last=this.state.definitions;
    const unchanged=next.length===last.length&&next.every((d,i)=>d.id===last[i].id);
    if(!unchanged)this.liveIds=new Set(next.map(d=>d.id));
    const ids=this.liveIds;
    let old = this.state.snapshot;
    // Keep the worker's accepted revision as the delta base. While it
    // resamples a larger window, immediately reclip the resident mesh and
    // analytic surfaces. A pending mathematical edit ends this fast path.
    const {defaultStyles,frameId,imports}=this.document;
    if(unchanged&&!this.interactive&&!this.fullReply&&!this.state.error&&(!this.state.pending||this.pendingDisplayOnly)&&
      this.state.imports===imports&&this.state.frameId===frameId&&this.state.defaultStyles){
      const change=compareRanges(last,next,this.state.defaultStyles,defaultStyles);
      this.pendingDisplayOnly=change!=='other';
      if(change==='range')old=this.snapshot(old.revision,next,this.state.results,defaultStyles,frameId,true);
    }else this.pendingDisplayOnly=false;
    this.publish({ pending: true, error: undefined, snapshot: unchanged?old:{ ...old, labels:old.labels?.filter(l=>ids.has(l.id)),points: old.points.filter(p => ids.has(p.ownerId??p.id)), segments: old.segments.filter(p => ids.has(p.id)), faces: old.faces.filter(p => ids.has(p.id)),spheres:old.spheres?.filter(p=>ids.has(p.id)),surfaces:old.surfaces?.filter(p=>ids.has(p.id)),circles:old.circles?.filter(p=>ids.has(p.id)),maps:old.maps?.filter(p=>ids.has(p.ownerId??p.id)) } });
    // Every request carries the latest camera, including a rollback after
    // a drag. A subsequent move can mark the camera pending again.
    this.pendingCamera=false;
    this.scheduler.submit({...this.evaluationOptions,
      samplingRadius:this.samplingRadius,...this.surfaceFocus&&{surfaceFocus:this.surfaceFocus},...this.magnified&&{magnified:true},planeIds:this.planeIds,frameId:this.document.frameId,defaultStyles:this.document.defaultStyles,interactive:this.interactive, revision: this.document.revision, definitions: this.document.definitions,imports:this.document.imports,baseRevision:this.fullReply?undefined:this.state.snapshot.revision });
    // Queue the replacement first. Even a synchronous cancellation reply
    // must be stale before it can release the scheduler's running slot.
    if(obsolete!==undefined&&obsolete!==this.document.revision){
      this.interruptibleRevision=undefined;
      if(this.releaseRevision===obsolete)this.releaseRevision=undefined;
      this.interrupt?.(obsolete);
    }
  }
  // A first pointer sample may supersede a display pass. All commands
  // that require an exact revision still use state.pending.
  get dragPending(){return this.state.pending&&this.releaseRevision!==this.document.revision;}
  change(action: (document: ConstructionDocument) => void,interactive=false) {
    const previous=this.document.revision,editing=this.document.editing,workspace=this.document.workspace;
    action(this.document);
    if(this.document.revision!==previous){
      if(workspace!==this.document.workspace){
        // IDs may coincide across files. Do not display the previous file's
        // results while loading, even when a newer revision supersedes this one.
        this.fullReply=true;this.needsRefinement=false;this.planeIds=[];
        // The first request must already use the incoming drawing's policy.
        // React's options effect runs after this synchronous load.
        const options=this.document.workspace.view?.options;
        if(options){
          this.requireDD=!!options.requireDD;
          this.allowNumericFallback=!!options.allowNumericFallback;
          this.precisionMode=options.precisionMode??'f64';
          this.odeSolver=options.odeSolver??'auto';
        }
        this.state={...this.state,results:new Map(),timings:undefined,planeViews:undefined,
          snapshot:{revision:this.state.snapshot.revision,points:[],segments:[],faces:[]}};
      }
      this.interactive=interactive||this.document.editing;
      if(!this.interactive||workspace!==this.document.workspace)this.resetBudget();
      this.request();
    }else{
      this.publish({});
      if(editing&&!this.document.editing)this.finishPreview();
    }
  }
  private resetBudget(){
    this.dragRevision=undefined;
    this.slowFrames=0;
  }
  // An unfinished isolated preview is obsolete on release. Resend the
  // final immutable input against the last snapshot, without committing
  // the provisional mesh or depending on a cancelled parameter patch.
  finishPreview(){
    if(this.document.editing)return;
    // The scheduler can still have a newer preview queued while waiting
    // for an older cancellation acknowledgement.
    const replace=this.interactive&&this.state.pending&&this.interrupt&&this.document.definitions.some(isolatedSurface);
    this.interactive=false;
    this.resetBudget();
    if(!replace&&(this.state.pending||!(this.needsRefinement||this.pendingCamera)))return;
    this.needsRefinement=false;
    this.document.advanceDisplayRevision();
    if(this.interrupt&&!replace&&!this.pendingCamera&&this.document.definitions.some(d=>{
      const r=d.kind==='surface'&&this.state.results.get(d.id);
      return r&&r.status==='valid'&&r.value.equations?.some(e=>e.degree>2);
    }))this.releaseRevision=this.document.revision;
    this.request();
  }
  private exactRevision(id:string){
    const revision=this.document.revision;
    if(this.state.pending||this.state.error||revision!==this.state.snapshot.revision)throw new Error('请等待最新计算完成');
    const result=this.state.results.get(id);
    if(result?.status!=='valid')throw new Error('对象当前无效, 请先恢复构造');
    if(result.value.approximate)throw new Error('仅有数值预览, 无法保留精确值');
    return revision;
  }
  pointEditRequest(id:string,chart:PointChart,values:string[]):PointEditTask{
    if(this.document.editing)throw new Error('请先结束拖动');
    const revision=this.exactRevision(id);
    const frameId=chart==='barycentric'||chart==='normalized'?this.document.frameId:undefined;
    if(frameId)this.exactRevision(frameId);
    return {editPoint:id,revision,chart,values,frameId};
  }
  commitPointEdit(reply:PointEditReply){
    if(this.document.editing||this.state.pending||reply.revision!==this.document.revision||this.state.error)
      throw new Error('对象已有变化, 未修改坐标');
    if('error' in reply)throw new Error(reply.error);
    const source=this.document.definitions.find(d=>d.id===reply.editPoint);
    if(source?.kind!=='point'||reply.definition.id!==source.id)throw new Error('点不存在');
    this.change(doc=>doc.redefine(source.id,{...source,parameters:reply.definition.parameters}));
  }
  bindingRequest(id:string,frameId:string):BindPointTask{
    if(this.document.editing)throw new Error('请先结束拖动');
    const revision=this.exactRevision(id);
    this.exactRevision(frameId);
    return {bind:id,frameId,revision};
  }
  commitBinding(reply:BindPointReply){
    if(this.document.editing)throw new Error('请先结束拖动');
    if(reply.revision!==this.document.revision||this.state.pending||this.state.error)throw new Error('对象已有变化, 未绑定标架');
    if('error' in reply)throw new Error(reply.error);
    const source=this.document.definitions.find(d=>d.id===reply.bind);
    const {definition:d}=reply;
    if(source?.kind!=='point'||d.id!==source.id||d.kind!=='point'||d.inputs.length!==1||d.inputs[0]!==reply.frameId)
      throw new Error('标架绑定无效');
    this.change(doc=>doc.redefine(source.id,{...source,tool:d.tool,inputs:d.inputs,parameters:d.parameters}));
  }
  detachSlotRequest(id:string,slot:number):DetachSlotTask{
    const host=this.document.definitions.find(d=>d.id===id);
    if(!host?.inputs[slot]||!Number.isInteger(slot)||this.document.editing)throw new Error('输入位置无效');
    return {detachSlot:id,slot,revision:this.exactRevision(host.inputs[slot]),anchorId:crypto.randomUUID()};
  }
  commitDetachSlot(reply:DetachSlotReply){
    if(reply.revision!==this.document.revision||this.state.pending||this.state.error)throw new Error('对象已有变化, 未冻结输入');
    if('error' in reply)throw new Error(reply.error);
    if(reply.anchor.id!==reply.anchorId)throw new Error('冻结常量无效');
    this.change(doc=>doc.detachSlot(reply.detachSlot,reply.slot,reply.anchor));
  }
  detachRequest(id:string):DetachTask{
    return {detach:id,revision:this.exactRevision(id)};
  }
  freezeNumeric(id:string,slot?:number){
    const s=this.state,doc=this.document;
    if(this.interactive||doc.editing||s.pending||s.error||s.snapshot.revision!==doc.revision)
      throw new Error('请等待最新计算完成');
    const host=doc.definitions.find(d=>d.id===id);
    if(!host||host.internal||slot!==undefined&&host.parameters.inputMembers?.[slot])throw new Error('无法冻结此输入');
    const source=slot===undefined?host:doc.definitions.find(d=>d.id===host.inputs[slot]);
    const result=source&&s.results.get(source.id);
    const fixed=source&&!source.internal&&result?.status==='valid'&&freezeDefinition(source,result.value,doc.frameId);
    if(!fixed)throw new Error('此对象没有可冻结的已认证数值');
    this.change(model=>{
      if(slot!==undefined){
        const anchor=crypto.randomUUID();
        model.detachSlot(id,slot,{id:anchor,kind:fixed.kind,inputs:[],tool:fixed.tool,parameters:fixed.parameters,
          internal:true,name:'$'+anchor,appearance:{visible:false}});
      }
      else if(host.inputs.length)model.detach(id,fixed);
      else model.redefine(id,fixed);
    });
  }
  commitDetach(reply:DetachReply){
    if(reply.revision!==this.document.revision||this.state.pending||this.state.error)throw new Error('对象已有变化, 未解除依赖');
    if('error' in reply)throw new Error(reply.error);
    this.change(doc=>doc.detach(reply.detach,reply.definition));
  }
  receive(reply: EvaluationReply) {
    if(reply.revision===this.interruptibleRevision)this.interruptibleRevision=undefined;
    if(reply.revision===this.releaseRevision)this.releaseRevision=undefined;
    if(reply.revision===this.dragRevision){
      this.dragRevision=undefined;
      // Replay entries carry older timings. A resample carries the original
      // evaluation cost too, so only count work performed in this revision.
      if(this.slowFrames<2){
        let elapsed=0;
        for(const t of reply.timings??[])if(t.revision===reply.revision)elapsed+=t.resampleMs??t.evaluationMs;
        this.slowFrames=!reply.error&&elapsed>24?this.slowFrames+1:0;
      }
    }
    this.scheduler.receive(reply);
  }
  fail(message: string) { this.publish({ error: message, pending: false }); }
}
