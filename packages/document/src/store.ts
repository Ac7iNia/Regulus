import {builtinDefinitions,builtinImports,basicLibrary,imageSourceId,objectColors} from '@projective3d/library';
import {changedPartIdentity,checkPartNames,renamedDefinitions,restorePartNames} from './memberNames.ts';
import {partKey,sharedTopology} from '@projective3d/contracts';
import {retainSharedParts} from './retainedParts.ts';
import {checkAnchors} from './persistence.ts';
import {clipSurface,clipTrace} from './cut.ts';
import type {CutPlane,DisplayVector3,Equation,DisplayMap,PlaneSection} from '@projective3d/contracts';
import {previewField,cachedPreviewSupport,previewSupport} from '@projective3d/library';
import {displayClips,envelope,frameCenter,rangePoint,remapRangePoint} from './bounds.ts';
import {checkRegionRefs,resolveRegionClips} from './regionClips.ts';
import {checkPlaneLabelRefs,remapPlaneLabels} from './planeLabels.ts';
import {appendLie,type FamilySamples} from './lieDisplay.ts';
import {insideClips} from '@projective3d/contracts';
import {complexGuide} from './complexGuides.ts';
import type { ConstructionDefinition, ConstructionResult, DrawingView, DisplaySnapshot, DragMode, LibraryImport, DefaultStyles, ObjectNotes } from '@projective3d/contracts';
import {doubleSixInks,inheritedStyleFor,partStyleFor,defaultSizeFor,migrateLineStyles,newDrawingStyles} from './styles.ts';
import {compositeRole} from './compositeParts.ts';
import {checkRange,decodeHistory,encodeHistory,historyLimits,type HistoryEntry,type HistoryRange} from './history.ts';
import {readPageTexts,type PageText} from './pageTexts.ts';
import {readCollections,retainMembers,type ObjectCollection} from './collections.ts';
import {readCanvasWidgets,retainCanvasWidgets,type CanvasWidget} from './canvasWidgets.ts';
import {emptyObjectNotes,hasObjectNotes,normalizeObjectNote,readObjectNotes,retainNotes} from './objectNotes.ts';
import { DependencyGraph } from '@projective3d/graph';
import {sameSource} from './parameter-updates.ts';
import {compareRanges} from './range-edit.ts';
import { ConstructionRegistry } from '@projective3d/library';
const rayCache=new WeakMap<ReturnType<typeof previewField>,DisplayMap['polynomial']>();
function rayTerms(e?:Equation){
  if(!e)return;
  try{
    // The equation can be edited in place. Cache only after previewField
    // has checked the ordered frame and all materialized coefficients.
    const field=previewField(e);
    if(!rayCache.has(field))rayCache.set(field,Object.freeze(field.terms.map(t=>Object.freeze({
      powers:t.powers,c:t.coefficient,...t.rational&&{rational:t.rational}
    }))));
    return rayCache.get(field);
  }catch{return;}
}
function curveFields(equations?:readonly Equation[]):DisplayMap['curveFields']{
  if(equations?.length!==2||equations.some(e=>e.terms.length>512))return;
  const a=rayTerms(equations[0]),b=rayTerms(equations[1]);
  return a?.length&&b?.length&&a.length+b.length<=1024?[a,b]:undefined;
}
// Prefer the exact plane restriction or the sampling cache. For a
// detached snapshot neither may exist. A vanishing endpoint gradient
// only triggers bounded verification, never a numerical factor decision.
function strokeSupport(e:Equation,terms:NonNullable<DisplayMap['polynomial']>,map:Pick<DisplayMap,'vertices'|'indices'>){
  if(e.degree<2)return e;
  const cached=cachedPreviewSupport(e);
  if(cached)return cached;
  if(e.degree>6||terms.length>32||e.terms.length>32||e.terms.some(t=>t.coefficient.length>64))return e;
  const n=3*map.indices[0],x=map.vertices[n],y=map.vertices[n+1],z=map.vertices[n+2];
  let dx=0,dy=0,dz=0,size=0;
  for(const {c,powers:[i,j,k]} of terms){
    const u=i?i*c*x**(i-1)*y**j*z**k:0;
    const v=j?j*c*x**i*y**(j-1)*z**k:0;
    const w=k?k*c*x**i*y**j*z**(k-1):0;
    dx+=u;dy+=v;dz+=w;
    size+=Math.abs(u)+Math.abs(v)+Math.abs(w);
  }
  if(!(Number.isFinite(size)&&Math.hypot(dx,dy,dz)<=1e-10*size))return e;
  return previewSupport(e);
}
function strokeFields(equations:readonly Equation[]|undefined,section:PlaneSection|undefined,map:Pick<DisplayMap,'vertices'|'indices'>){
  const fields=curveFields(equations);
  if(!fields||!equations)return;
  let support:DisplayMap['curveFields'];
  if(section){
    if(section.weights||section.support.degree<section.restriction.degree)
      support=curveFields([section.plane,section.support]);
  }else{
    const a=strokeSupport(equations[0],fields[0],map),b=strokeSupport(equations[1],fields[1],map);
    if(a!==equations[0]||b!==equations[1])support=curveFields([a,b]);
  }
  return {curveFields:fields,...support&&{curveSupport:support}};
}
// History entries within one drawing share its view. An ordinary undo
// doesn't rewind camera navigation, but undoing a file load restores it.
type Workspace={view?:DrawingView};
type DocumentState=HistoryEntry&{workspace:Workspace};

