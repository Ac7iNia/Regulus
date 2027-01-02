import type {ConstructionDefinition,DisplayVector3} from '@projective3d/contracts';
import type {DocumentSession,SessionState} from '@projective3d/document';
import {dragCoordinate} from '@projective3d/document';
import {checkedApex,specialKinds,specialDefinitions,locusDrivers} from '@projective3d/basic';
import {radialAttachment,tetrahedronFaces} from '@projective3d/library';
import type {ConstructionSample,SnapProbe,Viewport} from '@projective3d/render';
import {BASIC_IMPORT,kindNames,memberDefinition,orderedInputs,unifiedTools} from '@projective3d/basic';
import {TETRA_IMPORT} from '@projective3d/basic/tetrahedron';
import {TRIANGLE_IMPORT} from '@projective3d/basic/triangle';
import {CUBIC_IMPORT,pickCubicParameter} from '@projective3d/basic/twisted-cubic';
import {lieRow} from '@projective3d/basic/lie';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {basisParameters,placement} from '@projective3d/interaction';
import {acceptsInput,personalPrompt,pickPersonal,type PersonalChoice,type ToolDraft} from './personalSelection.ts';
import {matchingTool} from './personalDispatch.ts';
import {acceptsRole,constructionMethods,methodAccepts,methodTarget} from './constructionMethods.ts';
import {repeatOptions,type ToolMode} from './toolRepeat.ts';
import {curveSourceAllowed,curveMatch,curveDescriptor,buildOctad} from './curveTools.ts';
import {toolCandidates,hasLibrary,descriptor,buildDefinition} from './toolkit.ts';
import {allowConstructionHit,attachmentParameters,attachmentTarget,bypassSnap,canStepBack,constructionInput,hasConicCarrier,snapKind,takesPoint} from './workspaceConstruction.ts';
import {captions,intersectionMode} from './snapIndex.ts';
import {constructionGuide} from './workspaceGuide.ts';
import {closingTool,cutError,draftBasis,nearestDraftEdge,placingCut,placingVertex,polygonPlacement} from './polyhedronDraft.ts';
import {along} from './guideGeometry.ts';
import {generatorChoices} from './generatorChoices.ts';
import {nearSphereForPick,sphereGuide,sphericalPrompt,sphericalTool} from './sphericalConstruction.ts';
import {checkSphereMemberForm,pendingSphereMatch,sphereConstraintCandidate,sphereMemberForm,spherePickerTarget,sphereToolPrompt,variableSphereTool} from './sphereToolInputs.ts';
import {planeFrame,sheetCurveDefaults,triangleWeights} from './planeGeometry.ts';
import {idealMarkerMode,idealMarkers,isCarrierPoint} from './idealPoints.ts';
import {centerPicker,specialPicker,isTetraLocus,movedQuartic,needsLocusInput} from './toolShelf.ts';
import {polarityMatch,polarityPrompt} from './polarity.ts';
import {hasDrawing} from './selectionIds.ts';
import type {WorkspaceScene} from './workspaceScene.ts';
import type {ViewTools} from './viewToolState.ts';

const conjugateTargets:Record<string,string>={Isoconjugate:'待共轭的点, 直线或平面',PivotQuartic:'枢轴直线',
  ComplexQuartic:'线性线丛或扭三次曲线',PivotSeptic:'枢点'};
function canReusePoint(d:ToolDraft){
  return d.tool==='ReflectionSphereQuintic'||d.tool&&conjugateTargets[d.tool]&&d.inputs.length===(d.inputs[0]?.kind==='tetrahedron'?2:5);
}

