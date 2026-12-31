import {BookHistory} from './algebraHistory.ts';
import {formulaAncestors} from './algebraDag.ts';
import {validateBridge,confirmBridgeDeletion} from './algebraBridgeGraph.ts';
import {captureValue,deleteSheet,resolveLinks,type Removal} from './algebraSharing.ts';
import {copyResearch,type Instance,type Research} from './algebraTemplates.ts';
import {worksheetDrawing,sameDrawingSource,type Drawing} from './algebraGeometry.ts';
import {fillMatrixCells} from './algebraMatrix.ts';
import {normalizeExpression} from '@projective3d/basic/algebra';
import {AlgebraDocument,usesDrawing,type FormulaRow} from './algebraDocument.ts';
import {bindInput} from './algebraInput.ts';
import {dependentRows,evaluateRows,type Scope,type CellResult} from './algebraScope.ts';
import {acceptResults,algebraWorker,classicalRow,classicalText,drawingOnly,type AlgebraReply,type AlgebraTask,
  type Inputs,type Mutation,type WorkerFactory} from './algebraCompute.ts';

export const domains={
  R:{name:'实数',symbol:'ℝ'},C:{name:'复数',symbol:'ℂ'},Q:{name:'有理数',symbol:'ℚ'}
} as const;
export type Domain=keyof typeof domains;

