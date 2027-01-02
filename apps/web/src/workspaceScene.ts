import {PlaneMotion} from './planeMotion.ts';
import type {ViewDetail} from './viewDetail.ts';
import {DrawingTraces} from './drawingTraces.ts';
import type {ConstructionDefinition,DisplayPoint,DisplaySnapshot,DisplayVector3,DragMode,SampledMap,SurfaceFocus} from '@projective3d/contracts';
import {inspectSnapshot} from './studyGeometry.ts';
import {SnapIndex} from './snapIndex.ts';
import type {SnapReply} from './snapEvaluation.ts';
import type {ConstructionGuide,Viewport,WorkPlane} from '@projective3d/render';
import {localMarkers,localSnapshot,type HiddenViews} from './workspaceVisibility.ts';

type Markers=Parameters<Viewport['setIdealMarkers']>;
type Generators=Parameters<Viewport['setGenerators']>;
const noMarkers:Markers=[[],()=>{}];
export type ShapeGuideTask={shapeGuide:string;revision:number;definitions:ConstructionDefinition[]};
export type ShapeGuideReply={shapeGuide:string;revision:number;sphere?:ConstructionGuide['sphere'];conic?:SampledMap};

// Keep the existing full-stop extent and magnification thresholds. For
// implicit surfaces, half stops and 64 CSS pixel steps also capture pans.
function cameraFocus(center:DisplayVector3|undefined,pixelsPerUnit:number):SurfaceFocus|undefined{
  if(!center?.every(Number.isFinite)||!(pixelsPerUnit>0&&Number.isFinite(pixelsPerUnit)))return;
  const unitsPerPixel=2**(-Math.round(2*Math.log2(pixelsPerUnit))/2);
  const step=64*unitsPerPixel;
  if(!Number.isFinite(step)||!step)return;
  const snap=(x:number)=>Math.round(x/step)*step||0;
  return {center:[snap(center[0]),snap(center[1]),snap(center[2])],unitsPerPixel};
}

function sameProjection(a?:SurfaceFocus,b?:SurfaceFocus){
  return a?.viewport?.[0]===b?.viewport?.[0]&&a?.viewport?.[1]===b?.viewport?.[1]&&
    (a?.clip===b?.clip||!!a?.clip&&!!b?.clip&&a.clip.every((x,i)=>x===b.clip![i]));
}

function sameList<T>(a:readonly T[]|undefined,b:readonly T[]|undefined,equal:(x:T,y:T)=>boolean=Object.is){
  if(a===b)return true;
  if(!a||!b||a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(!equal(a[i],b[i]))return false;
  return true;
}

// Pending worker requests can reapply labels, locks and barycentric controls
// to the same immutable snapshot. Compare just those decorations by value.
// Every other field, including all mesh and guide arrays, must retain identity.
function sameFields<T extends object>(a:T,b:T,...decorations:(keyof T)[]){
  if(a===b)return true;
  const keys=Object.keys(a) as (keyof T)[];
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&
    (Object.is(a[k],b[k])||decorations.includes(k)));
}

function samePoint(a:DisplayPoint,b:DisplayPoint){
  if(a===b)return true;
  const x=a.bary,y=b.bary;
  return sameFields(a,b,'bary')&&(x===y||!!x&&!!y&&sameFields(x,y,'weights','labels','vertices')&&
    sameList(x.weights,y.weights)&&sameList(x.labels,y.labels)&&sameList(x.vertices,y.vertices));
}

function sameDrawing(a:DisplaySnapshot,b:DisplaySnapshot){
  return a===b||a.revision===b.revision&&sameFields(a,b,'points','labels')&&
    sameList(a.points,b.points,samePoint)&&sameList(a.labels,b.labels,sameFields);
}