export class ConstructionDocument {
  private records: readonly ConstructionDefinition[] = [];
  private past: DocumentState[] = [];
  private future: DocumentState[] = [];
  private transaction: DocumentState | null = null;
  private readonly registry: ConstructionRegistry;
  revision = 0;
  private displayRevisions=0;
  // Worker requests also advance revision for camera-only sampling.
  get contentRevision(){return this.revision-this.displayRevisions;}
  private styles:DefaultStyles=newDrawingStyles();
  private groups:readonly ObjectCollection[]=[];
  get collections(){return this.groups;}
  setCollections(data:readonly ObjectCollection[]){
    const previous=new Map(this.groups.map(g=>[g.id,g]));
    // Share unchanged membership arrays with earlier undo entries, even on rename.
    const next=readCollections(data,this.records.filter(d=>!d.internal)).map(g=>{
      const old=previous.get(g.id);
      if(!old||g.ids.length!==old.ids.length||g.ids.some((id,i)=>id!==old.ids[i]))return g;
      return g.name===old.name?old:{...g,ids:old.ids};
    });
    if(next.length===this.groups.length&&next.every((g,i)=>g===this.groups[i]))return;
    this.rememberChange();this.groups=next;
    this.widgets=retainCanvasWidgets(this.widgets,this.records,next);
    this.revision++;
  }
  private widgets:readonly CanvasWidget[]=[];
  get canvasWidgets(){return this.widgets;}
  setCanvasWidgets(data:readonly CanvasWidget[]){
    const widgets=readCanvasWidgets(data,this.records,this.groups);
    if(JSON.stringify(widgets)===JSON.stringify(this.widgets))return;
    this.rememberChange();this.widgets=widgets;this.revision++;
  }
  private notes:ObjectNotes=emptyObjectNotes;
  get objectNotes():ObjectNotes{return this.notes;}
  setObjectNotes(data:ObjectNotes){
    const notes=readObjectNotes(data,this.records);
    const keys=Object.keys(notes);
    if(keys.length===Object.keys(this.notes).length&&keys.every(id=>this.notes[id]===notes[id]))return;
    this.rememberChange();this.notes=notes;this.revision++;
  }
  setObjectNote(id:string,text:string){
    if(!this.records.some(d=>!d.internal&&d.id===id))throw new Error('对象不存在');
    const normalized=normalizeObjectNote(text);
    const current=Object.hasOwn(this.notes,id)?this.notes[id]:undefined;
    if(!normalized){
      if(current===undefined)return;
      const entries=Object.entries(this.notes).filter(([key])=>key!==id);
      this.rememberChange();
      this.notes=entries.length?Object.fromEntries(entries):emptyObjectNotes;
      this.revision++;
      return;
    }
    if(current===normalized)return;
    this.rememberChange();
    this.notes={...this.notes,[id]:normalized};
    this.revision++;
  }
  private texts:readonly PageText[]=[];
  get pageTexts(){return this.texts;}
  setPageTexts(texts:readonly PageText[],key?:symbol){
    const previous=new Map(this.texts.map(t=>[t.id,t]));
    // Only the edited text needs a new binding table and parsed template.
    const checked=readPageTexts(texts).map(t=>{
      const old=previous.get(t.id);
      return old&&JSON.stringify(old)===JSON.stringify(t)?old:t;
    });
    if(checked.length===this.texts.length&&checked.every((t,i)=>t===this.texts[i]))return;
    this.rememberChange(key,'texts');this.texts=checked;this.revision++;
  }
  get defaultStyles(){return this.styles;}
  setDefaultStyles(styles:DefaultStyles,key?:symbol){
    const migrated=migrateLineStyles(this.records,styles);
    if(migrated.definitions===this.records&&JSON.stringify(migrated.styles)===JSON.stringify(this.styles))return;
    if(this.rememberChange(key,'defaults',migrated.definitions,migrated.styles)==='cancelled')return;
    this.styles=structuredClone(migrated.styles);this.records=migrated.definitions;this.revision++;
  }
  private sheet:Workspace={};
  get workspace(){return this.sheet;}
  get editing(){return !!this.transaction;}
  private frame?:string;
  get frameId(){return this.frame;}
  setFrame(id?:string){
    if(id===this.frame)return;
    if(id!==undefined&&!this.records.some(d=>!d.internal&&d.id===id&&d.kind==='tetrahedron'))throw new Error('四面体标架不存在');
    if(!this.transaction){this.past.push(this.capture());this.future=[];}
    this.frame=id;this.revision++;
  }
  private loaded: readonly LibraryImport[];
  get imports(){return this.loaded;}
  hasInstalledLibrary(library:LibraryImport){
    return this.registry.installed().some(i=>i.package===library.package&&i.version===library.version);
  }
  libraryInstalled(library:LibraryImport){
    if(this.loaded.some(i=>i.package===library.package&&i.version===library.version))this.revision++;
  }
  private capture():DocumentState{return{workspace:this.sheet,frameId:this.frame,records:this.records,imports:this.loaded,styles:this.styles,pageTexts:this.texts,collections:this.groups,objectNotes:this.notes,canvasWidgets:this.widgets};}
  private restore(state:DocumentState){this.sheet=state.workspace;this.frame=state.frameId;this.records=state.records;this.styles=state.styles;this.texts=state.pageTexts;this.groups=state.collections;this.notes=state.objectNotes;this.widgets=state.canvasWidgets;this.loaded=state.imports;this.registry.setImports(this.loaded);}
  setImports(imports:readonly LibraryImport[]){
    if(new Set(imports.map(i=>i.alias)).size!==imports.length||imports.some(i=>!/^\w+(?:-\w+)*$/.test(i.alias)))throw new Error('库别名无效或重复');
    for(const entry of imports)if(!this.loaded.some(i=>i.package===entry.package&&i.version===entry.version)&&!this.hasInstalledLibrary(entry))throw new Error(`请安装 ${entry.package}@${entry.version}`);
    if(JSON.stringify(imports)===JSON.stringify(this.loaded))return;
    if(!this.transaction){this.past.push(this.capture());this.future=[];}
    this.loaded=structuredClone(imports);this.registry.setImports(this.loaded);this.revision++;
  }
  constructor(registry: ConstructionRegistry, initialStyles: DefaultStyles = newDrawingStyles()) { this.registry = registry;this.styles=structuredClone(initialStyles);this.loaded=registry.installed().map(i=>({...i,alias:i.package.split('.').at(-1)!})); }
  get definitions(): readonly ConstructionDefinition[] { return this.records; }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  static readonly historyLimits=historyLimits;
  historyRange():HistoryRange{
    // Opening another file is undoable within this session. Neither side of
    // that boundary may enter a backup of the other file, even after undo.
    const count=(stack:DocumentState[])=>{
      let n=0;
      while(n<stack.length&&stack[stack.length-1-n].workspace===this.sheet)n++;
      return n;
    };
    return {undo:count(this.past),redo:count(this.future)};
  }
  // A tab owns its in-memory drawing snapshot. Closing it drops the weak
  // key, and a file copy (even with identical IDs) has no access to history.
  private readonly projectHistories=new WeakMap<object,{sheet:Workspace;past:DocumentState[];future:DocumentState[]}>();
  rememberProjectHistory(snapshot:object){
    if(this.editing)throw new Error('请先结束拖动');
    // Keep the closest steps on each side, giving spare room to the other
    // side. Entries already share unchanged data, including the workspace
    // identity that separates backups on either side of a clear operation.
    const limit=historyLimits.steps;
    const undo=Math.min(this.past.length,Math.max(Math.ceil(limit/2),limit-this.future.length));
    const redo=Math.min(this.future.length,limit-undo);
    this.projectHistories.set(snapshot,{sheet:this.sheet,
      past:this.past.slice(this.past.length-undo),future:this.future.slice(this.future.length-redo)});
  }
  // Called after loading the target drawing, before publishing its revision.
  // Newly opened files retain only the steps imported with that drawing.
  isolateProjectHistory(snapshot?:object){
    if(this.editing)throw new Error('请先结束拖动');
    this.gesture=undefined;
    const saved=snapshot&&this.projectHistories.get(snapshot);
    if(snapshot&&saved){
      this.projectHistories.delete(snapshot);
      saved.sheet.view=this.sheet.view;
      this.sheet=saved.sheet;
      this.past=saved.past;
      this.future=saved.future;
      return;
    }
    const {undo,redo}=this.historyRange();
    this.past=this.past.slice(this.past.length-undo);
    this.future=this.future.slice(this.future.length-redo);
  }
  backupHistory(range:HistoryRange,view=this.sheet.view){
    if(this.editing)throw new Error('请先结束拖动');
    checkRange(range,this.historyRange());
    const past=this.past.slice(this.past.length-range.undo);
    const next=this.future.slice(this.future.length-range.redo).reverse();
    return encodeHistory([...past,this.capture(),...next],range.undo,view);
  }
  private readHistory(source:string){
    if(this.editing)throw new Error('请先结束拖动');
    const {drawings,cursor}=decodeHistory(source);
    const workspace:Workspace={view:drawings[cursor].view};
    const installed=new Set(this.registry.installed().map(i=>i.package+'@'+i.version));
    const missing=new Set<string>();
    const states=drawings.map(({definitions,imports,defaultStyles,frameId,pageTexts,collections,objectNotes,canvasWidgets}):DocumentState=>{
      imports=builtinImports(imports,this.hasInstalledLibrary(basicLibrary));
      const {definitions:records,styles}=migrateLineStyles(restorePartNames(builtinDefinitions(definitions)),defaultStyles??{});
      this.validate(records,true);
      for(const lib of imports){
        const key=lib.package+'@'+lib.version;
        if(!installed.has(key))missing.add(key);
      }
      for(const {tool} of records){
        if(this.registry.installedTool(tool))continue;
        const key=tool.package+'@'+tool.version;
        missing.add(installed.has(key)?key+':'+tool.name:key);
      }
      return {workspace,records,imports,styles,frameId,pageTexts:pageTexts??[],collections:collections??[],objectNotes:objectNotes??emptyObjectNotes,canvasWidgets:canvasWidgets??[]};
    });
    return {cursor,states,missing:[...missing]};
  }
  inspectHistory(source:string){
    const {states,cursor,missing}=this.readHistory(source);
    return {undo:cursor,redo:states.length-cursor-1,missing};
  }
  restoreHistory(source:string){
    // Validate even the oldest undo and furthest redo before touching this
    // session. Undoing the open itself stays local, like an ordinary load.
    const {states,cursor}=this.readHistory(source);
    this.past.push(this.capture(),...states.slice(0,cursor));
    this.future=states.slice(cursor+1).reverse();
    this.restore(states[cursor]);
    this.gesture=undefined;
    this.revision++;
  }
  // The UI owns the other half of the graph. Do not couple the document to React or a workbook.
  worksheetGuard?: (next:readonly ConstructionDefinition[])=>void;
  private validate(next: readonly ConstructionDefinition[],newFile=false) {
    if(!newFile)this.worksheetGuard?.(next);
    const previous=newFile?undefined:new Map(this.records.map(d=>[d.id,d]));
    new DependencyGraph(next);
    checkAnchors(next);
    this.registry.validate(next);
    checkPlaneLabelRefs(next);
    if(next.some(d=>d.appearance?.regionClips||rangePoint(d)!==undefined)){
      const byId=new Map(next.map(d=>[d.id,d]));
      for(const d of next)checkRegionRefs(d,byId);
    }
    const names=new Set<string>();
    for (const definition of next) {
      // Only a displaced, visible object may have an explicitly blank label.
      if(definition.name.trim()){
        if(names.has(definition.name))throw new Error('对象名称已使用');
        names.add(definition.name);
      }else if(definition.name!==''||!definition.preferName||definition.internal)throw new Error('名称不能为空');
      const old = previous?.get(definition.id);
      if (old && (old.kind !== definition.kind||
        old.kind==='list'&&old.parameters.scalars?.[1]!==definition.parameters.scalars?.[1])) throw new Error('重定义的对象类型不兼容');
    }
  }
  private rememberChange(key?:symbol,tracks='objects',next?:readonly ConstructionDefinition[],styles=this.styles){
    if(this.transaction)return;
    const same=key&&this.gesture?.key===key&&this.gesture.tracks===tracks&&this.gesture.revision===this.revision;
    // Escape and an invalid blur send the original ranges with the same
    // gesture key. Remove the empty undo step and preserve any prior redo.
    let redo=same?this.gesture?.rangeRedo:undefined;
    if(!same&&key&&next&&compareRanges(this.records,next,this.styles,styles)==='range')redo=this.future;
    const initial=same&&this.past.at(-1);
    if(redo&&initial&&next&&compareRanges(initial.records,next,initial.styles,styles)==='same'){
      this.past.pop();
      this.future=redo;
      this.records=initial.records;
      this.styles=initial.styles;
      this.gesture=undefined;
      this.revision++;
      return 'cancelled';
    }
    if(!same)this.past.push(this.capture());
    this.future=[];
    this.gesture=key?{key,tracks,revision:this.revision+1,rangeRedo:redo}:undefined;
  }
  // A change in the evaluated value of a live projection belongs to the
  // upstream edit. It must not create a second undo step or clear redo.
  refreshWorksheet(next:readonly ConstructionDefinition[]){
    if(next.length!==this.records.length||next.some((d,i)=>{
      const prior=this.records[i];
      return prior!==d&&(!prior.worksheet||prior.id!==d.id||prior.name!==d.name||prior.kind!==d.kind||
        prior.worksheet.row!==d.worksheet?.row||prior.worksheet.slot!==d.worksheet.slot||
        prior.worksheet.total!==d.worksheet.total||d.appearance!==prior.appearance);
    }))throw new Error('工作表更新不能改变投射对象的身份');
    if(next.every((d,i)=>d===this.records[i]))return;
    this.validate(next);
    this.records=next;
    if(this.gesture?.revision===this.revision)this.gesture.revision++;
    this.revision++;
  }
  releaseWorksheet(id:string){
    const d=this.records.find(d=>d.id===id);
    if(!d?.worksheet||d.worksheet.unavailable||this.editing)throw new Error('请先恢复有效的工作表投射');
    const {worksheet,...definition}=d;
    this.rememberChange();
    this.records=this.records.map(item=>item===d?definition:item);
    this.revision++;
  }
  replace(next: readonly ConstructionDefinition[],key?:symbol) {
    const live=new Map(this.records.filter(d=>d.worksheet).map(d=>[d.id,d]));
    if(live.size)for(const d of next){
      const prior=live.get(d.id);
      if(!prior||prior===d)continue;
      const payload=(item:ConstructionDefinition)=>JSON.stringify([item.worksheet,item.tool,item.inputs,item.parameters]);
      if(payload(d)!==payload(prior))throw new Error('请在工作表编辑来源, 或先解除工作表关联');
    }
    if(next.some(d=>d.internal)){
      // A chain of locals can become unreachable in one edit. Walk from the
      // surviving public roots, independent of the order of the definitions.
      const privateNodes=new Map(next.filter(d=>d.internal).map(d=>[d.id,d]));
      const used=new Set(next.flatMap(d=>d.internal?[]:d.inputs));
      for(const id of used)for(const input of privateNodes.get(id)?.inputs??[])used.add(input);
      next=next.filter(d=>!d.internal||used.has(d.id));
    }
    // A replacement may turn an indexed member into an independent object.
    // Retain the exact literal name for old Detach commands, never its slot.
    if(next.some(d=>d.partMode&&!partKey(d)))next=next.map(d=>{
      if(!d.partMode||partKey(d))return d;
      const {partMode:_,...standalone}=d;
      return standalone;
    });
    // Recompute automatic paths before validating the new namespace.
    if(next.some((d,i)=>changedPartIdentity(this.records[i],d)||d.name!==this.records[i]?.name&&
      (d.kind==='tetrahedron'||d.kind==='triangle'||d.kind==='polygon'||d.kind==='pentahedron')))next=restorePartNames(next);
    this.validate(next);
    if(next.some((d,i)=>d.name!==this.records[i]?.name||d.partMode!==this.records[i]?.partMode||
      d.partMode&&d!==this.records[i]))checkPartNames(next,this.records);
    if(next.length===this.records.length&&next.every((d,i)=>d===this.records[i]||JSON.stringify(d)===JSON.stringify(this.records[i])))return;
    const idsChanged=next.length!==this.records.length||next.some((d,i)=>d.id!==this.records[i].id);
    const groups=this.groups.length&&idsChanged?retainMembers(this.groups,next):this.groups;
    const notes=hasObjectNotes(this.notes)&&idsChanged?retainNotes(this.notes,next):this.notes;
    if(this.rememberChange(key,'objects',next)==='cancelled')return;
    this.groups=groups;
    this.notes=notes;
    this.widgets=retainCanvasWidgets(this.widgets,next,groups);
    const previous=new Map(this.records.map(d=>[d.id,d]));
    if(this.frame&&!next.some(d=>d.id===this.frame))this.frame=undefined;
    this.records = next.map(d=>previous.get(d.id)===d?d:structuredClone(d));
    this.revision++;
  }
  deleteMany(ids:readonly string[]){
    if(!ids.length)return;
    const live=new Set(this.records.map(d=>d.id));
    const existing=[...new Set(ids.filter(id=>live.has(id)))];
    if(!existing.length)return;
    const initial=new DependencyGraph(this.records).affected(existing);
    const records=retainSharedParts(this.records,existing,initial);
    const removed=records===this.records?initial:new DependencyGraph(records).affected(existing);
    this.replace(records.filter(d=>!removed.has(d.id)).map(d=>{
      const point=rangePoint(d);
      if(point&&removed.has(point))d=remapRangePoint(d);
      if(d.appearance?.planeLabels)d=remapPlaneLabels(d,id=>removed.has(id)?undefined:id);
      const rules=d.appearance?.regionClips;
      if(!rules?.some(r=>removed.has(r.id)))return d;
      const kept=rules.filter(r=>!removed.has(r.id));
      return {...d,appearance:{...d.appearance,regionClips:kept.length?kept:undefined}};
    }));
  }
  delete(id:string){this.deleteMany([id]);}
  // Every edit replaces the records array. Undo, load, rename and transaction
  // rollback thus invalidate both indexes without retaining a map per revision.
  private appendIndex?:{
    records:readonly ConstructionDefinition[]; tools:number;
    byId:Map<string,ConstructionDefinition>; names:Set<string>;
  };
  add(definitions: readonly ConstructionDefinition[]) {
    if(!definitions.length)return;
    if(this.appendIndex?.records!==this.records||this.appendIndex.tools!==this.registry.size){
      const byId=new Map(this.records.map(d=>[d.id,d]));
      // A previously missing library may now be installed.
      this.registry.validate(this.records,byId);
      this.appendIndex={records:this.records,tools:this.registry.size,byId,names:new Set(this.records.map(d=>d.name))};
    }
    if(definitions.some(d=>d.internal))checkAnchors(definitions);
    const index=this.appendIndex;
    const pending=new Map<string,ConstructionDefinition>(),names=new Set<string>();
    for(const d of definitions){
      if(index.byId.has(d.id)||pending.has(d.id))throw new Error('对象 ID 重复');
      if(!d.name.trim()&&!(d.name===''&&d.preferName&&!d.internal))throw new Error('名称不能为空');
      if(d.name&&(index.names.has(d.name)||names.has(d.name)))throw new Error('对象名称已使用');
      pending.set(d.id,d);
      names.add(d.name);
    }
    if(definitions.some(d=>d.partMode||d.name.includes('.')||d.kind==='tetrahedron'||d.kind==='triangle'||d.kind==='polygon'||d.kind==='pentahedron'))
      checkPartNames(this.records.concat(definitions),this.records);
    if(this.groups.some(group=>pending.has(group.id)))throw new Error('对象 ID 与集合 ID 重复');
    // An existing object cannot acquire a new upstream on append. Cycles
    // can only occur inside the batch. Keep unknown IDs for the graph check.
    new DependencyGraph(definitions.map(d=>({id:d.id,inputs:d.inputs.filter(id=>!index.byId.has(id))})));
    this.registry.validate(definitions,{get:id=>pending.get(id)??index.byId.get(id)});
    checkPlaneLabelRefs(definitions,{get:id=>pending.get(id)??index.byId.get(id)});
    for(const d of definitions)checkRegionRefs(d,{get:id=>pending.get(id)??index.byId.get(id)});
    // Snapshot the original's effective colour once. Later edits, file loads,
    // undo, and the original's visibility must not override the image style.
    let objects:Map<string,ConstructionDefinition>|undefined;
    const added=definitions.map(d=>{
      if(d.tool.package!==basicLibrary.package||d.appearance?.color)return d;
      const sourceId=imageSourceId(d.tool.name,d.inputs);
      if(!sourceId)return d;
      const source=pending.get(sourceId)??index.byId.get(sourceId);
      if(pending.has(sourceId))objects??=new Map([...index.byId,...pending]);
      if(!source)return d;
      const color=source.appearance?.color??inheritedStyleFor(this.styles,source,objects??index.byId)?.color??objectColors[source.kind];
      const image={...d,appearance:{...d.appearance,color}};
      pending.set(image.id,image);
      objects?.set(image.id,image);
      return image;
    });
    const copies=structuredClone(added);
    const next=this.records.concat(copies);
    if(copies.some(d=>d.worksheet))this.worksheetGuard?.(next);
    this.rememberChange();
    this.records=index.records=next;
    for(const d of copies){
      index.byId.set(d.id,d);
      index.names.add(d.name);
    }
    this.revision++;
  }
  load(definitions:readonly ConstructionDefinition[],imports:readonly LibraryImport[],styles:DefaultStyles={},frameId?:string,view?:DrawingView,pageTexts?:readonly PageText[],collections?:readonly ObjectCollection[],objectNotes?:ObjectNotes,canvasWidgets?:readonly CanvasWidget[]){
    if(this.editing)throw new Error('请先结束拖动');
    imports=builtinImports(imports,this.hasInstalledLibrary(basicLibrary));
    const migrated=migrateLineStyles(restorePartNames(builtinDefinitions(definitions)),styles);
    this.validate(migrated.definitions,true);
    const texts=readPageTexts(pageTexts);
    const visible=migrated.definitions.filter(d=>!d.internal);
    const groups=readCollections(collections,visible);
    const notes=readObjectNotes(objectNotes,visible);
    const widgets=readCanvasWidgets(canvasWidgets,visible,groups);
    if(frameId!==undefined&&!definitions.some(d=>!d.internal&&d.id===frameId&&d.kind==='tetrahedron'))throw new Error('四面体标架不存在');
    this.past.push(this.capture());this.future=[];
    this.sheet={view};this.frame=frameId;this.texts=texts;this.groups=groups;this.notes=notes;this.widgets=widgets;this.styles=structuredClone(migrated.styles);this.records=structuredClone(migrated.definitions);this.loaded=structuredClone(imports);this.registry.setImports(this.loaded);this.revision++;
  }
  private gesture?:{tracks:string;key:symbol;revision:number;rangeRedo?:DocumentState[]};
  // Give asynchronous resampling its own revision without an undo step
  // or a break in a slow slider gesture.
  advanceDisplayRevision(){
    this.displayRevisions++;
    if(this.gesture?.revision===this.revision)this.gesture.revision++;
    this.revision++;
  }
  // One undo entry per drag or playback. Any intervening command, including
  // undo/redo, automatically closes the group via the revision check.
  setSliderTick(id:string,tick:number,key:symbol){
    this.setSliderTicks([{id,tick}],key);
  }
  setSliderTicks(updates:readonly {id:string;tick:number}[],key:symbol){
    if(this.transaction)throw new Error('请先结束拖动');
    const ticks=new Map(updates.map(({id,tick})=>[id,tick]));
    if(!ticks.size||ticks.size!==updates.length)throw new Error('请选择不同的滑动条');
    const tracks=JSON.stringify([...ticks.keys()].sort());
    let changed=false;
    const next=this.records.map(d=>{
      if(!ticks.has(d.id))return d;
      const tick=ticks.get(d.id)!;
      ticks.delete(d.id);
      if(d.tool.name!=='Slider'||d.kind!=='scalar'||!Number.isSafeInteger(tick)||tick<0||tick>100000)throw new Error('滑动条位置无效');
      if(updates.length>1&&d.inputs.length)throw new Error('同步播放需要固定范围的滑动条');
      if((d.parameters.tick??0)===tick)return d;
      changed=true;
      return {...d,parameters:{...d.parameters,tick}};
    });
    if(ticks.size)throw new Error('滑动条不存在');
    if(!changed)return;
    if(this.gesture?.tracks===tracks&&this.gesture.key===key&&this.gesture.revision===this.revision){
      this.records=next;
      this.revision++;
    }else this.replace(next);
    this.gesture={tracks,key,revision:this.revision};
  }
  redefine(id: string, definition: ConstructionDefinition,key?:symbol) {
    const index=this.records.findIndex(d=>d.id===id),old=this.records[index];
    if (id !== definition.id || !old) throw new Error('对象不存在');
    // A drag changes only the parameters of an existing object. Its
    // dependencies, kind, order and name have already been checked.
    if(this.transaction&&!old.worksheet&&old.kind!=='list'&&sameSource(old,definition)&&!changedPartIdentity(old,definition)){
      if(JSON.stringify(old.parameters)===JSON.stringify(definition.parameters))return;
      this.registry.validate([definition],{get:input=>this.records.find(d=>d.id===input)});
      const next=this.records.slice();
      next[index]={...old,parameters:structuredClone(definition.parameters)};
      this.records=next;
      this.revision++;
      return;
    }
    this.replace(this.records.map(d => d.id === id ? definition : d),key);
  }
  detachSlot(id:string,slot:number,anchor:ConstructionDefinition){
    if(this.transaction)throw new Error('请先结束拖动');
    const host=this.records.find(d=>d.id===id);
    const parent=this.records.find(d=>d.id===host?.inputs[slot]);
    if(!host||!Number.isInteger(slot)||!parent||parent.internal||!anchor.internal||
      (!host.parameters.inputMembers?.[slot]&&parent.kind!==anchor.kind)||!this.registry.resolve(anchor.tool))
      throw new Error('无法冻结此输入');
    const members=host.parameters.inputMembers?.map((key,i)=>i===slot?null:key);
    const replacement={...host,inputs:host.inputs.map((key,i)=>i===slot?anchor.id:key),
      parameters:members?{...host.parameters,inputMembers:members.some(Boolean)?members:undefined}:host.parameters};
    // An indexed projection with a private frozen parent no longer belongs
    // to the visible source, even though its evaluation tool is unchanged.
    const frozen=partKey(host)?{...replacement,partMode:'copy' as const}:replacement;
    this.replace(this.records.flatMap(d=>d===host?[anchor,frozen]:[d]));
  }
  detach(id:string,independent:ConstructionDefinition){
    if(this.transaction)throw new Error('请先结束拖动');
    const source=this.records.find(d=>d.id===id);
    if(!source?.inputs.length||independent.id!==id||independent.kind!==source.kind||independent.inputs.length)
      throw new Error('无法解除此对象的依赖');
    if(!this.registry.resolve(independent.tool))throw new Error('请先导入独立对象所需的工具库');
    let appearance=source.appearance;
    const role=compositeRole(source);
    const owner=role&&this.records.find(d=>d.id===source.inputs[0]);
    if(role&&owner){
      const inherited=partStyleFor(undefined,owner,role);
      appearance={...inherited,...Object.fromEntries(Object.entries(appearance??{}).filter(([,v])=>v!==undefined))};
      if(owner.appearance?.visible===false)appearance={...appearance,visible:false};
    }
    if(source.kind==='plane'&&!source.appearance?.planeRegion)
      appearance={...appearance,planeRegion:role==='faces'&&source.tool.name!=='PentahedronFace'?'patch':'full'};
    this.redefine(id,{...source,appearance,tool:independent.tool,inputs:[],parameters:independent.parameters});
  }
  rename(id: string, name: string, conflict:'reject'|'release'='reject') {
    this.replace(renamedDefinitions(this.records,new Map([[id,name]]),this.frameId,conflict));
  }
  begin() { if (this.transaction) throw new Error('当前有未完成的操作, 请先结束上一步'); this.transaction = this.capture(); }
  end(cancel = false) {
    const previous = this.transaction;
    this.transaction = null;
    if (!previous || previous.records === this.records&&previous.imports===this.loaded&&previous.frameId===this.frame&&previous.styles===this.styles&&previous.pageTexts===this.texts&&previous.collections===this.groups&&previous.objectNotes===this.notes&&previous.canvasWidgets===this.widgets) return;
    if (cancel) { this.restore(previous); this.revision++; }
    else { this.past.push(previous); this.future = []; }
  }
  private travel(from:DocumentState[],to:DocumentState[]){
    if(this.transaction)throw new Error('请先结束拖动');
    const target=from.at(-1);
    if(!target)return;
    this.worksheetGuard?.(target.records);
    from.pop();
    to.push(this.capture());
    this.restore(target);
    this.revision++;
  }
  undo(){this.travel(this.past,this.future);}
  redo(){this.travel(this.future,this.past);}
}