// A tab owns the session data outside the geometry document and its history.
export class AlgebraSheet extends AlgebraDocument {
  name='工作表 1';
  drawing?:Drawing;
  private scopeCache?:Scope;
  private isolated?:{linked:Scope['linked']};
  get inCalculation(){return !!this.isolated;}
  private bound?:{row:FormulaRow;result:CellResult};
  static forCalculation(task:AlgebraTask){
    const sheet=new AlgebraSheet();
    sheet.domain=task.domain;
    sheet.drawing=task.drawing;
    sheet.isolated={linked:task.linked};
    sheet.scopeCache=task.previous;
    sheet.resume({content:{rows:task.rows,...task.input!},past:[],future:[]});
    return sheet;
  }
  keepCalculation(scope:Scope){
    if(this.isolated)this.scopeCache=scope;
  }
  forkForCells(){
    const draft=new AlgebraSheet();
    draft.domain=this.domain;
    draft.drawing=this.drawing;
    draft.book=this.book;
    draft.isolated=this.isolated;
    draft.scopeCache=this.scope;
    return draft;
  }
  book?:AlgebraBook;
  manual=false;
  private job?:{task:AlgebraTask;cancel:(silent?:boolean)=>void};
  private sequence=0;
  private waiting?:Scope;
  get running(){return !!this.job;}
  get lastResults(){return this.scopeCache?.results??new Map<string,CellResult>();}
  private links(){return this.isolated?this.isolated.linked:resolveLinks(this);}
  private current(scope?:Inputs,linked=this.links()){
    if(!scope||scope.rows!==this.snapshot().rows||scope.domain!==this.domain)return false;
    if(scope.drawing!==this.drawing&&scope.rows.some(r=>usesDrawing(r)&&!sameDrawingSource(r,scope.drawing,this.drawing)))return false;
    return linked?.size===scope.linked?.size&&(!linked||[...linked].every(([id,o])=>scope.linked?.get(id)?.value===o.value));
  }
  get stale():boolean{return this.manual&&!this.current(this.scopeCache);}
  // In manual mode a plot can itself be an input to a later row. Updating
  // that input must not invalidate the already computed upstream plot.
  projectionResult(id:string){
    if(!this.stale)return this.scope.results.get(id);
    const cache=this.scopeCache;
    if(!cache||cache.domain!==this.domain||cache.rows!==this.snapshot().rows)return;
    const linked=resolveLinks(this);
    for(const row of formulaAncestors(cache.rows,[id])){
      if(row.link&&linked?.get(row.link.id)?.value!==cache.linked?.get(row.link.id)?.value)return;
      if(usesDrawing(row)&&!sameDrawingSource(row,cache.drawing,this.drawing))return;
    }
    return cache.results.get(id);
  }
  setManual(enabled:boolean){
    this.cancelCalculation(true);
    if(enabled&&!this.manual&&!this.needsWorker())void this.scope;
    this.manual=enabled;
    this.book?.notify();
  }
  cancelCalculation(reset=false){
    if(reset)this.waiting=undefined;
    this.job?.cancel(reset);
  }
  setDrawing(drawing:Drawing){
    this.drawing=drawing;
    const task=this.job?.task;
    if(task&&task.drawing!==drawing&&task.rows.some(row=>usesDrawing(row)&&!sameDrawingSource(row,task.drawing,drawing)))
      this.cancelCalculation(true);
  }
  needsWorker(input='',linked=this.links()){
    if(!algebraWorker||this.isolated)return false;
    return classicalText(input)||this.snapshot().rows.some(classicalRow)||
      !!linked&&[...linked.values()].some(o=>o.value.classical||o.value.family==='classical');
  }
  async recordAsync(draft:FormulaRow['draft'],preserveDraft=false){
    if(!this.needsWorker(draft.value))return this.record(draft,preserveDraft);
    if(this.stale)return '请先重新计算当前工作表';
    if(!draft.value.trim())return;
    try{
      const result=await this.calculate(algebraWorker!,{kind:'record',draft,preserve:preserveDraft});
      if(!result)return '计算已取消';
    }catch(e){return e instanceof Error?e.message:'工作表计算失败';}
  }
  async submitCell(mutation:Exclude<Mutation,{kind:'record'}>){
    if(this.stale)throw new Error('请先重新计算当前工作表');
    const result=await this.calculate(algebraWorker!,mutation);
    return result?.cell;
  }
  async recalculate(create:WorkerFactory|undefined=algebraWorker){
    if(!create){
      this.scopeCache=evaluateRows(this.snapshot().rows,this.domain,this.scopeCache,this.drawing,this.links());
      this.book?.notify();
      return true;
    }
    return !!await this.calculate(create);
  }
  // Accept one atomic transaction only after checking current, live inputs.
  // The worker cannot mutate workbook state or approve cross-domain cycles.
  private accept(task:AlgebraTask,data:AlgebraReply){
    const scope=acceptResults(task,data);
    if(!task.mutation){
      this.scopeCache=scope;
      return true;
    }
    const saved=data.saved;
    if(!saved)throw new Error('工作表计算结果不完整');
    const kept=new Set(scope.rows.map(row=>row.id));
    const removed=task.rows.filter(row=>!kept.has(row.id)).map(row=>row.id);
    if(removed.length&&this.book?.confirmImpact(this,removed)===false)return false;
    for(const row of scope.rows){
      if(!row.shared)continue;
      const name=scope.results.get(row.id)?.name;
      if(name&&this.book?.sheets.some(s=>s!==this&&s.snapshot().rows.some(
        r=>r.shared&&s.scope.results.get(r.id)?.name===name)))throw new Error('全局对象名称冲突');
    }
    this.validateRows(scope.rows);
    if(!this.manual)this.scopeCache=scope;
    this.commit(scope.rows,task.mutation.kind==='record'?saved:this.snapshot());
    if(data.selected)this.selectedId=data.selected;
    return true;
  }
  private calculate(create:WorkerFactory,mutation?:Mutation,auto=false,linked=this.links()){
    this.job?.cancel(true);
    if(!auto)this.waiting=undefined;
    const {rows,pending,edit,notebook}=this.snapshot();
    const {domain,drawing}=this,project=this.book?.id??this.id,revision=++this.sequence;
    const task:AlgebraTask={project,sheetId:this.id,revision,rows,domain,drawing,linked,previous:this.scopeCache,
      mutation,input:mutation?{pending,edit}:undefined};
    return new Promise<AlgebraReply|undefined>((resolve,reject)=>{
      let worker:Worker|undefined,timer:ReturnType<typeof setTimeout>|undefined;
      const active=()=>this.job?.task===task;
      const finish=()=>{
        this.job=undefined;
        dispose();
        clearTimeout(timer);
        worker?.terminate();
      };
      const cancel=(silent=false)=>{
        if(!active())return;
        finish();
        if(auto&&!silent)this.waiting=evaluateRows(rows,domain,this.scopeCache,drawing,linked,{defer:'计算已取消'});
        resolve(undefined);
        if(!silent)this.book?.notify();
      };
      const fail=(reason:unknown)=>{
        if(!active())return;
        finish();
        const error=reason instanceof Error?reason:new Error('工作表计算失败');
        if(auto)this.waiting=evaluateRows(rows,domain,this.scopeCache,drawing,linked,{defer:error.message});
        reject(error);
        this.book?.notify();
      };
      const dispose=this.subscribe(()=>{
        const now=this.snapshot();
        if(now.rows!==rows||mutation&&(now.pending.value!==pending.value||now.pending.format!==pending.format||
          now.edit?.id!==edit?.id||now.edit?.draft.value!==edit?.draft.value||now.edit?.draft.format!==edit?.draft.format||
          now.notebook?.source!==notebook?.source||now.notebook?.target!==notebook?.target))cancel();
      });
      this.job={task,cancel};
      const start=()=>{
        if(!active())return;
        try{
          worker=create();
          worker.onerror=e=>fail(new Error(e.message||'计算失败'));
          worker.onmessageerror=()=>fail(new Error('无法读取工作表计算结果'));
          worker.onmessage=({data}:{data:AlgebraReply})=>{
            if(!active())return;
            try{
              if((this.book?.id??this.id)!==project||this.book&&!this.book.sheets.includes(this)||
                (create===algebraWorker||data.revision!==undefined)&&(data.revision!==revision||data.project!==project||data.sheetId!==this.id)||
                !this.current(task)||this.drawing!==drawing&&data.saved?.rows.some(
                  row=>usesDrawing(row)&&!sameDrawingSource(row,drawing,this.drawing)))return cancel();
              if(!data.scope)return fail(new Error(data.error??'计算失败'));
              finish();
              this.waiting=undefined;
              resolve(this.accept(task,data)?data:undefined);
            }catch(error){
              if(active())return fail(error);
              reject(error);
            }
            this.book?.notify();
          };
          const usesGeometry=!!mutation||rows.some(usesDrawing);
          worker.postMessage(usesGeometry?task:{...task,drawing:undefined,
            previous:task.previous&&{...task.previous,drawing:undefined}});
          if(active())this.book?.notify();
        }catch(error){fail(error);}
      };
      // A render can request an evaluation, but never starts a worker or
      // synchronously publishes an update. Rapid drawing edits replace it.
      if(auto)timer=setTimeout(start,24);
      else start();
    });
  }
  get scope():Scope{
    const rows=this.snapshot().rows,{domain,drawing}=this,linked=this.links();
    if(this.scopeCache&&this.current(this.scopeCache,linked)){
      if(this.scopeCache.drawing!==drawing)this.scopeCache={...this.scopeCache,drawing,linked};
      return this.scopeCache;
    }
    if(this.manual)return {rows,domain,drawing,objects:new Map(),names:new Map(),results:new Map()};
    if(this.needsWorker('',linked)){
      if(this.waiting&&this.current(this.waiting,linked)){
        // A user submission supersedes the initial background load. If that
        // submission was cancelled, resume the interrupted read on demand.
        if(!this.job&&[...this.waiting.results.values()].some(result=>result.error==='等待计算'))
          void this.calculate(algebraWorker!,undefined,true,linked).catch(()=>{});
        return this.waiting;
      }
      const waiting=evaluateRows(rows,domain,this.scopeCache,drawing,linked,{defer:'等待计算'});
      // Reordering or collapsing cells may change the manuscript and leave
      // every mathematical result valid. Such changes need no worker trip.
      if(![...waiting.results.values()].some(result=>result.error==='等待计算')){
        this.waiting=undefined;
        return this.scopeCache=waiting;
      }
      this.waiting=waiting;
      if(!this.job||!this.current(this.job.task,linked))void this.calculate(algebraWorker!,undefined,true,linked).catch(()=>{});
      return this.waiting;
    }
    const bound=this.bound;
    this.bound=undefined;
    return this.scopeCache=evaluateRows(rows,domain,this.scopeCache,drawing,linked,{bound});
  }
  research?:Research;
  override get hasWriting(){return !!this.research||super.hasWriting;}
  private versions=new WeakMap<readonly FormulaRow[],Instance>();
  applyVersion(next:Instance,rows:readonly FormulaRow[]){
    if(this.research?.kind!=='instance')throw new Error('请选择实例');
    this.versions.set(this.snapshot().rows,this.research);
    this.versions.set(rows,next);
    this.research=next;
    this.commit(rows);
  }
  private restoreVersion(){
    const link=this.versions.get(this.snapshot().rows);
    if(link&&this.research?.kind==='instance'&&this.research.id===link.id)this.research=link;
  }
  override undo(){super.undo();this.restoreVersion();}
  override redo(){super.redo();this.restoreVersion();}
  selectedId?:string;
  pinnedProperty?:string;
  readonly pinned=new Set<string>();
  drawingMatrix?:string;
  readonly selection=new Set<string>();
  multiple=false;
  suggest(prefix:string){
    const names=this.scope.names;
    if(!names.has(prefix))return prefix;
    let i=1;
    while(names.has(prefix+'_'+i)||names.has(prefix+i))i++;
    return prefix+'_'+i;
  }
  override record(draft:FormulaRow['draft'],preserveDraft=false){
    const {edit,rows}=this.snapshot();
    if(!draft.value.trim())return;
    if(!this.isolated&&algebraWorker&&classicalText(draft.value)&&!drawingOnly(draft.value))return '请在工作表中提交计算';
    if(this.stale)return '请先重新计算当前工作表';
    if(preserveDraft&&edit)return '请先结束公式编辑';
    const filled=fillMatrixCells(draft.value);
    if(filled!==draft.value)draft={...draft,value:filled};
    const target=edit&&rows.find(row=>row.id===edit.id&&!row.referenceId);
    let bound:ReturnType<typeof bindInput>;
    try{bound=bindInput(this,draft.value,target?.id);}
    catch(error){return error instanceof Error?error.message:'公式引用无效';}
    const {entry,extra}=bound;
    // Give completed standalone constructors an editable, collision-free name.
    const prefix=entry.value?.family==='abstract'?({group:'G',ring:'R',field:'F',space:'V',module:'M',algebra:'A'} as Record<string,string>)[entry.value.kind]:undefined;
    const literal=entry.value?.kind==='fieldMatrix'&&/^FieldMatrix\s*\(/.test(normalizeExpression(draft.value))||
      entry.value?.kind==='matrix'&&/^(?:Matrix\s*\(|\[\s*\[)/.test(normalizeExpression(draft.value));
    if(!entry.name&&(literal||prefix&&/^[a-zA-Z]+\s*\(.*\)$/.test(normalizeExpression(draft.value)))){
      entry.name=this.suggest(prefix??'M');
      draft={...draft,value:entry.name+':='+draft.value};
    }
    if(entry.name&&target?.shared&&this.book?.sheets.some(s=>s!==this&&s.snapshot().rows.some(
      r=>r.shared&&r.id!==target.id&&s.scope.results.get(r.id)?.name===entry.name)))return '全局对象名称冲突';
    if(entry.error&&(entry.name||/:\s*=|≔|\\coloneq/.test(draft.value)||preserveDraft||classicalText(draft.value)))return entry.error;
    if(preserveDraft&&(!entry.name||!entry.value))return '需要有效的具名定义';
    try{this.commitFormula(draft,entry.bindings,preserveDraft,extra);}
    catch(error){return error instanceof Error?error.message:'引用无效';}
    // Binding already evaluated the new classical operation, including its
    // certificates. Reuse it in the next DAG pass within this worker job.
    if(this.isolated&&entry.value&&!entry.identity&&!extra.fixed){
      const current=this.snapshot().rows;
      const row=target?current.find(item=>item.id===target.id):current.at(-1);
      if(row)this.bound={row,result:entry};
    }
    if(entry.name)this.selectedId=target?.id??this.snapshot().rows.at(-1)?.id;
  }
  protected override independentRow(source:FormulaRow,id:string){
    const entry=super.independentRow(source,id);
    const name=normalizeExpression(entry.draft.value).split(':=')[0].trim();
    const expression=source.expression?.replace(/^[^=]+:=/,()=>name+':=');
    const fixed=source.link?{__all:{...captureValue(this,source.id,'private'),name}}:
      source.fixed?.__all?{__all:{...source.fixed.__all,name}}:source.fixed;
    return {...entry,...expression&&{expression},...fixed&&{fixed}};
  }
  protected override independent(draft:FormulaRow['draft']){
    const marker=/:\s*=|≔|\\coloneqq?|\\colon\s*=|\\(?:in|ni)\b|[∈∋]/.exec(draft.value);
    if(!marker)return {...draft};
    const reverse=marker[0]==='∋'||marker[0]==='\\ni';
    const end=marker.index+marker[0].length;
    const name=normalizeExpression(reverse?draft.value.slice(end):draft.value.slice(0,marker.index));
    if(!this.scope.names.has(name))return {...draft};
    let count=1;
    while(this.scope.names.has(name+'_'+count))count++;
    // Preserve the original right hand side, including MathLive grouping.
    const suffix=draft.format==='latex'?'_{'+count+'}':'_'+count;
    return {...draft,value:reverse?draft.value.slice(0,end)+' '+name+suffix:name+suffix+draft.value.slice(marker.index)};
  }
  protected override validateRows(rows:readonly FormulaRow[]){
    if(this.book&&this.book.sheets.includes(this)&&this.drawing)
      validateBridge(this.book,this.drawing.definitions,{sheet:this,rows});
  }
  override remove(id:string){
    if(this.book?.confirmImpact(this,[id],false)!==false)super.remove(id);
  }
  removeObject(id:string){this.removeObjects([id]);}
  removeObjects(ids:string[]){
    const present=ids.filter(id=>this.scope.objects.has(id));
    if(present.length&&this.book?.confirmImpact(this,present,false)===false)return;
    if(present.length)this.removeMany(dependentRows(this.snapshot().rows,present));
    this.selection.clear();
  }
  copy(){
    const sheet=new AlgebraSheet();
    sheet.domain=this.domain;
    sheet.loadCopy(this.snapshot(),true);
    if(this.research)sheet.research=copyResearch(this.research,this.snapshot().rows,sheet.snapshot().rows);
    return sheet;
  }
  readonly id=crypto.randomUUID();
  domain:Domain='R';
  scrollTop=0;
}

export class AlgebraBook {
  readonly id=crypto.randomUUID();
  readonly sheets=[new AlgebraSheet()];
  cancelCalculations(){for(const sheet of this.sheets)sheet.cancelCalculation(true);}
  readonly history=new BookHistory();
  // Keep immutable row references instead of serializing large books on
  // every keystroke. Selections, recalculations and navigation are transient.
  private checkpoint(){
    return this.sheets.map(sheet=>({
      sheet,name:sheet.name,domain:sheet.domain,research:sheet.research,...sheet.snapshot()
    }));
  }
  private saved=this.checkpoint();
  markSaved(){this.saved=this.checkpoint();this.notify();}
  unsaved=()=>this.saved.length!==this.sheets.length||this.sheets.some((sheet,i)=>{
    const old=this.saved[i],{rows,edit,pending}=sheet.snapshot();
    return old.sheet!==sheet||old.name!==sheet.name||old.domain!==sheet.domain||old.research!==sheet.research||old.notebook!==sheet.snapshot().notebook||
      old.edit!==edit||old.pending.value!==pending.value||old.pending.format!==pending.format||
      old.rows!==rows&&(old.rows.length!==rows.length||rows.some((row,j)=>row!==old.rows[j]));
  });
  watchContent=(listener:()=>void)=>{
    const subscriptions=new Map<AlgebraSheet,()=>void>();
    const sync=()=>{
      const live=new Set(this.sheets);
      for(const [sheet,dispose] of subscriptions)if(!live.has(sheet)){dispose();subscriptions.delete(sheet);}
      for(const sheet of live)if(!subscriptions.has(sheet))subscriptions.set(sheet,sheet.subscribe(listener));
    };
    sync();
    const dispose=this.subscribe(()=>{sync();listener();});
    return ()=>{dispose();for(const unsubscribe of subscriptions.values())unsubscribe();};
  };
  constructor(){this.sheets[0].book=this;}
  change<T>(action:()=>T){return this.history.change(this,action);}
  undo(){return this.history.undo(this);}
  redo(){return this.history.redo(this);}
  private current=this.sheets[0];
  private revision=0;
  private listeners=new Set<()=>void>();
  category:'geometry'|'algebra'='geometry';
  get active(){return this.current;}
  confirmImpact(sheet:AlgebraSheet,ids:readonly string[],local=true){
    return confirmBridgeDeletion(this,this.drawing?.definitions??[],ids,sheet,local);
  }
  private drawing?:Drawing;
  setDrawing(state:Drawing){
    const old=this.drawing;
    // A camera-only job can be pending while the accepted construction
    // remains valid. A real edit or worker failure must invalidate it.
    const same=old&&state.contentRevision!==undefined&&old.contentRevision===state.contentRevision&&
      old.definitions===state.definitions&&!old.pending&&!old.error&&!state.error;
    if(same&&state.pending)return;
    const next=worksheetDrawing(state);
    if(same&&next.results.size===old.results.size&&[...next.results].every(([id,result])=>{
      const previous=old.results.get(id);
      return result.status==='valid'&&previous?.status==='valid'&&result.value===previous.value;
    }))return;
    this.drawing=next;
    for(const sheet of this.sheets)sheet.setDrawing(this.drawing);
    if(this.sheets.some(sheet=>sheet.snapshot().rows.some(usesDrawing)))this.notify();
  }
  set active(sheet:AlgebraSheet){
    if(!this.sheets.includes(sheet))throw new Error('工作表不属于当前工程');
    sheet.book=this;
    sheet.drawing=this.drawing;
    if(this.current!==sheet)this.current.cancelCalculation(true);
    this.current=sheet;
    this.notify();
  }
  subscribe=(listener:()=>void)=>{
    this.listeners.add(listener);
    return ()=>{this.listeners.delete(listener);};
  };
  snapshot=()=>this.revision;
  notify(){
    this.revision++;
    this.listeners.forEach(listener=>listener());
  }
  browse(category:'geometry'|'algebra',id?:string){
    this.category=category;
    if(id){
      this.active.drawingMatrix=undefined;
      this.active.selectedId=id;
      this.active.selection.clear();
    }
    this.notify();
  }

  private availableName(base:string,start:number){
    let i=start;
    const names=new Set(this.sheets.map(sheet=>sheet.name));
    while(names.has(i?base+' '+i:base))i++;
    return i?base+' '+i:base;
  }
  insert(sheet:AlgebraSheet,base:string){
    sheet.name=this.availableName(base,0);
    return this.change(()=>{this.sheets.push(sheet);return this.active=sheet;});
  }
  add(domain:Domain='R'){
    const sheet=new AlgebraSheet();
    sheet.name=this.availableName('工作表',this.sheets.length+1);
    sheet.domain=domain;
    return this.change(()=>{this.sheets.push(sheet);return this.active=sheet;});
  }
  rename(name:string){
    const trimmed=name.trim();
    if(!trimmed)return '工作表名称不能为空';
    if(this.sheets.some(sheet=>sheet!==this.active&&sheet.name===trimmed))return '工作表名称已存在';
    if(this.active.name!==trimmed)this.change(()=>{this.active.name=trimmed;this.notify();});
    return '';
  }
  duplicate(){
    const copy=this.active.copy();
    copy.name=this.availableName(this.active.name+' 副本',0);
    return this.change(()=>{
      this.sheets.splice(this.sheets.indexOf(this.active)+1,0,copy);
      return this.active=copy;
    });
  }
  move(direction:-1|1){
    const index=this.sheets.indexOf(this.active),target=index+direction;
    if(target>=0&&target<this.sheets.length){
      this.change(()=>{
        this.sheets.splice(index,1);
        this.sheets.splice(target,0,this.active);
        this.notify();
      });
    }
    return this.active;
  }
  remove(mode:Removal='private'){
    return this.sheets.length===1?this.active:deleteSheet(this,mode);
  }
  get hasContent(){
    const {pending,edit}=this.active.snapshot();
    return this.sheets.length>1||this.active.hasWriting||pending.format!=='latex'||!!pending.value||!!edit||
      this.active.domain!=='R'||this.active.name!=='工作表 1';
  }
}
