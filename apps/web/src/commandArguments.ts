import type {ToolDescriptor} from '@projective3d/basic';

// Tool IDs distinguish roles even when two signatures use the same kinds.
const angle=['一边上的点','角顶点','另一边上的点'];
const polygon=['第一个顶点','第二个顶点','第三个及后续顶点'];
const dihedral=['棱上第一点','棱上第二点','第一面内的点','第二面内的点'];
const transport=['度量','移动路径','起点切向量'];
const star=['公共截线',...['第一','第二','第三','第四','第五'].map(n=>n+'条异面直线')];
const roles:Record<string,string[]>={
  SylvesterPentahedron:['三次曲面'],PentahedronPlane:['完全五面体','面序号'],
  CompletePentahedron:['顶点 A','顶点 B','顶点 C','顶点 D','截点 E','截点 F','截点 G'],
  Polygon:polygon,PolygonArea:polygon,
  PolygonPoint:['顶点 A','顶点 B','顶点 C','第一参数','第二参数'],
  EdgePoint:['第一端点','第二端点','位置参数'],
  PointOnPolygon:['多边形','第一参数','第二参数'],
  FaceTriangle:['四面体','面序号'],FacePolygon:['四面体','面序号'],
  PentahedronRegion:['完全五面体','面序号','区域序号'],
  DoubleSix:star,CubicSurface:star,CubicSurfaceDoubleSix:['Schläfli 双六'],
  Vector:['起点','终点'],VectorAt:['起点','向量'],Translate:['待平移点','平移向量'],
  VectorComponents:['x 分量','y 分量','z 分量'],
  Segment:['起点','终点'],Ray:['起点','方向点'],LineDirection:['经过的点','方向向量'],
  PlaneConic:['圆锥曲线'],PlaneCircle:['圆'],
  PlanePointLine:['线外的点','平面内的直线'],PlaneLines:['第一条直线','与它共面的直线'],
  Foot:['待投影点','投影直线'],PlaneFoot:['待投影点','投影平面'],
  PointOnLine:['直线','位置参数'],PointOnPlane:['平面','第一参数','第二参数'],
  SphereCenterPoint:['球心','球面上的点'],SphereRadius:['球心','半径'],
  CircleAxisPoint:['圆的轴线','圆上的点'],CircleCenterPointPlane:['圆心','圆上的点','所在平面'],
  CircleCenterPointTriangle:['圆心','圆上的点','确定平面的三角形'],
  GreatCircle:['球','球面上的点','球面上另一点'],SphereCircle:['球','球面圆心','圆上的点'],
  SphericalDistance:['球','球面起点','球面终点'],
  Ellipse:['第一焦点','第二焦点','椭圆上的点'],Hyperbola:['第一焦点','第二焦点','双曲线上的点'],
  Parabola:['准线','焦点'],Angle:angle,AngleBisector:angle,
  AnglePointLinePoint:['第一面内的点','公共棱','第二面内的点'],
  DihedralAngle:dihedral,AngleBisectorPlanePoints:dihedral,
  Mirror:['原像','对称平面'],MirrorLinePoint:['原像','对称轴'],CentralSymmetry:['原像','对称中心'],
  Invert:['原像','反演球'],InvertCirclePoint:['原像','反演圆'],
  Rotate:['原像','旋转轴'],RotatePlanePoint:['原像','旋转中心','平面或三角形'],
  ParallelLine:['经过的点','与新直线平行的直线'],ParallelPlane:['经过的点','与新平面平行的平面'],
  PerpendicularLineLine:['经过的点','所垂直的直线'],PerpendicularLinePlane:['经过的点','所垂直的平面'],
  PerpendicularPlanePointLine:['经过的点','法线方向的直线'],PerpendicularPlaneLinePlane:['面内直线','所垂直的平面'],
  LinePencil:['线束中心','所在平面'],LineCongruence:['第一准线','第二准线'],
  ChartChange:['原标架矩阵','目标标架矩阵'],Harmonic:['第一基点','第二基点','待求共轭的点'],
  ChartPoint:['标架矩阵','点的坐标列'],ChartLine:['标架矩阵','直线矩阵'],
  ChartQuadric:['标架矩阵','二次型矩阵'],ChartPlane:['标架矩阵','平面系数列'],
  HomogeneousPoint:['齐次坐标 X','齐次坐标 Y','齐次坐标 Z','齐次坐标 W'],
  HomogeneousPlane:['X 系数','Y 系数','Z 系数','W 系数'],
  FreeLine:['起点 x','起点 y','终点 x','终点 y'],
  ContainingComplex:['直线族','第一约束行号','第二约束行号','第一项系数','第二项系数'],
  FlatTorusVectors:['第一格向量','第二格向量'],FlatTorus:['第一格向量 x','第一格向量 y','第二格向量 x','第二格向量 y'],
  Geodesic:['度量','起点','初始切向量'],GeodesicCircle:['度量','圆心'],GeodesicGrid:['度量','极点'],
  ExpMap:['度量','起点','切向量'],ExpMapZero:['度量','起点'],
  CutLocus:['度量','基点'],CutLocusRadius:['度量','基点'],
  ConjugatePoints:['测地线'],FirstConjugatePoint:['测地线'],ConjugateLocus:['度量','基点'],ConjugateLocusRadius:['度量','基点'],
  JacobiField:['测地线','初始变分向量','初始协变导数'],
  ParallelTransport:transport,ParallelTransportField:transport,
  MetricLength:['度量','基点','切向量'],MetricAngle:['度量','基点','第一切向量','第二切向量'],
  SectionalCurvature:['度量','基点','第一切向量','第二切向量'],
  TransformChart:['张量或联络','换图后的度量'],
  MetricLengthTensor:['度量','切向量张量'],MetricAngleTensor:['度量','第一切向量张量','第二切向量张量'],
  SectionalCurvatureTensor:['度量','第一切向量张量','第二切向量张量'],
  Substitute:['表达式','待替换的符号'],Curve:['x 表达式','y 表达式','z 表达式','参数下限','参数上限'],
  Surface:['x 表达式','y 表达式','z 表达式','u 下限','u 上限','v 下限','v 上限'],
  OrthocentricTetrahedron:['顶点 A','底边长','第三点水平偏移','第三点高度','第四点高度'],
  TrirectangularTetrahedron:['直角顶点','x 轴有向棱长','y 轴有向棱长','z 轴有向棱长'],
  IsodynamicTetrahedron:['反演中心','中心 x 偏移','中心 y 偏移','中心 z 偏移','外接立方体半边长'],
  EquifacialTetrahedron:['中心','长方体半长','长方体半宽','长方体半高'],RegularTetrahedron:['中心','棱长']
};