function toolPrompt(d:ToolDraft,planar=false){
  if(!d.tool){return '';}
  if(closingTool(d.tool)&&!d.anchor)return '按顺序选点, 再点首点闭合';
  if(d.tool==='CompletePentahedron'&&!d.anchor)return placingCut(d)?
    '在三条不同的辅助棱上各取一点 ('+(d.inputs.length-3)+'/3)':'依次选择四个不共面的点 ('+(d.inputs.length+1)+'/4)';
  if(d.tool==='CrossRatio'&&!d.anchor){
    if(!d.inputs.length)return planar?'选择点, 直线, 圆或二次曲线':'选择点, 直线, 平面, 圆, 二次曲线或扭三次曲线';
    const curve=['circle','curve'].includes(d.inputs[0].kind);
    const [a,b,c]=(curve?d.inputs.slice(1):d.inputs).map(input=>input.name);
    return (curve?'依次选择曲线上四点':'依次选择四个同类对象')+' ('+[a??'_',b??'_'].join(', ')+'; '+(c??'_')+', _)';
  }
  if(d.anchor){return '移动鼠标调整高度, 再单击确定点的位置';}
  if(d.personal){return personalPrompt(d.personal,d.inputs.length,d.inputs,planar);}
  if(d.tool==='Midpoint')return '中点与中心 | '+(d.inputs.length?'请选择第二点':
    planar?'选择两点, 圆或圆锥曲线':'选择两点, 圆, 球, 圆锥曲线, 二次曲面, 有限定向球, 椭圆四次曲线或二次曲面束');
  if(planar){
    if(d.tool==='Point')return '点击载体附着, 或单击空白处在当前平面上创建点';
    if(d.tool==='CircleCenterPointPlane')return d.inputs.length?'圆 | 请选择圆上的一点':'圆 | 请先选圆心';
    if(d.tool==='LinePencil')return d.inputs.length?'直线束 | 选择与第一条直线相交的另一条直线':'直线束 | 选择一个中心点, 或选择两条相交直线';
    if(d.tool==='LineStar')return '点星 | 选择一点, 取经过它的全部空间直线';
    if(d.tool==='Harmonic')return '调和共轭 | 请依次选择三个共线点';
  }
  const meta=descriptor(d.tool);
  if(meta?.group==='sphereGeometry')return sphereToolPrompt(meta,d.inputs);
  if(meta?.group==='differential'){
    if(meta.id==='ArcScale')return '弧长刻度 | 请选择一条有界参数曲线或一个圆';
    const target=meta.id==='MovingFrame'?'曲线或曲面':meta.id==='SurfaceParameters'?'参数曲面':
      ['UnitNormal','TangentPlane','PrincipalDirection'].includes(meta.id)?'曲面':'曲线';
    const first=d.inputs[0]?.kind;
    return meta.label+' | '+(first&&first!=='point'?'请选择该对象上的一点':
      '请选择'+target+(!first&&meta.kind!=='movingFrame'?', 也可以直接选择移动标架':''));
  }
  if(d.tool==='CircleAxisPoint'){
    const first=d.inputs[0];
    return '圆 | '+(!first?'请选择轴线和轴外一点':first.kind==='point'?'请选择轴线':'请选择轴外一点');
  }
  if(d.tool==='Angle'||d.tool==='AngleBisector'){
    const measure=d.tool==='Angle',first=d.inputs[0]?.kind;
    const choices=measure?(planar?'请选择三点, 两线或两个向量':'请选择三点, 点-棱-点, 两线, 两面, 线与面或两个向量'):'请选择三点或两条相交直线';
    if(measure&&first==='point'&&!planar){
      if(d.inputs.length===1)return '测量角度 | 请选择角顶点, 或选一条棱测量二面角';
      if(d.inputs[1].kind!=='point')return '测量二面角 | 请在另一个半平面内选一点';
    }
    const next=!first?choices:first==='point'?(d.inputs.length===1?'请选择角顶点':'请选择另一边上的点'):
      first==='vector'?'请选择另一个非零向量':!measure?'请选择另一条相交直线':planar?'请选择另一条直线':'请选择直线或平面';
    return meta!.label+' | '+next;
  }
  if(d.tool==='DihedralAngle'||d.tool==='AngleBisectorPlane'){
    const next=!d.inputs.length?(d.tool==='DihedralAngle'?'请选择棱上第一点':'请选择棱上两点, 或选择两个相交平面'):
      d.inputs[0].kind==='plane'?'请选择另一个相交平面':d.inputs.length===1?'请选择棱上第二点':
      d.inputs.length===2?'请选择第一半平面内的一点':'请选择第二半平面内的一点';
    return meta!.label+' | '+next;
  }
  if(meta?.group==='symmetry'){
    if(!d.inputs.length)return d.tool==='Invert'?(planar?'选择要反演的点, 直线或圆':'选择要反演的点, 直线, 圆, 平面或球'):'选择原像';
    if(d.tool==='Mirror')return planar?'选择对称轴':'选择镜面';
    if(d.tool==='Rotate')return planar?'选择旋转中心':'选择有向旋转轴';
    return d.tool==='Invert'?(planar?'选择反演圆':'选择反演球'):'选择对称中心';
  }
  if(meta?.library===TRIANGLE_IMPORT){
    const count=d.inputs.length;
    if(!count&&d.tool==='TriangleCenter')return '依次选三个顶点, 或选一个三角形. 选四面体可同时作四个面的特征点';
    if(count===3||d.inputs[0]?.kind==='triangle')return '选择同一平面内的点'+(meta.id==='TriangleCoordinates'?'或直线':'');
    else return !count&&meta.id!=='Triangle'?'按顺序选择三个顶点, 或直接选择三角形':'请选择三角形的第 '+(count+1)+' 个顶点';
  }
  if(d.tool==='SylvesterPentahedron')return 'Sylvester 五面体 | 请选择三次曲面';
  if(d.tool==='DoubleSix'||d.tool==='CubicSurface'){
    const label=d.tool==='DoubleSix'?'Schläfli 双六':'三次曲面';
    return label+' '+d.inputs.length+'/6 | 选择一条公共截线和五条两两异面的直线'+
      (d.tool==='CubicSurface'&&!d.inputs.length?', 或选择已有双六':'');
  }
  if(d.tool==='WeddleQuartic')return 'Weddle 四次曲面 '+d.inputs.length+'/6 | 请选择第 '+(d.inputs.length+1)+' 个点, 任意四点不共面';
  if(d.tool==='PedalSphereTangentOctic')return '垂足球与给定球相切的八次曲面 | 选择一个球';
  if(d.tool==='SteinerQuartic')return 'Steiner 四次曲面 | 选择不在任何面上的三重点 P';
  if(d.tool==='ReflectionSphereQuintic')return '四面反射共球五次曲面 | 选择与四个反射点共球的有限点 Q';
  if(d.tool==='QuadricPencil')return d.inputs.length?'二次曲面束 | 请选择另一个二次曲面或球':'二次曲面束 | 请选择椭圆四次曲线, 二次曲面或球';
  if(d.tool==='QuadricNet')return !d.inputs.length?'二次曲面网 | 选择七点, 三个二次曲面, 或在曲线或束上追加一个二次曲面':
    d.inputs[0].kind==='point'?'二次曲面网 | 请选择第 '+(d.inputs.length+1)+' 个点':'二次曲面网 | 请选择二次曲面';
  if(d.tool==='CayleyOctad'){
    if(!d.inputs.length)return 'Cayley 八点组 | 选择七点, 二次曲面网, 或选择曲线或束后再选一点或二次曲面';
    if(d.inputs.every(x=>x.kind==='point'))return 'Cayley 八点组 | 请选择第 '+(d.inputs.length+1)+' 个点'+(d.inputs.length===1?'或基曲线':'');
    if(d.inputs[0].kind==='quadric')return 'Cayley 八点组 | 请选择椭圆四次曲线或二次曲面束';
    return 'Cayley 八点组 | 请选择曲线上点或二次曲面';
  }
  if(meta?.group==='ellipticQuartic'&&d.tool!=='EllipticQuartic'||meta?.group==='spaceCurve'&&d.tool!=='Asymptote'){
    const picked=d.inputs.some(x=>['curve','quadricSystem','circle'].includes(x.kind));
    return meta.label+' | '+(picked?(d.tool==='Secant'?'请选择外点':'请选择曲线上点'):'请选择曲线或二次曲面束');
  }
  if(d.tool==='EllipticQuartic'){
    if(!d.inputs.length)return '椭圆四次曲线 | 选择八点, 二次曲面束, 两个二次曲面或一个二次曲面和一个球';
    if(d.inputs[0].kind!=='point')return '椭圆四次曲线 1/2 | 请选择另一个二次曲面';
    return '椭圆四次曲线 '+d.inputs.length+'/8 | 请选择第 '+(d.inputs.length+1)+' 个点';
  }
  if(d.tool==='IdealPoint'||d.tool==='Asymptote'){
    const curves=planar?'圆或二次曲线':'圆, 二次曲线, 扭三次曲线或椭圆四次曲线';
    return (d.tool==='IdealPoint'?'无穷远点 | 请选择直线, 线段, 射线, ':'渐近线 | 请选择')+curves;
  }
  if(meta?.library===CUBIC_IMPORT){
    const count=d.inputs.length,hasCurve=d.inputs.some(p=>p.kind==='curve');
    if(d.tool==='TwistedCubic')return '扭三次曲线 '+count+'/6 | 请选择第 '+(count+1)+' 个点';
    else if(!hasCurve)return '选择扭三次曲线';
    else return d.tool==='NullPolarity'?'选择点, 直线或平面':'选择曲线上的点';
  }
  if(d.tool===specialPicker.id)return specialPicker.label+' | 请选择底面第 '+(d.inputs.length+1)+' 个顶点';
  if(meta?.library===TETRA_IMPORT||d.tool===centerPicker.id){
    const title=meta?.label??centerPicker.label;
    const count=d.inputs.length;
    if(d.tool===centerPicker.id&&!count)return title+' | 请选择四个顶点, 一个四面体或已有的等度共轭';
    if(meta?.branches&&(count===4||d.inputs[0]?.kind==='tetrahedron'))return title+' | 选择原像点';
    if(d.tool==='Isoconjugation'||conjugateTargets[d.tool]){
      if(!count)return title+' | 依次选择四个顶点, 或选择四面体'+(d.tool==='Isoconjugation'?'':'或已有的等度共轭');
      const n=d.inputs[0].kind==='tetrahedron'?1:4;
      if(d.inputs[0].kind==='isoconjugation'||count>n)return title+' | 请选择'+conjugateTargets[d.tool];
      return title+(count===n?' | 请选择不在任何面上的不动点':' | 请选择第 '+(count+1)+' 个顶点');
    }
    if(meta?.id==='Isogonal'){
      const points=d.inputs.filter(p=>p.kind==='point').length;
      if(points===4||d.inputs[0]?.kind==='tetrahedron')return title+' | 选择待共轭的点, 直线或平面';
      return title+' | '+(!points?'按顺序选择四个顶点, 或直接选择四面体':'请选择第 '+(points+1)+' 个顶点');
    }
    return title+' | '+(!count&&meta?.id!=='Frame'?'按顺序选择四个顶点, 或直接选择四面体':'请选择第 '+(count+1)+' 个顶点');
  }
  if(d.tool==='Line'&&d.inputs[0]?.kind==='point')return '直线 | 选择另一个点或方向向量';
  if(meta&&d.inputs.length===1&&['Segment','Ray','Vector'].includes(d.tool)){
    const name=d.inputs[0].name;
    const start=[...name].length<=12?'已选择起点 '+name+', ':'';
    return meta.label+' 1/2 | '+start+(d.tool==='Ray'?'请选择方向点':'请选择终点');
  }
  if(d.tool==='CircularPoint')return d.inputs.length?'虚圆点 | 请选择第 '+(d.inputs.length+1)+' 个点':'虚圆点 | 用三个点确定平面, 或直接选择三角形或平面';
  if(d.tool==='Harmonic'){
    const points=d.inputs.filter(o=>o.kind==='point').length;
    if(points===2)return '调和共轭 | 请选择与前两点共线的第三个点';
    if(points===d.inputs.length)return '调和共轭 | 选择三个共线点, 或一个点和两条异面直线';
    return '调和共轭 | '+(d.inputs.length-points===2?'请选择不在这两条直线上的点':points?'请选择与已选直线异面的另一条直线':'请再选一条与它异面的直线, 或选择一个点');
  }
  if(d.tool==='Point')return '点击已有对象可创建附着点. 在空白处单击可确定水平位置';
  if(d.tool in unifiedTools||d.tool==='AutoPlane'){
    const title=unifiedTools[d.tool as keyof typeof unifiedTools].label;
    const names=d.inputs.map(p=>p.name).join(', ');
    const first=d.inputs[0]?.kind;
    const ask=(action:string)=>title+' | '+(names?'已选择 '+names+', ':'')+action;
    if(d.tool==='Radical')return ask(d.inputs.length<2?'请选择球':d.inputs.length===2?'完成作根面, 或继续选球':'完成作根轴, 或继续选球');
    if(d.tool==='AutoQuadric')return ask(!first?'请选择九个点或三条两两异面的直线':
      first==='point'?'请选择第 '+(d.inputs.length+1)+' 个点':'请选择第 '+(d.inputs.length+1)+' 条异面直线');
    if(d.tool==='AutoIntersect')return ask(first==='tetrahedron'?'请选择截平面':first?'请选择另一个求交对象':
      planar?'请选择两个对象, 或选当前平面作截迹':'请选择两条线, 线与面, 两个面或四面体与平面');
    if(d.tool==='AutoPlane')return ask(!first?'选择三点, 一点和一条直线, 两条共面直线, 圆或圆锥曲线':
      d.inputs.length===2?'请选择第三个不共线的点':first==='point'?'请再选一点或一条不经过该点的直线':'请选择线外一点或另一条共面直线');
    if(d.tool==='PerpendicularLine'){
      if(!planar&&!first)return ask('请选择一点与直线, 平面或四面体, 或选两条异面直线');
      if(!planar&&(first==='line'||first==='segment'))return ask('请选择一点或另一条异面直线');
      const targets=planar?'直线':'直线, 平面或四面体';
      return ask(!first?'请选择一点和'+targets:first==='point'?'请选择'+targets:
        first==='tetrahedron'?'请选择定点 (将过该点作四个面的垂线)':'请选择垂线经过的点');
    }
    if(d.tool==='PerpendicularPlane')return ask(!first?'请选择一条直线, 再选一点或一个平面':first==='line'||first==='segment'?'请选择点或平面':'请选择直线');
    if(d.tool==='AutoIntersectCurve')return ask(first?'请选择另一个平面或曲面':'请选择要相交的两个平面或曲面');
    return ask(first?'请选择另一个求交对象':'请选择要求交的线或面');
  }
  if(!meta)return '';
  const nextKind=meta.inputs.length>1&&meta.inputs.some(k=>k!==meta.inputs[0])?
    meta.inputs.find(k=>acceptsInput(d,k)):meta.inputs[d.inputs.length];
  let next=kindNames[nextKind??'point'];
  if(meta.group==='polarity'){
    const first=d.inputs[0]?.kind,target=kindNames[meta.inputs[0]],surface='球或二次曲面';
    const local=d.tool==='Pole'?'直线':'点',conic='圆锥曲线或圆';
    if(!first)next=d.tool==='PolarPlane'?target+'与'+surface:planar?local+'与'+conic:'圆锥曲线, 圆, 球或二次曲面';
    else if(first==='quadric'||first==='sphere')next=target;
    else if(first==='curve'||first==='circle')next='同平面内的'+local;
    else next=first===meta.inputs[0]?surface:conic;
  }
  return `${meta.label} ${d.inputs.length}/${meta.inputs.length} | 请选择${next}`;
}

function referencePrompt(count:number,planar:boolean,snapping:boolean){
  const summary='已选 '+count+' 个参考点. ';
  if(!snapping)return summary+'开启作图捕捉后可使用参考点';
  if(planar)return summary+'按住 Ctrl 单击可取消选择';
  if(count===7)return '已选七点. 若出现空心圆, 单击它创建 Cayley 第八点';
  return summary+(count>7?'按住 Ctrl 取消多余的点, 保留七点':'按住 Ctrl 选满七点可预览 Cayley 第八点');
}