/** Input quantization is explicit and never used as a geometric predicate. */
export function dragCoordinate(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) > 1e8) throw new Error('拖动超出当前输入范围');
  return value.toFixed(6);
}
export function freePointMove(definition: ConstructionDefinition, position: readonly number[], mode: DragMode, result?:ConstructionResult): ConstructionDefinition {
  if(definition.worksheet)throw new Error('请在工作表中修改投射点');
  // Keep the untouched axes exact, including a complex-scaled real point.
  if(definition.tool.name==='HomogeneousPoint'&&!definition.inputs.length&&!definition.parameters.expressions&&
    result?.status==='valid'&&result.display&&result.value.affinePosition){
    const [x,y,z]=result.value.affinePosition;
    const scalars=mode==='horizontal'?[dragCoordinate(position[0]),dragCoordinate(position[1]),z,'1']:[x,y,dragCoordinate(position[2]),'1'];
    return {...definition,parameters:{scalars}};
  }
  const coordinates = definition.parameters.coordinates;
  if (definition.inputs.length || definition.tool.name !== 'Point' || !coordinates || coordinates[3] !== '1') throw new Error('只能拖动自由实点');
  const next = [...coordinates] as [string, string, string, string];
  if (mode === 'horizontal') { next[0] = dragCoordinate(position[0]); next[1] = dragCoordinate(position[1]); }
  else next[2] = dragCoordinate(position[2]);
  return { ...definition, parameters: { ...definition.parameters, coordinates: next } };
}