const projectiveRoles:Record<string,string[]>={
  RangePerspectiveMap:['投影中心','原直线','像直线'],
  RangePerspectiveMapAxis:['投影轴','原直线','像直线'],
  RangePerspectiveMapRays:['公共截线','原线束中心','像线束中心'],
  RangePerspectiveMapDual:['对偶透视轴','原平面','像平面'],
  RangePerspectiveMapPlanes:['公共截线','原束第一面','原束第二面','像束第一面','像束第二面'],
  RangePerspectiveMapPointLine:['点列载线','线束中心'],
  RangePerspectiveMapPointPlane:['点列载线','面束轴线'],
  RangeIsPerspectiveAxis:['一维对应','投影轴或截线'],
  RangePerspectiveFactor:['一维对应','分解步骤'],
  RangeCompose:['一维对应','一维对应'],
  RangeFregierCenterChords:['第一对原像','第一对像','第二对原像','第二对像'],
  ConicLift:['圆锥曲线对应'],QuadricLift:['第一族母线对应','第二族母线对应'],
  PlaneCorrelation:['载面','三阶矩阵'],PlaneCorrelationBetween:['原平面','像平面','三阶矩阵'],
  InversePlanarPolarity:['平面相关'],ComposePlanarPolarities:['平面相关','平面相关'],
  ComposeMapPlaneCorrelation:['平面直射变换','平面相关'],ComposePlaneCorrelationMap:['平面相关','平面直射变换'],
  ComposeCorrelations:['空间相关','空间相关'],KleinComposeKlein:['Klein 变换','Klein 变换'],
  KleinKleinMapMatrix:['四阶或六阶矩阵'],KleinCorrelationKleinMap:['空间相关或四阶矩阵'],
  KleinLiftCollineation:['Klein 变换或六阶矩阵'],KleinLiftCorrelation:['Klein 变换或六阶矩阵'],
  KleinBaryKleinMap:['四面体标架','四阶或六阶矩阵'],KleinBaryCorrelationKleinMap:['四面体标架','点面相关的四阶矩阵'],
  KleinBaryLiftCollineation:['四面体标架','六阶矩阵'],KleinBaryLiftCorrelation:['四面体标架','六阶矩阵'],
  BiformCorrespondence:['双齐次系数矩阵'],BiformBound:['双齐次系数矩阵','载体对应'],
  BiformBeforeRange:['一维对应','双齐次对应'],BiformAfterRange:['双齐次对应','一维对应'],
  BiformCompose:['双齐次对应','双齐次对应']
};