// A view is constructed with the current snapshot. Keep only the latest
// immutable drawing and transient interactions, never a camera or GPU cache.
export class WorkspaceScene{
  readonly traces=new DrawingTraces(()=>{
    for(const [key,view] of this.views)this.syncTraces(key,view);
  },p=>this.traceProjection('view')?.(p));
  traceProjection(key:string){
    const focus=this.projection(key);
    if(!focus?.clip||!focus.viewport)return;
    const {clip:m,viewport:[width,height]}=focus;
    return ([x,y,z]:DisplayVector3):[number,number]|undefined=>{
      const w=m[3]*x+m[7]*y+m[11]*z+m[15];
      if(!(w>0))return;
      return [width*(m[0]*x+m[4]*y+m[8]*z+m[12])/(2*w),height*(m[1]*x+m[5]*y+m[9]*z+m[13])/(2*w)];
    };
  }
  private syncTraces(key:string,view:Viewport){
    view.setTraces?.(this.traces.pictures(this.hidden.get(key)));
  }
  readonly snaps=new SnapIndex();
  invalidateSnaps(){
    this.snaps.clear();
    if(this.cursor||this.shapeRequest)this.leavePointer();
  }
  receiveSnaps(reply:SnapReply){
    if(this.snapshot.revision!==reply.revision||!this.snaps.receive(reply))return;
    if(this.cayley.size&&reply.hits.some(h=>h.tool==='CayleyPoint'))this.refreshCayley();
    if(this.cursor&&!this.cursor.alt)this.refreshCursor();
  }
  snapshot:DisplaySnapshot;
  private ranges=new Map<string,{radius:number;scale:number;focus?:SurfaceFocus}>();
  projection(key:string){return this.ranges.get(key)?.focus;}
  private resizeTimer?:ReturnType<typeof setTimeout>;
  detail?:ViewDetail;
  private detailed=new Map<string,DisplaySnapshot>();
  private refining=new Map<string,object>();
  private suspended=false;
  interruptDetail(){
    this.detail?.cancel();this.refining.clear();
  }
  private removeDetail(key:string){
    this.detail?.cancel(key);this.refining.delete(key);
    if(this.detailed.delete(key))this.views.get(key)?.setSnapshot(this.viewSnapshot(key));
  }
  private refreshDetail(){
    const sampler=this.detail;
    if(!sampler||this.suspended)return;
    const active=[...this.ranges].filter(([k,v])=>this.views.has(k)&&v.focus?.viewport);
    if(active.length<2){
      for(const k of [...this.detailed.keys(),...this.refining.keys()])this.removeDetail(k);
      return;
    }
    for(const [key,r] of active){
      if(!r.focus||this.refining.has(key)||this.detailed.has(key))continue;
      const source=this.snapshot,request={};
      this.refining.set(key,request);
      void sampler.refine(key,localSnapshot(source,this.hidden.get(key)),{radius:r.radius,focus:r.focus,scale:1}).then(result=>{
        if(this.refining.get(key)!==request)return;
        this.refining.delete(key);
        if(!result||this.snapshot!==source||this.ranges.get(key)!==r||!this.views.has(key))return;
        this.detailed.set(key,result);
        this.views.get(key)!.setSnapshot(this.viewSnapshot(key));
      });
    }
  }
  // Recheck only one missing sheet in this viewport. Never publish a
  // sampler suggestion as a hit, or replace unrelated resident tiles.
  requestPickDetail(key:string,id:string,center:DisplayVector3,revision:number){
    const range=this.ranges.get(key),view=this.views.get(key),source=this.snapshot;
    if(!this.detail||this.suspended||!range?.focus||!view||this.refining.has(key)||
      revision!==source.revision||!center.every(Number.isFinite))return;
    const base=this.detailed.get(key)??localSnapshot(source,this.hidden.get(key));
    const existing=base.maps?.find(m=>m.id===id);
    const target=existing??base.samplerHints?.find(m=>m.id===id);
    if(!target?.polynomial||target.kind!=='surface'||target.cut||target.ownerId)return;
    const request={},focus={...range.focus,center,unitsPerPixel:range.focus.unitsPerPixel/2};
    this.refining.set(key,request);
    void this.detail.refine(key,{...base,maps:[target]},{radius:range.radius,focus,scale:2,publication:false}).then(result=>{
      if(this.refining.get(key)!==request)return;
      this.refining.delete(key);
      const next=result?.maps?.find(m=>m.id===id);
      if(!next?.indices.length||this.snapshot!==source||this.views.get(key)!==view||this.ranges.get(key)!==range)return;
      const maps=existing?base.maps!.map(m=>m===target?next:m):[...base.maps??[],next];
      this.detailed.set(key,{...base,maps,samplerHints:base.samplerHints?.filter(m=>m.id!==id)});
      view.setSnapshot(this.viewSnapshot(key));
    },()=>{if(this.refining.get(key)===request)this.refining.delete(key);});
  }
  requestRadius?:(radius:number,scale:number,focus?:SurfaceFocus)=>void;
  samplingRange(key:string,radius?:number,pixelsPerUnit=0,center?:DisplayVector3,clip?:readonly number[],viewport?:readonly [number,number]){
    if(!this.requestRadius)return;
    if(radius===undefined){
      if(!this.ranges.delete(key))return;
    }else{
      // Quantise extents, and only resample once navigation has settled.
      const next=2**Math.ceil(Math.log2(Math.min(1e5,Math.max(8,radius))));
      const old=this.ranges.get(key);
      const scale=Number.isFinite(pixelsPerUnit)&&pixelsPerUnit>0?2**Math.floor(Math.log2(pixelsPerUnit)):0;
      const target=cameraFocus(center,pixelsPerUnit);
      const focus=target&&clip?.length===16&&clip.every(Number.isFinite)?{...target,clip,viewport}:target;
      if(!Number.isFinite(next)||old?.radius===next&&old.scale===scale&&
        sameProjection(old.focus,focus)&&
        old.focus?.unitsPerPixel===focus?.unitsPerPixel&&(!focus||focus.center.every((x,i)=>x===old.focus!.center[i])))return;
      this.ranges.set(key,{radius:next,scale,focus});
    }
    this.suspended=true;
    this.removeDetail(key);
    clearTimeout(this.resizeTimer);
    this.resizeTimer=setTimeout(()=>{
      // A distant viewport can require the largest extent while a second
      // one needs finer detail inside that same extent.
      let radius=8,scale=0;
      const views:SurfaceFocus[]=[];
      for(const v of this.ranges.values()){
        radius=Math.max(radius,v.radius);
        scale=Math.max(scale,v.scale);
        const hint=v.focus;
        if(!hint||!hint.viewport&&hint.unitsPerPixel>=1/96&&hint.center.every(x=>Math.abs(x)<=1))continue;
        views.push(hint);
      }
      // Keep distinct focal regions. A shared mesh covers them all,
      // while the sampling budget stays bounded even with many panes.
      views.sort((a,b)=>a.unitsPerPixel-b.unitsPerPixel||a.center[0]-b.center[0]||
        a.center[1]-b.center[1]||a.center[2]-b.center[2]);
      const [primary,...additional]=views.filter((v,i)=>!views.slice(0,i).some(w=>v.center.every((x,j)=>x===w.center[j])&&sameProjection(v,w))).slice(0,8);
      const focus=additional.length?{...primary,additional}:primary;
      const independent=this.detail&&[...this.ranges].filter(([id,r])=>this.views.has(id)&&r.focus?.viewport).length>=2;
      // A common fallback remains available while each camera refines.
      // Panning one pane must not invalidate the other pane's geometry.
      this.requestRadius?.(radius,scale,independent?undefined:focus);
      this.suspended=false;this.refreshDetail();
    },120);
  }
  private planes=new Map<string,WorkPlane>();
  private inspections=new Map<string,string|undefined>();
  reference(key:string){return this.planes.get(key);}
  workPlane(key:string,plane?:WorkPlane){
    if(plane)this.planes.set(key,plane);
    else this.planes.delete(key);
    this.get(key)?.setWorkPlane(plane);
    this.leavePointer();
  }
  inspect(key:string,active:boolean,focus?:string){
    if(active)this.inspections.set(key,focus);
    else if(!this.inspections.delete(key))return;
    this.get(key)?.setSnapshot(this.viewSnapshot(key));
  }
  private views=new Map<string,Viewport>();
  // The sphere chart owns a different snapshot and camera. Expose the
  // viewport for pose capture, outside all physical-scene broadcasts.
  private sphereChart?:Viewport;
  private cameraListeners=new Set<()=>void>();
  onCameraChange(fn:()=>void){
    this.cameraListeners.add(fn);
    return ()=>{this.cameraListeners.delete(fn);};
  }
  cameraChanged(){for(const fn of this.cameraListeners)fn();}
  private darkCanvas=false;
  private stylePreview=false;
  private hoverId:string|null=null;
  private hoverListeners=new Set<()=>void>();
  hover=()=>this.hoverId;
  watchHover=(fn:()=>void)=>{
    this.hoverListeners.add(fn);
    return ()=>{this.hoverListeners.delete(fn);};
  };
  private linePreview?:Parameters<NonNullable<Viewport['setLinePreview']>>;
  setLinePreview=(...args:Parameters<NonNullable<Viewport['setLinePreview']>>)=>{
    this.linePreview=args[0]?args:undefined;
    for(const view of this.views.values())view.setLinePreview?.(...args);
  };
  setStylePreview(enabled:boolean){
    if(this.stylePreview===enabled)return;
    this.stylePreview=enabled;
    for(const view of this.views.values())view.setStylePreview(enabled);
  }
  setDarkCanvas(enabled:boolean){
    if(this.darkCanvas===enabled)return;
    this.darkCanvas=enabled;
    for(const view of this.views.values())view.setDarkCanvas(enabled);
  }
  private selected:[string|null,DragMode]=[null,'horizontal'];
  private picked:readonly string[]=[];
  private viewPicks:ReadonlyMap<string,readonly string[]>=new Map();
  private cayley:ReadonlyMap<string,readonly string[]>=new Map();
  private alt=false;
  private markers:Markers=noMarkers;
  private viewMarkers?:ReadonlyMap<string,Markers>;
  private generators:ReadonlyMap<string,Generators>=new Map();
  private hidden:HiddenViews=new Map();
  private visibilityListeners=new Set<()=>void>();
  localHidden(key:string){return this.hidden.get(key);}
  watchLocalHidden=(fn:()=>void)=>{
    this.visibilityListeners.add(fn);
    return ()=>{this.visibilityListeners.delete(fn);};
  };
  private drafts:ReadonlyMap<string,readonly DisplayPoint[]>=new Map();
  private preview:Parameters<Viewport['setPreview']>=[null];
  private previewScope?:readonly string[];
  private shapeRequest?:{key:string;id:string;radius:boolean;point?:DisplayVector3};
  requestShape?:(task:ShapeGuideTask)=>void;
  private guides=new Set<(guide?:ConstructionGuide)=>void>();
  private cursor?:{alt:boolean;refresh(alt:boolean):void};
  private drag?:[string,DisplayVector3,number];
  private sheetPreviews=new Set<(drag?:readonly [string,DisplayVector3,number])=>void>();
  readonly planeMotion=new PlaneMotion();
  pointPreview(){return this.drag;}
  watchPointPreview(draw:(drag?:readonly [string,DisplayVector3,number])=>void){
    this.sheetPreviews.add(draw);
    draw(this.drag);
    return ()=>{this.sheetPreviews.delete(draw);};
  }
  constructor(initial:DisplaySnapshot){this.snapshot=initial;}
  get(key:string){return key==='sphere-space'?this.sphereChart:this.views.get(key);}
  private localGeometry(key:string){
    const tile=this.detailed.get(key);
    const base=tile?.maps?{...this.snapshot,maps:tile.maps,samplerHints:tile.samplerHints}:this.snapshot;
    return localSnapshot(base,this.hidden.get(key));
  }
  // Keep camera-local visibility and refined tiles, before inspection fades
  // or draft points. Line-space and section guides are also transient.
  publicationSnapshot(key:string){
    const local=this.localGeometry(key);
    return {...local,segments:local.segments.filter(s=>!s.guide),faces:local.faces.filter(s=>s.pickOpacity!==0),
      spheres:local.spheres?.filter(s=>s.pickOpacity!==0),
      maps:local.maps?.filter(m=>!m.ownerId||m.id!==m.ownerId+'#cut-preview')};
  }
  viewSnapshot(key:string){
    const local=this.localGeometry(key),extra=this.drafts.get(key);
    const visible=this.inspections.has(key)?inspectSnapshot(local,this.inspections.get(key)):local;
    return extra?.length?{...visible,points:[...visible.points,...extra]}:visible;
  }
  setLocalHidden(views:HiddenViews){
    const previous=this.hidden;
    if(previous===views)return;
    this.hidden=views;
    // An old pointer hit must not remain available through the Alt key.
    if(this.cursor)this.leavePointer();
    for(const [key,view] of this.views){
      if(views.get(key)===previous.get(key))continue;
      // The old request may have omitted objects which are visible again.
      this.detail?.cancel(key);this.refining.delete(key);this.detailed.delete(key);
      view.setSnapshot(this.viewSnapshot(key));
      this.syncTraces(key,view);
      this.syncMarkers(key,view);
      if(this.selected[0])this.syncSelection(key,view);
    }
    for(const update of this.visibilityListeners)update();
    this.refreshDetail();
  }
  // Batch the shared snapshot (including temporary controls) with any transient points for each camera.
  setViewDrafts(drafts:ReadonlyMap<string,readonly DisplayPoint[]>,snapshot?:DisplaySnapshot){
    const previous=this.drafts;
    this.drafts=drafts;
    const live=this.planeMotion.read();
    if(snapshot&&(!live||snapshot.revision>=live.snapshot.revision)&&!sameDrawing(snapshot,this.snapshot)){
      this.setSnapshot(snapshot);
      return;
    }
    for(const [key,view] of this.views){
      if(!sameList(previous.get(key),drafts.get(key),samePoint))view.setSnapshot(this.viewSnapshot(key));
    }
  }
  connect(key:string,view:Viewport){
    if(key==='sphere-space'){
      this.sphereChart=view;
      return ()=>{if(this.sphereChart===view)this.sphereChart=undefined;};
    }
    this.views.set(key,view);
    this.syncTraces(key,view);
    this.cameraChanged();
    if(this.planes.has(key))view.setWorkPlane(this.planes.get(key));
    if(this.darkCanvas)view.setDarkCanvas(true);
    if(this.stylePreview)view.setStylePreview(true);
    this.syncSelection(key,view);
    // Equality checks below apply only after this camera has received
    // its initial state. A reattached view may still show an old pick.
    this.syncPicks(key,view);
    if(this.cayley.has(key))this.syncCayley(key,view);
    this.syncMarkers(key,view,true);
    const generators=this.generators.get(key);
    if(generators)view.setGenerators(...generators);
    if(this.preview[0]||this.preview[2])this.syncPreview(key,view);
    if(this.drag)view.setDragPreview(...this.drag);
    if(this.linePreview)view.setLinePreview?.(...this.linePreview);
    if(this.hoverId)view.setPreselection(this.hoverId);
    return ()=>{if(this.views.get(key)===view){this.views.delete(key);this.samplingRange(key);}};
  }
  setSnapshot(snapshot:DisplaySnapshot){
    if(snapshot.revision!==this.snapshot.revision)this.invalidateSnaps();
    this.interruptDetail();this.detailed.clear();
    this.snapshot=snapshot;
    if(this.drag&&snapshot.revision>=this.drag[2]){
      this.drag=undefined;
      this.sheetPreviews.forEach(draw=>draw());
    }
    for(const [key,view] of this.views)view.setSnapshot(this.viewSnapshot(key));
    this.refreshDetail();
  }
  private syncSelection(key:string,view:Viewport){
    const [id,mode]=this.selected;
    view.setSelection(id&&this.hidden.get(key)?.has(id)?null:id,mode,key==='view');
  }
  setSelection(id:string|null,mode:DragMode){
    this.selected=[id,mode];
    for(const [key,view] of this.views)this.syncSelection(key,view);
  }
  setPreselection(id:string|null){
    if(id===this.hoverId)return;
    this.hoverId=id;
    for(const view of this.views.values())view.setPreselection(id);
    for(const fn of this.hoverListeners)fn();
  }
  private syncPicks(key:string,view:Viewport){
    const inputs=this.viewPicks.get(key);
    view.setConstructionSelection?.(inputs?.length?[...this.picked,...inputs]:this.picked);
  }
  setConstructionSelection(ids:readonly string[],local:ReadonlyMap<string,readonly string[]>=new Map()){
    const changed=!sameList(this.picked,ids),previous=this.viewPicks;
    this.picked=ids;this.viewPicks=local;
    for(const [key,view] of this.views){
      if(changed||!sameList(previous.get(key)??[],local.get(key)??[]))this.syncPicks(key,view);
    }
  }
  // An explicitly requested eighth point stays visible even when the pointer
  // is still over the seventh label or the object tree. Never share it with
  // an unrelated camera, or let a late worker reply revive an old selection.
  private syncCayley(key:string,view:Viewport){
    const ids=this.cayley.get(key);
    const position=ids&&!this.alt?this.snaps.cayley(this.snapshot.revision,ids):undefined;
    view.setCayleyPreview(position,ids);
  }
  private refreshCayley(){
    for(const [key,view] of this.views)if(this.cayley.has(key))this.syncCayley(key,view);
  }
  setCayleyPreviews(next:ReadonlyMap<string,readonly string[]>){
    const previous=this.cayley;
    this.cayley=next;
    for(const [key,view] of this.views)if(next.has(key)||previous.has(key))this.syncCayley(key,view);
  }
  private suggestions?:Pick<ConstructionGuide,'dots'|'helpers'>;
  suggestSnaps(dots:DisplayVector3[],helpers:ConstructionGuide['strokes']){
    this.suggestions={dots,helpers};
  }
  setPreview(...args:Parameters<Viewport['setPreview']>){
    this.shapeRequest=undefined;
    const hint=args[2],extra=this.suggestions;
    this.suggestions=undefined;
    if(hint&&extra&&!this.cursor?.alt){
      hint.dots.push(...extra.dots);
      if(extra.helpers?.length)(hint.helpers??=[]).push(...extra.helpers);
    }
    this.drawPreview(args);
  }
  setReferencePreview(guide:ConstructionGuide,ids:readonly string[]){
    this.suggestions=undefined;this.shapeRequest=undefined;
    this.drawPreview([null,false,guide],ids);
  }
  private syncPreview(key:string,view:Viewport){
    if(this.previewScope&&this.previewScope!==this.cayley.get(key))view.setPreview(null);
    else view.setPreview(...this.preview);
  }
  private drawPreview(args:Parameters<Viewport['setPreview']>,scope?:readonly string[]){
    this.preview=args;this.previewScope=scope;
    for(const [key,view] of this.views)this.syncPreview(key,view);
    for(const update of this.guides)update(args[2]);
  }
  // Hovering the same final input is a single request, even across many
  // pointer events. A different guide or cancellation invalidates its reply.
  previewShape(key:string,build:()=>ConstructionDefinition[]){
    if(!this.requestShape||this.shapeRequest?.key===key)return;
    this.setPreview(null);
    let definitions:ConstructionDefinition[];
    try{definitions=build();}catch{return;} // Half-written radius expression.
    const target=definitions.at(-1)!;
    const point=target.tool.name==='ConicPoints'?this.snapshot.points.find(p=>p.id===target.inputs.at(-1))?.position:undefined;
    this.shapeRequest={key,id:target.id,radius:target.tool.name==='SphereRadius',point};
    this.requestShape({shapeGuide:target.id,revision:this.snapshot.revision,definitions});
  }
  receiveShape({shapeGuide,revision,sphere,conic}:ShapeGuideReply){
    const request=this.shapeRequest;
    if(!request||request.id!==shapeGuide||this.snapshot.revision!==revision)return;
    if(conic){
      const {vertices,indices}=conic;
      const at=(i:number):DisplayVector3=>[vertices[3*i],vertices[3*i+1],vertices[3*i+2]];
      // Consecutive index pairs are separate strokes, possibly on opposite
      // sides of a pole. Never join the end of a pair to the next start.
      const strokes:ConstructionGuide['strokes']=[];
      for(let i=0;i<indices.length;i+=2){
        const a=at(indices[i]),b=at(indices[i+1]);
        if(!a.every(Number.isFinite)||!b.every(Number.isFinite))return;
        strokes.push({a,b});
      }
      if(strokes.length)this.drawPreview([null,false,{strokes,dots:[],kind:request.point?'point':'object',cursor:request.point??strokes[0].a}]);
      return;
    }
    if(!sphere)return;
    const {center,radius}=sphere;
    const cursor:DisplayVector3=request.radius?[center[0]+radius,center[1],center[2]]:center;
    this.drawPreview([null,false,{sphere,cursor,kind:'free',dots:[],strokes:cursor===center?[]:[{a:center,b:cursor}]}]);
  }
  watchGuide(update:(guide?:ConstructionGuide)=>void){
    this.guides.add(update);
    update(this.preview[2]);
    return ()=>{this.guides.delete(update);};
  }
  // A single physical pointer owns the hint, even across tiled views.
  trackPointer(alt:boolean,refresh:(held:boolean)=>void){
    this.setAlt(alt);
    this.cursor={alt,refresh};
    this.refreshCursor();
  }
  private refreshCursor(){
    this.suggestions=undefined;
    this.cursor?.refresh(this.cursor.alt);
  }
  private setAlt(alt:boolean){
    if(this.alt===alt)return;
    this.alt=alt;this.refreshCayley();
  }
  modifier(alt:boolean){
    this.setAlt(alt);
    const cursor=this.cursor;
    if(!cursor||cursor.alt===alt)return;
    cursor.alt=alt;this.refreshCursor();
  }
  leavePointer(){
    this.cursor=undefined;this.setPreview(null);
  }
  setDragPreview(id:string,p:DisplayVector3|null,revision=Infinity){
    this.drag=p&&revision>this.snapshot.revision?[id,p,revision]:undefined;
    this.sheetPreviews.forEach(draw=>draw(this.drag));
    for(const view of this.views.values())view.setDragPreview(id,p,revision);
  }
  private syncMarkers(key:string,view:Viewport,initial=false){
    const [markers,pick]=this.viewMarkers?.get(key)??this.markers;
    if(!initial||markers.length)view.setIdealMarkers(localMarkers(markers,this.hidden.get(key)),pick);
  }
  setIdealMarkers(...args:Markers){
    this.viewMarkers=undefined;
    this.markers=args;
    for(const [key,view] of this.views)this.syncMarkers(key,view);
  }
  setViewMarkers(markers:ReadonlyMap<string,Markers>){
    // Slider edits send one entry per camera even when there are no
    // ideal points. An empty entry has no picker to install. Keep our
    // own membership snapshot so callers may reuse the same map.
    const next=new Map<string,Markers>();
    for(const [key,args] of markers)if(args[0].length)next.set(key,args);
    const previous=this.viewMarkers,shared=this.markers;
    this.markers=noMarkers;
    this.viewMarkers=next;
    if(!next.size&&!previous?.size&&shared===noMarkers)return;
    for(const [key,view] of this.views){
      // A visible row may have a new callback even if its text is
      // unchanged. Clear a departed row once, including shared rows.
      if(!previous||previous.has(key)||next.has(key))this.syncMarkers(key,view);
    }
  }
  setViewGenerators(next:ReadonlyMap<string,Generators>){
    for(const [key,view] of this.views){
      const lines=next.get(key);
      if(lines)view.setGenerators(...lines);
      else if(this.generators.has(key))view.setGenerators([]);
    }
    this.generators=next;
  }
}