// Mouse picks on a twisted cubic store the compact projective pair [s:t].
// A slider, a formula or a complex parameter must never become a drag handle.
export function movableAttachment(d:ConstructionDefinition,parent?:ConstructionResult){
  if(d.tool.package!=='projective3d.basic'||d.inputs.length!==1||d.parameters.expressions||
    !d.parameters.scalars?.every(t=>/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:\/\d+)?$/.test(t)))return false;
  if(d.tool.name==='CubicPoint'||d.tool.name==='CubicPointPair')return parent?.status==='valid'&&!!parent.cubicDisplay;
  return /^PointOn(Curve|Surface|Sphere|SphereChart|Circle|Quadric)$/.test(d.tool.name);
}

function rootMarker(n?:number){
  return n!==undefined&&Number.isSafeInteger(n)&&n>1?{multiplicity:n}:{};
}

// Resolve visibility after assembling cached batches. A base and its carrier
// can live in different batches, and an explicit full plane must remain visible.
function visibleParts(snapshot:DisplaySnapshot,defs:readonly ConstructionDefinition[],byId:ReadonlyMap<string,ConstructionDefinition>,results:ReadonlyMap<string,ConstructionResult>):DisplaySnapshot{
  if(!defs.some(d=>d.tool.name==='CompletePentahedron'||d.tool.name==='TetrahedronFace'))return snapshot;
  const visible=new Set([...snapshot.points,...snapshot.faces,...snapshot.maps??[]].map(p=>p.id));
  const omit=new Set<string>();
  let topology:ReturnType<typeof sharedTopology>|undefined;
  // Legacy files can carry two complete independent sets of styled edges.
  // Keep both surfaces for those files, including their separate pick masks.
  const edgeCounts=new Map<string,number>();
  for(const d of defs){
    if(d.kind!=='segment'||d.partMode==='copy'||!partKey(d))continue;
    edgeCounts.set(d.inputs[0],(edgeCounts.get(d.inputs[0])??0)+1);
  }
  for(const f of snapshot.faces){
    if(f.region!=='patch'||!f.ownerId)continue;
    const owner=byId.get(f.ownerId),d=byId.get(f.id);
    if(owner?.kind!=='tetrahedron'||!d||d.partMode==='copy')continue;
    const key=partKey(d);
    if(!key)continue;
    topology??=sharedTopology(defs);
    for(const type of ['triangle','polygon']){
      const base=topology.part(owner,key+'.'+type);
      if(!base||!visible.has(base.id))continue;
      if(edgeCounts.get(owner.id)===6&&edgeCounts.get(base.id)===3)continue;
      omit.add(f.id);
    }
  }
  // Free points may already be exact section vertices. Only the evaluated
  // incidence certificate can identify them when their recipes lack an edge.
  for(const p of snapshot.points){
    const d=byId.get(p.id);
    if(d?.tool.name!=='PentahedronVertex'||d.partMode==='copy')continue;
    const parent=byId.get(d.inputs[0]),r=results.get(d.inputs[0]);
    if(!parent||r?.status!=='valid')continue;
    const slot=r.value.pentahedron?.sourceIndices?.indexOf(d.parameters.indices![0])??-1;
    if(slot>=0&&visible.has(parent.inputs[slot]))omit.add(p.id);
  }
  // A selected bounded cell replaces just its own triangles on the carrier.
  // Use the exact vertex identities, never the projected triangle coordinates.
  const cells=new Map<string,(readonly number[])[]>();
  for(const map of snapshot.maps??[]){
    const d=byId.get(map.id);
    if(d?.tool.name!=='PentahedronRegion')continue;
    const r=results.get(map.id);
    const ring=r?.status==='valid'&&r.value.faceRing;
    if(!ring)continue;
    const key=d.inputs[0]+'.f'+d.parameters.scalars?.[0];
    cells.set(key,[...cells.get(key)??[],ring]);
  }
  if(cells.size)snapshot={...snapshot,maps:snapshot.maps?.flatMap(map=>{
    const d=byId.get(map.id);
    if(d?.tool.name!=='PentahedronFace'||d.partMode==='copy')return [map];
    const selected=cells.get(d.inputs[0]+'.'+partKey(d));
    const r=results.get(d.inputs[0]);
    if(!selected||r?.status!=='valid')return [map];
    const patches=r.value.pentahedron?.patches[d.parameters.indices![0]];
    if(!patches||patches.length*3!==map.indices.length)return [map];
    const indices=Array.from(map.indices).filter((_,i)=>!selected.some(ring=>patches[Math.floor(i/3)].every(k=>ring.includes(k))));
    return indices.length?[{...map,indices}]:[];
  })};
  return omit.size?{...snapshot,points:snapshot.points.filter(p=>!omit.has(p.id)),faces:snapshot.faces.filter(f=>!omit.has(f.id)),
    labels:snapshot.labels?.filter(l=>!omit.has(l.id))}:snapshot;
}

