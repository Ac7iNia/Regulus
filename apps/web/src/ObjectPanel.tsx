import {DependencyInputs,type RewireProps} from './DependencyInputs';
import {inputCaption} from './workspaceRewire';
import {hasDrawing,hasWorldDrawing,lineSpaceLayer} from './selectionIds';
import {AlgebraResult,type BranchAction} from './AlgebraResult';
import {quadricType} from './quadricTypes';
import {conicSummary} from './conicTypes';
import {CommonFactors} from './CommonFactors';
import {CopyButton,CopyOptions,ObjectCopy,useCopyCoordinates} from './ObjectCopy';
import {homogeneousRows} from './exportLoci';
import {editLine,lineFields,worldPlucker} from './lineCoordinates';
import {cubicTypeName,directions as cubicDirections,legacyCubicDefinition} from '@projective3d/basic/twisted-cubic';
import {usePrecision} from './Precision';
import {centers,catalogNumber} from '@projective3d/basic/triangle';
import {rootScope} from './isolatedRoot';
import {Formula,MathText,RootDefinition,RootInterval} from './Formula';
import {fixedPoint} from '@projective3d/basic/tetrahedron';
import {exactNumber} from './MatrixEditor';
import {apexLabel} from './specialTetrahedra';
import {LabelRename,RenameObject,CardMatrix,ParameterFields} from './ObjectFields';
import {relationKind} from '@projective3d/basic';
import {SectionDetails,SurfaceDetails,SystemComponents} from './SectionDetails';
import {ChartNonreal,PlaneComponentDetails,SpaceComponentDetails,SingularityDetails} from './AlgebraicProperties';
import {EquationRepresentation,InfinityDirections,LinearDirectionFocus,LineRepresentation,ParametricRepresentation,VectorRepresentation} from './EquationViews';
import {AlgebraicDiagnosticsView,useAlgebraicDiagnostics,type AlgebraicAction} from './AlgebraicDiagnostics';
import {TriangleMetrics} from './TriangleMetrics';
import {descriptor} from './toolkit';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {objectStyleDefaults,objectGlyphType as objectType,objectTypeLabel} from './objectTypes';
import {frameCenter} from '@projective3d/document';
import {StyleControls,globalStyleReset,styleFields} from './StyleControls';
import {DisplayRange} from './DisplayRange';
import {SurfaceClip} from './SurfaceClip';
import type {SectionEditor} from './SurfaceSectionControls';
import {DifferentialData,IntrinsicData} from './DifferentialData';
import {PropertyDetails,PropertyBookmarks,PropertyMemory,basicTab,styleTab,materialTab} from './PropertyBookmarks';
import {MathBlock,PropAccordion,PropDrawer,PropFootnote,PropRow} from './PropertyPrimitives';
import {MaterialProperties} from './MaterialProperties';
import {SphereProperties} from './SphereProperties';
import {hasSurfaceMaterial} from './memberStyles';
import {PartStyles,type PartActions} from './PartStyles';
import {DependencyGraph} from './DependencyCanvas';
import {SliderPlayer,SliderTrack,type TickHandler} from './SliderPlayer';
import {EditorHeader} from './ViewHeader';
import {directSliders,displayStatus,isSlider,piText} from './objectBranches';
import {useEffect,useMemo,useState,useRef,type ReactNode} from 'react';
import type { ConstructionDefinition, ConstructionResult, EvaluationTiming, ExactComplexInput,ViewOptions } from '@projective3d/contracts';
import {nativePartKey} from '@projective3d/contracts';
import type { SessionState } from '@projective3d/document';
import { differentialCommands,expressionTools,objectColors,kindNames,readableExpressions } from '@projective3d/basic';
import type {PersonalChoice} from './personalSelection';
import {personalOutput} from '@projective3d/document';
import {compatibleKind,sameLibrary} from '@projective3d/library';
const tuple=(items:readonly ExactComplexInput[])=>'('+items.map(exactNumber).join(', ')+')';
const elapsedText=(ms:number)=>ms<.1?'< 0.1 ms':ms<1000?ms.toFixed(1)+' ms':(ms/1000).toFixed(2)+' s';
function directionComponent(axis:string,re:number,im:number,precision:number){
  const number=(v:number)=>String(Number(v.toPrecision(precision))).replace(/e(-?\d+)/,'\\cdot 10^{$1}');
  const imaginary=im?(im<0?'-':re?'+':'')+number(Math.abs(im))+'i':'';
  return 'd_{'+axis+'}\\approx '+(re||!im?number(re):'')+imaginary;
}
export function resultLabel(r:ConstructionResult|undefined,precision:number):string{
  if(!r)return '计算中';if(r.status!=='valid')return r.reason;
  if(r.value.lieSphere||r.value.sphereFamily)return r.displayReason?displayStatus(r)??'':'';
  if(r.value.list||r.value.planeComponents||r.value.spaceComponents)return displayStatus(r)??'';
  if(r.value.precision?.tier==='certified-numeric'&&
    (r.value.cutLocus||r.value.conjugate||r.value.conjugateLocus||r.value.geodesic||r.value.vectorField||r.value.flowVector))return '';
  if(r.value.matrix)return r.value.matrix.dimension?'量纲 L^'+r.value.matrix.dimension:'';
  if(r.value.vector){
    const {components,dimension}=r.value.vector;
    const entries=components.map(exactNumber);
    return '⟨'+entries.join(', ')+'⟩'+(dimension===1?'':' · L^'+dimension);
  }
  if(r.value.scalar){
    const {exact,piFactor,approximation,dimension}=r.value.scalar;
    if(r.value.scalar.angleCosine&&approximation!==null)
      return (exact||piFactor?'':'≈ ')+Number((approximation*180/Math.PI).toPrecision(precision))+'°';
    const n=approximation===null?'':String(Number(approximation.toPrecision(precision)));
    const unit=dimension?' · L^'+dimension:'';
    const symbolic=exact??(piFactor?piText(piFactor):'');
    return (symbolic&&symbolic.length<36?symbolic+(n&&symbolic!==n?' ≈ '+n:''):n?'≈ '+n:symbolic)+unit;
  }
  if(r.value.measure){
    const {value:[re,im],dimension,approximation}=r.value.measure;
    const exact=im==='0'?re:re+' + ('+im+')i',unit=dimension?' · L^'+dimension:'';
    if(exact.length>48&&im==='0'&&approximation!==null)return '≈ '+Number(approximation.toPrecision(precision))+unit;
    return exact+unit+(im==='0'&&approximation!==null&&re!==String(approximation)?' ≈ '+Number(approximation.toPrecision(precision)):'');
  }
  if(!r.display)return displayStatus(r)??'当前不可显示';
  if(r.value.tracedCurve?.parameter==='slider')return '数值预览, 在滑动条首末格之间连续取样';
  if(r.value.kind==='point')return (r.value.approximate?'≈ ':'')+'('+r.display[0].map(n=>Number(n.toPrecision(precision))).join(', ')+')'+(r.value.multiplicity&&r.value.multiplicity>1?' , 重数 '+r.value.multiplicity:'');
  if(r.sphere)return (r.value.approximate?'r ≈ ':'r = ')+Number(r.sphere.radius.toPrecision(precision));
  return r.value.precision?.tier==='certified-numeric'?'≈':r.value.approximate?'数值预览':'';
}
export type DetachAction={label:string;reason?:string;run():void;onlyFreeze?:boolean;freeze?():void;freezeSlot?(i:number):(()=>void)|undefined};
type ExpressionHandler=(d:ConstructionDefinition,values:string[])=>void;
const tabs=[
  basicTab,['construction','构造与依赖','dependencies'],styleTab,materialTab,['label','标签','tag']
] as const;
export type AlgebraicPanelProps={
  revision:number;
  paused:boolean;
  extract(source:ConstructionDefinition,value:NonNullable<Extract<ConstructionResult,{status:'valid'}>['value']>,revision:number,action:AlgebraicAction,chosen?:readonly number[]):void;
};
type PanelProps=RewireProps&{
  partActions?:PartActions;selectionPanel?:ReactNode;
  section?:SectionEditor;
  algebraic?:AlgebraicPanelProps;
  onBranch?:(source:ConstructionDefinition,...args:Parameters<BranchAction>)=>void;
  names:ReadonlyMap<string,string>;notation:ViewOptions['frameNotation'];personal:PersonalChoice[];
  detachSlot?(id:string,slot:number):void;
  detach?:DetachAction;onTick:TickHandler;onExpressions:ExpressionHandler;basicAction?:ReactNode;extra?:ReactNode;worksheetAction?:ReactNode;
  frameData?:{frameName:string;coordinates:readonly ExactComplexInput[];vector?:boolean};
  state:SessionState;object?:ConstructionDefinition;dragging:boolean;pinned:boolean;
  pin(id?:string):void;onDependencies(id:string):void;onLocate?(id:string):void;
  onDelete(id:string):void;onRedefine(d:ConstructionDefinition,key?:symbol):void;onRename(id:string,name:string):void;
};

