import {infinityConicTools} from './infinity-conics.ts';
import {infinityLocalTools} from './infinity-local.ts';
import {infinityTetraTools} from './infinity-tetra.ts';
import {infinityTools} from './infinity.ts';
import {infinitySectionTools} from './infinity-sections.ts';
import {infinityAxesTools} from './infinity-axes.ts';
import {withPlaneAction} from './plane-action.ts';
import {metadataOnly} from '../descriptor-mode.ts';
import {spatialTools} from './spatial.ts';
import {kleinTools} from './klein.ts';
import {qcomplexTools} from './qcomplex.ts';
import {focalTools} from './focal.ts';
import {kummerTools} from './kummer.ts';
import {cremonaTools} from './cremona.ts';
import {birationalTools} from './birational.ts';
import {deepTools} from './deep.ts';
import {rangeSpecialTools} from './range-special.ts';
import {liftTools} from './lifts.ts';
import {rangeTools} from './ranges.ts';
import {ruledTools} from './ruled.ts';
import {netTools} from './quadric-net.ts';
import {systemTools} from './quadric-systems.ts';
import {quarticTools} from './quartics.ts';
import {rulingMapTools} from './ruling-map.ts';
import {dynamicsTools} from './dynamics.ts';
import {correlationTools} from './correlations.ts';
import {planeProjectionTools} from './planeProjections.ts';
import {pencilTools} from './pencils.ts';
import {twistedTools} from './twisted.ts';
import {biformTools} from './biforms.ts';
import {ponceletTools} from './poncelet.ts';
import {BASIC_IMPORT} from '../catalog.ts';
import {chartTools} from './charts.ts';
import {projectiveMapTools,fixedProjectiveMap as literalMap} from './maps.ts';
import {generator} from './generators.ts';
export {generatorDirections,previewGenerators,hasImaginaryRulings} from './generators.ts';
import {geometryMatrixTools,transformationTools,transformationDescriptors,mapTool,compute,conicResult,geometryRequest} from '@projective3d/library';
import type { GeometryValue, ObjectKind } from '@projective3d/contracts';
import type { ExtensionTool } from '@projective3d/library';