export function displaySnapshot(revision: number, definitions: readonly ConstructionDefinition[], results: ReadonlyMap<string, ConstructionResult>, defaults:DefaultStyles={},frameId?:string,familySamples?:FamilySamples): DisplaySnapshot {
  const byId=new Map(definitions.map(d=>[d.id,d]));
  return visibleParts(displayBatch(revision,definitions,results,defaults,byId,frameCenter(results,frameId),doubleSixInks(definitions,results),familySamples),definitions,byId,results);
}

// One cache per session. The output arrays are new for each revision, but
// immutable geometry (including clipped meshes) can be shared between them.
// A verified local range edit invalidates its batch and its intersections.
// Other changes outside parameters, including inherited styles, reset batches.
export function snapshotBuilder(){
  type Batch=ReturnType<typeof displayBatch>;
  type Defs=readonly ConstructionDefinition[];
  type Results=ReadonlyMap<string,ConstructionResult>;
  let previous:{inks:Map<string,string>;center?:DisplayVector3;defs:Defs;results:Results;defaults:DefaultStyles;batches:Batch[];byId:Map<string,ConstructionDefinition>}|undefined;
  return (revision:number,defs:Defs,results:Results,defaults:DefaultStyles,frameId?:string,rangeOnly=false):DisplaySnapshot=>{
    const center=frameCenter(results,frameId);
    const last=previous;
    const reuse=last&&String(center)===String(last.center)&&defaults===last.defaults&&defs.length===last.defs.length&&
      (rangeOnly||defs.every((d,i)=>d===last.defs[i]||sameSource(d,last.defs[i])&&
        (d.kind!=='plane'||d.appearance?.localRange===last.defs[i].appearance?.localRange&&
          d.appearance?.bounds===last.defs[i].appearance?.bounds&&d.appearance?.planeRegion===last.defs[i].appearance?.planeRegion)));
    const byId=reuse?last.byId:new Map(defs.map(d=>[d.id,d]));
    const changedRanges=reuse&&rangeOnly?new Set<string>():undefined;
    if(reuse)for(let i=0;i<defs.length;i++)if(defs[i]!==last.defs[i]){
      byId.set(defs[i].id,defs[i]);
      changedRanges?.add(defs[i].id);
    }
    const inks=doubleSixInks(defs,results);
    const batches:Batch[]=[];
    const moved=(source?:ConstructionDefinition)=>{
      const id=rangePoint(source);
      return id&&results.get(id)!==last?.results.get(id);
    };
    for(let i=0;i<defs.length;){
      // Isolate potentially large sampled meshes from simple point edits.
      const simple=(d:ConstructionDefinition)=>d.kind!=='surface'&&d.kind!=='curve'&&d.kind!=='pointSet'&&d.kind!=='sphereFamily';
      let end=i+1;
      if(simple(defs[i]))while(end<defs.length&&end-i<32&&simple(defs[end]))end++;
      let batch=reuse?last.batches[batches.length]:undefined;
      if(batch&&last)for(let j=i;j<end;j++){
        const d=defs[j],parent=d.kind==='point'&&d.inputs[0];
        if(d!==last.defs[j]||results.get(d.id)!==last.results.get(d.id)||inks.get(d.id)!==last.inks.get(d.id)||
          parent&&results.get(parent)!==last.results.get(parent)||
          (d.tool.name==='PolygonPoint'||d.tool.name==='EdgePoint')&&d.inputs.some(id=>results.get(id)!==last.results.get(id))||
          moved(d)||d.tool.name.startsWith('Intersect')&&d.inputs.some(id=>changedRanges?.has(id)||moved(byId.get(id)))||
          d.appearance?.regionClips?.some(r=>results.get(r.id)!==last.results.get(r.id))){
          batch=undefined;break;
        }
      }
      batches.push(batch??displayBatch(revision,defs.slice(i,end),results,defaults,byId,center,inks));
      i=end;
    }
    previous={defs,results,defaults,byId,batches,center,inks};
    if(batches.length===1)return visibleParts({...batches[0],revision},defs,byId,results);
    return visibleParts({revision,...center&&{frameCenter:center},...batches.some(s=>s.complexGuides)&&{complexGuides:batches.flatMap(s=>s.complexGuides??[])},points:batches.flatMap(s=>s.points),segments:batches.flatMap(s=>s.segments),
      faces:batches.flatMap(s=>s.faces),spheres:batches.flatMap(s=>s.spheres),surfaces:batches.flatMap(s=>s.surfaces),
      ...batches.some(s=>s.samplerHints)&&{samplerHints:batches.flatMap(s=>s.samplerHints??[])},
      circles:batches.flatMap(s=>s.circles),labels:batches.flatMap(s=>s.labels),maps:batches.flatMap(s=>s.maps)},defs,byId,results);
  };
}