export function ObjectPanel({state,object:d,personal,selectionPanel,...props}:PanelProps){
  const [trail,setTrail]=useState<string[]>([]);
  const prevId=useRef<string|undefined>(undefined);
  const steppingBack=useRef(false);
  useEffect(()=>{
    const id=d?.id;
    if(steppingBack.current){
      steppingBack.current=false;
      prevId.current=id;
      return;
    }
    const previous=prevId.current;
    if(previous&&previous!==id){
      setTrail(list=>(list[list.length-1]===previous?list:[...list.slice(-19),previous]));
    }
    prevId.current=id;
  },[d?.id]);
  const validIds=useMemo(()=>new Set(state.definitions.map(o=>o.id)),[state.definitions]);
  const backId=useMemo(()=>{
    for(let i=trail.length-1;i>=0;i--){
      const candidate=trail[i];
      if(candidate!==d?.id&&validIds.has(candidate))return candidate;
    }
    return undefined;
  },[trail,d?.id,validIds]);
  const backDef=backId?state.definitions.find(o=>o.id===backId):undefined;
  const backAction=backDef&&props.onLocate?{
    name:props.names.get(backDef.id)??backDef.name,
    run(){
      steppingBack.current=true;
      setTrail(list=>{
        const idx=list.lastIndexOf(backDef.id);
        return idx>=0?list.slice(0,idx):[];
      });
      props.onLocate!(backDef.id);
    }
  }:undefined;
  return <section className="properties" aria-label="属性">
    <PropertyMemory>
    {d?<ObjectCopy key={d.id} definition={d} definitions={state.definitions}
      result={state.results.get(d.id)} disabled={state.pending||props.dragging}>
      <Properties {...props} back={backAction} onBranch={state.pending||props.dragging?undefined:props.onBranch}
        styles={state.defaultStyles} definition={d} definitions={state.definitions} results={state.results}
        frameId={state.frameId} custom={personal.find(c=>sameLibrary(d.tool,c.tool.library))}
        result={state.results.get(d.id)} timing={state.timings?.get(d.id)} defaults={objectStyleDefaults(d,state)}
      />
    </ObjectCopy>:selectionPanel??<>
      <EditorHeader className="property-heading" fallback="属性"/>
      <div className="property-empty">未选择对象</div>
    </>}
    </PropertyMemory>
  </section>;
}

type PropertyProps=Omit<PanelProps,'state'|'object'|'personal'>&{
  definition:ConstructionDefinition;definitions:readonly ConstructionDefinition[];frameId?:string;
  custom?:PersonalChoice;defaults?:ConstructionDefinition['appearance'];result?:ConstructionResult;
  styles:SessionState['defaultStyles'];results:SessionState['results'];timing?:EvaluationTiming;
  back?:{name:string;run():void};
};
function MemberPath({path}:{path:string}){
  const [state,set]=useState<'ready'|'copied'|'manual'>('ready');
  useEffect(()=>{
    if(state!=='copied')return;
    const timer=window.setTimeout(()=>set('ready'),1500);
    return ()=>window.clearTimeout(timer);
  },[state]);
  async function copy(){
    try{await navigator.clipboard.writeText(path);set('copied');}
    catch{set('manual');}
  }
  const label=state==='copied'?'已复制 '+path:'复制成员路径 '+path;
  return <div className="property-row">
    <span>成员路径</span>
    {state==='manual'?<input aria-label="手动复制成员路径" autoFocus readOnly value={path}
      onFocus={e=>e.currentTarget.select()} onBlur={()=>set('ready')}/>:
      <button type="button" className="name-field" aria-label={label} title={label} onClick={copy}>
        <Formula>{path}</Formula><Icon name={state==='copied'?'check':'copy'} size={13}/>
      </button>}
  </div>;
}

