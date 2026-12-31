import {usePlaneMotion} from './planeMotion';
import {usePlaneTraces} from './planeTraces';
import {PlaneProjectionTools} from './PlaneProjectionTools';
import {PlaneProjectionMenu,type PlaneProjectionAnchor} from './Toolbar';
import {PlaneCoordinates} from './PlaneCoordinates';
import type {HoverTargets} from './CursorObjectBadge';
import {GridSnapSelect} from './GridSnapSelect';
import {generatorLayer,snapDistance,type SnapProbe,type GeneratorLine,type GridSnap} from '@projective3d/render';
import {ViewHeader} from './ViewHeader';
import type {CameraState,FrameDirection} from '@projective3d/contracts';
import type {PlaneGpuPrimitive} from '@projective3d/render';
import {planeLabelOffsets,type PlaneLabelTarget,type PlaneLabelAction} from './planeLabels';
import {PlaneOrientation,PlaneLabelMenu,type PlaneOrientationAction} from './PlaneOrientation';
import {PlaneInk,PlaneGrid} from './planePresentation';
import {planeProjection,alignPlaneCamera,standardPlaneCamera,centerPlaneCamera,orientPlaneCamera,transportPlaneCamera,planeBounds,focusPlaneCamera} from './planeCamera';
import {planeHits} from './planePicking';
import {graphiteInk,hollowRadius,pointFacets} from '@projective3d/render';
import {memo,useCallback,useSyncExternalStore,useEffect,useEffectEvent,useId,useLayoutEffect,useMemo,useRef,useState,type PointerEvent,type ReactNode} from 'react';
import {localMarkers,localSnapshot} from './workspaceVisibility';
import type {DisplayVector3 as Vec,DisplayPoint,ConstructionDefinition,PlaneMembers} from '@projective3d/contracts';
import {clipSegments,initialViewOptions,insideClips,strokeDashArray,type LineStyle,type DisplaySurfaceStyle} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {createGuideLayer,extendPick,gridStep,passThroughSurfaces,pickChoices,pieceOwners,pieceSelected,referencePick,sheetGridHit} from '@projective3d/render';
import {layerWheel,overlapCycle} from '@projective3d/render/preselection';
import type {WorkspaceScene} from './workspaceScene';
import {planeSnap} from './workspacePlaneSnap';
import {DrawingPrompt,WorkspaceDraftControls,type DraftControls} from './WorkspaceSnap';
import {clipSheetPolygons,planeFrame,planeDrag,makePlanarObjects,type Frame,type XY} from './planeGeometry';
import type {PlaneCamera as Camera,PlaneSettings} from './workspacePlanes';
import {idealMarkerLayer,publicationMarkers,selectionArrowLayer,sheetProjection,type ObstacleRect,type Viewport} from '@projective3d/render';
import {Icon} from './Icon';
import {planeSources,recordSheetLabel} from './planePublication';
import {formulaLatex} from './formulaMath';
import {typesetFormula} from './formulaLayout';
import {dragMotion} from '@projective3d/interaction';
import {loadFormulaFonts} from './formulaFonts';
import type {Box} from './publishFormula';
import './plane.css';

type Props={
  mathWorker:React.RefObject<Worker|null>;
  create(defs:readonly ConstructionDefinition[]):void;
  dark:boolean;
  spaceCamera?():CameraState|undefined;
  labelLayout(action:PlaneLabelAction,targets?:readonly PlaneLabelTarget[]):void;
  hoverTargets?:HoverTargets;
  focusTargets?:Map<string,()=>boolean>;
  toolbar:ReactNode;selectionTools?:ReactNode;pageLayer:ReactNode;
  projectionDisabled?:boolean;
  visibility:ReactNode;hidden?:ReadonlySet<string>;obstacles?:readonly ObstacleRect[];
  multiple:boolean;
  controls:DraftControls;
  labelFontSize?:number;
  ideal?:Parameters<Viewport['setIdealMarkers']>;
  showIdeal?:boolean;
  showMultiplicity?:boolean;
  generators?:{point:ConstructionDefinition;lines:readonly GeneratorLine[]};chooseGenerator(id:string):void;
  chooseCandidates:import('@projective3d/render').PickCandidates;
  preselect(id:string|null):void;
  acceptsHit(id:string,alt:boolean):boolean;
  precise(ids:readonly string[],probe:SnapProbe,click:boolean):boolean;
  scene:WorkspaceScene;preview(id:string|null,p?:Vec,grid?:boolean):void;
  locks:ReadonlySet<string>;
  extend(id:string):void;
  toggleReference(id:string):void;
  initial?:PlaneSettings;remember(id:string,settings:PlaneSettings):void;
  id:string;state:SessionState;selected:string|null;picked:string[];draft:DisplayPoint[];names:ReadonlyMap<string,string>;
  active:string|null;prompt:ReactNode;error:string;disabled:boolean;showFaces:boolean;showAxes:boolean;
  endTool():void;click(id:string|null,p:Vec):void;begin(id:string,project?:import('./drawingTraces.ts').TraceProjection):void;
  labelMove(id:string,offset:readonly [number,number],direction?:FrameDirection):void;
  change(build:(p:Vec)=>ConstructionDefinition,point:Vec):void;end(cancel:boolean):void;
};

export function PlaneView(props:Props){
  const {id}=props;
  const live=usePlaneMotion(props.scene?.planeMotion);
  const state=live&&props.disabled&&live.snapshot.revision>props.state.snapshot.revision?live:props.state;
  const source=state.results.get(id),group=state.planeViews?.find(g=>g.id===id);
  const basis=source?.status==='valid'?source.display:null;
  const frame=useMemo(()=>basis&&planeFrame(basis),[basis]);
  // Keep pointer capture across temporary collinearity. Do not use the
  // previous object's geometry or membership while the plane is undefined.
  const [held,hold]=useState<Frame>();
  const chart=held??frame;
  const previous=useRef<Frame|undefined>(undefined);
  useLayoutEffect(()=>{if(chart)previous.current=chart;},[chart]);
  const snapshot=useMemo(()=>localSnapshot(state.snapshot,props.hidden),[state.snapshot,props.hidden]);
  if(!chart||!group&&!held)return <><ViewHeader plane>{props.visibility}{props.selectionTools}</ViewHeader><div className="sheet-empty" role="status">{state.pending?'计算中':'当前平面不可显示'}</div></>;
  return <Sheet {...props} state={{...state,snapshot}} frame={chart} previous={previous.current} group={group??{id,members:[],preview:[]}}
    begin={(key,project)=>{hold(chart);props.begin(key,project);}} end={cancel=>{hold(undefined);props.end(cancel);}}/>;
}
type Gesture={pointer:number;id:string|null;label:boolean;extend:boolean;reference:boolean;layer?:string;start:XY;camera:Camera;
  motion:ReturnType<typeof dragMotion>;marker?:SVGElement;pan:boolean;turn?:{anchor:XY;last:XY;angle:number};moved:boolean;move?:ReturnType<typeof planeDrag>};