function rangeArguments(t:ToolDescriptor,labels:string[]){
  if(t.id.startsWith('RangePolarInvolution')){
    if(t.inputs[0]==='curve')labels[0]='二次曲线';
    labels[1]='不相切的直线';
  }else if(t.command==='RangeInvolution'){
    const start=Number(t.inputs[0]==='curve'||t.inputs[0]==='circle');
    const n=t.inputs.length-start,kind=labels[start];
    const terms=n===2?['第一不动','第二不动']:n===3?['原像','共轭','不动']:['第一对原像','第一对像','第二对原像','第二对像'];
    terms.forEach((term,i)=>labels[start+i]=term+kind);
  }else if(t.id.startsWith('RangeCorrespondenceMatrix')){
    labels[0]='二阶矩阵';
    const n=t.inputs.length-1,marks=['第一基点','第二基点','单位点'];
    for(let i=0;i<n;i++)labels[i+1]=n<=3?marks[i]:(i<n/2?'原标架':'像标架')+marks[i%(n/2)];
  }else if(t.command==='FregierInvolution'||t.command==='FregierPoint'){
    labels[1]='对合中心';
    if(t.inputs[2])labels[2]=t.command==='FregierPoint'?'待求共轭的点':'曲线上一点';
  }else if(t.inputs[0]==='matrix'&&t.command!=='IsRangeInvolution')labels[0]='一维对应';
}

function describePairs(t:ToolDescriptor,labels:string[]){
  const spatial=/^(Spatial(Correspondence|Correlation)|(Correspondence|Correlation)Basis)$/.test(t.id);
  const plane=t.id.startsWith('PlaneCorrespondence')||t.id.startsWith('PlaneCorrelation');
  const curves=t.inputs.filter(k=>k==='curve'||k==='circle').length;
  const planes=plane&&t.inputs[0]==='plane'?2:0;
  const n=(t.inputs.length-curves-planes)/2;
  let i=0;
  for(const [slot,kind] of t.inputs.entries()){
    if(plane&&kind==='plane'){
      labels[slot]=slot?'像平面':'原平面';
      continue;
    }
    if(kind==='curve'||kind==='circle'){
      if(curves===2||t.command!=='ProjectiveMap')labels[slot]=(slot?'像':'原')+labels[slot];
      continue;
    }
    labels[slot]=(i<n?'原像':'对应像')+(spatial?'元素':labels[slot])+(i%n+1);
    i++;
  }
}