function Properties({frameId,frameData,back,names,onBranch,notation,custom,detach,detachSlot,registry,rewire,onTick,onExpressions,basicAction,extra,algebraic,worksheetAction,section,partActions,definition:d,defaults,result,results,timing,
  definitions,dragging,onDelete,onRedefine,onRename,pinned,pin,onDependencies,onLocate,styles}:PropertyProps){
    const [editing,edit]=useState(false);
    const [rename,setRename]=useState<{x:number;y:number}>();
    const detachPanel=useRef<HTMLDialogElement>(null);
    const [detachSession,nextDetach]=useState(0);
    useCopyCoordinates('frame',frameData?.coordinates,frameData?.frameName);
    const title=names.get(d.id)??d.name;
    const key=nativePartKey(d);
    const host=key&&definitions.find(o=>o.id===d.inputs[0]);
    const path=host&&host.name&&host.name+'.'+key;
    const drawable=hasDrawing(d.kind);
    const labelSize=d.appearance?.labelFontSize;
    const labelVisible=d.appearance?.labelVisible??defaults?.labelVisible??d.kind==='point';
    const glyph=objectType(d,result);
    const surface=hasSurfaceMaterial(d)&&glyph!=='liePoint'&&glyph!=='lieInfinity';
    const layer=lineSpaceLayer(d.kind);
    const choices=layer?tabs.slice(0,3):!drawable?tabs.slice(0,2):surface?tabs:tabs.filter(([key])=>key!=='material');
    const affine=d.tool.name==='Point'&&d.parameters.coordinates?.[3]==='1'&&d.parameters.coordinates.every(c=>typeof c==='string');
    const onlyCommon=result?.status==='valid'&&result.value.split?.status==='shared'&&d.appearance?.intersectionView==='common';
    const parts=result?.status==='valid'&&!onlyCommon?result.sampledMap?.parts:undefined;
    const displayName=(d:ConstructionDefinition)=>d.internal?inputCaption(d):names.get(d.id)??d.name;
    const fixedFields=d.tool.name==='FixedSystem'?d.parameters.scalars?.map((_,i)=>'方程 '+(i+1)):
      /^Fixed(Line|Curve|Cubic|Surface)Section$/.test(d.tool.name)?[
        ...'xyzw'.split('').map(x=>x+(d.tool.name==='FixedSurfaceSection'?'(u,v)':'(t)')),'截面方程',
        ...(d.tool.name==='FixedSurfaceSection'?['u min','u max','v min','v max']:[])]:
      /^Fixed(Bary(Implicit)?|Homogeneous)(Curve|Surface)$/.test(d.tool.name)?descriptor(d.tool.name.slice(5))?.fields:undefined;
    const linear=d.tool.package==='projective3d.basic'&&/^Linear(Matrix|Vector|Point|Scalar|List|Surface)$/.test(d.tool.name);
    const meta=d.tool.package.startsWith('projective3d.personal.')?undefined:descriptor(d.tool.name);
    const output=custom&&personalOutput(custom.tool,d.tool);
    const apex=apexLabel(d);
    const inputs=apex?(['point','point','point'] as const):linear?undefined:['PolygonArea','Polygon'].includes(d.tool.name)?d.inputs.map(()=>'point' as const):custom?.tool.args.map(a=>a.kind)??meta?.inputs;
    const scalarLabels=meta?.fields??(d.tool.name==='Curve'?['x(t)','y(t)','z(t)','t min','t max']:d.tool.name==='Surface'?['x(u,v)','y(u,v)','z(u,v)','u min','u max','v min','v max']:d.tool.name==='SphereRadius'?['半径']:meta?.branches||d.tool.name.startsWith('Intersect')?['分支']:['PointOnPlane','PointOnPolygon','PolygonPoint'].includes(d.tool.name)?['u','v']:['t']);
    const boundFrame=d.parameters.expressions&&d.inputs.map(id=>definitions.find(o=>o.id===id)).find(o=>o?.kind==='tetrahedron');
    const currentFrame=!boundFrame||boundFrame.id===frameId;
    const formulas=readableExpressions(d,definitions,linear?0:meta?.inputs.length??0,notation,currentFrame?names:undefined);
    const slider=result?.status==='valid'?result.value.slider:undefined;
    const drivers=useMemo(()=>directSliders(d,definitions,results),[d,definitions,results]);
    const tool=d.tool.name;
    const intrinsic=meta&&[meta.kind,...meta.inputs].some(k=>k==='metric'||k==='tensor');
    const flags=[...d.parameters.metricSignature==='nondegenerate'?['nondegenerate']:[],
      ...tool==='ExpMapZero'&&!formulas?.length&&!d.parameters.scalars?.length?['0']:[],
      ...d.parameters.geodesicParam==='arcLength'?['arcLength']:[],
      ...d.parameters.precisionMode?[d.parameters.precisionMode]:[],
      ...d.parameters.odeSolver?[d.parameters.odeSolver]:[]];
    const values=apex?undefined:d.parameters.tensorRank?[...d.parameters.tensorRank.map(String),...formulas??d.parameters.scalars??[]]:affine?d.parameters.coordinates!.slice(0,3).map(String):linear?formulas:formulas??d.parameters.scalars;
    const lineLabels=lineFields(d);
    const labels=linear?['表达式']:tool==='Point'?['x','y','z']:tool==='Slider'?scalarLabels:fixedFields??lineLabels??
      (values&&!d.parameters.shape?values.map((_,i)=>scalarLabels[i]??(tool==='Tensor'?'分量'+(i-1):'参数 '+(i+1))):[]);
    const valid=result?.status==='valid'?result:undefined;
    const coverage=valid?.sampledMap?.coverage;
    const value=valid?.value;
    const conic=value&&conicSummary(value);
    const isCurveAlgebraic=d.kind==='curve'||d.kind==='circle';
    const isSurfaceAlgebraic=d.kind==='surface'||d.kind==='quadric'||d.kind==='sphere';
    const diag=useAlgebraicDiagnostics({
      objectId:d.id,value,revision:algebraic?.revision??0,paused:algebraic?.paused??dragging,
      enabled:!!(algebraic&&value),eager:isCurveAlgebraic
    });
    const diagReport=diag.active?.report;
    const diagSectionRow=diagReport?.rows.find(([label])=>label==='无穷远截面')?.[1];
    const syncCubicDirs=useMemo(()=>value?.cubic?.affineType?cubicDirections(value.cubic).map((b,i)=>({...b,index:i+1})):undefined,[value?.cubic]);
    const curveDirs=isCurveAlgebraic?(diagReport?.directions?.length?diagReport.directions:syncCubicDirs):undefined;
    const curveDirStatus=isCurveAlgebraic&&!curveDirs?.length?diagSectionRow:undefined;
    const surfaceSection=isSurfaceAlgebraic?diagSectionRow:undefined;
    const hiddenDiagRows=surfaceSection||curveDirStatus?['无穷远截面'] as const:undefined;
    const faces=value?.quartic&&[...'xyzw'].filter((_,i)=>value.quartic!.terms.every(t=>t.powers[i]>0));
    const rows=value&&homogeneousRows(value);
    const plucker=value?worldPlucker(value):undefined;
    const lineHandled=d.kind==='line'||d.kind==='segment';
    const vectorHandled=!!value?.vector&&!value.vectorField&&!value.previewVector;
    const editable=values&&values.length>0&&!d.parameters.shape;
    const centerIndex=meta?.command==='TriangleCenter'?catalogNumber(values?.[0]??'',false):undefined;
    const centerName=centerIndex?centers.find(e=>e.index===centerIndex)?.name:undefined;
    const type=objectTypeLabel(d,result,apex??centerName??(d.parameters.literal?'独立'+kindNames[d.kind]:meta?.label));
    const rootSource=value&&(value.conic||['sphere','quadric','plane','circle'].includes(d.kind))?
      [value.coefficients,value.plane,value.coordinates,value.center,[value.radiusSquared],value.conic?.dual].join():'';
    const rootLabel=rootScope(rootSource).format;
    const systemRoots=value?.system?.charts.flatMap(chart=>chart.roots);
    const exactPoint=d.kind==='point'&&value?.coordinates&&!value.approximate;
    const emptySingular=meta?.command==='SingularPoints'&&value?.list?.items.length===0&&!valid?.displayReason;
    const precision=usePrecision();
    const rawLabel=value?.symbolicComplex||value?.algebra||value?.matrixForms?'':value?.symbolic?
      tool==='Symbol'?'':'待代入 '+value.symbolic.ids.map(id=>names.get(id)??definitions.find(x=>x.id===id)?.name??'?').join(', ')
      :emptySingular?'没有孤立奇点':meta?.command==='ComponentLine'&&valid?.displayReason==='non-real'?'非实直线':resultLabel(result,precision);
    const directValue=valid?.display&&editable&&!formulas&&(tool==='VectorComponents'||tool==='SphereRadius');
    const status=exactPoint&&valid?.display?
      (!value?.singularity&&!value?.multiplicityScope&&value?.multiplicity&&value.multiplicity>1?'重数 '+value.multiplicity:''):
      valid?.sphere||vectorHandled||directValue||tool==='Scalar'&&formulas?.[0]===rawLabel||rawLabel===type?'':rawLabel;
    const worldParameters=['HomogeneousPoint','HomogeneousPlane','QuadricForm'].includes(tool)&&editable;
    const statusLine=status?<div className={'object-state'+(result&&!valid?' invalid':'')} role="status">
      {valid&&value?.scalar?<Formula>{status}</Formula>:<MathText>{status}</MathText>}</div>:null;
    const inputsToShow=inputs?.length?d.inputs.slice(0,inputs.length):formulas?[]:d.inputs;
    const operands=inputsToShow.map((id,i)=>{
      const object=definitions.find(o=>o.id===id),member=d.parameters.inputMembers?.[i];
      return (object?displayName(object):'?')+(member?'.'+member:'');
    });
    const command=meta?.command??tool;
    const summaryCommand=apex??(tool.startsWith('MapImage')?'Transform':tool.startsWith('MapStrictImage')?'Image':
      tool.startsWith('MapPreimage')?'Preimage':tool==='MapMatrix'?'WorldMatrix':
      tool.startsWith('ProjectiveMap')?'WorldProjectiveMap':command.startsWith('BaryTransform')?'Transform':
      command!=='TransformChart'&&command.startsWith('Transform')?'WorldTransform':command==='LineDirection'?'Line':command);
    // Named inputs occupy the first slots. readableExpressions already resolves
    // later expression references (including renamed slider variables).
    const argumentsToShow=[...operands,...(editable?values:[]),...flags];
    const location=tool==='PointOnQuadric'?'二次曲面上点':tool==='PointOnSurface'?'曲面上点':'仿射坐标定位';
    const construction=d.parameters.realChart?location+' ('+argumentsToShow.join(', ')+')':
      (linear||tool==='Scalar')&&formulas?.length===1?formulas[0]:
      legacyCubicDefinition(d.tool,operands)??(custom?.alias??summaryCommand)+'('+argumentsToShow.join(', ')+')';
    const editor=!d.worksheet&&editable&&!(exactPoint&&fixedPoint(d))&&<ParameterFields key={JSON.stringify(values)} tool={tool} labels={labels} values={values} disabled={dragging}
      onApply={next=>intrinsic?onExpressions(d,[...next,...flags]):lineLabels?onRedefine(editLine(d,next,definitions)):linear||expressionTools.includes(tool)||differentialCommands.has(command)&&!!d.parameters.expressions||affine?onExpressions(d,next):parameters({scalars:next})}/>;
    const compactEditor=!!editor&&(intrinsic||!!operands.length)&&!!meta?.scalars;
    const editorInView=!compactEditor&&(tool==='PluckerLine'||tool==='BaryLine'||vectorHandled&&(tool==='VectorComponents'||tool==='BaryVector'));
    const appearance=(patch:Partial<NonNullable<ConstructionDefinition['appearance']>>,key?:symbol)=>onRedefine({...d,appearance:{...d.appearance,...patch}},key);
    const hasPartStyles=!!partActions&&(d.kind==='tetrahedron'||d.kind==='pentahedron'||d.kind==='triangle'||d.kind==='polygon');
    const center=frameCenter(results,frameId);
    const showRange=styleFields(d.kind).range;
    const upstreamRefs=useMemo(()=>{
      const seen=new Set<string>(),items:ConstructionDefinition[]=[];
      for(const id of [...d.inputs,...(boundFrame?[boundFrame.id]:[])]){
        if(id===d.id||seen.has(id))continue;
        const target=definitions.find(o=>o.id===id);
        if(target&&!target.internal){seen.add(id);items.push(target);}
      }
      return items;
    },[d.id,d.inputs,boundFrame,definitions]);
    const wholeStyle=<>
      {hasWorldDrawing(d.kind,result)&&<label className="layer-row">显示对象
        <input type="checkbox" checked={d.appearance?.visible!==false} disabled={dragging} onChange={e=>appearance({visible:e.target.checked})}/>
      </label>}
      <StyleControls traceId={d.id} frameCenter={center} key={d.id} kind={d.kind} tool={d.tool.name} value={d.appearance} defaults={defaults} disabled={dragging}
        lineSurface={!value?.lineFamily||value.lineFamily.dimension>=2} lieSphere={value?.lieSphere} hideRange={!hasPartStyles} hideReset={!hasPartStyles}
        onChange={appearance} onReset={()=>appearance(globalStyleReset)}/>
    </>;
    const parameters=(patch:Partial<ConstructionDefinition['parameters']>)=>onRedefine({...d,parameters:{...d.parameters,...patch}});
    return <>
      <EditorHeader className="property-heading" fallback="属性">
        {back?<button type="button" className="back-object" aria-label={'返回 '+back.name} title={'返回 '+back.name}
          disabled={dragging} onClick={back.run}><Icon name="left" size={14}/></button>:<Icon name="right" size={13}/>}
        <ObjectGlyph kind={glyph} color={d.appearance?.color??defaults?.color??objectColors[d.kind]}/>
        <span className="object-name" title={title} data-rename-object={d.id} onPointerDown={e=>e.stopPropagation()}><Formula>{title}</Formula></span>
        <div className="card-actions">
          <button type="button" aria-label={'重命名 '+title} title="重命名 (F2)" disabled={dragging}
            onClick={e=>{
              const rect=e.currentTarget.getBoundingClientRect();
              setRename({x:rect.left,y:rect.bottom+16});
            }}><Icon name="edit" size={15}/></button>
          <CopyButton/>
          <button className="delete-object" aria-label={'删除 '+title} title="同时删除依赖对象, 可撤销" disabled={dragging}
            onClick={()=>onDelete(d.id)}><Icon name="trash" size={15}/></button>
          <button className="pin" aria-label="固定属性" aria-pressed={pinned} title={pinned?'取消固定属性':'固定属性到 '+title}
            onClick={()=>pin(pinned?undefined:d.id)}><Icon name="pin" size={15}/></button>
        </div>
      </EditorHeader>
      {rename&&<LabelRename {...rename} definition={d} definitions={definitions} names={names} disabled={dragging} onRename={onRename} close={()=>setRename(undefined)}/>}
      <PropertyBookmarks identity={d.id} tabs={choices} pinned={pinned}>
          <CopyOptions/>
          <section className="card-properties" id="properties-basic" aria-labelledby="tab-basic">
            <PropertyDetails name="section:basic" open className="property-group basic-section">
              <summary>基础信息</summary>
              <div className="prop-stack">
                <div className="prop-card prop-identity">
                  <div className="property-row"><span>名称</span>
                    {editing?<RenameObject definition={d} definitions={definitions} names={names} disabled={dragging} onRename={onRename} close={()=>edit(false)}/>:
                      <button aria-label={'编辑名称 '+d.name} className="name-field" disabled={dragging} onClick={()=>edit(true)}>
                        <Formula>{d.name}</Formula><Icon name="edit" size={13}/>
                      </button>}
                  </div>
                  {path&&<MemberPath key={path} path={path}/>}
                  <PropRow label="类型">{exactPoint&&fixedPoint(d)?'点':type}
                    {!dragging&&valid&&(d.kind==='line'||d.kind==='plane')&&<LinearDirectionFocus objectId={d.id} result={valid}/>}
                  </PropRow>
                  {value?.multiplicityScope==='infinity-slice'&&<PropRow label="无穷远截面重数" math>
                    <Formula>{String(value.multiplicity)}</Formula>
                  </PropRow>}
                  {compactEditor?<PropertyDetails name="detail:definition" className="definition-fields">
                    <summary className="property-row" aria-label="编辑构造参数" title="编辑构造参数">
                      <span>定义</span><div><span><MathText>{construction}</MathText></span><small>收起参数</small><Icon name="edit" size={13}/></div>
                    </summary>
                    {editor}
                  </PropertyDetails>:!editor&&!!operands.length&&<PropRow label="定义"><MathText>{construction}</MathText></PropRow>}
                  {d.tool.name==='TetrahedronEdge'&&!d.parameters.extent&&<div className="object-state">旧版文件允许取棱的延长线, 轨迹分析仅保留棱段本身.</div>}
                  {statusLine}
                </div>
                {drivers.length>0&&<div className="prop-card upstream-sliders" role="group" aria-label="上游滑动条">
                  {drivers.map(({object,ticks,scalar})=>{
                    const name=names.get(object.id)??object.name;
                    const text=scalar.exact??(scalar.piFactor?piText(scalar.piFactor):'');
                    return <div className="driver-row" key={object.id} title={'调整上游滑动条 '+name}>
                      <button type="button" title={'定位滑动条 '+name} aria-label={'定位滑动条 '+name}
                        disabled={!onLocate||dragging} onClick={()=>onLocate?.(object.id)}><Formula>{name}</Formula></button>
                      <SliderTrack d={object} ticks={ticks} onTick={onTick} disabled={dragging||!onLocate}
                        label={'调整上游滑动条 '+name} valueText={text||undefined}/>
                      <output title={text}><Formula>{text}</Formula></output>
                    </div>;
                  })}
                </div>}
                {basicAction}
                <div className="prop-card property-data">
                  {(value?.symbolicComplex||value?.algebra||value?.matrixForms&&!d.parameters.shape)&&<AlgebraResult value={value} definitions={definitions}
                    onBranch={onBranch?(action,i)=>onBranch(d,action,i):undefined}/>}
                  {slider&&<SliderPlayer d={d} ticks={slider.ticks} disabled={dragging} onTick={onTick}/>}
                  {isSlider(d)&&<>
                    <label className="layer-row">在几何视图中显示滑动条
                      <input type="checkbox" checked={!!d.appearance?.visible} disabled={dragging}
                        onChange={e=>appearance({visible:e.target.checked})}/>
                    </label>
                    {d.appearance?.sliderPosition&&<button className="apply-button" disabled={dragging}
                      onClick={()=>appearance({sliderPosition:undefined})}>复位滑动条位置</button>}
                  </>}
                  {d.kind==='matrix'&&(relationKind(d)==='range'?
                    <details><summary>对应参数标架</summary><CardMatrix matrix={value?.matrix} disabled onApply={()=>{}}/></details>:
                    <CardMatrix key={JSON.stringify([d.parameters.shape,formulas])} matrix={value?.matrix}
                      shape={d.parameters.shape} formulas={formulas} disabled={dragging} onApply={rows=>onExpressions(d,rows)}/>)}
                  {!compactEditor&&!editorInView&&editor}
                  {lineHandled&&<LineRepresentation key={d.id+'-line'} tool={tool} plucker={plucker}
                    frameCoords={frameData?.coordinates.length===6?frameData.coordinates:undefined}
                    frameName={frameData?.frameName} editor={editorInView?editor:undefined}/>}
                  {vectorHandled&&value?.vector&&<VectorRepresentation key={d.id+'-vec'} tool={tool} vector={value.vector}
                    frameCoords={frameData?.vector?frameData.coordinates:undefined}
                    frameName={frameData?.frameName} editor={editorInView?editor:undefined}/>}
                  {value&&(value.metric||value.tensor)&&<IntrinsicData value={value}/>}
                  {value?.singularity&&<SingularityDetails value={value}/>}
                  {value&&(value.localFrame||value.arcScale||value.previewVector||value.vectorField||value.cutLocus||value.conjugate||value.conjugateLocus||value.geodesic)&&
                    <DifferentialData value={value} precision={precision} chart={meta?.command==='SurfaceParameters'}/>}
                  {value?.scalar?.angleCosine?.exact&&<PropRow label="余弦" math><Formula>{value.scalar.angleCosine.exact}</Formula></PropRow>}
                  {value?.scalar?.exact&&<RootDefinition source={value.scalar.exact}/>}
                  {conic?<div className="prop-summary-bar">
                    <strong>{conic.label}</strong>
                    <span>{conic.dual?'对偶秩':'秩'}{value?.approximate?' (数值)':''} <Formula>{String(conic.rank)}</Formula></span>
                    {conic.inertia&&<span>惯性指数 <Formula>{'('+conic.inertia.join(', ')+')'}</Formula></span>}
                  </div>:value?.quadratic?<div className="prop-summary-bar">
                    <strong>{value.center&&value.radiusSquared!==undefined?'球':quadricType(value.quadratic)}</strong>
                    <span>惯性指数 <Formula>{'('+value.quadratic.inertia.join(', ')+')'}</Formula></span>
                  </div>:value?.cubic?<div className="prop-summary-bar">
                    <strong>{cubicTypeName(value.cubic)}</strong>
                  </div>:algebraic&&(isCurveAlgebraic||isSurfaceAlgebraic)?<div className="prop-summary-bar">
                    <strong>{diagReport?.title??(value?.ellipticQuartic?'椭圆四次曲线':type)}</strong>
                  </div>:null}
                  {isCurveAlgebraic&&<InfinityDirections objectId={diag.busy?undefined:d.id} directions={curveDirs} status={curveDirStatus}/>}
                  {surfaceSection&&<InfinityDirections label="无穷远截面" status={surfaceSection}/>}
                  {algebraic&&value&&<AlgebraicDiagnosticsView valueKind={value.kind} open={diag.open} busy={diag.busy}
                    active={diag.active} canContinue={diag.canContinue} onContinue={diag.continueCalculation}
                    hiddenRows={hiddenDiagRows}
                    onExtract={(action,chosen)=>algebraic.extract(d,value,algebraic.revision,action,chosen)}/>}
                  {(value?.lieSphere||value?.sphereFamily)&&<SphereProperties value={value} precision={precision}/>}
                  {valid?.sphere&&!value?.lieSphere&&<>
                    <PropRow label="球心" math><Formula>{(value?.approximate?'\\approx ':'')+'('+valid.sphere.center.map(n=>Number(n.toPrecision(precision))).join(', ')+')'}</Formula></PropRow>
                    <PropRow label="半径" math><Formula>{(value?.approximate?'r \\approx ':'r = ')+Number(valid.sphere.radius.toPrecision(precision))}</Formula></PropRow>
                  </>}
                  {(d.kind==='circle'||value?.conic)&&value?.center&&!value.approximate&&<>
                    <PropRow label="圆心" math><Formula>{rootLabel(tuple(value.center))}</Formula></PropRow>
                    {value.radiusSquared!==undefined&&<PropRow label="半径平方" math><Formula>{rootLabel('r^2 = '+exactNumber(value.radiusSquared))}</Formula></PropRow>}
                  </>}
                  {!!faces?.length&&<MathBlock compact label="四次方程包含坐标面">
                    <Formula>{faces.map(x=>x+' = 0').join(', ')}</Formula>
                  </MathBlock>}
                  {value?.isoconjugation&&<MathBlock compact label="共轭极点" meta="齐次重心坐标">
                    <Formula>{rootLabel(tuple(value.isoconjugation.pole))}</Formula>
                    <RootDefinition source={value.isoconjugation.pole.join()}/>
                  </MathBlock>}
                  {value?.septic&&<MathBlock compact label={value.septic.fixed?'枢点为不动点 (七条直线)':'枢点七次曲线'}>
                    <PropRow label="枢点" math><Formula>{rootLabel(tuple(value.septic.pivot))}</Formula></PropRow>
                    <PropRow label="共轭极点" math><Formula>{rootLabel(tuple(value.septic.pole))}</Formula></PropRow>
                    <RootDefinition source={[...value.septic.pivot,...value.septic.pole].join()}/>
                  </MathBlock>}
                  {parts&&(parts.length>1||d.appearance?.previewPart)&&<label className="field-label">交线预览<select aria-label="交线预览" value={parts[(d.appearance?.previewPart??0)-1]?d.appearance!.previewPart:0} disabled={dragging} onChange={e=>appearance({previewPart:Number(e.target.value)||undefined})}><option value="0">全部</option>{parts.map((_,i)=><option key={i} value={i+1}>采样连通片 {i+1}</option>)}</select></label>}
                  {coverage?.status==='partial'?
                    coverage.reason!==status&&<div className="prop-note">{coverage.reason??'部分区域尚未确认, 预览可能不完整.'}</div>:
                    value?.approximate&&tool.startsWith('Intersect')&&<div className="prop-note">当前显示的是数值近似结果, 可能遗漏部分交点或交线.</div>}
                  {valid?.tracking&&<>
                    {valid.tracking.state==='multiple'&&<div className="prop-note">检测到重根, 已暂停跟踪各个分支.</div>}
                    {valid.tracking.state==='lost'&&<div className="prop-note">无法确认新旧分支的对应关系, 已重新分配标签.</div>}
                    {valid.tracking.labels.some((x,i)=>x!==i+1)&&<div className="prop-note">按根的序号排列, 对应的视图标签依次为 <Formula>{valid.tracking.labels.join(', ')}</Formula>.</div>}
                  </>}
                  {extra}
                  <CommonFactors value={value}/>
                  {result?.status==='valid'&&result.value.section&&<SectionDetails section={result.value.section} positions={result.sectionDisplay}/>}
                  {result?.status==='valid'&&result.value.surfaceSection&&<SurfaceDetails section={result.value.surfaceSection}/>}
                  {valid&&<EquationRepresentation key={d.id+'-eq'} d={d} result={valid} precision={precision} view={d.appearance??{}} disabled={dragging}
                    onChange={appearance} frameCoords={frameData&&!frameData.vector&&[4,10].includes(frameData.coordinates.length)?frameData.coordinates:undefined}
                    frameName={frameData?.frameName} worldParameters={!!worldParameters} rootLabel={rootLabel} rootSource={rootSource}/>}
                  {value&&<ParametricRepresentation key={d.id+'-param'} value={value} rows={rows}/>}
                  {d.kind==='triangle'&&value?.sideSquares?.length===3&&<TriangleMetrics sideSquares={value.sideSquares}
                    vertices={d.inputs.slice(0,3).map(id=>{const o=definitions.find(x=>x.id===id);return o?displayName(o):'';})}/>}
                </div>
                <PropAccordion>
                  {value?.cutLocus?.exactVertices&&<PropDrawer name="detail:cut-vertices"
                    title={value.cutLocus.line?'母线上的两点':value.cutLocus.prototype==='sphere'?'对跖点坐标':'胞腔顶点'}>
                    <MathBlock compact>
                      {value.cutLocus.exactVertices.map((p,i)=><Formula key={i}>{tuple(p.slice(0,3))}</Formula>)}
                    </MathBlock>
                  </PropDrawer>}
                  {value?.precision?.tier==='certified-numeric'&&<PropDrawer name="detail:numeric-precision"
                    title={<><Formula>\approx</Formula> 数值精度</>} meta={value.precision.mode}>
                    <PropRow label="模式">{value.precision.mode}</PropRow>
                    {value.numericFallbackId&&<PropRow label="数域超限来源">{definitions.find(x=>x.id===value.numericFallbackId)?.name??value.numericFallbackId}</PropRow>}
                    {d.parameters.frozen&&<PropRow label="冻结来源">{d.parameters.frozen.source}</PropRow>}
                    <PropRow label="残差" math><Formula>{value.precision.residual.toExponential(3).replace(/e\+?(-?\d+)/,'\\times 10^{$1}')}</Formula></PropRow>
                    <PropRow label={value.precision.errorKind==='estimate'?'误差估计':'误差界'} math><Formula>{value.precision.errorBound.toExponential(3).replace(/e\+?(-?\d+)/,'\\times 10^{$1}')}</Formula></PropRow>
                  </PropDrawer>}
                  {value?.planeComponents&&<PlaneComponentDetails data={value.planeComponents}/>}
                  {value?.spaceComponents&&<SpaceComponentDetails data={value.spaceComponents}/>}
                  {value?.list&&!emptySingular&&<PropDrawer name="detail:list" title={kindNames[value.list.element]+'列表'}
                    meta={value.list.element==='point'?'世界齐次坐标':value.list.items.length+' 项'}>
                    {value.list.items.map((item,i)=><div className="metric" key={i}>
                      <PropRow label={<Formula>{String(i+1)}</Formula>} math>
                        {item.matrix?<CardMatrix matrix={item.matrix} disabled onApply={()=>{}}/>:
                          item.matrixForms?<AlgebraResult value={item} definitions={definitions}/>:
                          item.coordinates?<Formula>{'('+item.coordinates.map(exactNumber).join(' : ')+')'}</Formula>:
                          <MathText>{resultLabel({status:'valid',value:item,display:[]},precision)}</MathText>}
                      </PropRow>
                      {item.singularity&&<SingularityDetails value={item}/>}
                    </div>)}
                  </PropDrawer>}
                  {value?.previewGenerator&&<PropDrawer name="detail:generator-direction" title="世界方向向量 (近似)">
                    <MathBlock compact>
                      {value.previewGenerator.u.map((x,i)=>
                        <Formula key={i}>{directionComponent('xyz'[i],x,value.previewGenerator!.v[i],precision)}</Formula>)}
                    </MathBlock>
                  </PropDrawer>}
                  {value?.scalar?.exact&&value.scalar.exact.length>=36&&value.scalar.approximation!==null&&<PropDrawer name="detail:exact-scalar" title="精确值">
                    <MathBlock compact><Formula>{value.scalar.exact}</Formula></MathBlock>
                  </PropDrawer>}
                  {result?.status==='valid'&&result.value.measure&&result.value.measure.value[1]==='0'&&result.value.measure.value[0].length>48&&result.value.measure.approximation!==null&&<PropDrawer name="detail:exact-measure" title="精确值">
                    <MathBlock compact><Formula>{result.value.measure.value[0]}</Formula></MathBlock>
                  </PropDrawer>}
                  {value?.nonrealRoot&&<PropDrawer name="detail:nonreal-root"
                    title={value.nonrealRoot.source==='section'?'非实参数':'非实消元根'}
                    meta={value.multiplicityScope?undefined:<>重数 <Formula>{String(value.multiplicity)}</Formula></>}>
                    <MathBlock compact><Formula>{'t = '+exactNumber(value.nonrealRoot.parameter)}</Formula></MathBlock>
                    <RootDefinition source={exactNumber(value.nonrealRoot.parameter)}/>
                    <PropRow label="排序参数" math><Formula>{'\\operatorname{Re}(t) - '+(value.nonrealRoot.weight===1?'':value.nonrealRoot.weight)+'|\\operatorname{Im}(t)|'}</Formula></PropRow>
                  </PropDrawer>}
                  {value?.system&&<PropDrawer name="detail:system" title="射影交集">
                    {valid&&<SystemComponents result={valid} view={d.appearance??{}} disabled={dragging} onChange={appearance}/>}
                    {value.system.charts.map((c,i)=><div className="metric" key={i}>
                      <div><Formula>{['w = 1','w = 0,\\; x = 1','w = x = 0,\\; y = 1','w = x = y = 0,\\; z = 1'][i]}</Formula></div>
                      {c.status==='empty'?<div className="prop-note">此范围内无解.</div>:
                        c.status==='component'?<div className="prop-note">交集包含正维分量.</div>:
                        c.status==='unresolved'?<div className="prop-note">{c.reason??'暂时无法用单个参数表示交集.'}</div>:
                        <>{i<3&&c.polynomial&&c.coordinates&&<MathBlock compact>
                          <Formula>{c.polynomial+' = 0'}</Formula>
                          <Formula>{'('+c.coordinates.join(', ')+')'}</Formula>
                        </MathBlock>}
                          {c.nonRealReason&&<div className="prop-note">{c.nonRealReason}</div>}
                          <ChartNonreal charts={value.system!.charts} index={i}/></>}
                      {['component','unresolved'].includes(c.status)&&!!c.basis.length&&<MathBlock compact><Formula>{c.basis.join(', ')||'0'}</Formula></MathBlock>}
                    </div>)}
                    {value.system.points.map((p,i)=><MathBlock key={i} compact
                      label={<>交点 <Formula>{String(i+1)}</Formula>{p.ideal?' (无穷远)':''}</>}
                      meta={p.ideal||p.multiplicity>1?<>{p.ideal?'截面重数':'重数'} <Formula>{String(p.multiplicity)}</Formula>
                        {p.ideal&&systemRoots?.[i]?.localMultiplicity!==undefined&&<> · 局部长度 <Formula>{String(systemRoots[i].localMultiplicity)}</Formula></>}</>:undefined}>
                      {p.coordinates&&!tuple(p.coordinates).includes('alg(')?<Formula>{tuple(p.coordinates)}</Formula>:
                        systemRoots?.[i]&&<RootInterval interval={systemRoots[i].interval}/>}
                    </MathBlock>)}
                  </PropDrawer>}
                  {result?.intersection&&<PropDrawer name="detail:intersection" title="求交解集"
                    meta={result.intersection.solutionSet.entries.length+' 项'}>
                    {result.intersection.solutionSet.entries.length?result.intersection.solutionSet.entries.map((entry,i)=><MathBlock key={i} compact
                      label={'分支 '+entry.branches.join(', ')+' · '+(entry.location==='at-infinity'?'无穷远':'')+(entry.reality==='non-real'?'非实点':'交点')}
                      meta={entry.multiplicity>1?<>重数 <Formula>{String(entry.multiplicity)}</Formula></>:!entry.admissible?'超出有效范围':undefined}>
                      <Formula>{tuple(entry.coordinates)}</Formula>
                      <RootDefinition source={entry.coordinates.join()}/>
                    </MathBlock>):<div className="prop-note">没有交点.</div>}
                  </PropDrawer>}
                  {value?.triangleWeights&&!tool.startsWith('TrianglePoint')&&<PropDrawer name="detail:triangle-weights" title="三角形重心坐标">
                    <MathBlock compact><Formula>{'('+value.triangleWeights.map(exactNumber).join(' : ')+')'}</Formula></MathBlock>
                  </PropDrawer>}
                </PropAccordion>
                {timing&&result&&result.status!=='blocked'&&result.status!=='unsupported'&&
                  <PropFootnote evaluationText={elapsedText(timing.evaluationMs)}
                    resampleText={timing.resampleMs!==undefined?elapsedText(timing.resampleMs):undefined}/>}
              </div>
            </PropertyDetails>
          </section>
          <section className="card-properties" id="properties-construction" aria-labelledby="tab-construction">
            <PropertyDetails name="section:construction" open className="property-group prop-section">
              <summary>构造与依赖</summary>
              <div className="prop-stack">
                {worksheetAction}
                <div className="prop-card">
                  {upstreamRefs.length>0&&<div className="upstream-refs" role="group" aria-label="上游对象">
                    <span className="upstream-refs-label">依赖</span>
                    <div className="upstream-chips">
                      {upstreamRefs.map(ref=>{
                        const label=displayName(ref);
                        return <button type="button" key={ref.id} className="ref-chip" title={'定位 '+label}
                          aria-label={'定位上游 '+label} disabled={dragging||!onLocate} onClick={()=>onLocate?.(ref.id)}>
                          <Formula>{label}</Formula>
                        </button>;
                      })}
                    </div>
                  </div>}
                  {custom&&<small className="tool-version">{custom.tool.library.alias} {custom.tool.library.version}{output&&<> 的输出 <Formula>{output.name}</Formula></>}</small>}
                  {!!inputs?.length&&!d.parameters.inputMembers&&!d.worksheet?<PropertyDetails name="detail:inputs" className="construction-editor">
                    <summary aria-label="构造输入" title="修改构造输入"><Icon name="right" size={12}/>修改输入</summary>
                    <form key={d.id+d.inputs.join()} onSubmit={e=>{
                      e.preventDefault();const form=new FormData(e.currentTarget);
                      onRedefine({...d,inputs:inputs.map((_,i)=>String(form.get('input'+i))).concat(d.inputs.slice(inputs.length))});
                    }}>
                      {inputs.map((kind,i)=><label className="field-label" key={i}>{custom?custom.tool.args[i].name+' | '+kindNames[kind]:tool==='Substitute'?['表达式','自由符号'][i]:kindNames[kind]+' '+(i+1)}
                        <select name={'input'+i} defaultValue={d.inputs[i]} disabled={dragging}>
                          {definitions.filter(p=>(!p.internal||p.id===d.inputs[i])&&p.id!==d.id&&compatibleKind(p.kind,kind)).map(p=><option key={p.id} value={p.id}>{displayName(p)}</option>)}
                        </select>
                      </label>)}
                      <button className="apply-button" disabled={dragging}>重定义</button>
                    </form>
                  </PropertyDetails>:null}
                  {detach?.onlyFreeze?<button className="card-link" type="button" disabled={dragging||!!detach.reason}
                    onClick={detach.freeze}>冻结数值</button>:(detach||detachSlot&&d.inputs.length>0)&&<>
                    <button className="card-link" type="button" disabled={dragging} aria-haspopup="dialog"
                      onClick={()=>detachPanel.current?.showModal()}><Icon name="detach" size={15}/>解除依赖</button>
                    <dialog key={d.id} className="options-dialog detach-dialog" aria-label="解除依赖" ref={detachPanel}
                      onClose={()=>nextDetach(n=>n+1)}
                      onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}}>
                      <div className="options-heading">
                        <strong><Icon name="detach"/>解除依赖 <Formula>{title}</Formula></strong>
                        <button className="icon-button" type="button" aria-label="关闭解除依赖" onClick={()=>detachPanel.current?.close()}><Icon name="close"/></button>
                      </div>
                      {detach&&<>
                        <button className="card-link" type="button" disabled={dragging||!!detach.reason} title={detach.reason??detach.label}
                          onClick={()=>{detachPanel.current?.close();detach.run();}}>全部解除</button>
                        {detach.freeze?<button className="card-link" type="button" disabled={dragging}
                          onClick={()=>{detachPanel.current?.close();detach.freeze?.();}}>冻结数值</button>:
                          detach.reason&&<div className="detach-reason">{detach.reason}</div>}
                      </>}
                      {detachSlot&&d.inputs.length>0&&<DependencyInputs key={detachSession}
                        source={d} definitions={definitions} results={results} name={displayName}
                        registry={registry} rewire={rewire} dragging={dragging} detachSlot={detachSlot}
                        freezeSlot={detach?.freezeSlot} close={()=>detachPanel.current?.close()}/>}
                    </dialog>
                  </>}
                </div>
                <div className="prop-card">
                  <DependencyGraph compact root={d.id} definitions={definitions} names={names} results={results}
                    styles={styles} locate={dragging?undefined:onLocate} expand={()=>onDependencies(d.id)}/>
                </div>
              </div>
            </PropertyDetails>
          </section>
          {(drawable||layer)&&<>
            <section className="card-properties" id="properties-style" aria-labelledby="tab-style">
              <PropertyDetails name="section:style" open className="property-group prop-section">
                <summary>样式</summary>
                <div className="prop-stack">
                  <div className="prop-card">
                    {hasPartStyles?
                      <PartStyles owner={d} definitions={definitions} names={names} defaults={styles} disabled={dragging}
                        actions={partActions!} locate={onLocate}>{wholeStyle}</PartStyles>:wholeStyle}
                  </div>
                  <div className="prop-card">
                    {!hasPartStyles&&showRange&&<DisplayRange frameCenter={center} definitions={definitions} results={results} key={'range-'+d.id} kind={d.kind} tool={d.tool.name}
                      value={d.appearance??{}} defaults={defaults??{}} disabled={dragging} onChange={appearance}/>}
                    {value?.parameterMap&&!value.cubic&&(d.kind==='surface'?
                      <label className="field-label parameter-domain">显示参数域
                        <select aria-label="显示参数域" disabled={dragging}
                          value={d.appearance?.biprojectiveDomain?'product':d.appearance?.projectiveDomain?'plane':'box'}
                          onChange={e=>appearance({projectiveDomain:e.target.value==='plane',biprojectiveDomain:e.target.value==='product'})}>
                          <option value="box">给定范围</option>
                          <option value="plane">射影平面 ℝP²</option>
                          <option value="product">射影直线的积 ℝP¹ × ℝP¹</option>
                        </select>
                      </label>:<label className="layer-row">射影参数域
                        <input type="checkbox" checked={!!d.appearance?.projectiveDomain} disabled={dragging}
                          onChange={e=>appearance({projectiveDomain:e.target.checked})}/></label>)}
                    {(d.kind==='surface'||d.kind==='curve'&&(value?.equations||value?.conic||value?.parameterMap||value?.triangleCubic||value?.cubic||value?.septic))&&<label className="field-label">显示精度
                      <select aria-label={d.kind==='curve'?'交线显示精度':'曲面显示精度'} value={d.appearance?.sampling??'standard'} disabled={dragging}
                        onChange={e=>appearance({sampling:e.target.value==='standard'?undefined:e.target.value as 'coarse'|'fine'})}>
                        <option value="coarse">快速</option><option value="standard">标准</option><option value="fine">精细</option>
                      </select>
                    </label>}
                    {['line','segment'].includes(d.kind)&&d.tool.name!=='PentahedronEdge'&&!d.tool.name.startsWith('Tetrahedron')&&<label className="field-label">显示形态<select aria-label="线的显示形态" value={d.parameters.extent??(d.kind==='segment'?'segment':d.tool.name==='Ray'?'ray':'line')} disabled={dragging} onChange={e=>parameters({extent:e.target.value as 'line'|'segment'|'ray'})}><option value="line">直线</option><option value="segment">线段</option><option value="ray">射线</option></select></label>}
                    {tool==='PentahedronFace'&&result?.status==='valid'&&result.sampledMap&&<label className="field-label">显示区域<select aria-label="平面的显示区域" value={d.appearance?.planeRegion??'patch'} disabled={dragging} onChange={e=>appearance({planeRegion:e.target.value as 'patch'|'full'})}><option value="patch">有界面片</option><option value="full">完整平面</option></select></label>}
                    {d.kind==='plane'&&['Plane','PlanePointLine','FixedPlane'].includes(tool)&&!(result?.status==='valid'&&result.fullPlaneOnly)&&<label className="field-label">显示区域<select aria-label="平面的显示区域" value={d.appearance?.planeRegion??meta?.defaultRegion??'full'} disabled={dragging} onChange={e=>appearance({planeRegion:e.target.value as 'patch'|'full'|'half'})}><option value="full">完整平面</option>{(d.tool.name==='Plane'||d.tool.name==='FixedPlane')&&<option value="patch">三角形片</option>}{(d.tool.name==='PlanePointLine'||d.tool.name==='FixedPlane')&&<option value="half">半平面</option>}</select></label>}
                  </div>
                  {d.kind==='surface'&&<SurfaceClip key={d.id} target={d} value={value} definitions={definitions} names={names}
                    results={results} section={section} disabled={dragging} onChange={appearance}/>}
                  {!hasPartStyles&&<button type="button" className="apply-button" disabled={dragging}
                    onClick={()=>appearance(globalStyleReset)}><Icon name="refresh" size={15}/>使用全局样式</button>}
                </div>
              </PropertyDetails>
            </section>
            {surface&&<MaterialProperties value={d.appearance?.material??defaults?.material} disabled={dragging}
              color={d.appearance?.color??defaults?.color??objectColors[d.kind]}
              overridden={!!d.appearance?.material} wireframe={d.appearance?.wireframe??defaults?.wireframe}
              onChange={(material,key)=>appearance({material},key)}/>}
            {drawable&&<section className="card-properties" id="properties-label" aria-labelledby="tab-label">
              <PropertyDetails name="section:label" open className="property-group prop-section">
                <summary>标签</summary>
                <div className="prop-stack">
                  <div className="prop-card">
                    <label className="layer-row">显示标签
                      <input type="checkbox" checked={labelVisible} disabled={dragging} onChange={e=>appearance({labelVisible:e.target.checked})}/>
                    </label>
                    <label className="field-label">标签字号
                      <select aria-label="对象标签字号" value={labelSize??''} disabled={dragging}
                        onChange={e=>appearance({labelFontSize:e.target.value?Number(e.target.value):undefined})}>
                        <option value="">跟随全局</option>
                        {Array.from({length:41},(_,i)=><option key={i} value={8+i}>{8+i} px</option>)}
                      </select>
                    </label>
                    {d.appearance?.labelOffset&&<button className="apply-button" disabled={dragging} onClick={()=>appearance({labelOffset:undefined})}>
                      <Icon name="refresh" size={15}/>复位标签
                    </button>}
                  </div>
                  {value?.localFrame?.type==='curve'&&<div className="prop-card">
                    {([['T','切向'],['N','主法向'],['B','副法向']] as const).map(([dir,title])=>{
                      const tags=d.appearance?.frameLabels,tag=tags?.[dir];
                      return <label className="layer-row" key={dir}>
                        <span>{title} <Formula>{dir}</Formula></span>
                        <input type="checkbox" aria-label={'显示'+title+' '+dir} checked={!!tag?.visible} disabled={dragging}
                          onChange={e=>appearance({frameLabels:{...tags,[dir]:{...tag,visible:e.target.checked}}})}/>
                      </label>;
                    })}
                    {Object.values(d.appearance?.frameLabels??{}).some(t=>t?.offset)&&
                      <button className="apply-button" disabled={dragging} onClick={()=>appearance({
                        frameLabels:Object.fromEntries(Object.entries(d.appearance!.frameLabels!).map(([dir,t])=>[dir,{visible:t.visible}]))
                      })}><Icon name="refresh" size={15}/>复位方向标签</button>}
                  </div>}
                </div>
              </PropertyDetails>
            </section>}
          </>}
      </PropertyBookmarks>
    </>;
}