// The affine radical is an entire line or plane. Intersect its basis with
// the cut plane and orient the last vector into the retained half-space.
function cutSupport(points:readonly DisplayVector3[],{axis,side,offset}:CutPlane){
  const [a,...rest]=points;
  const b=rest.reduce((p,q)=>Math.abs(p[axis]-a[axis])>Math.abs(q[axis]-a[axis])?p:q);
  const delta=b[axis]-a[axis];
  if(!delta)return side*(a[axis]-offset)>=0?points:undefined;
  const project=(p:DisplayVector3):DisplayVector3=>p.map((x,i)=>i===axis?offset:
    x+(offset-p[axis])*(b[i]-a[i])/delta) as [number,number,number];
  const origin=project(a),direction=side*Math.sign(delta);
  const inward=origin.map((x,i)=>x+direction*(b[i]-a[i])) as [number,number,number];
  const basis=[origin,...rest.filter(p=>p!==b).map(project),inward];
  return basis.every(p=>p.every(Number.isFinite))?basis:undefined;
}

function pointConstraint(d:ConstructionDefinition,results:ReadonlyMap<string,ConstructionResult>):
  DisplaySnapshot['points'][number]['constraint']{
  if(d.parameters.expressions)return;
  const tool=d.tool.name;
  if(tool==='PolygonPoint'||tool==='EdgePoint'){
    if(d.parameters.inputMembers||d.inputs.length!==(tool==='EdgePoint'?2:3))return;
    const basis:DisplayVector3[]=[];
    for(const id of d.inputs){
      const point=results.get(id);
      if(point?.status!=='valid'||point.value.kind!=='point'||!point.display?.[0])return;
      basis.push(point.display[0]);
    }
    return tool==='EdgePoint'?{kind:'line',extent:'segment',basis}:{kind:'plane',basis};
  }
  const parent=results.get(d.inputs[0]);
  if(parent?.status!=='valid'||!parent.display||parent.value.realPatch&&!d.parameters.realChart)return;
  if((tool==='PointOnPolygon'||tool==='PointInPolygon')&&parent.display.length>=3)return {kind:'plane',basis:parent.display.slice(0,3)};
  if(tool==='PointOnLine'||tool==='PointOnPlane')
    return {kind:tool==='PointOnLine'?'line':'plane',basis:parent.display,extent:parent.value.extent};
}

function triangleSupport(d:ConstructionDefinition,byId:ReadonlyMap<string,ConstructionDefinition>){
  if(d.tool.package!=='projective3d.basic'||d.tool.name!=='Triangle'||d.inputs.length!==3||d.parameters.inputMembers)return;
  let support:string|undefined;
  for(const id of d.inputs){
    const p=byId.get(id);
    if(p?.tool.package!=='projective3d.basic'||p.parameters.inputMembers)return;
    const plane=p.tool.name==='PointOnPlane'?p.inputs[0]:p.tool.name==='IntersectLinePlane'?p.inputs[1]:undefined;
    if(!plane||byId.get(plane)?.kind!=='plane'||support&&plane!==support)return;
    support=plane;
  }
  return support;
}