type Context={
  store:ViewTools;
  state:SessionState;
  current?():SessionState|undefined;
  scene:WorkspaceScene;
  frame?:ConstructionDefinition;
  choices:PersonalChoice[];
  selection?:readonly string[];
  tetraEnabled:boolean;
  ready:boolean;
  multiView:boolean;
  redraw():void;
  perform(action:(model:DocumentSession)=>void):void;
  setError(message:string):void;
  select(id:string|null):void;
  setCollapsed(value:boolean):void;
  setSearch(value:null):void;
  preselect(id:string|null):void;
  onChoose(tool:string|null):void;
  onFamily?(id:string):void;
  raise(view:string):void;
};

// All input routes (pointer, plane, object tree and infinity marker) call the
// same operations. Viewports keep a stable ID, never a stale React handler.
export function viewTool(owner:string,{store,state,current,scene,frame,choices,tetraEnabled,ready,multiView,selection=[],
  redraw,perform,setError,select,setCollapsed,setSearch,preselect,onChoose,onFamily,raise}:Context){
  const slot=store.local(owner);
  const planar=owner.startsWith('plane-');
  function centerId(input:ConstructionDefinition){
    if(input.kind==='circle')return 'CircleCenter';
    if(input.kind==='curve')return 'ConicCenter';
    if(planar)return;
    if(input.kind==='quadricSystem')return 'QuarticCenterLocusQuadricSystem';
    if(input.kind==='sphere')return 'SphereCenter';
    if(input.kind==='quadric')return 'QuadricCenter';
    if(input.kind==='surface')return 'SurfaceCenter';
    if(input.kind==='lieSphere')return 'LieCenter';
  }
  function centerProblem(input:ConstructionDefinition){
    const op=centerId(input),result=state.results.get(input.id);
    if(!op)return '请选择有中心的对象';
    if(result?.status!=='valid'||result.value.precision?.tier==='preview-only'||
      result.value.approximate&&!(result.value.precision?.tier==='certified-numeric'&&result.value.precision.certified))
      return '请选择已求值的精确或带证书对象';
    if(input.kind==='quadricSystem'&&result.value.quadricSystem?.projectiveDimension!==1)return '请选择二次曲面束';
    if(op==='ConicCenter'&&!hasConicCarrier(result)&&!(result.value.ellipticQuartic&&!planar))return '请选择圆锥曲线或椭圆四次曲线';
    if(op==='SurfaceCenter'&&(result.value.equations?.length!==1||result.value.equations[0].degree!==2))
      return '请选择隐式二次曲面';
    if(op==='LieCenter'){
      try{
        const [,,,w,,r]=lieRow(result.value);
        if(!w)return r?'定向平面没有有限中心':'无穷远点球没有有限中心';
      }catch{return '无法确认有限球心';}
    }
  }
  function inputFor(d:ToolDraft,id:string|null):ReturnType<typeof constructionInput>{
    if(d.tool==='Midpoint'&&!spherical&&id){
      const source=state.definitions.find(x=>x.id===id);
      if(source&&centerId(source))return d.inputs.length?{kind:'blocked'}:{kind:'object',source};
    }
    return constructionInput(d,state,id,planar);
  }
  function sheetParent(definitions:readonly ConstructionDefinition[]){
    const parent=definitions.find(o=>o.id===owner.slice(6));
    if(parent?.kind==='triangle'||parent?.kind==='plane')return parent;
    if(parent?.kind==='polygon'){
      const materialized=definitions.find(d=>d.tool.name==='PolygonPlane'&&d.inputs[0]===parent.id);
      return materialized??parent;
    }
    throw new Error('找不到所在平面');
  }
  // A draft must keep a live ID across document updates and parameter
  // dialogs. Project a region's carrier only while resolving a plane slot.
  function sheetInputs(inputs:readonly ConstructionDefinition[],section=false){
    if(!planar)return inputs;
    const index=section?inputs.findIndex(d=>d.id===owner.slice(6)):inputs.length-1;
    const carrier=inputs[index];
    if(carrier?.id!==owner.slice(6)||!(carrier.kind==='polygon'||section&&carrier.kind==='triangle'))return inputs;
    return inputs.map((d,i)=>i===index?memberDefinition(d,'f')!:d);
  }
  function buildOnSheet(tool:string,inputs:readonly ConstructionDefinition[],args:readonly string[],
    definitions:readonly ConstructionDefinition[],frameId?:string){
    const projected=descriptor(tool)?.inputs.at(-1)==='plane'?sheetInputs(inputs,tool.startsWith('Intersect')):inputs;
    const result=buildDefinition(tool,projected,args,definitions,undefined,frameId);
    if(projected===inputs)return result;
    const proxy=projected.find((d,i)=>d!==inputs[i])!;
    return result.map(d=>!d.inputs.includes(proxy.id)?d:{
      ...d,inputs:d.inputs.map(id=>id===proxy.id?proxy.inputs[0]:id),
      parameters:{...d.parameters,inputMembers:d.inputs.map((id,i)=>id===proxy.id?'f':d.parameters.inputMembers?.[i]??null)}
    });
  }
  const {draft,parameterTool,snapping,parameterInputs,parameterDrafts,mapParameters}=slot;
  const active=draft.tool,picked=draft.inputs.map(p=>p.id);
  const section=planar&&active==='AutoIntersect'&&picked[0]===owner.slice(6);
  const sphere=planar||!slot.sphereId?undefined:state.definitions.find(d=>d.id===slot.sphereId&&d.kind==='sphere');
  const ball=sphere&&state.results.get(sphere.id);
  const spherical=sphere&&sphericalTool(active);
  const references=slot.references;
  const prior=slot.preselected;
  const priorInputs=prior.map(id=>state.definitions.find(d=>d.id===id&&!d.internal));
  // A newly created object is selected automatically. Keep that single
  // selection optional in the direct constraint picker, even for point
  // spheres. An explicit multi-selection seeds the whole list in choose.
  const adoptConstraint=slot.confirmSphere&&variableSphereTool(active)&&prior.length===1&&!picked.length&&
    !draft.anchor&&priorInputs[0]&&sphereConstraintCandidate(active,priorInputs[0],state.results.get(prior[0]));
  const adoptSelection=adoptConstraint?()=>changeSphereConstraint(0,prior[0]):
    active&&!spherical&&!parameterTool&&!draft.anchor&&!picked.length&&prior.length&&
    ['Midpoint','TriangleCenter',centerPicker.id,'Line','Segment','Ray','Vector','Triangle','Distance'].includes(active)&&
    priorInputs.every((d):d is ConstructionDefinition=>!!d)&&new Set(prior).size===prior.length&&
    (priorInputs.every(d=>d.kind==='point')&&
      toolCandidates(active).some(t=>orderedInputs(t,priorInputs))||
      active==='Midpoint'&&prior.length===1&&!centerProblem(priorInputs[0]))?()=>{
      if(slot.draft!==draft||slot.preselected!==prior||draft.inputs.length||stalePick())return;
      slot.preselected=[];slot.references=[];
      for(const input of priorInputs){
        if(slot.draft!==draft||slot.parameterTool)return;
        finishWith(input);
      }
    }:undefined;
  const drivers=active==='Locus'&&draft.inputs.length?locusDrivers(draft.inputs[0],state.definitions):[];
  const ruling=parameterTool||spherical?undefined:generatorChoices(draft,state);
  const generators=ruling?.lines.length?ruling:undefined;
  const prompt=parameterTool?'':section?'与当前平面求交 | 在对象树或跨视图选取空间对象':
    spherical?sphericalPrompt(spherical,!!picked.length):active==='Point'&&references.length&&!draft.anchor?
    referencePrompt(references.length,planar,snapping):
    active==='Locus'?(drivers.length?'轨迹 | 请选择一个驱动对象 '+drivers.slice(0,5).map(d=>d.name).join(', ')+(drivers.length>5?'…':''):'轨迹 | 请选择要跟踪的点'):
    generators?
    (generators.lines[0].imaginary?'直线 | 选择一条虚母线, 或另选一点或方向向量':'直线 | 点击虚线创建母线, 或另选一点或方向向量'):
    ruling?'直线 | 此处无法可靠定位母线, 请再选一点或方向向量':
    active==='Polarity'&&!draft.anchor?polarityPrompt(draft.inputs,state,planar):
    (active&&active!=='Point'&&references.length?'参考点 '+references.length+' 个. ':'')+toolPrompt(draft,planar);
  function chooseGenerator(id:string){
    if(!generators||slot.draft!==draft||draft.anchor||draft.inputs.length!==1||
       draft.inputs[0].id!==generators.point.id||store.owner(owner)!==owner)return;
    const {point,lines}=generators;
    const choice=lines.find(line=>line.id===id);
    if(!choice)return;
    const {carrier,branch}=choice;
    perform(model=>{
      if(model.state.pending||model.state.results.get(carrier.id)!==state.results.get(carrier.id)||
        model.state.results.get(point.id)!==state.results.get(point.id))throw new Error('曲面或附着点已更新, 请重新选择母线');
      const defs=buildDefinition(carrier.kind==='sphere'?'GeneratorSphere':'Generator',[carrier,point],[String(branch)],
        [...model.document.definitions,...draft.points],undefined,model.document.frameId);
      model.change(doc=>doc.add(slot.output([...draft.points,...defs])));
      complete();select(defs[0].id);
    });
  }
  const snap=active&&!parameterTool&&takesPoint(draft,planar)&&hasLibrary(state.imports,BASIC_IMPORT)?snapping:undefined;
  // Toggling intersection hints must not block ordinary object picking.
  const intersect=!parameterTool&&!section&&hasLibrary(state.imports,BASIC_IMPORT)?intersectionMode(active):undefined;
  const {modes,fixedLabel}=repeatOptions(active);
  const sphereMatch=variableSphereTool(active)&&!parameterTool&&!draft.anchor&&draft.inputs.every(usableConstraint)&&pendingSphereMatch(active,draft.inputs,slot.confirmSphere);
  const controls={
    adoptSelection,
    unnamed:slot.unnamed,toggleUnnamed(){slot.unnamed=!slot.unnamed;redraw();},
    mode:slot.mode,modes,fixedLabel,
    setMode(mode:ToolMode){
      if(slot.draft!==draft||!slot.setMode(mode))return;
      scene.leavePointer();preselect(null);setError('');redraw();
    },
    helpers:slot.helpers,toggleHelpers:intersect?undefined:()=>{slot.helpers=!slot.helpers;scene.leavePointer();redraw();},
    enabled:intersect?snapping:snap,
    snapTitle:intersect&&snapping?'靠近交点或交线时单击作图. 按住 Alt 暂停捕捉.':undefined,
    toggle(){slot.snapping=!slot.snapping;scene.leavePointer();preselect(null);redraw();},
    back:!parameterTool&&canStepBack(draft)?previousInput:undefined,
    intersectSheet:planar&&active==='AutoIntersect'&&!parameterTool&&!section?()=>{
      if(slot.draft!==draft||slot.parameterTool||store.owner(owner)!==owner)return;
      const carrier=state.definitions.find(d=>d.id===owner.slice(6));
      if(!carrier||!['plane','triangle','polygon'].includes(carrier.kind)){setError('找不到所在平面');return;}
      finishWith(carrier);
    }:undefined,
    finish:sphereMatch?finishSphereFamily:active==='Radical'&&draft.inputs.length>=2?finishRadical:closingTool(active)&&!draft.anchor&&picked.length>=3?finishPolygon:
      draft.personal&&!draft.anchor&&matchingTool(draft.personal,draft.inputs,planar)?()=>finishPersonal():undefined,
    finishTitle:sphereMatch?'按已选对象作球族':active==='Radical'?(draft.inputs.length===2?'作根面':'作根轴'):draft.personal?'按已选输入完成作图':undefined,
    family:planar&&!draft.inputs.length&&(active==='LinePencil'||active==='LineStar')?{
      star:active==='LineStar',switchMode(){choose(active==='LinePencil'?'LineStar':'LinePencil');},
      field(){choose('LineField');}
    }:undefined,
    linked:multiView&&!spherical?store.linked===owner:undefined,
    link(){store.link(owner);scene.leavePointer();redraw();}
  };
  function setParameterTool(id:string){
    if(store.linked){
      store.linked=undefined;
      raise(owner);
    }
    slot.parameterTool=id;
    redraw();
  }
  function parametersFor(id:string){
    slot.mapParameters=[...(descriptor(id)?.defaults??[])];
    setParameterTool(id);
  }
  function setSphere(id?:string,grid?:boolean){
    if(planar)return;
    if(id){
      const result=state.results.get(id);
      if(result?.status!=='valid'||!result.sphere||!(result.sphere.radius>0)){
        setError('请选择半径为正的实球');return;
      }
    }
    slot.sphereId=id;
    slot.sphereGrid=grid;
    choose(null);
  }
  function sphereAngles(){
    if(!sphere)return;
    choose('Point');
    slot.setMode('once',false);
    slot.draft.inputs=[sphere];
    parametersFor('SpherePoint');
  }
  function parameterMode(id:string,remember=false){
    if(remember&&parameterTool)parameterDrafts.set(parameterTool,mapParameters.map((v,i)=>parameterInputs[i]?.getDraft()??{value:v,format:'source'}));
    slot.draft.inputs=id.startsWith('Bary')&&frame?[frame]:[];
    const saved=parameterDrafts.get(id);
    if(saved){slot.mapParameters=saved.map(d=>d.value);setParameterTool(id);return;}
    if(planar&&id.endsWith('Curve')){
      const source=state.results.get(owner.slice(6)),reference=frame&&state.results.get(frame.id);
      if(source?.status==='valid'&&source.value.coordinates&&!source.value.approximate){
        const vertices=reference?.status==='valid'&&!reference.value.approximate?reference.value.points:undefined;
        const defaults=sheetCurveDefaults(id,source.value.coordinates,vertices);
        if(defaults){slot.mapParameters=defaults;setParameterTool(id);return;}
      }
    }
    if(id==='Curve'||id==='Surface'){
      slot.mapParameters=id==='Curve'?['t','t^2','0','-2','2']:['u','v','u^2-v^2','-2','2','-2','2'];
      setParameterTool(id);
    }else parametersFor(id);
  }
  function choose(tool:string|null,confirmSphere=false,repeat=false){
    store.linked=undefined;
    scene.leavePointer();
    onChoose(tool);
    const initial=tool?selection:[];
    const pointIds=initial.length>1?new Set(state.definitions.filter(d=>d.kind==='point').map(d=>d.id)):undefined;
    const points=pointIds?initial.filter(id=>pointIds.has(id)):[];
    slot.start(tool,choices.find(c=>c.tool.library.package===tool),points.length>1?[]:initial);
    slot.preselected=initial;
    if(tool&&repeat)slot.initialMethod=slot.recentMethods.get(tool);
    if(points.length>1&&!(slot.sphereId&&sphericalTool(tool)))slot.references=points;
    setError('');select(null);redraw();
    if(confirmSphere&&variableSphereTool(tool)){
      slot.confirmSphere=true;
      slot.references=[];
      if(initial.length<2)return;
      const cap=Math.max(...toolCandidates(tool).map(t=>t.inputs.length));
      const selected=new Set(initial);
      const byId=new Map(state.definitions.filter(d=>selected.has(d.id)).map(d=>[d.id,d]));
      for(const id of selected){
        const input=byId.get(id);
        if(input&&sphereConstraintCandidate(tool,input,state.results.get(id)))slot.draft.inputs.push(input);
      }
      if(slot.draft.inputs.length>cap){slot.draft.inputs=[];setError('预选超过 '+cap+' 项, 请重新选择');}
      else if(slot.draft.inputs.length<initial.length)setError('部分预选对象不符合当前约束, 已略过');
      redraw();return;
    }
    if(tool===specialPicker.id&&points.length===3&&initial.length===3){
      slot.draft.inputs=points.map(id=>state.definitions.find(d=>d.id===id)!);
      slot.references=[];
      parametersFor(tool);
      return;
    }
    const meta=tool&&descriptor(tool);
    if(planar&&(tool==='CircularPoint'||tool==='LineField')){
      perform(m=>{
        const doc=m.document;
        const parent=sheetParent(doc.definitions);
        const defs=buildOnSheet(parent.kind==='triangle'?tool+'Triangle':tool,[parent],[],doc.definitions,doc.frameId);
        m.change(d=>d.add(slot.output(defs)));choose(null);select(defs[0].id);
        if(tool==='LineField')onFamily?.(defs[0].id);
      });
      return;
    }
    if(tool==='Matrix'){setParameterTool(tool);return;}
    if(tool&&['Curve','Surface','ImplicitCurve','ImplicitSurface','VectorComponents'].includes(tool)){
      parameterMode(frame&&tetraEnabled?'Bary'+(tool==='VectorComponents'?'Vector':tool):tool);
      return;
    }
    if(meta&&(meta.library||meta.group==='numeric'||meta.group==='linear'||meta.group==='sphereGeometry')&&!meta.inputs.length){
      if(meta.fields?.length)parametersFor(meta.id);
      else perform(m=>{const defs=buildDefinition(meta.id,[],[],m.document.definitions);m.change(d=>d.add(slot.output(defs)));choose(null);select(defs[0].id);});
      return;
    }
  }
  function toggleReference(id:string){
    if(!active||spherical||slot.draft!==draft||store.owner(owner)!==owner||parameterTool||
      !state.definitions.some(d=>d.id===id&&d.kind==='point'))return;
    slot.toggleReference(id);
    scene.leavePointer();preselect(null);select(null);setError('');redraw();
  }
  function complete(inputs:readonly ConstructionDefinition[]=slot.draft.inputs){
    if(!slot.advance(inputs)){choose(null);return;}
    // End this linked pick, but keep the next construction in the pane
    // which started it. Other panes recover their own unsubmitted drafts.
    store.linked=undefined;
    scene.leavePointer();preselect(null);
    setError('');select(null);redraw();
  }
  function previousInput(){
    if(slot.draft!==draft)return;
    // A locus is chosen after the frame. Back at that boundary changes
    // the choice without losing the ordered picks or provisional points.
    const first=draft.inputs[0]?.kind;
    if(!draft.anchor&&(isTetraLocus(draft.tool)||movedQuartic(draft.tool))&&draft.inputs.length===(first==='point'?4:1)){
      draft.tool=centerPicker.id;
      if(slot.mode==='fixed')slot.mode='once';
      setError('');scene.leavePointer();setParameterTool(centerPicker.id);return;
    }
    slot.back();
    setError('');scene.leavePointer();redraw();
    if(placingCut(draft))previewEdges();
  }
  function applyConstruction(tool:string,values:string[]){
    if(slot.draft!==draft||!parameterTool||slot.parameterTool!==parameterTool)return;
    if(parameterTool===specialPicker.id){
      perform(model=>{
        const kind=specialKinds.find(k=>k===values[0]);
        if(!kind)throw Error('请选择特殊四面体类型');
        const base=draft.inputs.map(p=>{
          const result=state.results.get(p.id);
          const position=draft.positions?.get(p.id)??(result?.status==='valid'?result.display?.[0]:undefined);
          if(!position)throw Error('请选择三个有限实点作为底面');
          return position;
        });
        // An acute angle can round to a right angle in the display. Leave
        // exact domain decisions to the worker, including new draft points.
        if(draft.inputs.some(p=>{
          const r=state.results.get(p.id);
          return r?.status==='valid'&&r.value.approximate;
        }))checkedApex(kind,base);
        const doc=model.document;
        const defs=specialDefinitions(kind,draft.inputs,[...doc.definitions,...draft.points],doc.frameId);
        model.change(d=>d.add(slot.output([...draft.points,...defs])));
        complete();select(defs[1].id);setCollapsed(false);
      });
      return;
    }
    if(parameterTool===centerPicker.id&&needsLocusInput(tool)){
      // Continue the original draft, so cancellation discards provisional
      // points and the final input still commits everything in one step.
      draft.tool=tool;slot.parameterTool=null;
      setError('');preselect(null);scene.leavePointer();redraw();
      return;
    }
    applyConstructionMany([{tool,values}],ids=>select(ids[0]));
  }
  function applyConstructionMany(items:readonly {tool:string;values:string[]}[],selectMany:(ids:string[])=>void){
    if(slot.draft!==draft||!parameterTool||slot.parameterTool!==parameterTool||!items.length)return;
    if(items.some(item=>needsLocusInput(item.tool)))return;
    perform(model=>{
      if(draft.sphereMember)checkSphereMemberForm(draft.sphereMember,model.state.results.get(draft.inputs[0].id));
      const existing=[...model.document.definitions,...draft.points];
      const created:ConstructionDefinition[]=[];
      for(const {tool,values} of items){
        const id=parameterTool===centerPicker.id?toolCandidates(isTetraLocus(tool)?tool:centerPicker.id)
          .find(t=>t.command===tool&&orderedInputs(t,draft.inputs))?.id:tool;
        if(!id)throw new Error('请选择四个顶点或一个四面体');
        const defs=buildOnSheet(id,draft.inputs,values,existing,model.document.frameId);
        created.push(...defs);
        existing.push(...defs);
      }
      model.change(doc=>doc.add(slot.output([...draft.points,...created])));
      complete();
      const family=items.length===1&&created.find(d=>d.kind==='lineFamily');
      if(family&&onFamily)onFamily(family.id);
      else selectMany(created.map(d=>d.id));
      if(parameterTool===centerPicker.id)setCollapsed(false);
    });
  }
  function accepts(d:ConstructionDefinition){return spherical?d.kind==='point':
    active==='Midpoint'&&!draft.inputs.length&&!!centerId(d)||acceptsInput(slot.draft,d.kind,planar);}
  function currentSphereDraft(){
    return variableSphereTool(active)&&draft===slot.draft&&!slot.parameterTool&&store.owner(owner)===owner&&
      picked.length===draft.inputs.length&&picked.every((id,i)=>id===draft.inputs[i].id);
  }
  function usableConstraint(input:ConstructionDefinition){
    const result=state.results.get(input.id);
    return !!active&&!input.internal&&(!result&&(!slot.confirmSphere||draft.points.includes(input))||
      sphereConstraintCandidate(active,input,result));
  }
  function changeSphereConstraint(index:number,id:string){
    if(!currentSphereDraft()||index<0||index>picked.length||picked[index]===id||stalePick())return;
    const next=id?state.definitions.find(d=>d.id===id):undefined;
    if(id&&(!next||picked.includes(id)||!usableConstraint(next)||
      !acceptsInput({...draft,inputs:draft.inputs.filter((_,i)=>i!==index)},next.kind,planar)))return;
    if(index===picked.length){
      if(next)card(next.id);
      return;
    }
    const inputs=draft.inputs.slice();
    inputs.splice(index,1,...next?[next]:[]);
    draft.inputs=inputs;
    draft.anchor=undefined;
    // A remaining point can depend on a removed provisional point. Keep
    // its construction, but discard any staged objects no longer reached.
    const keep=new Set(inputs.map(d=>d.id));
    for(const point of draft.points.slice().reverse()){
      if(keep.has(point.id))point.inputs.forEach(key=>keep.add(key));
      else draft.positions?.delete(point.id);
    }
    draft.points=draft.points.filter(point=>keep.has(point.id));
    scene.leavePointer();preselect(null);setError('');redraw();
  }
  function finishSphereFamily(){
    if(!sphereMatch||!currentSphereDraft()||draft.anchor||!orderedInputs(sphereMatch,draft.inputs)||stalePick())return;
    perform(model=>{
      const doc=model.document;
      if(slot.confirmSphere&&draft.inputs.some(d=>!draft.points.includes(d)&&
        (model.state.results.get(d.id)!==state.results.get(d.id)||!usableConstraint(d))))throw new Error('约束对象已更新, 请重新选择');
      const defs=buildDefinition(sphereMatch.id,draft.inputs,[],[...doc.definitions,...draft.points],undefined,doc.frameId);
      model.change(d=>d.add(slot.output([...draft.points,...defs])));
      complete();select(defs[0].id);setCollapsed(false);
    });
  }
  function commitMethod(id:string,ids:string[],scalar:string){
    const method=constructionMethods(active)?.find(m=>m.id===id);
    if(!method||draft!==slot.draft||store.owner(owner)!==owner||stalePick())return;
    perform(model=>{
      const doc=model.document;
      const inputs=ids.map(key=>{
        const d=doc.definitions.find(v=>v.id===key);
        const r=model.state.results.get(key);
        if(!d||model.state.pending||r!==state.results.get(key)||!methodAccepts(id,d,r))
          throw new Error('输入已更新, 请重新选择');
        return d;
      });
      const target=methodTarget(method,inputs);
      if(!target||!inputs.every((d,i)=>acceptsRole(id,i,d,inputs)))throw new Error('请检查作图输入');
      const branch=id==='CircularPoint'&&scalar;
      if(branch&&!['1','2'].includes(branch))throw Error('请选择虚圆点分支');
      const defs=buildDefinition(target,inputs,method.scalar||branch?[scalar]:[],doc.definitions,undefined,doc.frameId);
      model.change(d=>d.add(slot.output(defs)));
      choose(null);select(defs[0].id);setCollapsed(false);
    });
  }
  function finishRadical(){
    const d=slot.draft;
    const match=toolCandidates('Radical').find(t=>orderedInputs(t,d.inputs));
    if(d!==draft||!match)return;
    perform(model=>{
      const defs=buildDefinition(match.id,d.inputs,[],model.document.definitions);
      model.change(doc=>doc.add(slot.output(defs)));complete(d.inputs);select(defs[0].id);
    });
  }
  function finishPolygon(){
    const d=slot.draft;
    if(d!==draft||!closingTool(d.tool)||d.anchor)return;
    if(d.inputs.length<3){setError('至少选择三个顶点');return;}
    perform(m=>{
      const defs=buildDefinition(d.tool!,d.inputs,[],[...m.document.definitions,...d.points],undefined,m.document.frameId);
      m.change(doc=>doc.add(slot.output([...d.points,...defs])));complete();select(defs[0].id);setCollapsed(false);
    });
  }
  function finishPersonal(input?:ConstructionDefinition){
    const d=slot.draft;
    if(d!==draft||!d.personal)return;
    d.anchor=undefined;scene.setPreview(null);
    perform(model=>{
      const doc=model.document;
      const result=pickPersonal(d,input,doc.definitions,doc.imports,planar);
      if(!result){redraw();return;}
      model.change(sheet=>sheet.add(slot.output(result.definitions)));
      complete();setSearch(null);
      if(!hasDrawing(result.outputs[0].kind)){select(result.outputs[0].id);setCollapsed(false);}
    });
  }
  function finishWith(input:ConstructionDefinition){
    const d=slot.draft;
    if(spherical&&sphere){
      if(input.kind!=='point'){setError('请选择球面上的点');return;}
      if(spherical!=='SphericalDistance'&&d.inputs[0]?.id===input.id){setError('请选择不同的球面点');return;}
      const inputs=[...d.inputs,input];
      setError('');scene.setPreview(null);
      if(inputs.length<2){d.inputs=inputs;redraw();return;}
      perform(model=>{
        const existing=[...model.document.definitions,...d.points];
        const defs=buildDefinition(spherical,[sphere,...inputs],[],existing,undefined,model.document.frameId);
        model.change(doc=>doc.add(slot.output([...d.points,...defs])));
        complete(inputs);
        if(defs[0].kind==='scalar'){select(defs[0].id);setCollapsed(false);}
      });
      return;
    }
    if(d.personal){finishPersonal(input);return;}
    if(d.tool&&(curveDescriptor(d.tool)||['EllipticQuartic','Tangent','OsculatingPlane'].includes(d.tool))){
      const r=state.results.get(input.id);
      if(!curveSourceAllowed(d.tool,input,r)||d.tool==='CayleyOctad'&&d.inputs.length&&r?.status==='valid'&&r.value.quadricSystem?.projectiveDimension===2){
        setError(toolPrompt(d,planar));return;
      }
      if(d.inputs.some(d=>d.id===input.id)){setError('请选择不同的对象');return;}
    }
    if(d.tool==='Midpoint'&&input.kind!=='point'){
      const id=centerId(input),result=state.results.get(input.id);
      if(!id||d.inputs.length){setError(toolPrompt(d,planar));return;}
      const problem=centerProblem(input);
      if(problem){setError(problem);return;}
      perform(model=>{
        if(model.state&&(model.state.pending||model.state.results.get(input.id)!==result))throw new Error('对象已更新, 请重新选择');
        const defs=buildDefinition(id,[input],[],model.document.definitions,undefined,model.document.frameId);
        model.change(doc=>doc.add(slot.output(defs)));
        complete([]);
      });
      return;
    }
    if(closingTool(d.tool)&&d.inputs.some(p=>p.id===input.id)){
      if(input.id===d.inputs[0].id)finishPolygon();else setError('请选择新顶点或首点');
      return;
    }
    if(d.tool==='CompletePentahedron'){
      if(d.inputs.some(p=>p.id===input.id)){setError('请选择不同的点');return;}
      if(placingCut(d)){
        const error=cutError(d.inputs,input);
        if(error){setError(error);return;}
      }
    }
    if(d.tool==='Line'&&input.kind==='vector'&&!hasLibrary(state.imports,PROJECTIVE_IMPORT)){setError('点向式直线需要导入 basic');return;}
    if((d.tool==='PolarLine'||d.tool==='Pole'||d.tool==='AutoPlane')&&input.kind==='curve'){
      const result=state.results.get(input.id);
      if(result?.status==='valid'&&!hasConicCarrier(result)){
        setError('请选择圆锥曲线或圆');return;
      }
    }
    if(d.tool==='SylvesterPentahedron'){
      const result=state.results.get(input.id);
      if(result?.status!=='valid'||result.value.equations?.[0]?.degree!==3){
        setError('请选择具有精确三次方程的曲面');return;
      }
    }
    if(d.tool==='DoubleSix'||d.tool==='CubicSurface'){
      if(d.inputs.some(p=>p.id===input.id)){setError('请选择六条不同的直线');return;}
      if(input.kind==='lineFamily'){
        const result=state.results.get(input.id);
        if(result?.status!=='valid'||result.value.lineFamily?.schlafliHub===undefined){
          setError('请选择 Schläfli 双六');return;
        }
      }
    }
    if(d.tool==='WeddleQuartic'&&d.inputs.some(p=>p.id===input.id)){setError('请选择六个不同的点');return;}
    if((d.tool==='AutoQuadric'||d.tool==='AutoIntersect')&&d.inputs.some(p=>p.id===input.id)){
      setError(d.tool==='AutoIntersect'?'请选择两个不同的对象':input.kind==='point'?'请选择九个不同的点':'请选择三条不同的直线');
      return;
    }
    if(d.tool==='IdealPoint'||descriptor(d.tool??'')?.library===CUBIC_IMPORT&&
       !['CurveTangent','CurveOsculatingPlane','Tangent','OsculatingPlane'].includes(d.tool??'')){
      const result=state.results.get(input.id);
      if((d.tool==='IdealPoint'||d.tool==='Asymptote')&&(input.kind==='curve'||input.kind==='circle')){
        if(result?.status!=='valid'||result.value.approximate||
           !(input.kind==='circle'||hasConicCarrier(result)&&result.value.split?.status!=='shared'||
             !planar&&(result.value.cubic||result.value.ellipticQuartic))){
          setError(toolPrompt(d,planar));return;
        }
      }else if(input.kind==='curve'&&(result?.status!=='valid'||!result.value.cubic)){setError('请选择有效的扭三次曲线');return;}
      if(d.inputs.some(p=>p.id===input.id)){setError('请选择不同的点');return;}
    }
    if(descriptor(d.tool??'')?.library===TRIANGLE_IMPORT&&d.inputs.length<3&&d.inputs.some(p=>p.id===input.id)){setError('请选择不同的顶点');return;}
    if(d.tool==='ComplexQuartic'&&(input.kind==='lineFamily'||input.kind==='curve')){
      const r=state.results.get(input.id);
      if(r?.status!=='valid'||!(r.value.cubic||['complex','special'].includes(r.value.lineFamily?.type??''))){
        setError('请选择一般或特殊线性线丛, 或非退化扭三次曲线');return;
      }
    }
    if(!canReusePoint(d)&&(d.tool===specialPicker.id||d.tool===centerPicker.id||descriptor(d.tool??'')?.library===TETRA_IMPORT)&&d.inputs.some(p=>p.id===input.id)&&
       !(d.inputs.length===4&&descriptor(d.tool??'')?.branches)){setError('请选择不同的顶点');return;}
    const inputs=[...d.inputs,input];
    if(variableSphereTool(d.tool)){
      if(d.inputs.some(p=>p.id===input.id)){setError('请选择不同的约束对象');return;}
      if(!usableConstraint(input)){setError('此对象不符合当前工具的输入类型');return;}
    }
    if(pendingSphereMatch(d.tool,inputs,slot.confirmSphere)){
      d.anchor=undefined;scene.setPreview(null);d.inputs=inputs;setError('');redraw();return;
    }
    if(d.tool==='SphereMember'){
      const result=state.results.get(input.id);
      if(result?.status!=='valid'||!result.value.sphereFamily){setError('请选择有效的球族');return;}
      const form=sphereMemberForm(result.value.sphereFamily);
      if(!form){setError('空球族没有可选成员');return;}
      d.inputs=inputs;d.sphereMember=form;setError('');parametersFor(form.id);
      if(form.finite||form.split)slot.mapParameters[slot.mapParameters.length-1]='1';
      return;
    }
    if(d.tool==='Radical'&&d.inputs.some(p=>p.id===input.id)){setError('请选择不同的球');return;}
    if(d.tool==='Radical'&&inputs.length<4){
      d.inputs=inputs;setError('');redraw();return;
    }
    if(d.tool==='Locus'&&inputs.length===1&&locusDrivers(input,state.definitions).length>1){
      d.inputs=inputs;setError('');redraw();return;
    }
    const useSheet=planar&&((d.tool==='Rotate'||d.tool==='CircleCenterPointPlane')&&inputs.length===2||
        d.tool==='LinePencil'&&inputs.length===1&&input.kind==='point');
    if(useSheet){
      if(!state.definitions.some(o=>o.id===owner.slice(6)&&['plane','triangle','polygon'].includes(o.kind))){setError('找不到所在平面');return;}
      inputs.push(sheetParent(state.definitions));
    }
    if(d.tool==='Invert'&&inputs.length===1){
      const r=state.results.get(input.id);
      if(r?.status==='valid'&&(['curve','surface'].includes(input.kind)&&!r.value.inversionCarrier||r.value.extent==='ray')){
        setError('请选择点, 完整直线, 圆, 平面, 球或其反演像');return;
      }
    }
    const polar=d.tool==='Polarity'?polarityMatch(inputs,state,planar):undefined;
    if(d.tool==='Polarity'&&!polar){
      setError('输入不适用于配极. '+polarityPrompt(d.inputs,state,planar));return;
    }
    setError('');d.anchor=undefined;scene.setPreview(null);
    const target=inputs.length===1&&(input.kind==='lieSphere'||input.kind==='sphereFamily')?
      spherePickerTarget(d.tool??'',input,state.results.get(input.id)):undefined;
    if(target?.error){setError(target.error);return;}
    const toolId=d.tool==='CircleCenterPointPlane'&&inputs[2]?.kind==='triangle'?'CircleCenterPointTriangle':target?.id??d.tool??'';
    const matching=useSheet?sheetInputs(inputs):d.tool==='AutoIntersect'?sheetInputs(inputs,true):inputs;
    const match=d.tool==='Polarity'?(inputs.length===2?polar:undefined):
      curveDescriptor(toolId)?curveMatch(toolId,matching,state.results):
      closingTool(d.tool)&&input.kind==='point'?undefined:toolCandidates(toolId).find(t=>orderedInputs(t,matching));
    if(!match||d.tool===centerPicker.id||match.id!=='HomothetyCenter'&&match.id!=='PerpendicularLineTetrahedron'&&match.command!=='PrincipalDirection'&&(match.fields?.length||match.scalars||match.branches?.length)){
      d.inputs=inputs;
      if(placingCut(d))previewEdges();
      if(d.tool===centerPicker.id&&(match||input.kind==='isoconjugation'))setParameterTool(d.tool);
      else if(!match)redraw();
      else if(match.fields?.length)parametersFor(match.id);
      else{slot.toolParameter='1';setParameterTool(match.id);}
      return;
    }
    // A rejected final input leaves the preceding choices available for retry.
    perform(model=>{
      if(target&&(model.state.pending||model.state.results.get(input.id)!==state.results.get(input.id)))
        throw new Error('球几何对象已更新, 请重新选择');
      const existing=[...model.document.definitions,...d.points];
      const defs=d.tool==='CayleyOctad'?buildOctad(match.id,inputs,existing):buildOnSheet(match.id,inputs,[],existing,model.document.frameId);
      model.change(doc=>doc.add(slot.output([...d.points,...defs])));
      complete(inputs);
      if(match.group==='cubic'||defs[0].kind==='quadricSystem'||d.tool==='CayleyOctad'||defs[0].kind==='sphereFamily'||defs[0].kind==='lieSphere'){
        select(defs[0].id);setCollapsed(false);
      }else if(defs[0].kind==='lineFamily'){
        if(onFamily)onFamily(defs[0].id);else select(defs[0].id);
      }else if(match.library===TRIANGLE_IMPORT||match.library===CUBIC_IMPORT||match.command==='Isogonal'&&match.kind!=='point'||
         match.id==='IdealPoint'||isTetraLocus(match.command)||!!conjugateTargets[match.command]||['tetrahedron','scalar','isoconjugation','movingFrame'].includes(defs[0].kind)){
        select(defs[0].id);setCollapsed(false);
      }
    });
  }
  function newPoint(tool:string,inputs:ConstructionDefinition[],scalars:string[],position?:DisplayVector3,realChart=false,
    pathDomain?:ConstructionDefinition['parameters']['pathDomain']){
    const d=slot.draft;
    const defs=buildDefinition(tool,inputs,scalars,[...state.definitions,...store.points()],undefined,state.frameId);
    if(realChart)defs[0]={...defs[0],parameters:{...defs[0].parameters,realChart:true}};
    if(pathDomain)defs[0]={...defs[0],parameters:{...defs[0].parameters,pathDomain}};
    if(d.tool==='Point'){
      perform(model=>{model.change(doc=>doc.add(slot.output(defs)));complete();select(defs[0].id);});
      return;
    }
    d.points.push(...defs);
    if(position){d.positions??=new Map();d.positions.set(defs[0].id,position);}
    try{finishWith(defs[0]);}
    finally{
      if(d===slot.draft&&!d.inputs.some(input=>input.id===defs[0].id)){
        d.points.splice(-defs.length);
        d.positions?.delete(defs[0].id);
        redraw();
      }
    }
  }
  // Both pointer and card picks use this preview filter. Snapping only affects
  // pointer hits. Exact incidence still belongs to the constructed object.
  function spherePointCandidate(id:string){
    if(!sphere||ball?.status!=='valid'||!ball.sphere)return false;
    const point=state.results.get(id);
    if(point?.status!=='valid')return !!slot.draft.positions?.has(id);
    if(point.value.kind!=='point'||!point.display?.[0])return false;
    return point.value.approximate?point.value.previewCarrierId===sphere.id:nearSphereForPick(point.display[0],ball.sphere);
  }
  // A marker and a finite point use the same input slots, including personal tools.
  function pickPoint(point:ConstructionDefinition){
    const d=slot.draft;
    if(spherical&&sphere){
      if(stalePick()){setError('请等待球面更新后重新选点');return;}
      if(!spherePointCandidate(point.id)){setError('请选择球面 '+sphere.name+' 上的点');return;}
      setError('');
    }
    if(!d.tool||d.tool==='Point'){select(point.id);return;}
    if(!accepts(point)){setError('此对象不符合当前工具的输入类型. '+prompt);return;}
    if(!canReusePoint(d)&&!closingTool(d.tool)&&!d.personal&&isCarrierPoint(point)&&d.inputs.some(o=>o.id===point.id)&&
      !(d.inputs.length===4&&descriptor(d.tool)?.branches)){setError('请选择不同的点');return;}
    finishWith(point);
  }
  // A derived direction is a provisional input just like a newly placed
  // point. Cancel discards it. The consumer and its hidden dependency are
  // added together only when all required slots have been filled.
  function infinityInput(input:ConstructionDefinition){
    if(!active||spherical||parameterTool||!accepts(input)||slot.draft!==draft)return false;
    if(active==='Point'){
      perform(m=>{m.change(doc=>doc.add([input]));complete();select(input.id);});
      return true;
    }
    const staged:ConstructionDefinition={...input,internal:true,programLocal:true,
      name:'Horizon'+input.id.replaceAll('-',''),appearance:{...input.appearance,visible:false}};
    draft.points.push(staged);
    try{finishWith(staged);}
    finally{
      if(slot.draft===draft&&!draft.inputs.includes(staged)){
        draft.points=draft.points.filter(p=>p!==staged);
        redraw();
      }
    }
    return true;
  }
  // Resolve row clicks against the current tool, including shared multi-step inputs.
  function card(id:string|null){
    const input=state.definitions.find(o=>o.id===id);
    if(active&&input&&!parameterTool&&(accepts(input)||active==='Point'&&input.kind==='point')){
      if(input.kind==='point')pickPoint(input);
      else finishWith(input);
      return;
    }
    if(active){
      if(input)setError('此对象不符合当前工具的输入类型. '+(prompt||'请先完成参数设置'));
      return;
    }
    select(id);
  }
  function commitHit(input:ReturnType<typeof constructionInput>,p:DisplayVector3){
    if(input.kind==='blocked'||input.kind==='free')throw new Error('此对象不符合当前工具的输入类型. '+prompt);
    const hit=input.source;
    switch(input.kind){
      case 'point':pickPoint(hit);return;
      case 'object':finishWith(hit);return;
      case 'basis':pointOnSheet(hit,p);return;
      case 'path':{
        const result=state.results.get(hit.id);
        const ball=result?.status==='valid'?result.sphere??result.circle:undefined;
        const name=hit.kind==='sphere'&&ball?'PointOnSphereChart':'PointOn'+hit.kind[0].toUpperCase()+hit.kind.slice(1);
        const parameters=attachmentParameters(name,p,result,hit);
        if(!parameters)throw new Error('请避开球心, 在球面上重新选点');
        const q=ball?radialAttachment(name==='PointOnSphereChart'?[...p]:parameters.scalars.map(Number),ball):p;
        if(!q)throw new Error('此处无法稳定定位附着点, 请改选邻近位置');
        newPoint(name,[hit],parameters.scalars,[q[0],q[1],q[2]],parameters.realChart,parameters.pathDomain);
        return;
      }
      case 'cubic':{
        const result=state.results.get(hit.id);
        if(result?.status!=='valid'||!result.cubicDisplay)throw new Error('曲线尚不可用于定位');
        newPoint('CubicPointPair',[hit],pickCubicParameter(result.cubicDisplay,p,result.value.cubic),p);return;
      }
    }
  }
  function guide(p:DisplayVector3,kind:Parameters<typeof constructionGuide>[3],target?:ConstructionDefinition){
    let axes:DisplayVector3[]|undefined;
    const result=planar?state.results.get(owner.slice(6)):undefined;
    const sheet=result?.status==='valid'&&result.display?planeFrame(result.display.slice(0,3)):undefined;
    if(slot.helpers){
      const basis=placingVertex(slot.draft)?planeFrame(draftBasis(slot.draft,scene.snapshot.points,3)??[]):sheet??scene.reference(owner);
      axes=basis?[basis.u,basis.v]:[[1,0,0],[0,1,0],[0,0,1]];
    }
    const preview=constructionGuide(slot.draft,scene.snapshot,p,kind,axes,target,sheet);
    const first=slot.draft.inputs[0];
    if(preview&&slot.draft.tool==='PerpendicularLine'&&first?.kind==='tetrahedron'){
      const solid=state.results.get(first.id);
      const vertices=solid?.status==='valid'?solid.display:undefined;
      if(vertices?.length===4)for(const indices of tetrahedronFaces){
        const face=planeFrame(indices.map(i=>vertices[i]));
        if(face)preview.strokes.push({a:p,b:along(p,face.normal,1),extent:'line'});
      }
    }
    return preview;
  }
  function previewEdges(sample?:ConstructionSample,click=false){
    const d=slot.draft,basis=draftBasis(d,scene.snapshot.points,4);
    preselect(null);
    if(!basis){
      scene.setPreview(null);
      if(click)setError('请选择四个可见的有限顶点');
      return;
    }
    const hit=sample&&nearestDraftEdge(basis,sample);
    const hint=guide(hit?.position??basis[0],hit?'path':'object');
    scene.setPreview(null,false,hint);
    if(!click)return;
    if(!hit){setError('请在辅助棱内部取点');return;}
    newPoint('EdgePoint',hit.indices.map(i=>d.inputs[i]),[hit.scalar],hit.position);
  }
  function polygonPoint(sample:ConstructionSample|{point:DisplayVector3},click:boolean,grid=false){
    const d=slot.draft,basis=draftBasis(d,scene.snapshot.points,3);
    const hit=basis&&polygonPlacement(basis,sample);
    preselect(null);
    scene.setPreview(null,false,hit?guide(hit.position,grid?'grid':'free'):undefined);
    if(!click)return;
    if(!hit){setError('无法在前三点确定的平面上定位, 请调整视角或重新选点');return;}
    newPoint('PolygonPoint',d.inputs.slice(0,3),hit.scalars,hit.position);
  }
  function shapePreview(tool:string,other?:ConstructionDefinition){
    if(!ready||state.pending||state.snapshot.revision!==scene.snapshot.revision){
      scene.setPreview(null);return;
    }
    const inputs=other?[...draft.inputs,other]:draft.inputs,params=other?[]:[slot.toolParameter];
    const key=JSON.stringify([owner,tool,inputs.map(d=>d.id),params]);
    scene.previewShape(key,()=>[...draft.points,...buildDefinition(tool,inputs,params,
      [...state.definitions,...draft.points],undefined,state.frameId)]);
  }
  function previewFinalInput(input:ReturnType<typeof constructionInput>){
    const {tool,inputs}=draft;
    if(tool==='SphereCircles'&&inputs.length===1&&input.kind==='object'&&input.source.kind==='circle'){
      shapePreview(tool,input.source);return true;
    }
    if(inputs.length===4&&(tool==='ConicPoints'&&input.kind==='point'||tool==='ConicLines'&&input.kind==='object')){
      const candidate=input.source;
      if(inputs.some(d=>d.id===candidate.id)||state.results.get(candidate.id)?.status!=='valid')scene.setPreview(null);
      else shapePreview(tool,candidate);
      return true;
    }
    return false;
  }
  function previewRadius(){
    if(slot.draft===draft&&slot.parameterTool==='SphereRadius'&&draft.inputs.length===1)shapePreview('SphereRadius');
  }
  // A chooser or captured pointer may outlive its render. Read the actual
  // session before consuming any projected position, including sheet picks.
  function stalePick(){
    const live=current?current():state;
    const revision=state.snapshot?.revision??scene.snapshot.revision;
    if(live&&!live.pending&&!live.error&&!state.pending&&!state.error&&
      revision===scene.snapshot.revision&&(!current||live.snapshot.revision===revision))return false;
    scene.leavePointer();
    return true;
  }
  function precise(ids:readonly string[],probe:SnapProbe,click:boolean){
    const d=slot.draft;
    if(intersect){
      if(!snapping||!ready||d!==draft||d.inputs.length>1||stalePick())return false;
      const target=scene.snaps.closest(state,probe,ids,{
        selection:d.inputs.map(p=>p.id),intersect,standalone:false,lineTool:false
      },p=>d.inputs[0]?.id===p.id||inputFor(d,p.id).kind==='object');
      if(!target)return false;
      preselect(null);
      const {position,inputs,tool,branch,caption,strokes}=target;
      if(click){
        scene.leavePointer();
        perform(model=>{
          const defs=buildOnSheet(tool,inputs,branch?[branch]:[],model.document.definitions,model.document.frameId);
          model.change(doc=>doc.add(slot.output(defs)));
          complete(inputs);
          select(defs[0].id);
        });
      }else scene.setPreview(null,false,{kind:'intersection',cursor:position,dots:[],
        caption:caption??captions.intersection,strokes:strokes??[]});
      return true;
    }
    if(spherical||!snap||!ready||d.anchor||!d.tool||placingVertex(d)||placingCut(d)||stalePick()||
      ids.some(id=>inputFor(d,id).kind==='object'))return false;
    const point=d.inputs.at(-1);
    const projected=point?.kind==='point'?(d.positions?.get(point.id)??scene.snapshot.points.find(p=>p.id===point.id)?.position):undefined;
    const target=scene.snaps.closest(state,probe,ids,{
      previous:point&&projected?{point,position:projected}:undefined,
      selection:d.tool==='Point'&&!slot.references.length&&selection.length?selection:slot.snapSelection,
      restrictPoints:!!slot.references.length,
      standalone:d.tool==='Point',lineTool:d.tool==='Line'&&!d.inputs.length,
      suggest:(dots,lines)=>{if(!click)scene.suggestSnaps(dots,lines);}
    },p=>['basis','path'].includes(inputFor(d,p.id).kind));
    if(!target)return false;
    const {tool,inputs,position,branch,end,kind,reference,directrix}=target;
    preselect(null);
    if(click){
      scene.leavePointer();
      try{
        const args=branch?[branch]:tool==='PointOnLine'?['1/2']:[];
        if(end){
          perform(model=>{
            const defs=buildDefinition(tool,inputs,args,model.document.definitions);
            model.change(doc=>doc.add(slot.output(defs)));complete();select(defs[0].id);
          });
        }else newPoint(tool,inputs,args,position);
      }
      catch(e){setError(e instanceof Error?e.message:String(e));}
    }else{
      const hint=guide(position,kind);
      if(!hint)return false;
      hint.caption=target.caption??(tool==='CommonPerpendicular'?'公垂线':captions[kind]);
      if(end)hint.strokes.push({a:position,b:end,extent:'line'});
      if(reference&&!point)hint.strokes.push({a:reference,b:position});
      if(directrix)(hint.helpers??=[]).push({...directrix,extent:'line'});
      if(kind==='cayley'&&d.tool==='Point'&&slot.references.length===7)scene.setReferencePreview(hint,slot.references);
      else scene.setPreview(null,false,hint);
    }
    return true;
  }
  function pointer(sample:ConstructionSample,click:boolean,alt:boolean){
    try{
      const d=slot.draft;if(!d.tool||!ready||parameterTool||sample.hit&&stalePick())return;
      if(spherical&&sphere){
        const hit=sample.hit;
        const input=hit&&inputFor(d,hit.id);
        preselect(null);
        if(!hit||!input||input.kind!=='point'&&hit.id!==sphere.id||ball?.status!=='valid'||!ball.sphere){
          scene.setPreview(null);
          if(click)setError('请在实球 '+sphere.name+' 上选点');
          return;
        }
        if(click){
          scene.leavePointer();
          commitHit(input,hit.position);
        }else{
          const first=d.inputs[0]?.id;
          const p=first?(d.positions?.get(first)??scene.snapshot.points.find(v=>v.id===first)?.position):undefined;
          const point=input.kind==='point';
          const q=point?hit.position:radialAttachment([...hit.position],ball.sphere);
          if(q)scene.setPreview(null,false,sphereGuide(ball.sphere,spherical,[q[0],q[1],q[2]],p,point,slot.helpers));
          else scene.setPreview(null);
        }
        return;
      }
      if(d.anchor){
        preselect(null);
        const raw=placement(sample,d.anchor);
        const snapped=raw&&!alt?sample.snapGrid?.(raw,'vertical'):undefined;
        const p=snapped??raw;
        scene.setPreview(p,true,p?guide(p,snapped?'grid':'height'):undefined);
        if(click){
          if(!p)throw new Error('当前视线无法定位高度, 请旋转视角');
          d.anchor=undefined;newPoint('Point',[],p.map(dragCoordinate),p);
        }
        return;
      }
      if(placingCut(d)||placingVertex(d)){
        if(stalePick())return;
        const input=sample.hit&&inputFor(d,sample.hit.id);
        if(input?.kind==='point'&&allowConstructionHit(input,snap,alt)){
          preselect(null);
          if(click)pickPoint(input.source);
          else scene.setPreview(null,false,guide(sample.hit!.position,'point'));
        }else if(placingCut(d))previewEdges(sample,click);
        else polygonPoint(sample,click);
        return;
      }
      if(!alt&&sample.exact?.())return;
      const onBase=sample.base&&sample.hit?.id===sample.base.id&&takesPoint(d)&&
        inputFor(d,sample.base.id).kind==='basis';
      const input=sample.hit&&inputFor(d,sample.hit.id);
      if(input?.kind==='blocked'&&!alt){
        scene.setPreview(null);preselect(null);
        if(click)setError('此对象不符合当前工具的输入类型. '+prompt);
        return;
      }
      if(sample.hit&&!onBase&&input&&allowConstructionHit(input,snap,alt)){
        if(!click)preselect(attachmentTarget(input));
        if(!click&&previewFinalInput(input))return;
        const kind=snapKind(input);
        scene.setPreview(null,false,kind?guide(sample.hit.position,kind):
          !click&&input.kind==='object'?guide(sample.hit.position,'point',input.source):undefined);
        if(click)commitHit(input,sample.hit.position);
        return;
      }
      preselect(null);
      if(!takesPoint(d)){scene.setPreview(null);if(click)setError(prompt);return;}
      if(!hasLibrary(state.imports,BASIC_IMPORT)){if(click)throw new Error('补建点需要导入 basic');return;}
      if(sample.base){
        const p=sample.base.point?.(alt);
        scene.setPreview(null,false,p?guide(p,sample.base.grid&&!alt?'grid':'free'):undefined);
        if(click){
          if(!p)throw new Error('当前视线无法定位基准面, 请旋转视角');
          newPoint('Point',[],p.map(dragCoordinate),p);
        }
        return;
      }
      // On empty canvas a five-point conic already has its own carrier.
      // Keep explicit attachments and a user-selected work plane above.
      if(d.tool==='ConicPoints'&&d.inputs.length>=3&&d.inputs.slice(0,3).every(p=>{
        const result=state.results.get(p.id);
        return result?.status==='valid'?!result.value.approximate&&!!result.value.coordinates:
          d.points.some(q=>q.id===p.id&&q.tool.name==='Point');
      })&&draftBasis(d,scene.snapshot.points,3)){
        polygonPoint(sample,click);return;
      }
      const raw=placement(sample);
      const snapped=raw&&!alt?sample.snapGrid?.(raw,'horizontal'):undefined;
      const p=snapped??raw;
      scene.setPreview(p,false,p?guide(p,snapped?'grid':'free'):undefined);
      if(click){
        if(!p)throw new Error('当前视线无法定位水平位置, 请旋转视角');
        d.anchor=p;redraw();
      }
    }catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  function pointOnSheet(parent:ConstructionDefinition,p:DisplayVector3){
    const source=state.results.get(parent.id);
    if(source?.status!=='valid'||!source.display)throw new Error('当前对象不可用于定位');
    if(parent.kind==='polygon')newPoint('PointOnPolygon',[parent],basisParameters(p,source.display.slice(0,3),'plane').map(dragCoordinate),p);
    else if(parent.kind==='triangle')newPoint('TrianglePointFrame',[parent],triangleWeights(p,source.display),p);
    else{
      const line=parent.kind!=='plane',args=basisParameters(p,source.display,line?'line':'plane');
      if(source.value.extent==='segment')args[0]=Math.min(1,Math.max(0,args[0]));
      if(source.value.extent==='ray')args[0]=Math.max(0,args[0]);
      newPoint(line?'PointOnLine':'PointOnPlane',[parent],args.map(dragCoordinate),p,!!source.value.realPatch);
    }
  }
  function sheetClick(parent:ConstructionDefinition,id:string|null,p:DisplayVector3){
    try{
      if(!active){select(id);return;}
      if(parameterTool||stalePick())return;
      const d=slot.draft,input=inputFor(d,id);
      if(input.kind!=='free'){
        commitHit(input,p);
        if(d.tool==='Point'&&d.anchor){d.anchor=undefined;scene.setPreview(null);redraw();}
      }else if(placingVertex(d))polygonPoint({point:p},true);
      else if(placingCut(d))setError('请在空间视图的辅助棱上取点');
      else if(takesPoint(d,planar))pointOnSheet(parent,p);
      else setError('请选择符合工具要求的对象');
    }catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  function sheetPreview(id:string|null,p?:DisplayVector3,grid=false){
    const d=slot.draft;
    if(!p||!d.tool||parameterTool||stalePick()){preselect(null);scene.leavePointer();return;}
    const input=inputFor(d,id);
    if(input.kind==='free'&&placingVertex(d)){polygonPoint({point:p},false,grid);return;}
    if(input.kind==='free'&&placingCut(d)){previewEdges();return;}
    const kind=input.kind==='free'&&takesPoint(d,planar)?grid?'grid':'free':snapKind(input);
    preselect(attachmentTarget(input));
    if(previewFinalInput(input))return;
    scene.setPreview(null,false,kind?guide(p,kind):input.kind==='object'?guide(p,'point',input.source):undefined);
  }
  function markers(displayState:SessionState,names:ReadonlyMap<string,string>,selected:string|null,
    isolation:ReadonlySet<string>|null):Parameters<Viewport['setIdealMarkers']>{
    const d=slot.draft;
    if(d.anchor||parameterTool||spherical)return [[],()=>{}];
    const markerMode=idealMarkerMode(d);
    const markers=idealMarkers(displayState,names,d.points,selected,markerMode,picked)
      .filter(marker=>!isolation||!marker.pointId||isolation.has(marker.pointId));
    return [markers,({pointId,edge})=>{
      if(d!==slot.draft||store.owner(owner)!==owner)return;
      const source=state.definitions.find(o=>o.id===edge.id);
      if(!source)return;
      if(pointId){
        const point=state.definitions.find(o=>o.id===pointId)??d.points.find(o=>o.id===pointId);
        if(!point)return;
        if(active==='IdealPoint')choose(null);
        pickPoint(point);
      }else if(markerMode==='input'){
        newPoint('IdealPoint',[source],[]);
      }else if(markerMode==='construct'){
        finishWith(source);
      }else{
        perform(m=>{
          const defs=buildDefinition('IdealPoint',[source],[],m.document.definitions);
          m.change(doc=>doc.add(slot.output(defs)));select(defs[0].id);
        });
      }
    }];
  }
  function acceptsHit(id:string,alt=false){
    if(!slot.draft.tool)return true;
    if(spherical){
      if(id===sphere?.id)return true;
      return !bypassSnap(snap,alt)&&spherePointCandidate(id);
    }
    if(slot.draft.anchor)return false;
    const input=inputFor(slot.draft,id);
    // Keep a hit on an incompatible curve or surface. Passing through it
    // would create a free point or pick a different object behind it.
    if(variableSphereTool(active)&&(input.kind==='point'||input.kind==='object')&&!usableConstraint(input.source))return false;
    return allowConstructionHit(input,snap,alt);
  }
  return {owner,slot,draft,active,picked,references,toggleReference,prompt,controls,precise,acceptsHit,parameterTool,parameterMode,applyConstruction,applyConstructionMany,buildOnSheet,choose,complete,card,infinityInput,pointer,sheetClick,sheetPreview,markers,
    sphere,setSphere,sphereAngles,changeSphereConstraint,generators,chooseGenerator,previewRadius,previewEdges,adoptSelection,commitMethod};
}
