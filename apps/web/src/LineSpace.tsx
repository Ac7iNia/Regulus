import {ViewLabelToggle} from './ViewLabelToggle';
import {CanvasDisplay} from './CanvasControls';
import type {ViewOptions} from '@projective3d/contracts';
import {isFamily,familyOf,summary} from './LineProperties';
import {numericFamily,numericSection} from './numericProjectiveView';
import {congruenceOf,parameterLines,parameterMarker} from './congruenceChart';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import type {ConstructionDefinition as Def,LineFamilyData as Family} from '@projective3d/contracts';
import type {DocumentSession,SessionState} from '@projective3d/document';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {LINE_GEOMETRY_IMPORT,familyName} from '@projective3d/basic/line-geometry';
import {buildDefinition,hasLibrary} from './toolkit';
import {bestSection,chartMarker,endpoints,memberInput,minors,samples,section,
  type Dot,type Row,type Sample,type Section} from './lineSpaceMath';
import type {SavedViews} from './workspaceViews';
import {LineBoard} from './LineBoard';
import {LineInspector,LineLink,LinePickerList,titles,type Panel} from './LineInspector';
import {LineConstructionControls,LineConstructions,useLineConstructions} from './LineConstructions';
import {SpecialKey,SpecialConstruction} from './SpecialConstruction';
import {displayPoint,displayModels,sectionGuides} from './specialCharts';
import {describeChart} from './lineCharts';
import {lineVisuals} from './lineVisual';
import type {WorkspaceScene} from './workspaceScene';
import {ComplexPlot,chartLayers} from './ComplexPlot';
import {LineToolbar} from './LineToolbar';
import type {HoverTargets} from './CursorObjectBadge';
import {Icon} from './Icon';
import {AxisGridControls,DrawingStart,ViewActions} from './ViewControls';
import {hoverSelect} from './wheelSelect';
import type {GridSnap,Viewport,PickCandidates} from '@projective3d/render';
import {LineAnalysis,ComplexPencil} from './LinePanels';
import {useLineStudy} from './useLineStudy';
import {MemberDrag} from './memberDrag';
import type {AtlasRequest,CardData} from './lineStudy';
import {chartOf,decode,inChart,type Candidate} from './lineAtlas';
import {hitColor} from './lineLayers';
import {type Guides3D} from './lineField';
import {toolOutput} from './viewToolState';
import {DrawingPrompt,WorkspaceDraftControls} from './WorkspaceSnap';
import {EditorHeader} from './ViewHeader';
import {Formula,MathText} from './Formula';
import {KleinPlot} from './KleinPlot';
import {objectType} from './objectTypes';
import {LinePreview,useGuides} from './LinePreview';
import {axisRole,memberRole,guideRoles,type Role} from './lineGuideStyles';
import './lineSpace.css';
export {LineProperties} from './LineProperties';

type Settings=NonNullable<SavedViews['lineSpace']>;
type Props=import('./LineMemberMark').LabelActions&{
  recallTool?:React.Ref<()=>boolean>;
  chooseCandidates?:PickCandidates;power?:import('@projective3d/contracts').PowerPreference;dark?:boolean;
  hoverTargets?:HoverTargets;
  isolation:ReadonlySet<string>|null;
  selectionTools(viewport:React.RefObject<Viewport|null>,focusable:boolean):ReactNode;
  lineView:ViewOptions;onLineView(view:ViewOptions):void;
  settings:Settings;configure(patch:Settings):void;
  focus:number;labelMove?:(id:string,offset:readonly [number,number])=>void;
  scene:WorkspaceScene;selection:readonly string[];previewStyle:boolean;
  setDragging(value:boolean):void;
  state:SessionState;selected:string|null;select(id:string|null):void;names:ReadonlyMap<string,string>;
  disabled:boolean;locked:ReadonlySet<string>;perform(action:(model:DocumentSession)=>void):void;
  preview(s:Guides3D):void;
};

function CutLabel({cut,basis}:{cut:Section;basis:readonly Row[]}){
  const name=(i:number)=>basis.length===6?'p_'+minors[i]:'b_'+(i+1);
  const fixed=basis.flatMap((_,i)=>[cut.i,cut.j,cut.k].includes(i)?[]:[name(i)+'='+(i===cut.h?1:0)]);
  return <Formula>{fixed.join(', ')}</Formula>;
}

const noHover=()=>null;
const ignoreHover=()=>()=>{};
const blank:string[]=[];
const modes={board:'自由画布',complex:'基准线丛',section:'Klein 截面'};
const complex=(f?:Family)=>f?.type==='complex'||f?.type==='special';
function ChartSelect({label,value,choices,describe,change}:{
  label:string;value:number;choices:number[];describe(i:number):string;change(i:number):void
}){
  return <span className="chart-select">
    <span aria-hidden="true"><MathText>{describe(value)}</MathText></span>
    <Icon name="down" size={12}/>
    <select ref={hoverSelect} aria-label={label} value={value} onChange={e=>change(+e.target.value)}>
      {choices.map(i=><option key={i} value={i}>{describe(i)}</option>)}
    </select>
  </span>;
}