const PlaneLabel=memo(function PlaneLabel({text,x,y,color,size=18}:{size?:number;text:string;x:number;y:number;color:string}){
  const [layout,setLayout]=useState<{text:string;size:number;box?:Box}>();
  useEffect(()=>{
    let live=true;
    void loadFormulaFonts().then(()=>{if(live)setLayout({text,size,box:typesetFormula(formulaLatex(text),size)});})
      .catch(()=>{/* Keep the unformatted name if fonts are unavailable. */});
    return ()=>{live=false;};
  },[text,size]);
  const marks=layout?.text===text&&layout.size===size&&layout.box?.marks;
  if(!marks)return <text fontSize={size} x={x} y={y} color={color} fill={color}>{text}</text>;
  return <g>{marks.map((m,i)=>'text' in m?
    <text key={i} x={x+m.x} y={y+m.y} color={color} fill={color} fontFamily={m.family} fontSize={m.size}
      fontStyle={m.italic?'italic':'normal'} fontWeight={m.bold?'bold':'normal'}>{m.text}</text>:
    <path key={i} d={'M'+m.points.map(([u,v])=>[x+u,y+v].join(',')).join('L')} stroke={color} strokeWidth={m.weight} fill="none"/>)}</g>;
});

// Publish only the dragged point synchronously. The rest of the sheet
// continues to read the latest complete mathematical revision.
function PointPreview({scene,frame,revision,enabled,children}:{
  scene:WorkspaceScene;frame:Frame;revision:number;enabled:boolean;
  children(preview?:readonly [string,Vec,number]):ReactNode;
}){
  const watch=useCallback((notify:()=>void)=>enabled?scene.watchPointPreview(notify):()=>{},[scene,enabled]);
  const snapshot=()=>{
    if(!enabled)return;
    const p=scene.pointPreview();
    return p&&p[2]>revision&&frame.near(p[1])?p:undefined;
  };
  const drag=useSyncExternalStore(watch,snapshot,()=>undefined);
  return children(drag);
}