function displayBatch(revision:number,definitions:readonly ConstructionDefinition[],results:ReadonlyMap<string,ConstructionResult>,
  defaults:DefaultStyles,byId:ReadonlyMap<string,ConstructionDefinition>,center:DisplayVector3|undefined,inks:ReadonlyMap<string,string>,
  familySamples?:FamilySamples){
  const points: DisplaySnapshot['points'][number][] = [];
  const complexGuides:NonNullable<DisplaySnapshot['complexGuides']>[number][]=[];
  const labels: NonNullable<DisplaySnapshot['labels']>[number][]=[];
  const segments: DisplaySnapshot['segments'][number][] = [];
  const faces: DisplaySnapshot['faces'][number][] = [];
  const spheres:NonNullable<DisplaySnapshot['spheres']>[number][]=[],surfaces:NonNullable<DisplaySnapshot['surfaces']>[number][]=[];
  const circles:NonNullable<DisplaySnapshot['circles']>[number][]=[];
  const maps:NonNullable<DisplaySnapshot['maps']>[number][]=[];
  const samplerHints:DisplayMap[]=[];
  for (const source of definitions) {
    if(source.internal)continue;
    const raw = results.get(source.id);
    // A specialized pencil may collapse its polar surface to a plane or line.
    // Preserve the definition and render the actual certified carrier.
    const definition=raw?.status==='valid'&&raw.value.reducedQuarticLocus?{...source,kind:raw.value.kind}:source;
    // A curve with only isolated real fibers has no ordinary stroke.
    // Keep its points in the same clipping, selection and label path.
    const result=raw?.status==='valid'&&!raw.display&&raw.sampledMap?.isolated?.length?{...raw,display:[]}:raw;
    const ownerId=compositeRole(definition)?definition.inputs[0]:undefined;
    if(definition.appearance?.visible===false||ownerId&&byId.get(ownerId)?.appearance?.visible===false)continue;
    if (result?.status !== 'valid') continue;
    const appearance={...inheritedStyleFor(defaults,definition,byId),
      ...Object.fromEntries(Object.entries(definition.appearance??{}).filter(([,v])=>v!==undefined))};
    const color=inks.get(definition.id)??appearance.color??objectColors[definition.kind],size=appearance.size??defaultSizeFor(definition.kind);
    const pointStyle=appearance.pointShape?{pointShape:appearance.pointShape}:undefined;
    const guide=complexGuide(definition.id,definition.name,color,result);
    if(guide)complexGuides.push(guide);
    if(!result.display)continue;
    const ranges=displayClips(definition,byId,defaults,results,center),bounds=envelope(ranges);
    if(ranges===null)continue;
    const rules=definition.appearance?.regionClips;
    const resolved=rules&&resolveRegionClips(rules,results);
    if(rules&&!resolved)continue;
    const mathRegions=result.value.regionDomain?.flatMap(region=>region.preview);
    if(result.value.regionDomain?.some(r=>!r.preview.length))continue;
    const clip=resolved||mathRegions?[...ranges??[],...resolved??[],...mathRegions??[]]:ranges;
    if(mathRegions&&clip&&(clip.filter(r=>r.shape==='plane').length>8||clip.filter(r=>r.shape!=='plane').length>3))continue;
    const region=clip?{bounds,clip}:{bounds};
    const stroke=appearance.lineStyle?{lineStyle:appearance.lineStyle}:{};
    const wire={wireframe:appearance.wireframe,...appearance.material&&{material:appearance.material},...appearance.wireStyle&&{wireStyle:appearance.wireStyle},
      ...appearance.wireDensity!==undefined&&{wireDensity:appearance.wireDensity}};
    const style={...region,opacity:appearance.opacity,shading:appearance.shading,...wire,
      ...appearance.occlude!==undefined&&{occlude:appearance.occlude}};
    if(definition.kind==='lieSphere'||definition.kind==='sphereFamily'){
      appendLie({points,labels,faces,spheres,circles,segments,maps},definition,result,appearance,color,size,style,familySamples);
      continue;
    }
    if(result.quadricSupport==='point'){
      const position=result.display[0];
      const cut=appearance.cut;
      if(cut&&cut.side*(position[cut.axis]-cut.offset)<0)continue;
      if(insideClips(position,clip))points.push({id:definition.id+'#isolated',ownerId:definition.id,
        label:definition.name,labelVisible:appearance.labelVisible??false,labelFontSize:appearance.labelFontSize,labelOffset:appearance.labelOffset,position,color,size});
      continue;
    }
    if(!result.quadricSupport&&(result.value.surfaceSection?.isolated||(definition.kind==='surface'||definition.kind==='curve')&&result.value.equations&&!result.value.inversionCarrier)&&result.display.length){
      if(!insideClips(result.display[0],clip))continue;
      const cut=appearance.cut;
      if(cut&&cut.side*(result.display[0][cut.axis]-cut.offset)<0)continue;
      points.push({id:definition.id+'#isolated',ownerId:definition.id,label:definition.name,labelVisible:appearance.labelVisible??false,labelFontSize:appearance.labelFontSize,labelOffset:appearance.labelOffset,position:result.display[0],color,size});
      continue;
    }
    const locus=result.value.cutLocus??result.value.conjugateLocus;
    if(locus){
      const {carrierId}=locus;
      if(result.value.cutLocus?.line){
        segments.push({id:definition.id,endpoints:[result.display[0],result.display[1]],extent:'line',color,size,...stroke,...region,
          overlay:true,carriers:carrierId?[carrierId]:undefined});
        continue;
      }
      result.display.forEach((position,i)=>{
        if(insideClips(position,clip))points.push({id:definition.id+'#'+i,ownerId:definition.id,label:definition.name,
          labelVisible:appearance.labelVisible??false,position,color,size});
      });
      const map=result.sampledMap;
      if(map){
        const indices:number[]=[];
        for(const {start,count} of map.parts??[])for(let i=start+1;i<start+count;i++)indices.push(i-1,i);
        if(indices.length)maps.push({id:definition.id,kind:'curve',vertices:map.vertices,indices,normals:[],color,size,
          ...stroke,...region,overlay:!!carrierId,carriers:carrierId?[carrierId]:undefined});
      }
      continue;
    }
    if(definition.kind==='pointSet'){
      const system=result.value.system;
      const showCommon=!system?.points.length||appearance.intersectionView!=='residual';
      if(system?.commonCurve&&result.sampledMap&&showCommon)
        maps.push({id:definition.id+'#curve',ownerId:definition.id,kind:'curve',...stroke,...result.sampledMap,color,
          ...region,size,overlay:true,carriers:definition.inputs});
      if(result.commonMap&&showCommon)
        maps.push({id:definition.id+'#common',ownerId:definition.id,kind:'surface',...result.commonMap,color,
          ...region,opacity:appearance.opacity??.28,shading:appearance.shading,...wire});
      if((system?.common||system?.commonCurve)&&appearance.intersectionView==='common')continue;
      const branch=(i:number)=>result.tracking?.labels[i]??i+1;
      if(result.value.approximate)result.display.forEach((position,i)=>points.push({id:definition.id+'#'+(branch(i)-1),ownerId:definition.id,
        label:definition.name+'_'+branch(i),labelVisible:appearance.labelVisible??false,position,color,size,...pointStyle}));
      for(const [i,root] of (result.value.section?.roots??result.value.system?.points??[]).entries()){
        const position=result.sectionDisplay?.[i];
        if(('admissible' in root&&!root.admissible)||!position)continue;
        points.push({...pointStyle,...rootMarker(root.multiplicity),id:definition.id+'#'+(branch(i)-1),ownerId:definition.id,label:definition.name+'_'+branch(i),labelVisible:appearance.labelVisible??false,labelFontSize:appearance.labelFontSize,labelOffset:appearance.labelOffset,position,color,size});
      }
      continue;
    }
    if (definition.kind === 'point') {
      const parent=results.get(definition.inputs[0]);
      const specialApex=definition.tool.name==='SpecialApex'&&definition.tool.package==='projective3d.basic';
      const attached=specialApex||movableAttachment(definition,parent);
      const constraint=pointConstraint(definition,results);
      points.push({ id: definition.id,...pointStyle,...!result.value.approximate&&rootMarker(result.value.multiplicity),...ownerId&&{compositeId:ownerId}, label: definition.name,labelVisible:appearance.labelVisible,labelFontSize:appearance.labelFontSize,labelOffset:appearance.labelOffset, position: result.display[0], color,size,attached,...(specialApex&&{specialApex}),
        ...(attached&&parent?.status==='valid'&&['circle','curve'].includes(parent.value.kind)?{curveId:definition.inputs[0]}:{}),
        ...(attached&&parent?.status==='valid'&&['sphere','quadric','surface'].includes(parent.value.kind)?{surfaceId:definition.inputs[0]}:{}),
        draggable:!definition.worksheet&&(attached||!!constraint||!definition.parameters.expressions&&!definition.inputs.length&&(definition.tool.name==='Point'&&definition.parameters.coordinates?.[3]==='1'||definition.tool.name==='HomogeneousPoint'&&!!result.value.affinePosition)),constraint });
    }
    if(definition.kind==='movingFrame'&&result.value.vectorField){
      const {origins,vectors}=result.value.vectorField;
      for(const [i,origin] of origins.entries()){
        const v=vectors[i];
        const tip:DisplayVector3=[origin[0]+v[0],origin[1]+v[1],origin[2]+v[2]];
        if(tip.every(Number.isFinite)&&tip.some((x,k)=>x!==origin[k]))
          segments.push({...stroke,id:definition.id,endpoints:[origin,tip],extent:'segment',arrow:true,color,size,...region});
      }
    }else if(definition.kind==='movingFrame'&&result.value.localFrame){
      const [origin,...tips]=result.display;
      // All axes belong to the same object. Preserve axis order under
      // selection and publication, with a single style override for the triad.
      const accents=['#d45b4b','#279470','#467ed1'];
      for(const [i,tip] of tips.entries()){
        const normalLast=result.value.localFrame.type==='surface'&&tips.length===1;
        const ink=appearance.color??accents[normalLast?2:i]??color;
        segments.push({...stroke,id:definition.id,endpoints:[origin,tip],extent:'segment',arrow:true,color:ink,size,...region});
        if(result.value.localFrame.type==='curve'){
          const direction=(['T','N','B'] as const)[i],tag=appearance.frameLabels?.[direction];
          if(tag?.visible)labels.push({id:definition.id,labelFontSize:appearance.labelFontSize,direction,text:direction,color:ink,position:tip,offset:tag.offset});
        }
      }
    }
    if(definition.kind==='vector'&&result.display.length===2){
      const [a,b]=result.display;
      if(a.some((x,i)=>x!==b[i]))segments.push({...stroke,id:definition.id,endpoints:[a,b],extent:'segment',arrow:true,color,size});
    }
    const basic=definition.tool.package==='projective3d.basic';
    let sphere=basic&&['GreatCircle','SphereCircle'].includes(definition.tool.name)?definition.inputs[0]:undefined;
    if(basic&&definition.tool.name==='CircleThreePoints'){
      // Three distinct points attached to the same sphere determine its
      // plane section. Do not infer a carrier from mere visual proximity.
      const ids=definition.inputs.map(id=>{
        const d=byId.get(id);
        return d?.tool.package==='projective3d.basic'&&['PointOnSphere','PointOnSphereChart','SpherePoint'].includes(d.tool.name)
          ?d.inputs[0]:undefined;
      });
      if(ids.every(id=>id===ids[0]))sphere=ids[0];
    }
    const carrier=sphere??result.value.metric?.carrierId??result.value.geodesic?.carrierId;
    const overlay=!!carrier||definition.tool.name.startsWith('Intersect');
    const carriers=carrier?[carrier]:overlay?definition.inputs:undefined;
    if (definition.kind === 'segment'||definition.kind==='line') segments.push({...stroke, id: definition.id,ownerId, endpoints: result.display as [typeof result.display[number], typeof result.display[number]],extent:result.value.extent??'segment',color,size,overlay:definition.tool.name==='IntersectPlanes',carriers,...region });
    const split=result.value.split;
    const shared=split?.status==='shared';
    const hasResidual=shared&&split.quotients.every(q=>q.degree>0);
    const view=hasResidual?appearance.intersectionView:undefined;
    const showResidual=view!=='common'&&(!shared||!split.line?.contained||view==='residual');
    const common=view==='residual'?undefined:result.commonMap;
    const line=showResidual?result.residualLine:undefined;
    if(common)maps.push({id:definition.id+'#common',ownerId:definition.id,kind:'surface',...common,color,...region,
      opacity:appearance.opacity??.28,shading:appearance.shading,...wire});
    if(line){
      // A lower-dimensional affine preview is clipped already. Never extend
      // its endpoints past the requested box or the user's cutting plane.
      let [a,b]=line;
      if(!shared&&appearance.cut){
        const {axis,offset,side}=appearance.cut,x=side*(a[axis]-offset),y=side*(b[axis]-offset);
        if(x<0&&y<0)continue;
        if(x<0||y<0){
          const p=a.map((v,i)=>v+(b[i]-v)*x/(x-y)) as [number,number,number];
          if(x<0)a=p;else b=p;
        }
      }
      segments.push({...stroke,id:definition.id,endpoints:[a,b],extent:shared?'line':'segment',color,size,
        overlay:shared,carriers:shared?definition.inputs:undefined,...region});
    }
    const sampled=showResidual?result.sampledMap:undefined;
    const part=sampled?.parts?.[(appearance.previewPart??0)-1];
    if(!part&&sampled?.isolated){
      const cut=appearance.cut;
      for(const [k,position] of sampled.isolated.entries()){
        if(!insideClips(position,clip)||cut&&cut.side*(position[cut.axis]-cut.offset)<0)continue;
        points.push({id:definition.id+'#isolated'+k,ownerId:definition.id,label:definition.name,
          labelVisible:!sampled.indices.length&&k===0&&(appearance.labelVisible??false),
          labelFontSize:appearance.labelFontSize,labelOffset:appearance.labelOffset,position,color,size});
      }
    }
    const indices=part?sampled!.indices.slice(part.start,part.start+part.count):sampled?.indices;
    if(definition.kind!=='point'&&definition.appearance?.labelVisible){
      const positions=result.display;
      let anchor=positions.length?[0,1,2].map(k=>positions.reduce((sum,p)=>sum+p[k],0)/positions.length) as [number,number,number]:undefined;
      if(result.sphere)anchor=[result.sphere.center[0],result.sphere.center[1],result.sphere.center[2]+result.sphere.radius];
      if(line)anchor=[...line[1]];
      const labelMap=sampled??common;
      const labelIndices=indices??common?.indices;
      if(labelMap&&labelIndices&&definition.kind!=='polygon'){
        const {vertices}=labelMap;
        const mid=labelIndices.length?labelIndices[Math.floor(labelIndices.length/2)]:Math.floor(vertices.length/6);
        if(vertices.length)anchor=[vertices[3*mid],vertices[3*mid+1],vertices[3*mid+2]];
      }
      if(result.surface){
        // A label for a quadratic locus is placed at the center of its display box.
        anchor=ranges?[...ranges[0].center]:[0,0,0];
      }
      if(resolved){
        const cut=appearance.cut;
        const retained=(p:DisplayVector3)=>insideClips(p,clip,1e-7)&&(!cut||cut.side*(p[cut.axis]-cut.offset)>=0);
        if(anchor&&!retained(anchor))anchor=undefined;
        if(!anchor&&labelMap&&labelIndices){
          const v=labelMap.vertices;
          for(const i of labelIndices){
            const p:[number,number,number]=[v[3*i],v[3*i+1],v[3*i+2]];
            if(retained(p)){anchor=p;break;}
          }
        }
      }
      if(anchor)labels.push({id:definition.id,labelFontSize:appearance.labelFontSize,text:definition.name,color,position:anchor,offset:appearance.labelOffset,facesOnly:!!common&&!line&&!sampled||['surface','quadric','sphere','plane','triangle','polygon'].includes(definition.kind)});
    }

    if(definition.kind==='triangle'){
      const vertices=result.display as [typeof result.display[number],typeof result.display[number],typeof result.display[number]];
      const supportPlaneId=triangleSupport(definition,byId);
      faces.push({id:definition.id,vertices,color,...style,opacity:appearance.opacity??.12,region:'patch',
        ...supportPlaneId&&{supportPlaneId}});
    }
    // Only the bounded fill belongs to the polygon. Its edges have their
    // own stable IDs and styles, and triangulation diagonals are never edges.
    if(definition.kind==='polygon'&&sampled?.indices.length)
      maps.push({id:definition.id,compositeId:ownerId,kind:'surface',plane:true,patch:true,...sampled,color,...style,opacity:style.opacity??.12});
    if(definition.kind==='plane'&&sampled&&definition.tool.name==='PentahedronFace'&&appearance.planeRegion!=='full')
      maps.push({id:definition.id,compositeId:ownerId,kind:'surface',plane:true,patch:true,...sampled,color,...style,opacity:style.opacity??.28});
    else if (definition.kind === 'plane') faces.push({ id: definition.id,ownerId,
      planeFade:appearance.planeFade,planeGrid:appearance.planeGrid,planeBorder:appearance.planeBorder, vertices: result.display as [typeof result.display[number], typeof result.display[number], typeof result.display[number]],color,...style,region:result.fullPlaneOnly?'full':definition.appearance?.planeRegion??(ownerId?'patch':'full') });
    if(result.quadricSupport){
      const basis=appearance.cut?cutSupport(result.display,appearance.cut):result.display;
      if(!basis)continue;
      const half=basis!==result.display;
      if(result.quadricSupport==='plane')faces.push({id:definition.id,vertices:[basis[0],basis[1],basis[2]],color,...style,region:half?'half':'full'});
      else segments.push({...stroke,id:definition.id,endpoints:[basis[0],basis[1]],extent:half?'ray':'line',color,size,...region});
    }
    if(result.sphere)spheres.push({id:definition.id,...result.sphere,color,...style});
    if(result.surface)surfaces.push({id:definition.id,...result.surface,color,...style,bounds:bounds??Infinity,
      ...appearance.cut&&{cut:appearance.cut}});
    if(sampled&&indices&&(definition.kind==='curve'||definition.kind==='surface'||definition.kind==='metric'||definition.kind==='movingFrame')){
      const trace=definition.kind==='surface'&&!!sampled.parts;
      const surface=definition.kind==='surface'&&!trace,cut=surface?appearance.cut:undefined;
      const clipped=cut&&clipSurface(sampled,cut);
      const map=trace&&appearance.cut?clipTrace(sampled,indices,appearance.cut):clipped?.mesh??{...sampled,indices};
      const fields=map.indices.length&&definition.kind==='curve'&&!result.value.parameterMap&&!result.conicLines?
        strokeFields(shared?split.quotients:result.value.equations,result.value.planeSection,map):undefined;
      if(map.indices.length)maps.push({id:definition.id,...fields,kind:surface?'surface':'curve',...map,...stroke,...result.value.jacobi&&{lineStyle:'dashed'},color,size,overlay,carriers,...style,cut,
        occlude:appearance.occlude,...surface&&sampled.rayLayers&&{rayLayers:sampled.rayLayers},
        polynomial:surface?rayTerms(result.value.equations?.[0]):undefined,...(shared?{opacity:1}:{})});
      else if(surface&&!cut&&!sampled.isolated?.length&&!sampled.indices.length&&sampled.samplingRadius&&
        result.value.equations?.length===1&&result.value.equations[0].degree>2&&!result.value.system&&!result.value.parameterMap){
        // An empty preview alone cannot establish an empty real locus.
        // Keep only a ray query, outside the rendered map list. A new
        // worker sample with actual facets must precede any selection.
        const polynomial=rayTerms(result.value.equations[0]);
        if(polynomial?.length)samplerHints.push({id:definition.id,kind:'surface',color,...style,occlude:appearance.occlude,
          vertices:[],indices:[],normals:[],polynomial,samplingRadius:sampled.samplingRadius,rayLayers:sampled.rayLayers});
      }
      if(clipped?.outline.length)maps.push({id:definition.id+'#cut',ownerId:definition.id,kind:'curve',...stroke,vertices:map.vertices,
        normals:[],indices:clipped.outline,color:'#393554',size:1,overlay:true,...region});
    }
    if(result.circle)circles.push({...stroke,id:definition.id,...result.circle,color,size,overlay,carriers,...region});
  }
  return { revision, labels,points, segments, faces,spheres,surfaces,circles,maps,...samplerHints.length&&{samplerHints},...center&&{frameCenter:center},...complexGuides.length&&{complexGuides} };
}