export function describeArguments(t:ToolDescriptor,labels:string[]){
  if(t.projectiveRelation){
    const named=projectiveRoles[t.id];
    if(named)labels.splice(0,named.length,...named);
    else if(t.id.startsWith('Range'))rangeArguments(t,labels);
    if(t.command==='PlanarCorrelate'||t.command==='PlanarCorrelateInverse'){
      labels[0]='平面相关';
      labels[1]=(t.command==='PlanarCorrelate'?'原像':'像')+labels[1];
    }
    if(t.id.startsWith('Biform')&&/^(Image|Preimage|Fiber|InverseFiber)$/.test(t.command)){
      const inverse=t.command==='Preimage'||t.command==='InverseFiber';
      labels[0]='双齐次对应';
      labels[1]=(inverse?'像':'原像')+(t.inputs[1]==='matrix'?'齐次参数':labels[1]);
    }
    if(t.command==='Project'){
      labels[0]='原像'+labels[0];
      labels[1]='目标平面';
      if(t.inputs[2])labels[2]=t.inputs[2]==='point'?'投影中心':'方向'+labels[2];
    }
    if(t.command==='PlaneImage'||t.command==='PlanePreimage'){
      labels[1]='原平面';
      if(t.inputs.length===4)labels[2]='像平面';
      labels[labels.length-1]=(t.command==='PlaneImage'?'原像':'像')+labels.at(-1);
    }
    if(t.command==='SurfacePencil')labels[labels.length-1]='成员经过的点';
    if(t.command.startsWith('Compose')||['RangeCompose','BiformBeforeRange','BiformAfterRange'].includes(t.command))
      labels.splice(0,2,'后作用的'+labels[0],'先作用的'+labels[1]);
    if(t.command.startsWith('Poncelet'))labels.splice(0,2,'顶点所在曲线','边相切的曲线');
    if(t.id==='CorrelationPairs'||!t.inputs.includes('matrix')&&['Correspondence','ProjectiveMap','RangeDualCorrespondence','ConicLift',
      'PlaneCorrelation','SpatialCorrespondence','SpatialCorrelation','CorrespondenceBasis','CorrelationBasis'].includes(t.command))
      describePairs(t,labels);
    return;
  }
  const named=roles[t.id];
  if(named)labels.splice(0,named.length,...named);
  if(t.command==='Intersect'&&t.scalars===1||t.branches?.length&&labels.at(-1)==='数值')labels[labels.length-1]='分支序号';
  if(t.command==='ProjectTangent')labels.splice(1,2,'切点','待投影向量');
  if(t.command==='PolarSurface')labels[1]='极点';
  if(t.command==='SymmetricQuartic'&&t.inputs[0]==='tetrahedron')labels[1]='不动点';
  if(t.command==='SteinerQuartic')labels[labels.length-1]='三重点';
  if(t.command==='ReflectionSphereQuintic')labels[labels.length-1]='共球的定点';
  if(t.command==='SurfacePencil')labels.splice(2,2,...(t.scalars===1?['曲面束参数']:['第一项系数','第二项系数']));
  if(t.command==='HessianQuartic'||t.command==='ProductQuartic')labels[labels.length-1]='曲面束参数';
  if(t.id.startsWith('Triangle')&&t.inputs[0]==='point')labels.splice(0,3,'顶点 A','顶点 B','顶点 C');
  if((t.group==='tetraTransform'||t.group==='tetrahedron'||t.id.startsWith('Bary')||t.id==='Frame'||t.id==='Tetrahedron')
    &&t.inputs[3]==='point'&&t.inputs[0]==='point')labels.splice(0,4,'顶点 A','顶点 B','顶点 C','顶点 D');
  if(t.command.endsWith('Projectivity')&&t.inputs.at(-1)==='point')
    labels.splice(-10,10,...Array.from({length:10},(_,i)=>(i<5?'原像点':'对应像点')+(i%5+1)));
  if(t.inputs.at(-1)==='list'&&t.inputs.at(-2)==='list'&&/Projectivity|ProjectiveMap/.test(t.id))
    labels.splice(-2,2,'原像五点列表','对应像五点列表');
}

export function fieldDescription(label:string,command:string){
  if(!/^[a-zA-Z]$/.test(label))return label;
  if(command==='Point')return label+' 坐标';
  if(command==='TrianglePoint')return '重心权重 '+label;
  if(command==='TriangleLine'||command==='Line')return '直线系数 '+label;
  if(command==='HomogeneousCurve'||command==='HomogeneousSurface')return label+' 表达式';
  if(command==='ChartTransition')return '正向映射 '+label;
  if(command==='KummerQuartic'||command==='Tetrahedroid')return '结点参数 '+label;
  if(command==='SectionLine'&&'ijk'.includes(label))return '坐标序号 '+label;
  return '参数 '+label;
}