function Sheet({state,mathWorker,create,labelFontSize:globalSize,hoverTargets,focusTargets,toolbar,selectionTools,pageLayer,selected,picked,draft,names,active,prompt,error,disabled,projectionDisabled,showFaces,showAxes,endTool,click,begin,change,end,labelMove,visibility,
  dark,spaceCamera,labelLayout,previous,id,initial,remember,frame,group,locks,extend,toggleReference,scene,preview,controls,multiple,chooseCandidates,preselect,acceptsHit,precise,generators,chooseGenerator,hidden,ideal,showIdeal=true,showMultiplicity,obstacles:toolbarObstacles}:Props&{frame:Frame;previous?:Frame;group:PlaneMembers}){
  const host=useRef<HTMLDivElement>(null),gesture=useRef<Gesture|null>(null);
  const pendingHover=useRef<number|undefined>(undefined);
  function clearHover(){
    if(pendingHover.current!==undefined)cancelAnimationFrame(pendingHover.current);
    pendingHover.current=undefined;
    hoverTargets?.get('plane-'+id)?.(null);
  }
  useLayoutEffect(()=>clearHover,[id,hoverTargets,active,disabled]);
  const drawing=useRef<SVGSVGElement>(null);
  const [size,resize]=useState({width:500,height:460});
  const [gridSnap,setGridSnap]=useState<GridSnap>('none');
  const [projectionTarget,openProjection]=useState<PlaneProjectionAnchor>();
  const canProject=!disabled&&!active&&!projectionDisabled;
  useLayoutEffect(()=>{if(!canProject)openProjection(undefined);},[canProject]);
  const [rotating,setRotating]=useState(false),[angleStep,setAngleStep]=useState(0);
  useEffect(()=>{if(active)setRotating(false);},[active]);
  const [grid,toggleGrid]=useState(initial?.grid??true),[labels,toggleLabels]=useState(initial?.labels??true);
  const collect=useMemo(makePlanarObjects,[id]);
  const objects=useMemo(()=>collect(frame,group,state.snapshot),[collect,frame,group,state.snapshot]);
  const carrier=state.definitions?.find(d=>d.id===id);
  const offsets=useMemo(()=>planeLabelOffsets(carrier),[carrier]);
  const source=state.results.get(id);
  const ordered=(carrier?.kind==='triangle'||carrier?.kind==='polygon')&&source?.status==='valid'?source.display??undefined:undefined;
  const [shown,setShown]=useState(true);
  const [localFrame,setLocalFrame]=useState(initial?.localFrame);
  const [typography,setTypography]=useState<NonNullable<PlaneSettings['typography']>>(initial?.typography??{});
  const styles=useMemo(()=>new Map(typography.overrides?.map(s=>[s.id,s])),[typography]);
  const labelFontSize=typography.size??globalSize;
  const owners=useMemo(()=>pieceOwners(objects.points,objects.segments,objects.faces,objects.maps),[objects]);
  const pickedIds=useMemo(()=>new Set(picked),[picked]);
  const fills=useMemo(()=>new Set([...objects.faces.map(f=>f.id),...objects.maps.filter(m=>m.plane).map(m=>m.id)]),[objects]);
  const passThrough=useMemo(()=>passThroughSurfaces(objects),[objects]);
  const points=[...objects.points,...draft.filter(p=>frame.near(p.position))];

  const {width,height}=size;
  function home(orientation:Camera):Camera{
    const {fit,result}=planeBounds(frame,orientation);
    const positions=[...objects.points.map(p=>p.position),...objects.faces.flatMap(f=>f.vertices)];
    for(const s of objects.segments)if(s.extent!=='line'&&s.extent!=='ray')positions.push(...s.endpoints);
    if(!positions.length)positions.push(...objects.segments.flatMap(s=>s.endpoints));
    positions.forEach(p=>fit(p));
    objects.circles.forEach(c=>fit(c.center,c.radius));
    const primary=result(8);
    if(primary)return primary;
    for(const {vertices:v} of objects.maps){
      for(let i=0;i+2<v.length;i+=3)fit([v[i],v[i+1],v[i+2]]);
    }
    return result(8)??{...orientation,x:0,y:0,span:10};
  }
  const [pose,setPose]=useState(()=>({frame:previous??frame,camera:initial?.camera??
    home(alignPlaneCamera(frame,{x:0,y:0,span:10},spaceCamera?.(),ordered))}));
  const camera=frame===pose.frame?pose.camera:transportPlaneCamera(pose.frame,frame,pose.camera);
  if(frame!==pose.frame)setPose({frame,camera});
  function view(next:Camera|((old:Camera)=>Camera)){
    setPose(prev=>({frame,camera:typeof next==='function'?next(prev.camera):next}));
  }
  const {screen,world,right,up,normal,k}=useMemo(()=>planeProjection(frame,camera,width,height),[frame,camera,width,height]);
  const [pivot,setPivot]=useState<string>();
  const axisPoint=points.find(p=>p.id===pivot);
  const anchor:XY=axisPoint?screen(axisPoint.position):[width/2,height/2];
  const selection=new Set([...picked,...selected?[selected]:[]]);
  const selectedPoints=[...selection].map(key=>objects.points.find(p=>p.id===key)?.position).filter((p):p is Vec=>!!p);
  const ends=selectedPoints.length===2?selectedPoints:objects.segments.find(l=>l.id===selected)?.endpoints;
  const targetPoint=selectedPoints.length===1?selectedPoints[0]:undefined;
  // An explicit local show can label a line or a face even when its
  // document-wide style did not request a label in the 3D snapshot.
  const sheetLabels=useMemo(()=>{
    const rows=objects.labels.slice();
    const known=new Set([...rows.map(l=>l.id),...objects.points.map(p=>p.ownerId??p.id)]);
    const candidates:PlaneLabelTarget[]=[];
    function offer(key:string,color:string,position:()=>Vec,facesOnly=false){
      if(known.has(key))return;
      known.add(key);
      candidates.push({id:key});
      if(styles.get(key)?.visible!==true)return;
      const def=state.definitions.find(d=>d.id===key);
      if(!def)return;
      const {labelOffset:offset,labelFontSize}=def.appearance??{};
      rows.push({id:key,text:def.name,position:position(),offset,color,labelFontSize,facesOnly});
    }
    for(const s of objects.segments)offer(s.id,s.color??'#4b638e',()=>s.endpoints[1]);
    for(const c of objects.circles)offer(c.id,c.color,()=>c.center);
    for(const f of objects.faces)if(f.vertices.length)offer(f.id,f.color??'#7797c7',()=>[0,1,2].map(i=>
      f.vertices.reduce((sum,p)=>sum+p[i],0)/f.vertices.length) as [number,number,number],true);
    for(const m of objects.maps)offer(m.ownerId??m.id,m.color,()=>{
      const i=3*(m.indices.length?m.indices[Math.floor(m.indices.length/2)]:Math.floor(m.vertices.length/6));
      return [m.vertices[i],m.vertices[i+1],m.vertices[i+2]];
    },!!m.plane);
    return {rows,candidates};
  },[objects,styles,state.definitions]);
  const marks:PlaneLabelTarget[]=[...objects.labels.map(l=>({id:l.id,direction:l.direction,offset:l.offset})),
    ...sheetLabels.candidates,...objects.points.map(p=>({id:p.ownerId??p.id,offset:p.labelOffset}))];
  const chosen=marks.filter(mark=>selection.has(mark.id));
  function orient(action:PlaneOrientationAction){
    const projection=planeProjection(frame,camera,width,height);
    switch(action.type){
      case 'angle':view(projection.rotate(action.angle-(camera.angle??0),anchor));break;
      case 'flip':view(projection.flip(anchor));break;
      case 'standard':setPivot(undefined);view(home(standardPlaneCamera(frame,camera,ordered)));break;
      case 'align3d':view(home(alignPlaneCamera(frame,camera,spaceCamera?.(),ordered)));break;
      case 'fit':view(home(camera));break;
      case 'horizontal':case 'vertical':
        if(ends)view(orientPlaneCamera(frame,camera,ends[0],ends[1],action.type==='vertical'));
        break;
      case 'center':if(targetPoint)view(centerPlaneCamera(frame,camera,targetPoint));break;
      case 'pivot':if(targetPoint)setPivot(objects.points.find(p=>p.position===targetPoint)?.id);break;
      case 'clearPivot':setPivot(undefined);break;
    }
  }
  const cycle=useMemo(()=>overlapCycle(preselect),[preselect]);
  useLayoutEffect(()=>cycle.clear,[cycle,state.snapshot,active,disabled,camera,width,height,showFaces]);
  const ready=!disabled&&!active&&!state.pending&&!draft.length&&width>0&&height>0;
  useLayoutEffect(()=>{
    if(!focusTargets||!shown||!ready||!selected)return;
    const key='plane-'+id;
    const focus=()=>{
      if(gesture.current)return false;
      const next=focusPlaneCamera(frame,camera,objects,selected,showFaces);
      if(!next)return false;
      clearHover();view(next);
      return true;
    };
    focusTargets.set(key,focus);
    return ()=>{if(focusTargets.get(key)===focus)focusTargets.delete(key);};
  },[focusTargets,shown,ready,selected,id,frame,camera,objects,showFaces,hoverTargets]);
  const printable=useRef<Parameters<Viewport['setIdealMarkers']>[0]>([]);
  useLayoutEffect(()=>{
    if(!ready||!drawing.current)return;
    return planeSources(scene).attach(id,drawing.current,width,height,
      {...initialViewOptions,projection:'orthographic',axes:showAxes,faces:showFaces,plane:grid,labels,labelFontSize},
      ()=>!gesture.current,settings=>{
        const projection=sheetProjection(frame.world([camera.x,camera.y]),right,up,width,height,k);
        return publicationMarkers(projection,width,height,Infinity,objects.points,printable.current,settings);
      });
  },[id,scene,camera,grid,labels,state.snapshot,width,height,ready,showAxes,showFaces,frame,group,names,labelFontSize,typography]);
  useLayoutEffect(()=>remember(id,{camera,grid,labels,...localFrame&&{localFrame},
    ...((typography.size||typography.overrides?.length)&&{typography})}),[remember,id,camera,grid,labels,localFrame,typography]);
  useEffect(()=>{
    const center=frame.world([camera.x,camera.y]);
    scene.samplingRange('sheet:'+id,Math.max(...center.map(Math.abs))+.6*Math.hypot(width,height)/k,k,center);
  },[id,scene,camera.x,camera.y,frame,width,height,k]);
  useEffect(()=>()=>scene.samplingRange('sheet:'+id),[id,scene]);
  const guides=useRef<HTMLDivElement>(null),layer=useRef<ReturnType<typeof createGuideLayer>>(null);
  useLayoutEffect(()=>{
    const item=createGuideLayer(guides.current!);
    layer.current=item;
    return()=>{item.dispose();layer.current=null;};
  },[]);
  useLayoutEffect(()=>scene.watchGuide(guide=>{
    layer.current?.draw(guide,p=>frame.near(p)?screen(p):undefined,width,height);
  }),[scene,camera,frame,width,height]);
  const choices=useRef<HTMLDivElement>(null),rulings=useRef<ReturnType<typeof generatorLayer>>(null);
  const overlay=useRef<HTMLDivElement>(null);
  const markers=useRef<ReturnType<typeof idealMarkerLayer>>(null);
  const arrows=useRef<ReturnType<typeof selectionArrowLayer>>(null);
  useLayoutEffect(()=>{
    const layer=idealMarkerLayer(overlay.current!),arrow=selectionArrowLayer(overlay.current!);
    markers.current=layer;arrows.current=arrow;
    return()=>{layer.set([],()=>{});arrow.dispose();markers.current=null;arrows.current=null;};
  },[]);
  useLayoutEffect(()=>{
    const visible=new Set(objects.segments.map(e=>e.id));
    printable.current=localMarkers(ideal?.[0]??[],hidden).filter(m=>visible.has(m.edge.id));
    const entries=showIdeal?printable.current:[];
    markers.current?.set(entries,ideal?.[1]??(()=>{}));
    if(!width||!height)return;
    const view=sheetProjection(frame.world([camera.x,camera.y]),right,up,width,height,k);
    const direction=arrows.current?.draw(objects,selected,showFaces,Infinity,view,view.position,width,height,undefined,toolbarObstacles);
    if(!entries.length)return;
    const obstacles=points.map(p=>{
      const [x,y]=screen(p.position);
      return {x,y,halfWidth:8,halfHeight:8};
    });
    if(direction)obstacles.push(direction);
    markers.current?.update(view,width,height,{labels,labelFontSize,region:'unlimited'},highlight,obstacles);
  });
  useLayoutEffect(()=>{
    const item=generatorLayer(choices.current!);
    rulings.current=item;
    return()=>{item.set([]);rulings.current=null;};
  },[]);
  useLayoutEffect(()=>{
    const lines=!disabled&&generators&&points.some(p=>p.id===generators.point.id)?generators.lines:[];
    rulings.current?.set(lines.filter(l=>l.imaginary&&!hidden?.has(l.carrierId)),chooseGenerator);
    rulings.current?.draw(screen,width,height);
  });
  function zoom(factor:number,point?:XY){
    view(prev=>planeProjection(frame,prev,width,height).zoom(factor,point));
  }
  useLayoutEffect(()=>{
    const el=host.current!;
    // A docked tab may temporarily have no layout box. Preserve its last
    // camera extent for publication without activating the tab.
    const update=()=>{
      const width=el.clientWidth,height=el.clientHeight;
      setShown(!!width&&!!height);
      if(width&&height)resize(old=>old.width===width&&old.height===height?old:{width,height});
    };
    const observer=new ResizeObserver(update);
    observer.observe(el);update();
    return()=>observer.disconnect();
  },[]);
  const wheel=useEffectEvent((e:WheelEvent)=>{
    const turn=layerWheel(e);
    e.preventDefault();
    if(gesture.current)return;
    clearHover();
    if(active&&!cycle.active)preview(null);
    const r=host.current!.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
    if(turn&&!disabled&&drawing.current?.contains(e.target as Node)){
      const {ids}=candidates(e,[x,y],false,false);
      if(ids.length>1&&cycle.turn(e,state.snapshot,!!active,pickChoices(ids[0],ids,active?undefined:owners)))return;
    }
    cycle.clear();
    zoom(Math.exp(Math.max(-.5,Math.min(.5,e.deltaY*(e.deltaMode===1 ? .035 : .0015)))),[x,y]);
  });
  useEffect(()=>{
    const el=host.current!;
    el.addEventListener('wheel',wheel,{passive:false});
    return()=>el.removeEventListener('wheel',wheel);
  },[]);
  const finish=useRef(end);finish.current=end;
  function cancel(){
    cycle.clear();
    const g=gesture.current;gesture.current=null;
    g?.marker?.removeAttribute('transform');
    if(g?.moved&&g.move)finish.current(true);
    if(g?.moved&&(g.pan||g.turn))setPose(prev=>({...prev,camera:g.camera}));
    drawing.current?.removeAttribute('data-navigate');
  }
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){cancel();setRotating(false);}};
    window.addEventListener('blur',cancel);window.addEventListener('keydown',escape);
    return()=>{window.removeEventListener('blur',cancel);window.removeEventListener('keydown',escape);cancel();};
  },[cycle]);
  function position(e:PointerEvent):XY{
    const r=e.currentTarget.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];
  }
  function target(e:PointerEvent){
    const element=(e.target as Element).closest('[data-object]');
    return {id:element?.getAttribute('data-object')??null,label:!!element?.hasAttribute('data-label')};
  }
  const gridUnits=gridStep(1/k);
  function gridPoint(p:Vec){
    const q=sheetGridHit(frame.project(p),gridUnits,gridSnap);
    if(q)return frame.world([q[0],q[1]]);
  }
  function snap(xy:XY,{id,label}:Pick<Gesture,'id'|'label'>,alt:boolean,resolved=false):{id:string|null;p:Vec;grid?:boolean}{
    const hit=planeSnap({...objects,points},screen,xy,world(xy),id&&acceptsHit(id,alt)?id:null,label,
        candidate=>(!resolved||candidate===id)&&acceptsHit(candidate,alt));
    if(!hit.id&&controls.enabled!==undefined&&!alt){
      const q=gridPoint(hit.p);
      if(q)return {id:null,p:q,grid:true};
    }
    return hit;
  }
  function down(e:PointerEvent<SVGSVGElement>){
    clearHover();
    if(gesture.current||!e.isPrimary||disabled||e.button>2)return;
    if(e.button===1)e.preventDefault();
    const turn=rotating&&e.button===0;
    const reference=!turn&&referencePick(!!active,e);
    const layer=e.button===0&&!reference?cycle.at(e,state.snapshot,!!active):undefined;
    cycle.clear();
    const xy=position(e),raw=target(e);
    const {id,label}=turn?{id:null,label:false}:layer?{id:layer,label:false}:raw.label?raw:
      {id:candidates(e,xy,reference,e.altKey).ids[0]??null,label:false};
    if(active)preview(null);
    const add=extendPick(!!active,multiple,e);
    const editable=!layer&&!active&&id&&!locks.has(id)&&!add&&e.button===0;
    const move=editable&&!label?planeDrag(state,group,frame,id):undefined;
    const point=move&&points.find(p=>p.id===id);
    const node=label?(e.target as Element).closest<SVGElement>('[data-label]'):null;
    gesture.current={pointer:e.pointerId,id,label,extend:add,reference,layer,camera,start:point?screen(point.position):xy,
      motion:dragMotion(e),marker:editable&&node||undefined,pan:e.button!==0||!turn&&!id,moved:false,move,
      turn:turn?{anchor,last:xy,angle:0}:undefined};
    // Keep the label as the target of a double click, even with capture.
    (node??e.currentTarget).setPointerCapture(e.pointerId);
  }
  function underneath(x:number,y:number,alt:boolean){
    return [...new Set(document.elementsFromPoint(x,y).flatMap(el=>{
      if(!drawing.current?.contains(el))return [];
      const id=el.closest('[data-object]')?.getAttribute('data-object');
      return id&&acceptsHit(id,alt)?[id]:[];
    }))];
  }
  function candidates(e:Pick<MouseEvent,'clientX'|'clientY'>,xy:XY,reference:boolean,alt:boolean){
    return planeHits({objects,points,screen,world,xy,reference,passThrough,fills,
      accept:key=>acceptsHit(key,alt),fallback:()=>underneath(e.clientX,e.clientY,alt)});
  }
  function exact(xy:XY,ids:readonly string[],click:boolean){
    const distance=snapDistance(p=>frame.near(p)?screen(p):undefined,xy);
    return precise(ids,{distance,shapes:objects,passThrough},click);
  }
  function update(e:PointerEvent<SVGSVGElement>,up=false){
    const g=gesture.current;
    if(!g&&!up&&cycle.at(e,state.snapshot,!!active))return;
    if(!up&&hoverTargets&&!rotating){
      if(g||disabled||!e.isPrimary||e.buttons||e.pointerType==='touch')clearHover();
      else{
        if(pendingHover.current!==undefined)cancelAnimationFrame(pendingHover.current);
        pendingHover.current=requestAnimationFrame(()=>{
          pendingHover.current=undefined;
          if(!drawing.current)return;
          const rect=drawing.current.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
          const raw=target(e);
          const hit=raw.label&&raw.id&&acceptsHit(raw.id,e.altKey)?raw.id:candidates(e,[x,y],false,e.altKey).ids[0];
          hoverTargets.get('plane-'+id)?.(hit?{id:hit,x,y}:null);
        });
      }
    }
    if(!g&&!up&&active&&!disabled&&e.isPrimary&&!e.buttons&&e.pointerType!=='touch'){
      const xy=position(e),object=target(e);
      scene.trackPointer(e.altKey,alt=>{
        const choices=object.label?undefined:candidates(e,xy,false,alt);
        const near=choices?{label:false,id:choices.ids[0]??null}:object;
        const hit=snap(xy,near,alt);
        if(!alt&&choices&&!choices.point&&exact(xy,choices.hits,false))return;
        preview(hit.id,hit.p,hit.grid);
      });
      return;
    }
    if(!g||g.pointer!==e.pointerId)return;
    const step=(event:Pick<MouseEvent,'clientX'|'clientY'|'shiftKey'|'altKey'>)=>{
      const sample=g.motion(event);
      if(!g.moved&&sample.distance>3){
        g.moved=true;
        if(g.move)begin(g.id!,screen);
      }
      if(g.moved&&g.move){
        const point=points.find(p=>p.id===g.id);
        const p=world([g.start[0]+sample.dx,g.start[1]+sample.dy]);
        const planar=point?.constraint?.kind==='plane'&&state.definitions.find(d=>d.id===g.id)?.inputs[0]===group.id;
        const snapped=!event.altKey&&!point?.attached&&(!point?.constraint||planar)?gridPoint(p):undefined;
        change(g.move,snapped??p);
      }
      return sample;
    };
    if(!up&&g.move&&scene.traces.tracking){
      const path=e.nativeEvent.getCoalescedEvents?.();
      if(path)for(let i=0;i+1<path.length;i++)step(path[i]);
    }
    const {dx,dy}=step(e);
    if(g.moved){
      if(g.marker){
        if(up){
          g.marker.removeAttribute('transform');
          const a=state.definitions.find(d=>d.id===g.id)?.appearance;
          const direction=g.marker.dataset.direction as FrameDirection|undefined;
          const offset=offsets(g.id!,direction?a?.frameLabels?.[direction]?.offset:a?.labelOffset,direction)??[0,0];
          labelMove(g.id!,[offset[0]+dx,offset[1]+dy],direction);
        }else g.marker.setAttribute('transform','translate('+dx+' '+dy+')');
      }else if(g.pan){
        e.currentTarget.dataset.navigate='pan';
        view(planeProjection(frame,g.camera,width,height).pan(dx,dy));
      }else if(g.turn){
        e.currentTarget.dataset.navigate='turn';
        const t=g.turn,[cx,cy]=t.anchor;
        const here=position(e),ax=t.last[0]-cx,ay=cy-t.last[1],bx=here[0]-cx,by=cy-here[1];
        // The dial is singular near its centre. Use a short horizontal drag
        // there instead of jumping by half a revolution.
        const turn=Math.min(Math.hypot(ax,ay),Math.hypot(bx,by))<12?
          (here[0]-t.last[0])*.01:Math.atan2(ax*by-ay*bx,ax*bx+ay*by);
        t.angle+=turn*(e.shiftKey?.1:1);
        t.last=here;
        const initial=g.camera.angle??0,step=angleStep*Math.PI/180;
        const delta=step&&!e.shiftKey?Math.round((initial+t.angle)/step)*step-initial:t.angle;
        view(planeProjection(frame,g.camera,width,height).rotate(delta,t.anchor));
      }
    }
    if(up){
      e.currentTarget.removeAttribute('data-navigate');
      gesture.current=null;
      if(g.moved&&g.move)end(false);
      if(!g.moved&&!g.turn&&e.button===0){
        const xy=position(e);
        const alt=e.altKey&&!g.layer;
        const use=(id:string|null)=>{
          if(g.reference){
            if(id)toggleReference(id);
          }else if(active){
            const hit=snap(xy,{id,label:g.label||!!id&&points.some(p=>(p.ownerId??p.id)===id)},alt,!!id);
            click(hit.id,hit.p);
          }else if(id&&g.extend)extend(id);
          else click(id,world(xy));
        };
        if(g.label)return use(g.id);
        const {ids,hits,point}=candidates(e,xy,g.reference,alt);
        if(active&&!g.reference&&!g.layer&&!alt&&!point&&exact(xy,hits,true))return;
        const choices=ids.length>1?pickChoices(ids[0],ids,active?undefined:owners):ids;
        if(g.layer){if(choices.includes(g.layer))use(g.layer);return;}
        if(choices.length>1)chooseCandidates(e,choices,use);
        else use(ids[0]??null);
      }
    }
  }
  const highlight=(id:string)=>pieceSelected(id,selected,pickedIds,owners);
  const style=(id:string)=>({'data-object':id,opacity:highlight(id) ? .52 : 1});
  // Dark-theme colors affect only presentation. SVG export reads the source attributes.
  const lineInk=(color:string)=>({className:'sheet-line',color:graphiteInk(color)});
  function label(id:string,text:string,p:Vec,color:string,offset:readonly number[]=[0,0],direction?:FrameDirection,size?:number){
    const [x,y]=screen(p);
    offset=offsets(id,offset,direction)??offset;
    const local=styles.get(id);
    if(local?.visible===false)return null;
    const mark={x:x+9+offset[0],y:y-9+offset[1],color,text:direction??names.get(id)??text,size:local?.size??typography.size??size??globalSize??18};
    return <g {...style(id)} data-label="" data-direction={direction} data-rename-object={active||multiple?undefined:id} pointerEvents={passThrough.has(id)?'none':undefined} key={direction?id+'#'+direction:id}
      data-publication="labels" display={labels?undefined:'none'} ref={node=>{if(node)recordSheetLabel(node,mark);}}>
      {labels&&<PlaneLabel {...mark}/>}
    </g>;
  }
  const gridId=useId();
  const [ox,oy]=screen(frame.world([0,0]));
  const paper=<PlaneGrid width={width} height={height} camera={camera} k={k} units={gridUnits} grid={grid} axes={showAxes}/>;
  const wire=(s:DisplaySurfaceStyle)=>s.wireframe?{x:ox,y:oy,spacing:Math.max(4,k/(s.wireDensity??1)),lineStyle:s.wireStyle}:undefined;
  function sheetWire(id:string,s:DisplaySurfaceStyle&{color?:string}){
    const spacing=Math.max(4,k/(s.wireDensity??1)),color=s.color??'#7797c7';
    const half=spacing/2;
    return <defs>
      <pattern id={id} width={spacing} height={spacing} patternUnits="userSpaceOnUse"
        x={ox%spacing-half} y={oy%spacing-half}>
        <path d={'M0 '+half+'H'+spacing+'M'+half+' 0V'+spacing} {...lineInk(color)}
          fill="none" stroke={color} strokeWidth={1.4} strokeLinecap="round" strokeDasharray={strokeDashArray(s.wireStyle)}/>
      </pattern>
    </defs>;
  }
  function dot(ink:PlaneGpuPrimitive[],p:DisplayPoint,x:number,y:number,r:number,opacity:number){
    const facets=p.pointShape==='octahedron'?pointFacets(x,y,r,p.color,right,up,normal):undefined;
    ink.push({kind:'point',x,y,r,color:p.color,opacity,shape:p.pointShape,facets});
    return p.pointShape==='hollow'?<circle data-sheet-ink="" cx={x} cy={y} r={r*(1+hollowRadius)/2} fill="none"
      {...lineInk(p.color)} stroke={p.color} strokeWidth={r*(1-hollowRadius)} strokeOpacity={opacity}/>:
      facets?facets.map(({path,color},k)=>
        <polygon data-sheet-ink="" key={k} points={path.join(' ')} className="sheet-dot" color={graphiteInk(color)}
          strokeWidth={0} fill={color} fillOpacity={opacity}/>):
      <circle data-sheet-ink="" cx={x} cy={y} r={r} className="sheet-dot" color={graphiteInk(p.color)}
        fill={p.color} fillOpacity={opacity} stroke="white" strokeWidth={1.4}/>;
  }
  function drawLayer(layer:typeof objects,trace:boolean){
    const ink:PlaneGpuPrimitive[]=[];
    const alpha=(id:string)=>!trace&&highlight(id)?.52:1;
    const attributes=(id:string)=>trace?{}:style(id);
    const patternId=trace?gridId+'trace':gridId;
    function path(key:string|number,id:string,d:string,color:string,size=1,lineStyle?:LineStyle,arrow?:string){
      const opacity=alpha(id);
      ink.push({kind:'path',d,width:size*2,color,lineStyle,opacity});
      if(arrow)ink.push({kind:'path',d:arrow,width:size*2,color,opacity});
      return <g key={key} {...attributes(id)} data-sheet-ink="" fill="none">
        {!trace&&<path d={d} stroke="transparent" strokeWidth={Math.max(11,size*2)}/>}
        <path d={d} {...lineInk(color)} stroke={color} strokeWidth={size*2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={strokeDashArray(lineStyle,size)}/>
        {arrow&&<path d={arrow} {...lineInk(color)} stroke={color} strokeWidth={size*2} strokeLinecap="round" strokeLinejoin="round"/>}
      </g>;
    }
    const svg=<>
        {showFaces&&layer.faces.map((f,index)=>{
          const [a,b,c]=f.vertices.map(screen);
          const u=b[0]-a[0],v=b[1]-a[1];
          const r=2*(width+height)/Math.max(1,Math.hypot(u,v)),s=(u*(c[1]-a[1])-v*(c[0]-a[0])>0?1:-1)*r;
          const raw=f.region==='half'?[[-r,0],[r,0],[r,s],[-r,s]].map(([x,y]):XY=>[a[0]+x*u-y*v,a[1]+x*v+y*u]):[a,b,c];
          const pieces=f.clip?clipSheetPolygons(frame,raw.map(world),f.clip).map(poly=>poly.map(screen)):[raw];
          if(!pieces.length)return null;
          const pattern=patternId+'face'+index;
          for(const points of pieces)ink.push({kind:'polygon',points,color:f.color??'#7797c7',opacity:(f.opacity??.14)*alpha(f.id),wire:wire(f)});
          return <g key={trace?index:f.id} {...attributes(f.id)} data-sheet-ink="" pointerEvents={passThrough.has(f.id)?'none':undefined}>
            {f.wireframe&&sheetWire(pattern,f)}
            {pieces.map((points,i)=><polygon key={i} points={points.join(' ')} fill={f.wireframe?'url(#'+pattern+')':f.color} fillOpacity={f.opacity??.14}/>)}
          </g>;
        })}
        {layer.maps.map((m,index)=>{
          if(m.kind==='surface'&&!showFaces)return null;
          const at=(i:number):Vec=>[m.vertices[3*i],m.vertices[3*i+1],m.vertices[3*i+2]];
          const pixel=(p:Vec)=>screen(p).map(t=>t.toFixed(2)).join(',');
          let d='',last='';
          for(let i=0;i<m.indices.length;i+=m.kind==='curve'?2:3){
            const a=at(m.indices[i]),b=at(m.indices[i+1]);
            if(m.kind==='curve'){
              const spans=clipSegments(a,b,m.clip);
              if(!spans.length)last='';
              for(const pair of spans){
                const x=pixel(pair[0]),y=pixel(pair[1]);
                if(last!==x)d+='M'+x;
                d+='L'+y;last=y;
              }
            }else{
              for(const poly of clipSheetPolygons(frame,[a,b,at(m.indices[i+2])],m.clip))
                d+='M'+poly.map(pixel).join('L')+'Z';
            }
          }
          if(!d)return null;
          if(m.kind==='curve')return path(trace?index:m.id,m.ownerId??m.id,d,m.color,m.size,m.lineStyle);
          const pattern=patternId+'map'+index;
          ink.push({kind:'fill',d,color:m.color,opacity:(m.opacity??.15)*alpha(m.ownerId??m.id),wire:wire(m)});
          return <g key={trace?index:m.id} {...attributes(m.ownerId??m.id)} data-sheet-ink="" pointerEvents={passThrough.has(m.ownerId??m.id)?'none':undefined}>
            {m.wireframe&&sheetWire(pattern,m)}
            <path d={d} fill={m.wireframe?'url(#'+pattern+')':m.color} fillOpacity={m.opacity??.15}/>
          </g>;
        })}
        {layer.segments.map((l,index)=>{
          const [[x,y],[X,Y]]=l.endpoints.map(screen),len=Math.hypot(X-x,Y-y);
          if(!len)return null;
          const u=(X-x)/len,v=(Y-y)/len,r=Math.hypot(x,y)+width+height;
          const a=l.extent==='line'?-r:0,b=l.extent==='line'||l.extent==='ray'?r:len;
          const start:XY=[x+a*u,y+a*v],end:XY=[x+b*u,y+b*v];
          const regions=l.bounds!==undefined&&Number.isFinite(l.bounds)?
            [...l.clip??[],{shape:'box' as const,center:[0,0,0] as Vec,radius:l.bounds}]:l.clip;
          const d=regions?.length?clipSegments(world(start),world(end),regions)
            .map(([p,q])=>'M'+screen(p)+'L'+screen(q)).join(''):'M'+start+'L'+end;
          if(!d)return null;
          const arrow=l.arrow&&insideClips(l.endpoints[1],regions)?
            'M'+[X-9*u-4*v,Y-9*v+4*u]+'L'+[X,Y]+'L'+[X-9*u+4*v,Y-9*v-4*u]:undefined;
          return path(trace?index:l.id,l.id,d,l.color??'#4b638e',l.size,l.lineStyle,arrow);
        })}
        {layer.circles.map((c,index)=>{
          const [x,y]=screen(c.center),r=k*c.radius;
          if(c.clip?.length){
            const steps=Math.min(4096,Math.max(128,Math.ceil(6*Math.sqrt(r))));
            let d='',a=world([x+r,y]),join=false;
            for(let i=1;i<=steps;i++){
              const t=2*Math.PI*i/steps,b=world([x+r*Math.cos(t),y+r*Math.sin(t)]);
              const pieces=clipSegments(a,b,c.clip);
              for(const [p,q] of pieces){
                d+=(join&&p===a?'':'M'+screen(p))+'L'+screen(q);
                join=q===b;
              }
              if(!pieces.length)join=false;
              a=b;
            }
            return d?path(trace?index:c.id,c.id,d,c.color,c.size,c.lineStyle):null;
          }
          ink.push({kind:'circle',x,y,r,color:c.color,width:(c.size??1)*2,lineStyle:c.lineStyle,opacity:alpha(c.id)});
          return <g key={trace?index:c.id} {...attributes(c.id)} data-sheet-ink="" fill="none">
            {!trace&&<circle cx={x} cy={y} r={r} stroke="transparent" strokeWidth={11}/>}
            <circle cx={x} cy={y} r={r} {...lineInk(c.color)} stroke={c.color} strokeWidth={(c.size??1)*2}
              strokeLinecap="round" strokeDasharray={strokeDashArray(c.lineStyle,c.size)}/>
          </g>;
        })}
    </>;
    return {ink,svg};
  }
  // A pointer preview changes just the point layer. Keep expensive clipped
  // paths and their GPU batches until geometry, style or camera changes.
  const history=usePlaneTraces(scene?.traces,frame,objects,hidden);
  const [gpuActive,setGpuActive]=useState(false);
  // screen, right, up and normal come from the same immutable projection.
  // A camera change must rebuild the SVG and GPU coordinates together.
  const projected=useMemo(()=>new WeakMap<DisplayPoint[],{ink:PlaneGpuPrimitive[];svg:ReactNode}>(),[screen]);
  const base=useMemo(()=>{
    const live=drawLayer(objects,false);
    if(!history)return {...live,dots:undefined};
    const past=drawLayer(history,true);
    const blocks=history.blocks.map((block,index)=>{
      const cached=projected.get(block);
      if(cached)return cached;
      const ink:PlaneGpuPrimitive[]=[];
      const svg=<g key={index}>{block.map((p,i)=>{
        const [x,y]=screen(p.position);
        return <g key={i}>{dot(ink,p,x,y,(p.size??1)*5.2,1)}</g>;
      })}</g>;
      const result={ink,svg};
      projected.set(block,result);
      return result;
    });
    // Keep only the active block mounted in the transparent SVG mirror.
    // Closed blocks are already drawn by WebGPU. Remount their cached SVG
    // on fallback without adding thousands of invisible nodes to layout.
    // The non-interactive group is also excluded by both publication paths.
    const svg=<><g data-guide="trace" pointerEvents="none" aria-hidden="true">
      {past.svg}
      {gpuActive?blocks.at(-1)?.svg:blocks.map(b=>b.svg)}
    </g>{live.svg}</>;
    return {ink:[...past.ink,...live.ink],svg,dots:blocks.map(b=>b.ink)};
  },[objects,history,projected,gpuActive,screen,world,width,height,k,frame,showFaces,gridId,ox,oy,passThrough,pickedIds,selected,owners]);
  return <div className="plane-sheet" onClickCapture={e=>{
    if((e.target as Element).closest('.move-tool')){
      setRotating(false);
      openProjection(undefined);
    }
  }}>
    <ViewHeader plane>
      <PlaneProjectionMenu value={canProject?openProjection:undefined}>{toolbar}</PlaneProjectionMenu>
      {visibility}
      {error||prompt?<DrawingPrompt toolKey={active??undefined}><span role="status">{error||prompt}</span>
        {active&&<WorkspaceDraftControls {...controls}/>}
        {active&&<button aria-label="结束平面作图" onClick={endTool}><Icon name="close" size={16}/></button>}</DrawingPrompt>:selectionTools}
      <div className="quick-view sheet-options">
        <button className="icon-button" title="网格" aria-label="平面网格" aria-pressed={grid} onClick={()=>toggleGrid(!grid)}><Icon name="grid" size={16}/></button>
        <GridSnapSelect mode={gridSnap} change={setGridSnap}/>
        <button className="icon-button" title="标签" aria-label="平面标签" aria-pressed={labels} onClick={()=>toggleLabels(!labels)}><Icon name="tag" size={16}/></button>
        <PlaneCoordinates id={id} state={state} selected={selected} names={names} disabled={disabled||!!active}
          mathWorker={mathWorker} frame={localFrame} change={setLocalFrame} create={d=>create([d])}/>
        <PlaneLabelMenu typography={typography} change={setTypography} ids={chosen.map(m=>m.id)} hasSelection={!!chosen.length} onAction={({type,scope})=>
          labelLayout(type,scope==='selected'?chosen:type==='share'?undefined:marks)}/>
      </div>
    </ViewHeader>
    {projectionTarget&&<div className="workspace-tools plane-projection-tools">
      <PlaneProjectionTools id={id} state={state} selected={selected} names={names} create={create}
        anchor={projectionTarget.anchor} close={()=>openProjection(undefined)}/>
    </div>}
    <div className="sheet-surface" ref={host}>
      <div className="sheet-paper" aria-hidden="true"><svg width="100%" height="100%">{paper}</svg></div>
      <PointPreview scene={scene} frame={frame} enabled={shown} revision={state.snapshot.revision}>{drag=>{
        const ink:PlaneGpuPrimitive[]=[];
        return <>
      <svg ref={drawing} width="100%" height="100%" aria-label="平面绘图区" data-rotating={rotating||undefined}
        data-publication-ready={ready} className={active?'drawing':''} onContextMenu={e=>e.preventDefault()}
        onPointerDown={down} onPointerMove={e=>update(e)} onPointerUp={e=>update(e,true)} onPointerCancel={()=>{clearHover();cancel();}} onLostPointerCapture={cancel}
        onPointerLeave={()=>{clearHover();cycle.clear();if(active)preview(null);}}>
        {paper}
        {base.svg}
        {sheetLabels.rows.filter(l=>!l.facesOnly||showFaces).map(l=>label(l.id,l.text,l.position,l.color,l.offset,l.direction,l.labelFontSize))}
        {points.map((original,i)=>{
          const p=drag&&original.id===drag[0]?{...original,position:drag[1]}:original;
          const [x,y]=screen(p.position),id=p.ownerId??p.id,r=(p.size??1)*5.2;
          return <g key={p.id} data-object={id} data-guide={i>=objects.points.length?'draft':undefined}>
            <circle data-guide="hit" cx={x} cy={y} r={r+5} fill="transparent"/>
            {highlight(id)&&!p.ownerId&&<g data-guide="selection" pointerEvents="none" fill="none">
              <circle cx={x} cy={y} r={r+3} stroke="var(--canvas)" strokeWidth={3.5}/>
              <circle cx={x} cy={y} r={r+3} stroke="var(--point-ink)" strokeWidth={1.5}/>
            </g>}
            {dot(ink,p,x,y,r,highlight(id)?.56:1)}
            {showMultiplicity&&p.multiplicity!==undefined&&p.multiplicity>=2&&Number.isSafeInteger(p.multiplicity)&&
              <text data-guide="multiplicity" pointerEvents="none" x={x+7} y={y+14} fontSize={13} fill="var(--point-ink)">×{p.multiplicity}</text>}
            {(styles.get(id)?.visible??p.labelVisible??true)&&label(id,p.label,p.position,p.color,p.labelOffset,undefined,p.labelFontSize)}</g>;
        })}
      </svg>
      <div ref={guides} className="sheet-guides" aria-hidden="true"/>
      <PlaneInk onGpu={setGpuActive} paused={!shown} frame={{items:ink,base:base.ink,history:base.dots,width,height,dark}}/>
        </>;
      }}</PointPreview>
      <div ref={choices} className="sheet-guides"/>
      <div ref={overlay} className="geometry-labels"/>
      <PlaneOrientation angle={camera.angle??0} flipped={!!camera.flipped} onAction={orient}
        rotating={rotating} snap={angleStep} setSnap={setAngleStep} toggleRotation={()=>{
          if(active)endTool();
          clearHover();cycle.clear();setRotating(!rotating);
        }}
        canAlign={!!ends} canCenter={!!targetPoint} hasPivot={!!axisPoint}/>
      <div className="sheet-zoom floating">
        <button title="放大" aria-label="放大平面" onClick={()=>zoom(.8)}><Icon name="plus" size={16}/></button>
        <button title="缩小" aria-label="缩小平面" onClick={()=>zoom(1.25)}><Icon name="minus" size={16}/></button>
        <button title="重置视角" aria-label="重置平面视角" onClick={()=>orient({type:'standard'})}><Icon name="reset" size={16}/></button>
      </div>
    </div>
    {pageLayer}
  </div>;
}