export function LineSpace({state,isolation,selectionTools,lineView,onLineView,chooseCandidates,power,dark,extend,multiple,rename,hoverTargets,labelMove,selected,select:selectObject,focus,names,disabled,locked,perform,preview,settings,configure,scene,selection:selectedIds,previewStyle,setDragging,recallTool}:Props){
  const [panel,showPanel]=useState<Panel>();
  // A legend or an existing input link selects an object without adding it to a tool.
  const localSelection=useRef<string|null>(null);
  function select(id:string|null){
    localSelection.current=id;
    selectObject(id);
  }
  const hidden=useMemo(()=>isolation?[...settings.hidden??[],...state.definitions.filter(d=>!isolation.has(d.id)).map(d=>d.id)]:settings.hidden??blank,
    [isolation,settings.hidden,state.definitions]);
  const hiddenIds=useMemo(()=>new Set(hidden),[hidden]);
  function toggleLayer(id:string){
    configure({hidden:hiddenIds.has(id)?hidden.filter(x=>x!==id):[...hidden,id]});
  }
  const [familyId,setFamily]=useState(()=>settings.current??''),[lineId,setLine]=useState('');
  const hover=useSyncExternalStore(scene?.watchHover??ignoreHover,scene?.hover??noHover,noHover);
  const visual=useMemo(()=>lineVisuals(state,selectedIds??selected,hover,previewStyle,lineView?.labelFontSize),
    [state.definitions,state.results,state.defaultStyles,selectedIds,selected,hover,previewStyle,lineView?.labelFontSize]);
  const [draggingId,setDraggingId]=useState<string>();
  const [motion]=useState(()=>new MemberDrag(setDragging));
  const [released,hold]=useState<{id:string;candidate?:Candidate;section?:Sample;source:Def}>();
  const [sectionDrag,setSectionDrag]=useState<Sample>();
  const moving=!!draggingId||!!sectionDrag;
  const viewport=useRef<Viewport|null>(null);
  const [extent,setExtent]=useState(16);
  const [guideInput,showConstruction]=useState<{values:string[];fixed:readonly number[]}>();
  const [placing,startPoint]=useState(false),[anchor,setAnchor]=useState<Dot>();
  const [snap,setSnap]=useState<GridSnap>('none');
  const lastSnap=useRef<GridSnap>('minor');
  function toggleSnap(){
    if(snap==='none')setSnap(lastSnap.current);
    else{lastSnap.current=snap;setSnap('none');}
  }
  const mode=settings.mode??'board';
  const display={grid:settings.grid??true,axes:settings.axes??(mode==='complex'),labels:settings.labels??true};
  const perspective=settings.projection?settings.projection==='perspective':mode==='complex';
  const [caution,warn]=useState(false);
  const [unnamed,setUnnamed]=useState(false);
  const [repeat,setRepeat]=useState<Record<string,boolean>>({point:true});
  const body=useRef<HTMLDivElement>(null);
  const [range,zoom]=useState(2),[density,setDensity]=useState(12),[show,showSamples]=useState(false);
  const [pose,resetPose]=useState(0);
  const [quadChart,setQuadChart]=useState(0),[quadT,setQuadT]=useState(.5);
  const [slice,setSlice]=useState<Section>(),[chosen,highlight]=useState<Sample>();
  const [active,move]=useState<Candidate>();
  const [conditions,setConditions]=useState<string[]>([]),[analysis,chooseItems]=useState<string[]>([]);
  const [test,setTest]=useState<string[]>();
  const {guides,update}=useGuides();
  const name=(id:string)=>names.get(id)??state.definitions.find(o=>o.id===id)?.name??id;
  const option=(id:string)=>({id,name:name(id)});
  const link=(id:string,remove?:()=>void)=><LineLink id={id} key={id} name={name(id)} state={state} visual={visual}
    choose={()=>select(id)} remove={remove}/>;
  const objects=useMemo(()=>{
    const lines:AtlasRequest['lines']=[],families:AtlasRequest['families']=[];
    for(const {id,internal} of state.definitions){
      if(internal)continue;
      const r=state.results.get(id);
      if(r?.status!=='valid'||r.value.approximate)continue;
      const v=r.value;
      if(v.lineFamily)families.push({id,family:v.lineFamily});
      else if((v.kind==='line'||v.kind==='segment')&&v.points.length>=2)lines.push({id,points:[v.points[0],v.points[1]]});
    }
    return {lines,families};
  },[state.results,state.definitions]);
  const families=state.definitions.filter(isFamily).filter(d=>!d.internal),bases=objects.families.filter(o=>complex(o.family));
  const base=bases.find(o=>o.id===settings.base)??(!settings.base?bases[0]:undefined);
  const baseId=mode==='complex'?base?.id??'':'';
  const slots=base?.family.type==='special'?4:8,stored=settings.slot??0,slot=stored>=8?stored:stored%slots;
  const charts=Array.from({length:16},(_,i)=>i).filter(i=>i<slots||i>=8);
  const model=baseId&&base?.family.type==='special'?settings.specialModel??'fiber':undefined;
  const displayModel=model??settings.generalModel??'standard';
  const request=useMemo<AtlasRequest>(()=>{
    const ids=new Set(objects.lines.map(o=>o.id));
    const probes=conditions.filter(id=>ids.has(id));
    for(const o of objects.families)if(o.family.type!=='klein')ids.add(o.id);
    return {lines:objects.lines,families:objects.families,base:baseId,slot,
      probes,selection:analysis.filter(id=>ids.has(id)),test};
  },[objects,baseId,slot,conditions,analysis,test]);
  const {probes,selection}=request;
  const [locate,reveal]=useState<{id:string}>();
  const {study,pending}=useLineStudy(request,moving);
  useLayoutEffect(()=>motion.setBusy(pending||state.pending),[motion,pending,state.pending,state.results]);
  // Keep the final position on screen while the exact document and its
  // independently scheduled atlas catch up. Undo or redefinition invalidates it.
  const waiting=released&&!moving&&!active&&(pending||state.pending)&&state.definitions.includes(released.source)?released:undefined;
  useEffect(()=>{if(released&&!waiting)hold(undefined);},[released,waiting]);
  const d=mode==='complex'?families.find(t=>t.id===baseId):families.find(t=>t.id===familyId)??families[0];
  const f=d&&familyOf(state,d.id),card=study?.cards.find(t=>t.id===d?.id);
  const line=state.definitions.find(t=>t.id===lineId);
  const enabled=hasLibrary(state.imports,LINE_GEOMETRY_IMPORT)&&(!disabled||moving);
  const approximate=d&&!state.pending&&!state.error?numericFamily(state.results.get(d.id)):undefined;
  const congruence=d&&congruenceOf(state.results.get(d.id));
  const sectionPreview=useMemo(()=>numericSection(approximate),[approximate]);
  const basis=f?.preview?.basis??sectionPreview?.basis;
  const cut=useMemo(()=>basis&&basis.length>=4&&slice&&Math.max(slice.i,slice.j,slice.k)<basis.length?slice:bestSection(basis??[]),[basis,slice]);
  const hiddenSection=mode==='section'&&!!d&&hiddenIds.has(d.id);
  const data=useMemo(()=>{
    if(mode!=='section'||hiddenSection)return;
    if(congruence)return samples({parametric:parameterLines(congruence)},cut,density,range);
    if(!basis)return;
    const source=f&&f.dimension>0?f:sectionPreview&&{preview:sectionPreview};
    if(source)return samples(source,cut,density,range,quadChart,quadT);
  },[mode,hiddenSection,f,congruence,basis,sectionPreview,cut,density,range,quadChart,quadT]);
  const result=line&&state.results.get(line.id);
  const hovered=mode==='section'&&hover&&!hiddenIds.has(hover)&&basis&&visual(hover).hovered&&card?.inside.includes(hover)?state.results.get(hover):undefined;
  const hoverPoint=data?.parametric&&hover&&!hiddenIds.has(hover)&&state.definitions.some(t=>t.id===hover&&t.inputs[0]===d?.id)
    ?parameterMarker(state.results.get(hover)):hovered?.status==='valid'&&basis?chartMarker(basis,cut,hovered.display,hovered.value.plucker,data?.quadratic?{chart:quadChart,t:quadT}:undefined):undefined;
  const pts=result?.status==='valid'?result.display:null;
  const paramMarker=data?.parametric&&!hiddenIds.has(lineId)&&line?.inputs[0]===d?.id?parameterMarker(result):undefined;
  const marker=sectionDrag??waiting?.section??chosen??paramMarker??(mode==='section'&&!hiddenIds.has(lineId)&&card?.inside.includes(lineId)&&basis&&result?.status==='valid'?chartMarker(basis,cut,pts,result.value.plucker,data?.quadratic?{chart:quadChart,t:quadT}:undefined):undefined);
  const canMove=enabled&&!chosen&&line&&d&&line.tool.package===LINE_GEOMETRY_IMPORT.package&&
    ['SectionLine','SectionLineKlein','PencilMember','ConicMember','PlaneMember','CongruenceLine'].includes(line.tool.name)&&
    !locked.has(line.id)&&line.inputs.length===1&&line.inputs[0]===d.id&&!line.parameters.expressions&&
    !!line.parameters.scalars?.every(s=>/^-?\d+(?:[./]\d+)?$/.test(s))&&
    (!line.tool.name.startsWith('SectionLine')||[cut.i,cut.j,cut.k].every((n,i)=>Number(line.parameters.scalars?.[i])===n+1));

  useEffect(()=>{
    const next=state.definitions.find(t=>t.id===selected);
    const external=localSelection.current!==selected;
    localSelection.current=null;
    if(!next){setLine('');return;}
    if(external)acceptInput(next.id);
    move(undefined);setAnchor(undefined);
    if(isFamily(next)){
      setFamily(next.id);setLine('');
      if(mode==='board'&&congruenceOf(state.results.get(next.id)))configure({mode:'section',current:next.id});
      else if(mode!=='complex'&&next.id!==settings.current)configure({current:next.id});
    }
    else if(next.kind==='line'||next.kind==='segment'){
      setLine(next.id);
      if(mode==='section'&&families.some(p=>p.id===next.inputs[0]))setFamily(next.inputs[0]);
    }else setLine('');
    highlight(undefined);
  },[selected,focus]);
  useEffect(()=>{
    if(!focus||!selected)return;
    reveal({id:selected});
    if(state.definitions.find(o=>o.id===selected)?.kind==='kleinQuadric')configure({mode:'section',current:selected});
  },[focus]);
  function clearDrag(){setDraggingId(undefined);setSectionDrag(undefined);move(undefined);}
  function abortDrag(){motion.cancel();clearDrag();}
  useLayoutEffect(()=>()=>motion.cancel(),[motion,mode,baseId,slot,displayModel]);
  useEffect(()=>{clearDrag();hold(undefined);setAnchor(undefined);highlight(undefined);},[mode,baseId,slot,displayModel]);
  useEffect(()=>{if(panel==='special'&&!model)showPanel(undefined);},[panel,model]);
  useLayoutEffect(()=>showConstruction(undefined),[panel,baseId,slot,displayModel]);
  useEffect(()=>{
    if(!motion.active){clearDrag();setAnchor(undefined);highlight(undefined);}
  },[motion,state.results]);
  useEffect(()=>{startPoint(false);showPanel(undefined);},[mode]);
  useEffect(()=>{
    const args=line?.parameters.scalars;
    const basis=d&&familyOf(state,d.id)?.preview?.basis;
    if(basis&&line?.inputs[0]===d?.id&&line?.tool.name.startsWith('SectionLine')&&args){
      const [i,j,k]=args.slice(0,3).map(s=>Number(s)-1);
      if(new Set([i,j,k]).size===3&&[i,j,k].every(n=>Number.isInteger(n)&&n>=0&&n<basis.length)){
        const auto=bestSection(basis);
        setSlice(i===auto.i&&j===auto.j&&k===auto.k?undefined:section(basis,i,j,k));return;
      }
    }
    setSlice(undefined);
  },[familyId,lineId,!!basis]);
  useEffect(()=>{highlight(undefined);},[basis,congruence,slice,hiddenSection,quadChart,quadT,range,density]);

  const lastGuides=useRef<string>('');
  useEffect(()=>{
    const out:Guides3D={segments:[],faces:[]};
    function add(p:Row|null|undefined,role:Role,color?:string){
      const pair=p&&endpoints(p);
      if(!pair)return;
      out.segments.push({id:'@line-space/'+out.segments.length,guide:true,endpoints:pair,extent:'line',...guides[role],...color&&{color}});
    }
    if(f||approximate&&!hiddenSection||data?.parametric){
      f?.axes.forEach((a,i)=>add(a.preview,axisRole(i)));
      f?.members.forEach((a,i)=>add(a.preview,memberRole(i)));
      approximate?.axes?.forEach((p,i)=>add(p,axisRole(i)));
      approximate?.members?.forEach((p,i)=>add(p,memberRole(i)));
      if(show&&data){
        const step=Math.max(1,Math.ceil(data.list.length/(density*2)));
        data.list.forEach((p,i)=>{if(i%step===0)add(p.p,'samples');});
      }
    }
    if(study&&probes.length){
      const shown=new Set(state.snapshot.segments.map(s=>s.id));
      for(const id of study.hits??[])if(shown.has(id)&&!probes.includes(id))add(study.points[id],'samples',hitColor);
      for(const id of probes)if(shown.has(id))add(study.points[id],'candidate');
    }
    if(model&&card?.chart&&panel==='special'&&guideInput&&!pending){
      const {values,fixed}=guideInput;
      for(const p of sectionGuides(card.chart,model,values,fixed,extent))add(p,fixed.length===3?'candidate':'samples');
    }
    // Empty/unchanged guide sets must not cause all cameras to rebuild.
    const signature=out.faces.length||out.segments.length?JSON.stringify(out):'';
    if(lastGuides.current!==signature){lastGuides.current=signature;preview(out);}
  },[f,approximate,hiddenSection,show,data,density,preview,guides,study,state.snapshot,probes,
    model,card,panel,guideInput,extent,pending]);
  // The pointer may be several frames ahead of the accepted dependency result.
  // Keep its GPU instance moving without waiting for either worker.
  useLayoutEffect(()=>{
    const held=state.pending?waiting:undefined;
    const p=mode==='section'?(sectionDrag??held?.section??chosen)?.p:(active??held?.candidate)?.p;
    const pair=p&&endpoints(p);
    const id=sectionDrag?lineId:draggingId??held?.id;
    const style=id?visual(id):guides.candidate;
    scene.setLinePreview(pair?{id:'@line-space/cursor',guide:true,endpoints:pair,extent:'line',
      color:style.color,size:style.size,lineStyle:style.lineStyle}:undefined,id);
  },[mode,sectionDrag,chosen,active,draggingId,lineId,scene,visual,guides,state.pending,waiting]);
  useLayoutEffect(()=>()=>scene.setLinePreview(),[scene]);
  const [createdInput,setCreatedInput]=useState<{id:string;tool:string}>();
  function create(op:string,inputs:string[],args:string[]=[],pin=false,intersection?:[string,string],feed=false){
    if(!enabled)return;
    perform(m=>{
      const defs:Def[]=[];
      const find=(id:string)=>m.document.definitions.find(o=>o.id===id)!;
      function make(tool:string,sources:Def[],scalars:string[]=[]){
        const list=buildDefinition(tool,sources,scalars,[...m.document.definitions,...defs]);
        defs.push(...list);return list[0];
      }
      const src=inputs.map(find);
      let result:Def;
      if(intersection)result=make(op,[make('IntersectFamilies',intersection.map(find))],args);
      else if(op==='@span'||op==='@basis'){
        const sets=src.filter(isFamily),lines=src.filter(t=>!isFamily(t));
        if(op==='@basis'&&lines.length===5&&study?.span?.constraints.length===1)result=make('ComplexThrough',lines);
        else{
          if(!sets.length)result=make(['','','LineSpan1','LineSpan','LineSpan2','LineSpan3'][lines.length],lines);
          else{
            result=sets[0];
            for(const next of [...sets.slice(1),...lines])result=make(isFamily(next)?'LineSpan4':'LineSpan5',[result,next]);
          }
          if(op==='@basis'&&(study?.span?.constraints.length??0)>1)result=make('ContainingComplex',[result],['1','2','1','1']);
        }
      }else if(op==='@baseTransversals'){
        result=make('IntersectFamilies',[src[0],make('SpecialComplex',[src[1]])]);
      }else if(op==='ParameterJoin'||op==='ParameterPlane'){
        result=make(op,src,[String(slot)]);
      }else if(op==='@trace'){
        const t=make(probes.length===4?'Transversals':'Transversals'+probes.length,probes.map(find));
        result=d?.kind==='lineFamily'?make('IntersectFamilies',[find(d.id),t]):t;
      }else result=make(op,src,args);
      m.change(doc=>doc.add(toolOutput(defs,!!action&&unnamed)));
      if(feed){
        setCreatedInput({id:result.id,tool:drawing.tool.id});
        return;
      }
      select(result.id);
      if(action&&!repeat[action])tool(false);
      else if(panel==='construct')drawing.reset();
      else if(action==='trace')setConditions([]);
      else if(action==='analysis')chooseItems([]);
      move(undefined);
      if(pin)configure({mode:'complex',base:result.id,slot:0,current:result.id});
      else if(op==='KleinQuadric')configure({mode:'section'});
    });
  }
  function editable(id:string,tool:string){
    const l=state.definitions.find(t=>t.id===id);
    return !!l&&enabled&&!locked.has(id)&&l.tool.package===LINE_GEOMETRY_IMPORT.package&&l.tool.name===tool&&
      l.inputs.length===1&&!l.parameters.expressions&&!!l.parameters.scalars?.every(s=>/^-?\d+(?:[./]\d+)?$/.test(s))&&
      (tool!=='ComplexMember'||l.inputs[0]===baseId&&Number(l.parameters.scalars[3])===slot);
  }
  function changeBase(args:string[],key:symbol){
    if(!d||!editable(d.id,'ContainingComplex'))return;
    perform(m=>m.change(doc=>{
      const h=doc.definitions.find(v=>v.id===d.id);
      if(h&&h.inputs[0]===d.inputs[0]&&h.tool.name==='ContainingComplex'&&!h.parameters.expressions)
        doc.redefine(h.id,{...h,parameters:{scalars:args}},key);
    }));
  }
  function choose(p:Candidate,key?:symbol,id?:string,phase?:'drag'|'end'){
    const l=id&&state.definitions.find(d=>d.id===id);
    if(!key||!l||l.inputs[0]!==p.owner||!editable(l.id,p.id)){
      if(phase)abortDrag();else move(p);
      return;
    }
    if(phase==='drag'){
      setDraggingId(l.id);move(p);
      // A leaf in a base chart is already represented by the cursor and its
      // matching world line. Other charts may show it in several families.
      if(mode!=='complex'||motion.active||selection.length||probes.length||
        selected===l.id||state.planeViews?.length||state.definitions.some(d=>d.inputs.includes(l.id))||
        state.pageTexts?.some(t=>t.references?.some(r=>r.id===l.id)))
        perform(m=>motion.move(m,l,key,p.args));
      return;
    }
    clearDrag();
    perform(m=>{
      const next=motion.finish(m,l,key,p.args);
      if(next)hold({id:next.id,candidate:p,source:next});
    });
  }
  function open(c:CardData){
    showPanel(undefined);setFamily(c.id);select(c.id);
    configure(complex(c.family)?{mode:'complex',base:c.id,slot:0}:{mode:'section'});
  }
  function take(sample?:Sample,key?:symbol,live=false){
    if(!d||!data||!sample||!enabled||d.kind!=='kleinQuadric'&&d.kind!=='lineFamily'){abortDrag();return;}
    const input=memberInput(d.kind,data,sample);
    if(!input){abortDrag();return;}
    if(!key){create(input.id,[d.id],input.args);return;}
    if(!line||!canMove||line.tool.name!==input.id){abortDrag();return;}
    if(live){
      setSectionDrag(sample);
      perform(m=>motion.move(m,line,key,input.args));
    }else{
      clearDrag();
      perform(m=>{
        const next=motion.finish(m,line,key,input.args);
        if(next)hold({id:next.id,section:sample,source:next});
      });
    }
  }
  const coord=(i:number)=>(basis?.length===6?'p'+minors[i]:'b'+(i+1)).replace(/\d/g,n=>'₀₁₂₃₄₅₆₇₈₉'[+n]);
  const memberKinds=useMemo(()=>mode==='board'?new Map(state.definitions.map(d=>[d.id,objectType(d,state.results.get(d.id))])):undefined,
    [mode,state.definitions,state.results]);
  const flat=!!data?.parametric||!!basis&&!f?.quadratic&&!data?.quadratic&&basis.length<=3;
  const ids=objects.lines.map(l=>l.id);
  const drawn=useMemo(()=>new Set(mode==='board'?study?.cards.flatMap(c=>
    !hiddenIds.has(c.id)&&chartOf(c)&&!complex(c.family)?c.inside.filter(id=>study.points[id]&&decode(c,study.points[id]!)):[]):[]),[mode,study,hiddenIds]);
  const layers=useMemo(()=>study&&card&&mode==='complex'?chartLayers(card,study):[],[study,card,mode]);
  const inspect=panel==='construct'||panel==='analysis'||panel==='trace';
  const ready=enabled&&!moving&&!pending&&!state.pending;
  const stage=mode==='complex'&&card?.chart;
  const showChart=!!stage&&placing;
  const members=useMemo(()=>card?.inside.filter(id=>(card.finiteMask?.[id]??0)&(1<<slot)),[card,slot]);
  // A global selection can come from a different viewport. Never give an
  // invisible object (or a partly visible group) a local destructive action.
  const targets=selectedIds?.length?selectedIds:selected?[selected]:blank;
  const selectionVisible=targets.length>0&&targets.every(id=>{
    if(hiddenIds.has(id))return false;
    if(mode==='board')return !!study&&(ids.includes(id)||study.cards.some(c=>c.id===id&&c.family.type!=='klein'));
    if(mode==='complex')return !!stage&&(members?.includes(id)||layers.some(l=>l.id===id&&!l.error));
    return !!data&&!!(basis||data.parametric)&&(id===d?.id||id===lineId&&!!marker&&!chosen);
  });
  const drawing=useLineConstructions({state,selectedIds:selectedIds??blank,baseId,active:panel==='construct',create,name,enabled:ready,members});
  const inline=!!stage&&(drawing.active&&drawing.acceptsLine||panel==='trace'&&probes.length<5||panel==='analysis'&&selection.length<5);
  const accept=panel==='construct'?drawing.accepts:panel==='trace'?
    (id:string)=>ids.includes(id)&&!probes.includes(id)&&probes.length<5:panel==='analysis'?
    (id:string)=>selection.length<5&&!selection.includes(id)&&(ids.includes(id)||objects.families.some(f=>f.id===id)):undefined;
  // Keep earlier picks while the new line is evaluated. Only the current
  // tool may consume it, after both the document and the atlas are ready.
  useLayoutEffect(()=>{
    if(!createdInput)return;
    if(!inline||createdInput.tool!==drawing.tool.id){setCreatedInput(undefined);return;}
    if(state.pending||pending||!ready)return;
    setCreatedInput(undefined);
    if(accept?.(createdInput.id))acceptInput(createdInput.id);
  },[createdInput,inline,drawing,ready,pending,state.pending]);
  useLayoutEffect(()=>{
    setAnchor(undefined);move(undefined);setCreatedInput(undefined);
  },[panel,baseId,slot,displayModel,drawing.tool.id]);
  const action=drawing.active?drawing.action:showChart?'point':panel==='special'||panel==='trace'||panel==='analysis'?panel:undefined;
  const back=(showChart||inline)&&anchor?()=>{setAnchor(undefined);move(undefined);}:drawing.active?drawing.back:
    action==='trace'&&probes.length?()=>setConditions(probes.slice(0,-1)):
    action==='analysis'&&selection.length?()=>chooseItems(selection.slice(0,-1)):undefined;
  const hint=inline&&anchor?'确定高度':drawing.active?drawing.hint:showChart?caution?'请稍微旋转视角再定位':anchor?'确定高度':'确定水平位置':
    action==='special'?'输入参数并选择构造':action==='trace'?'点选直线添加相交条件':'点选直线加入分析';
  const outside=mode==='complex'&&selected&&card&&ids.includes(selected)&&!pending&&!card.error&&!card.inside.includes(selected);
  function pick(id:string){
    select(id);
    acceptInput(id);
  }
  function acceptInput(id:string){
    if(panel==='construct')drawing.pick(id);
    if(panel==='analysis'&&selection.length<5&&!selection.includes(id)&&
      (ids.includes(id)||objects.families.some(o=>o.id===id&&o.family.type!=='klein')))chooseItems([...selection,id]);
    if(panel==='trace'&&ids.includes(id)&&probes.length<5&&!probes.includes(id))setConditions([...probes,id]);
  }
  const labelActions=action?{}:{extend,multiple,rename};
  const shared={labelActions,locked,labelMove:enabled&&!action?labelMove:undefined,selected,pick,name,editable,choose,visual,abortDrag,draggingId:draggingId??waiting?.id,color:guides.candidate.color};
  const plotted=mode==='section'&&!!data;
  const canProject=!!stage||plotted&&!flat;
  const chartMask=stage?card?.finiteMask?.[lineId]:undefined;
  const blocked=layers.reduce((mask,l)=>hiddenIds.has(l.id)?mask:mask|(study?.centers?.[l.id]??0),0);
  const recommend=blocked&(1<<slot)?charts.find(i=>!(blocked&(1<<i))&&(!chartMask||chartMask&(1<<i))):undefined;
  const outsideChart=chartMask!==undefined&&!(chartMask&(1<<slot));
  const alternate=outsideChart&&chartMask?charts.find(i=>chartMask&(1<<i)):undefined;
  const chartValue=card?.chart&&active&&(showChart||inline||active.owner===card.id)?inChart(card,active.p):
    !outsideChart&&card&&lineId&&card.inside.includes(lineId)&&study?.points[lineId]?inChart(card,study.points[lineId]!):undefined;
  const coordinates=chartValue&&displayPoint(chartValue,displayModel);
  const symbols=displayModels[displayModel].axes.join(',');
  const originChart=line?.tool.name==='ComplexMember'&&line.inputs[0]===baseId?Number(line.parameters.scalars?.[3]):undefined;
  const currentChart=f&&describeChart(f,slot);
  function tool(on:boolean){
    setAnchor(undefined);move(undefined);highlight(undefined);setCreatedInput(undefined);startPoint(on);showPanel(undefined);
    body.current?.focus({preventScroll:true});
  }
  function toggle(next:Panel){
    if(placing&&(next==='analysis'||next==='trace'||next==='special'||next==='construct'))tool(false);
    body.current?.focus({preventScroll:true});
    showPanel(panel===next?undefined:next);
  }
  function escape(){
    if(draggingId||sectionDrag)abortDrag();
    else if(inline&&anchor){setAnchor(undefined);move(undefined);}
    else if(panel)showPanel(undefined);
    else if(anchor){setAnchor(undefined);move(undefined);}
    else if(placing)tool(false);
    else if(chosen||active){move(undefined);highlight(undefined);}
    else select(null);
  }
  function place(m:Candidate,basePoint?:Dot){
    if(!ready||m.owner!==baseId)return;
    if(basePoint){setAnchor(basePoint);move(m);return;}
    if(!anchor)return;
    setAnchor(undefined);move(undefined);
    create(m.id,[m.owner],m.args,false,undefined,inline);
  }
  function hoverAt(id?:string,x=0,y=0){
    const rect=body.current?.getBoundingClientRect();
    hoverTargets?.get('line-space')?.(id&&rect?{id,x:x-rect.left,y:y-rect.top}:null);
  }
  useLayoutEffect(()=>{hoverAt();},[mode,baseId,slot,panel,displayModel,hidden,state.definitions]);
  const side=(id:Panel,content:ReactNode)=><section className="line-panel-page property-scroll" hidden={id!==panel}>
    <div className="line-panel-body property-group">{content}</div>
  </section>;
  function changeMode(value:keyof typeof modes){
    configure(value==='complex'?{mode:value,base:complex(f)?d?.id:settings.base??base?.id}:{mode:value});
  }
  const navOptions=mode==='complex'?bases.map(b=>b.id):families.map(o=>o.id);
  const shortName=d&&name(d.id);
  const createDefault=()=>create('LineComplex',[],['0','0','1','-1','0','0'],true);
  const newKlein=<button disabled={!enabled} onClick={()=>create('KleinQuadric',[])}>新建 Klein 二次超曲面</button>;
  const layersButton=<button className="icon-button" title={titles.display} aria-label={titles.display} aria-pressed={panel==='display'} onClick={()=>toggle('display')}><Icon name="frame" size={17}/></button>;
  const displayPanel=side('display',<>
          {mode==='complex'&&base&&<>
            <label className="field-label chart-picker">参数图
              <ChartSelect label="参数图" value={slot} choices={charts} change={slot=>configure({slot})}
                describe={i=>'图 '+i+' | '+describeChart(base.family,i).label}/>
            </label>
            <div className="line-bar">
              <Formula>{'π_U(L)=[1:'+symbols.replaceAll(',',':')+']'}</Formula>
              <Formula>{currentChart?.minor?currentChart.minor+'≠0':'B(U,L)≠0'}</Formula>
            </div>
            {lineId&&card?.inside.includes(lineId)&&<div className="line-bar">
              {link(lineId)}{coordinates?<Formula>{'('+symbols+')≈('+[coordinates.x,coordinates.y,coordinates.z].map(v=>Number(v.toPrecision(5))).join(', ')+')'}</Formula>:model&&chartMask===0?'轴线不对应唯一的参数点.':'当前图中没有可显示的有限坐标.'}
              {alternate!==undefined&&alternate!==originChart&&<button onClick={()=>configure({slot:alternate})}>切到图 {alternate}</button>}
              {originChart!==undefined&&Number.isInteger(originChart)&&originChart>=0&&charts.includes(originChart)&&originChart!==slot&&
                <button onClick={()=>configure({slot:originChart})}>回到创建图 {originChart}</button>}
            </div>}
            {d&&editable(d.id,'ContainingComplex')&&d.parameters.scalars&&
              <ComplexPencil name={name(d.inputs[0])} args={d.parameters.scalars} commit={changeBase}/>}
          </>}
          {mode==='section'&&data&&<>
            {data.quadratic&&<section className="line-section-settings">
              <label className="field-label">双平面参数图
                <ChartSelect label="双平面参数图" value={quadChart} choices={[0,1,2]} change={setQuadChart}
                  describe={i=>'zxy'[i]+' = 0, '+'zxy'[i]+' = 1'}/>
              </label>
              <label className="field-label">t = {quadT}
                <input aria-label="二次线丛截面 t" type="range" min={-4} max={4} step={.125} value={quadT}
                  onChange={e=>setQuadT(+e.target.value)}/>
              </label>
              <Formula>{['(s,t,0), (u,v,1)','(0,s,t), (1,u,v)','(s,0,t), (u,1,v)'][quadChart]}</Formula>
            </section>}
            {!flat&&!data.quadratic&&basis&&<section className="line-section-settings">
              <strong>{slice?'自定义截面坐标':'自动选择截面坐标'}</strong>
              <div className="line-bar">
                {['横轴','纵轴','高度'].map((label,axis)=><label key={axis}>{label}
                  <ChartSelect label={'截面'+label} value={[cut.i,cut.j,cut.k][axis]} choices={basis.map((_,i)=>i)} describe={coord} change={value=>{
                    const next=[cut.i,cut.j,cut.k],index=next.indexOf(value);
                    if(index>=0)next[index]=next[axis];
                    next[axis]=value;
                    setSlice(section(basis,next[0],next[1],next[2]));
                  }}/>
                </label>)}
                <button onClick={()=>setSlice(undefined)}>自动选择</button>
              </div>
              <CutLabel cut={cut} basis={basis}/>
            </section>}
            {flat&&basis&&<Formula>{basis.length===2?'[b_1:1]':'[b_1:b_2:1]'}</Formula>}
            <label className="field-label">在 3D 视图中显示采样直线<input type="checkbox" checked={show} onChange={e=>showSamples(e.target.checked)}/></label>
            <label className="field-label">采样密度<input aria-label="采样密度" type="range" min={6} max={28} step={2} value={density} onChange={e=>setDensity(+e.target.value)}/></label>
          </>}
          {mode==='board'&&<div className="line-card-index">
            {study?.cards.filter(c=>c.family.type!=='klein'&&!hiddenIds.has(c.id)).map(c=><button key={c.id} aria-pressed={d?.id===c.id} onClick={()=>{setFamily(c.id);select(c.id);reveal({id:c.id});}}>
              <Formula>{name(c.id)}</Formula> | {familyName(c.family)}<Icon name="focus" size={15}/></button>)}
          </div>}
        </>);
  function drawingKey(e:React.KeyboardEvent){
    if(e.nativeEvent.isComposing||e.defaultPrevented)return;
    if(e.key==='Escape'){e.stopPropagation();e.preventDefault();escape();return;}
    if((e.target as Element).closest('input,textarea,select,[contenteditable]'))return;
    if(e.key==='Enter'&&drawing.active&&drawing.direct&&drawing.ready&&!(e.target as Element).closest('button')){
      e.preventDefault();e.stopPropagation();drawing.submit();return;
    }
    if(e.key==='Backspace'&&back){e.stopPropagation();e.preventDefault();back();return;}
    if(action&&e.key.toLowerCase()==='r'&&!e.altKey&&!e.metaKey&&!e.ctrlKey){
      e.preventDefault();e.stopPropagation();
      if(!e.repeat)setRepeat(prev=>({...prev,[action]:!prev[action]}));
    }
  }
  return <>
    <EditorHeader className="view-corner line-space-header" fallback={<><Icon name="projective" size={16}/>直线空间</>}>
      <DrawingStart visible={canProject} label="直线空间投影" value={perspective?'perspective':'orthographic'}
        change={projection=>configure({projection})} tools={<LineToolbar complex={mode==='complex'} special={!!model} base={!!stage}
        recallTool={enabled&&!moving?recallTool:null}
        active={drawing.active?drawing.tool.id:showChart?'point':panel??null} panel={toggle}
        point={on=>tool(on&&!!stage&&enabled)}
        start={next=>{tool(false);drawing.change(next);showPanel('construct');}}/>}/>
      <select ref={hoverSelect} className="line-mode" aria-label="直线空间模式" title="切换直线空间模式" value={mode}
        onChange={e=>changeMode(e.target.value as keyof typeof modes)}>
        {Object.entries(modes).map(([v,t])=><option value={v} key={v}>{t}</option>)}
      </select>
      {navOptions.length>0&&<label className="line-subject" title={(mode==='complex'?'固定基准线丛':'当前直线族')+(d?' | '+shortName:'')}>
        {mode==='complex'&&<Icon name="lock" size={13}/>}
        <span>{approximate&&'≈ '}{shortName?<Formula>{shortName}</Formula>:'选择线丛'}</span><Icon name="down" size={12}/>
        <select ref={hoverSelect} aria-label={mode==='complex'?'基准线丛':'直线族'} value={d?.id??''} onChange={e=>{
          const id=e.target.value;
          if(mode==='complex')configure({base:id,slot:0});
          else{setFamily(id);setLine('');configure({current:id,...congruenceOf(state.results.get(id))&&{mode:'section'}});reveal({id});}
          select(id);move(undefined);setAnchor(undefined);
        }}>
          {!d&&<option value="">选择线丛</option>}
          {navOptions.map(id=>{
            const exact=familyOf(state,id);
            const result=state.results.get(id);
            return <option key={id} value={id}>{name(id)} | {exact?familyName(exact):congruenceOf(result)?'参数线汇':
              result?.status==='valid'&&result.value.algebraicCongruence?'代数线汇':numericFamily(result)?'≈ 直线族':'未定义'}</option>;
          })}
        </select>
      </label>}
      {action?<DrawingPrompt toolKey={action} onKeyDown={drawingKey}>
        <span role="status"><MathText>{hint}</MathText></span>
        {drawing.active&&<LineConstructionControls {...drawing}/>}
        <WorkspaceDraftControls unnamed={unnamed} toggleUnnamed={()=>setUnnamed(v=>!v)}
          mode={repeat[action]?'repeat':'once'} modes={['once','repeat']}
          setMode={v=>setRepeat(prev=>({...prev,[action]:v==='repeat'}))} back={back}
          enabled={showChart||inline?snap!=='none':undefined} toggle={toggleSnap}
          snapTitle="参数网格捕捉, 按住 Alt 临时关闭"/>
        <button aria-label="取消作图" title="取消作图 (Esc)" onClick={()=>tool(false)}><Icon name="close" size={17}/></button>
      </DrawingPrompt>:mode==='section'&&chosen?<DrawingPrompt toolKey="member">
          <span>{data?.parametric?'参数 ':approximate?'≈ ':('第 '+chosen.branch+' 个分支上的点 ')}<Formula>{'('+[chosen.x,chosen.y,...flat?[]:[chosen.z]].map(x=>Number(x.toFixed(4))).join(', ')+')'}</Formula>{!endpoints(chosen.p)&&', 无法在 3D 视图中预览'}</span>
          <button disabled={!ready} className="line-primary" onClick={()=>take(chosen)}>提取直线</button>
          <button aria-label="取消预览" onClick={()=>highlight(undefined)}><Icon name="close" size={15}/></button>
        </DrawingPrompt>:mode!=='section'&&active&&!showChart&&!draggingId?<DrawingPrompt toolKey="member">
          <span><Formula>{name(active.owner)}</Formula> 中的参数 <Formula>{'('+(stage&&coordinates?[coordinates.x,coordinates.y,coordinates.z].map(x=>Number(x.toPrecision(5))).join(', '):active.args.slice(0,active.id==='ComplexMember'?3:4).join(', '))+')'}</Formula>{!endpoints(active.p)&&', 无法在 3D 视图中预览'}</span>
          <button disabled={!ready} className="line-primary" onClick={()=>create(active.id,[active.owner],active.args)}>提取直线</button>
          <button aria-label="取消预览" onClick={()=>move(undefined)}><Icon name="close" size={15}/></button>
        </DrawingPrompt>:selectionVisible&&selectionTools(viewport,!!stage)}
      <div className="line-quick" role="group" aria-label="直线空间显示设置">
        {!stage&&layersButton}
        <button className="icon-button" title="预览样式" aria-label="预览样式" aria-pressed={panel==='style'} onClick={()=>toggle('style')}><Icon name="palette" size={17}/></button>
      </div>
      <div className="line-view-tools">
        {stage?<CanvasDisplay chart disabled={disabled} snap={snap} setSnap={setSnap}
          view={{...lineView,axes:display.axes,plane:display.grid,labels:display.labels}}
          onView={next=>{
            if(next.axes!==display.axes)configure({axes:next.axes});
            else if(next.plane!==display.grid)configure({grid:next.plane});
            else if(next.labels!==display.labels)configure({labels:next.labels});
            else onLineView(next);
          }}/>:<>
          {plotted&&<AxisGridControls axes={display.axes} grid={display.grid} gridClassName="line-grid-controls"
            setSnap={setSnap} toggleAxes={()=>configure({axes:!display.axes})}
            toggleGrid={()=>configure({grid:!display.grid})}/>}
          <ViewLabelToggle visible={display.labels} toggle={()=>configure({labels:!display.labels})}/>
        </>}
      </div>
    </EditorHeader>
    <div className="line-space" data-selection-visible={selectionVisible||undefined} ref={body} tabIndex={-1} onPointerDownCapture={e=>{
      if(!(e.target as Element).closest('button,input,select,summary,label'))body.current?.focus({preventScroll:true});
    }} onKeyDown={drawingKey}>
      <div className="line-stage" data-mode={mode} onPointerLeave={()=>hoverAt()} onPointerDownCapture={()=>hoverAt()} onWheelCapture={()=>hoverAt()}
        onPointerMoveCapture={e=>{
          const target=e.target as Element;
          if(target.closest('.complex-plot'))return;
          const hit=target.closest<HTMLElement>('[data-member],[data-family],[data-rename-object],[data-section-layer],[data-layer]')?.dataset;
          const id=hit?.member||hit?.family||hit?.renameObject||(hit?.sectionLayer!==undefined?d?.id:hit?.layer);
          hoverAt(!e.buttons&&id&&(!drawing.active||drawing.accepts(id))?id:undefined,e.clientX,e.clientY);
        }}>
        {study&&mode==='board'&&<LineBoard {...shared} memberType={id=>memberKinds?.get(id)??'line'} hidden={hidden} labels={display.labels} study={study} current={d?.id??''} preview={active??waiting?.candidate}
          locate={locate} setCurrent={id=>{setFamily(id);if(settings.current!==id)configure({current:id});}} open={open} anchors={selection}
          layout={settings.layout??{}} save={layout=>configure({layout})} loose={ids.filter(id=>!drawn.has(id)&&!hiddenIds.has(id))}/>}
        {mode==='board'&&!families.some(t=>t.kind==='lineFamily')&&!ids.length&&!pending&&<div className="line-empty">
          <button disabled={!enabled} onClick={createDefault}>创建基准线丛</button>{newKlein}
        </div>}
        {mode==='board'&&d&&congruence&&!objects.families.length&&!ids.length&&!pending&&<div className="line-empty">
          <button onClick={()=>configure({mode:'section',current:d.id})}>查看参数线汇 <Formula>{name(d.id)}</Formula></button>
        </div>}
        {mode==='complex'&&study&&card?.chart&&<ComplexPlot {...shared}
          viewport={viewport} dark={dark} power={power} chooseCandidates={chooseCandidates} lineView={lineView}
          onHoverTarget={hit=>hoverTargets?.get('line-space')?.(hit)}
          resize={setExtent} selection={selectedIds} previewStyle={previewStyle} hover={hover}
          definition={id=>state.definitions.find(d=>d.id===id)}
          inline={inline} extract={id=>create('IntersectFamilies',[baseId,id])}
          attach={p=>{move(undefined);setAnchor(undefined);create(p.id,p.intersection??[p.owner],p.args,false,p.intersection,inline);}} accept={accept} draft={drawing.draft} model={displayModel} select={select} openTrace={()=>toggle('trace')} base={card} study={study} slot={slot}
          active={active??waiting?.candidate} layers={layers} hidden={hidden} placing={placing} anchor={anchor} place={place} ready={ready}
          clear={()=>{move(undefined);if(!placing&&!inline)select(null);}} warn={warn}
          {...display} perspective={perspective} extent={extent} snap={snap} inspect={inspect} openDisplay={()=>toggle('display')}/>}
        {stage&&<SpecialKey model={displayModel} closeLayers={()=>showPanel(undefined)} layers={layersButton} recommend={recommend} jump={slot=>configure({slot})} slot={slot} point={coordinates} axis={!!model&&chartMask===0&&!active}
          alternate={!active?alternate:undefined} switchChart={slot=>configure({slot})}
          change={value=>{abortDrag();setAnchor(undefined);
            configure(value==='standard'||value==='symmetric'?{generalModel:value}:{specialModel:value});}}>
          {panel==='display'&&displayPanel}
        </SpecialKey>}
        {mode==='complex'&&!base&&!state.pending&&<div className="line-empty">
          <strong>{settings.base&&families.some(o=>o.id===settings.base)?'基准线丛暂不可用':'选择一个线丛作为基准'}</strong>
          <button disabled={!enabled} onClick={createDefault}>创建线丛 p₁₄ = p₂₃</button>
          {ids.length>0&&<button onClick={()=>toggle('analysis')}>从已有直线选取</button>}
        </div>}
        {mode==='complex'&&base&&!pending&&card&&!card.chart&&<div className="line-empty">
          <span>当前线丛没有可用的实参数图.</span>
        </div>}
        {mode==='section'&&data&&(basis||data.parametric)&&<>
          <KleinPlot member={lineId&&!chosen?{...labelActions,id:lineId,style:visual(lineId),label:display.labels?name(lineId):undefined,
            select:pick,labelMove:locked.has(lineId)?undefined:shared.labelMove}:undefined} key={pose+'-'+familyId} data={data} range={range} point={marker} flat={flat}
            hoverPoint={hoverPoint} hoverColor={hover?visual(hover).color:undefined}
            axes={display.axes} grid={display.grid} perspective={perspective&&!flat} visual={visual(d!.id)}
            selectFamily={()=>pick(d!.id)} previewMove={(sample,key)=>sample&&key?take(sample,key,true):abortDrag()}
            color={lineId&&!chosen?visual(lineId).color:guides.candidate.color} immovable={!chosen&&!!line&&locked.has(line.id)}
            labels={data.parametric?['u','v']:data.quadratic?['s','u','v']:flat?[coord(0),coord(1)]:[cut.i,cut.j,cut.k].map(coord)} pick={highlight} move={canMove?take:undefined}/>
          <ViewActions step={2} zoom={factor=>zoom(r=>Math.max(.125,Math.min(128,r/factor)))}
            resetTitle="重置取景" resetLabel="重置直线空间取景" reset={()=>{zoom(2);resetPose(s=>s+1);}}/>
        </>}
        {hiddenSection&&d&&<div className="line-empty">
          <strong><Formula>{name(d.id)}</Formula> 已在直线空间中隐藏</strong>
          <button onClick={()=>toggleLayer(d.id)}>显示 <Formula>{name(d.id)}</Formula></button>
        </div>}
        {mode==='section'&&!hiddenSection&&!data&&!state.pending&&<div className="line-empty">
          {d?<><strong>{shortName&&<Formula>{shortName}</Formula>} {f?summary(f):approximate?'≈ 直线族':'暂不可用'}</strong>
            {!basis&&<span>无可用实参数图</span>}
            </>:newKlein}
        </div>}
        {!showChart&&!active&&!chosen&&<div className="line-notice">
          {study?.warning??(card?.error||layers.some(l=>l.error&&!hiddenIds.has(l.id))?'部分关系超出当前的精确计算范围.':!enabled&&!disabled?'请先导入 basic':
            outside?<button onClick={()=>{if(!probes.includes(selected)&&probes.length<5)setConditions([...probes,selected]);showPanel('trace');}}>
              <Formula>{name(selected)}</Formula> 不属于基准线丛. 查看与它相交的直线</button>:
            inspect?null:
            data?.quadratic&&!data.list.length?'未采到孤立实根':null)}
        </div>}
        <LineInspector panel={panel} show={showPanel} toolId={drawing.tool.id} toolTitle={drawing.tool.label} embedded={!!stage&&panel==='display'||drawing.active&&drawing.direct}>
        {side('construct',<LineConstructions {...drawing}/>)}
        {side('special',model&&card&&<SpecialConstruction key={baseId+'-'+slot+'-'+model} model={model}
          slot={slot} frame={card.frame} ready={ready} preview={showConstruction}
          create={(op,args)=>{showConstruction(undefined);create(op,[baseId],args);}}/>)}
        {side('analysis',<>
          {study&&<LineAnalysis link={link} createLine={hasLibrary(state.imports,PROJECTIVE_IMPORT)} selected={selected} study={study} lineIds={ids} name={name} selection={selection}
            options={[...ids,...objects.families.filter(o=>o.family.type!=='klein').map(o=>o.id)].map(option)} setSelection={chooseItems}
            create={create} enabled={enabled&&!moving} pending={!moving&&(pending||state.pending)} test={setTest}/>}
        </>)}
        {side('style',<>
          <LinePreview guides={guides} update={update} roles={guideRoles(f?.axes.length??approximate?.axes?.length??0,f?.members.length??approximate?.members?.length??0,!!data||!!probes.length,f?.type==='special')}/>
        </>)}
        {side('trace',<>
          {probes.length<5&&<LinePickerList available={ids.filter(id=>!probes.includes(id))} selected={selected}
            name={name} state={state} visual={visual} add={id=>setConditions([...probes,id])}/>}
          {probes.length>0&&<h4>相交条件</h4>}
          <div className="line-bar">
            {probes.map(id=>link(id,()=>setConditions(probes.filter(v=>v!==id))))}
            {probes.length>0&&<button disabled={!ready||!!card?.error} onClick={()=>create('@trace',[])}>提取交集</button>}
            {!!probes.length&&<button onClick={()=>setConditions([])}>清空</button>}
          </div>
          {(!pending||moving)&&card?.trace&&<p>{card.trace.dimension<0?'没有成员同时满足这些相交条件.':'满足条件的成员构成'+familyName(card.trace)+'.'}</p>}
          {(!pending||moving)&&study?.hits?.some(id=>!probes.includes(id))&&<>
            <h4>满足条件的已有直线</h4>
            <div className="line-bar">{study.hits.filter(id=>!probes.includes(id)).map(id=>link(id))}</div>
          </>}
        </>)}
        {!stage&&displayPanel}
        </LineInspector>
      </div>
    </div>
  </>;
}