export const PROJECTIVE_IMPORT={...BASIC_IMPORT};
const worldActions=(metadataOnly?transformationDescriptors:transformationTools)(PROJECTIVE_IMPORT,false);
export const fixedProjectiveMap=/* @__PURE__ */ literalMap(PROJECTIVE_IMPORT);
function exactRelation(t:ExtensionTool):ExtensionTool{
  const run=t.evaluate;
  const takesLines=t.inputs.includes('line');
  return {...t,projectiveRelation:true,evaluate:run&&( (d,inputs,kernel)=>{
    if(inputs.some(v=>v.projectiveMap?.conjugate||v.conjugateCorrelation)&&
      !/^(Dynamics(SourcePlane|TargetPlane|PlaneMatrix|IsInvolution(Plane)?)|Correlate(Inverse)?(point|line|plane|lineFamily)|InverseCorrelation|Compose(Correlations|MapCorrelation|CorrelationMap)|IsPolarity|SelfConjugate(point|line|plane)|Plane(Preimage|Image).+|AbsoluteQuadric)$/.test(t.id))
      return {status:'unsupported',reason:'此构造需要复线性变换, 不支持共轭半线性作用'};
    // Only evaluators that explicitly respect the carrier can consume a plane map.
    if(inputs.some(v=>v.projectiveMap&&v.plane)&&
      !/^(Dynamics|LineCongruenceMap|Deep(Group|CommonFixed|Period|IsInvariant)|Plane(Image|Preimage)|Compose(MapPlaneCorrelation|PlaneCorrelationMap))/.test(t.id))
      return {status:'invalid',reason:'此构造需要作用于整个空间的变换, 不能使用平面对应'};
    if(inputs.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))
      return {status:'unsupported',reason:'射影对应需要精确输入'};
    // A segment in a projective line slot denotes its entire support.
    // Keep the original definition and value intact for bounded uses.
    const args=takesLines&&inputs.some(v=>v.kind==='segment')?
      inputs.map((v,i)=>v.kind==='segment'&&t.inputs[i]==='line'?{...v,kind:'line' as const,extent:'line' as const}:v):inputs;
    const result=run(d,args,kernel);
    return t.kind==='projectiveMap'?withPlaneAction(result,kernel):result;
  })};
}
function tool(id:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,fields?:string[],defaults?:string[]):ExtensionTool {
  return {library:PROJECTIVE_IMPORT,group:fields?'command':'projective',id,command:id,label,kind,inputs,description,fields,defaults,scalars:fields?.length,defaultRegion:kind==='plane'?'full':undefined};
}
function polarity(id:string,label:string,kind:ObjectKind,input:ObjectKind):ExtensionTool[]{
  const hint=id==='Pole'?' 也可选择圆锥曲线或圆, 再选同平面内的一条载线.':
    id==='PolarLine'?' 也可选择圆锥曲线或圆, 再选同平面内的一点.':'';
  const variants:ExtensionTool[]=(['quadric','sphere'] as const).map(surface=>({
    ...tool(id,label,kind,[input,surface],'选择'+({point:'点',plane:'平面',line:'直线的射影载线'}[input as 'point'|'plane'|'line'])+'与一个非退化二次曲面或球, 构造对应的'+label+'.'+hint),
    group:'polarity',id:surface==='sphere'?id+'Sphere':id
  }));
  if(id!=='PolarPlane'){
    for(const carrier of ['curve','circle'] as const){
      const name=carrier==='curve'?'圆锥曲线':'圆';
      variants.push({...tool(id,name+'的'+label,kind,[id==='Pole'?'line':'point',carrier],
        '选择非退化'+name+'与同平面内的'+(id==='Pole'?'载线':'点')+', 构造对应的'+label+'.'),
        group:'polarity',id:id+(carrier==='curve'?'Conic':'Circle')});
    }
  }
  return variants;
}
export const projectiveTools:ExtensionTool[]=[
  tool('HomogeneousPoint','齐次点','point',[],'输入世界齐次坐标, W 可为 0.',['X','Y','Z','W'],['0','0','0','1']),
  tool('HomogeneousPlane','齐次平面','plane',[],'输入平面 aX+bY+cZ+dW=0 的系数.',['a','b','c','d'],['0','0','1','0']),
  tool('PluckerLine','Plücker 直线','line',[],'按 12, 13, 14, 23, 24, 34 输入六个反对称分量.',['12','13','14','23','24','34'],['0','0','1','0','0','0']),
  tool('QuadricForm','齐次二次曲面','quadric',[],'输入十个单项式的系数. 交叉项为多项式系数.',['X²','Y²','Z²','W²','XY','XZ','XW','YZ','YW','ZW'],['1','1','1','-1','0','0','0','0','0','0']),
  tool('InfinityPlane','无穷远平面','plane',[],'创建标准仿射结构的无穷远平面 W=0.'),
  tool('IdealPoint','无穷远点','point',['line'],'选择直线, 线段或射线, 取载线与无穷远平面的交点.'),
  {...tool('AbsoluteConic','球圆','curve',[],'创建无穷远平面上的绝对二次曲线, 无实点.'),
    evaluate:metadataOnly?undefined:(_d,_inputs,kernel)=>{
      const value=compute(kernel,geometryRequest('AbsoluteConic',[])) as GeometryValue;
      return conicResult(value,null,0,0);
    }},
  ...([['CircularPointPoints',['point','point','point']],['CircularPointTriangle',['triangle']],['CircularPoint',['plane']]] as const).map(([id,inputs]):ExtensionTool=>({
    ...tool('CircularPoint','虚圆点','point',[...inputs],'选择三点, 三角形或平面, 作所在平面与球圆的交点.',['分支'],['1']),
    id,group:'projective',branches:['分支 1','分支 2']
  })),
  tool('CrossRatio','交比','scalar',['point','point','point','point'],'依次选四个共线点, 共轴平面, 共面共点直线或同族母线. 圆, 二次曲线或扭三次曲线先选曲线, 再选四点.'),
  ...(['plane','line','curve','circle'] as const).map(kind=>({
    ...tool('CrossRatio','交比','scalar',kind==='line'||kind==='plane'?Array(4).fill(kind):[kind,'point','point','point','point'],'有序交比'),
    id:'CrossRatio_'+kind
  })),
  {...tool('LineDirection','直线','line',['point','vector'],'过点沿向量方向作直线.'),group:'command'},
  ...([['Point','点','point'],['Line','直线','line'],['Plane','平面','plane'],
    ['Quadric','二次曲面','quadric'],['Sphere','球面','sphere']] as const).map(([target,title,input])=>({
      ...tool('Conjugate'+target,title+'的复共轭',input==='sphere'?'quadric':input,[input],
        '按世界标架的实结构取复共轭.'+(input==='line'?' 线段和射线取整条载线.':input==='sphere'?' 输出二次曲面.':'')),
      command:'Conjugate',group:'command' as const
    })),
  ...worldActions,
  ...projectiveMapTools(PROJECTIVE_IMPORT,worldActions),
  ...planeProjectionTools(PROJECTIVE_IMPORT),
  ...[
    ...infinityTetraTools(PROJECTIVE_IMPORT),
    ...infinityLocalTools(PROJECTIVE_IMPORT),
    ...infinityConicTools(PROJECTIVE_IMPORT),
    ...infinityTools(PROJECTIVE_IMPORT),
    ...infinityAxesTools(PROJECTIVE_IMPORT),
    ...infinitySectionTools(PROJECTIVE_IMPORT),
    ...rangeTools(PROJECTIVE_IMPORT),
    ...rangeSpecialTools(PROJECTIVE_IMPORT),
    ...liftTools(PROJECTIVE_IMPORT),
    ...ruledTools(PROJECTIVE_IMPORT),
    ...netTools(PROJECTIVE_IMPORT),
    ...systemTools(PROJECTIVE_IMPORT),
    ...quarticTools(PROJECTIVE_IMPORT),
    ...rulingMapTools(PROJECTIVE_IMPORT),
    ...dynamicsTools(PROJECTIVE_IMPORT),
    ...correlationTools(PROJECTIVE_IMPORT),
    ...pencilTools(PROJECTIVE_IMPORT),
    ...twistedTools(PROJECTIVE_IMPORT),
    ...biformTools(PROJECTIVE_IMPORT),
    ...ponceletTools(PROJECTIVE_IMPORT),
    ...kleinTools(PROJECTIVE_IMPORT),
    ...spatialTools(PROJECTIVE_IMPORT),
    ...qcomplexTools(PROJECTIVE_IMPORT),
    ...focalTools(PROJECTIVE_IMPORT),
    ...kummerTools(PROJECTIVE_IMPORT),
    ...cremonaTools(PROJECTIVE_IMPORT),
    ...birationalTools(PROJECTIVE_IMPORT),
    ...deepTools(PROJECTIVE_IMPORT),
  ].map(exactRelation),
  tool('Harmonic','调和共轭','point',['point','point','point'],'依次选择互异共线点 A, B, X, 求满足 (A,B;X,Y)=-1 的 Y. 也可选一点与两条异面直线, 关于公共截线上的两交点作调和共轭.'),
  {...tool('HarmonicSkew','异面直线调和共轭','point',['point','line','line'],'选择两条异面直线外的一点和这两条直线.'),command:'Harmonic'},
  ...(['quadric','sphere'] as const).flatMap(surface=>[
    tool('TangentPlane','切平面','plane',[surface,'point'],'在曲面上的非奇异点处求切平面.'),
    tool('ContactPoint','切平面的切点','point',[surface,'plane'],'求非退化二次曲面与切平面的切点.'),
    tool('SingularSpace','奇异子空间','matrix',[surface],'按列给出二次型核空间的基. 空矩阵表示无奇点.'),
    tool('DualForm','切平面的对偶方程','matrix',[surface],'在世界坐标中给出切平面满足的二次型, 退化时须同时满足线性约束.'),
    tool('ContactSpace','切触子空间','matrix',[surface,'plane'],'返回切触点集的射影闭包的列基, 首列是光滑切点, 后续列张成奇异子空间.'),
    tool('ContactLine','切触母线','line',[surface,'plane'],'选择秩三的二次曲面和它的切平面, 生成切触母线.'),
    tool('DualQuadric','对偶二次型矩阵','matrix',[surface],'在世界平面坐标中求非退化二次曲面的逆矩阵.'),
    {...tool('Generator','过点的母线','line',[surface,'point'],'选择曲面和曲面上的点, 按分支 1 或 2 取实母线或虚母线. 数值附着点给出近似母线.',['分支'],['1']),
      acceptsPreview:true,evaluate:metadataOnly?undefined:generator}
  ].map(t=>({...t,id:t.id+(surface==='sphere'?'Sphere':''),group:t.id==='TangentPlane'&&surface==='quadric'?'differential' as const:'command' as const}))),
  ...polarity('PolarPlane','极面','plane','point'),
  ...polarity('Pole','极点','point','plane'),
  ...polarity('PolarLine','极线','line','line'),
  ...geometryMatrixTools(PROJECTIVE_IMPORT,false),
  ...chartTools(PROJECTIVE_IMPORT),
  mapTool(PROJECTIVE_IMPORT,false,false),mapTool(PROJECTIVE_IMPORT,false,true),
];
// Read existing projects without exposing a redundant creation command.
export const legacyProjectiveTools=[tool('MeetPlanes','三面交点','point',['plane','plane','plane'],'选择三个平面, 求唯一公共点.')];
