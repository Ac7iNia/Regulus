import {basicLibrary} from '@projective3d/library';
import type { ConstructionDefinition, ObjectKind } from '@projective3d/contracts';
import { compatibleInput,compatibleKind,implicitTools,inferredEquationTools,sectionTools,projectivePairing } from '@projective3d/library';
import {conicTools} from './conics.ts';
import {landmarkTools} from './landmarks.ts';
import {angleTools,axisCircle,bisectorTools} from './metric-tools.ts';
import {symmetryAction,symmetryTools} from './symmetry.ts';
import {differentialTools} from './differential-tools.ts';
import {sphericalTools} from './spherical.ts';

export const BASIC_IMPORT = basicLibrary;
export {objectColors} from '@projective3d/library';
import type { ToolDescriptor } from '@projective3d/library';
export type { ToolGroup, ToolDescriptor } from '@projective3d/library';
export const algebraTools=[...implicitTools(BASIC_IMPORT,false),...inferredEquationTools(BASIC_IMPORT),...sectionTools(BASIC_IMPORT),...conicTools(BASIC_IMPORT),...landmarkTools(BASIC_IMPORT)];
export const vectorTools:readonly ToolDescriptor[]=[
  {id:'VectorConjugate',command:'Conjugate',label:'向量的复共轭',group:'command',kind:'vector',inputs:['vector']},
  {id:'Vector',command:'Vector',label:'两点向量',group:'linear',kind:'vector',inputs:['point','point'],description:'依次选择起点 A 和终点 B, 得到向量 B - A.'},
  {id:'VectorComponents',command:'Vector',label:'坐标向量',group:'linear',kind:'vector',inputs:[],scalars:3,fields:['x','y','z'],defaults:['1','0','0'],description:'输入世界坐标的三个分量.'},
  {id:'VectorAt',command:'VectorAt',label:'指定起点',group:'command',kind:'vector',inputs:['point','vector'],description:'选择起点和向量, 在此处画出同一向量.'},
  {id:'Translate',command:'Translate',label:'平移点',group:'command',kind:'point',inputs:['point','vector'],description:'选择点和位移向量, 创建平移后的点.'},
  {id:'Add',command:'Add',label:'向量和',group:'command',kind:'vector',inputs:['vector','vector'],description:'选择两个向量相加.'},
  {id:'Subtract',command:'Subtract',label:'向量差',group:'command',kind:'vector',inputs:['vector','vector'],description:'从第一个向量减去第二个向量.'},
  {id:'Scale',command:'Scale',label:'数乘',group:'command',kind:'vector',inputs:['vector'],scalars:1,fields:['系数'],defaults:['2'],description:'选择向量, 输入数值或滑动条名称.'},
  {id:'Combine',command:'Combine',label:'线性组合',group:'command',kind:'vector',inputs:['vector','vector'],scalars:2,fields:['第一项系数','第二项系数'],defaults:['1','1'],description:'选择两个向量 u, v, 输入系数 a, b 得到 a u + b v.'},
  {id:'Dot',command:'Dot',label:'点积',group:'command',kind:'scalar',inputs:['vector','vector'],description:'选择两个向量, 计算双线性点积.'},
  {id:'Cross',command:'Cross',label:'叉积',group:'command',kind:'vector',inputs:['vector','vector'],description:'按右手顺序计算两个向量的叉积.'},
  {id:'Length',command:'Length',label:'向量长度',group:'command',kind:'scalar',inputs:['vector'],description:'选择一个实向量, 计算欧氏长度.'},
];
export const matrixOperations:readonly ToolDescriptor[]=[
  {id:'MatrixConjugate',command:'Conjugate',label:'矩阵的逐项复共轭',group:'command',kind:'matrix',inputs:['matrix']},
  {id:'MatrixAdd',command:'Add',label:'矩阵和',group:'command',kind:'matrix',inputs:['matrix','matrix']},
  {id:'MatrixSubtract',command:'Subtract',label:'矩阵差',group:'command',kind:'matrix',inputs:['matrix','matrix']},
  {id:'MatrixMultiply',command:'Multiply',label:'矩阵积',group:'command',kind:'matrix',inputs:['matrix','matrix']},
  {id:'MatrixVector',command:'Multiply',label:'矩阵作用于向量',group:'command',kind:'vector',inputs:['matrix','vector']},
  {id:'MatrixScale',command:'Scale',label:'矩阵数乘',group:'command',kind:'matrix',inputs:['matrix'],scalars:1,fields:['系数']},
  {id:'MatrixTranspose',command:'Transpose',label:'转置矩阵',group:'command',kind:'matrix',inputs:['matrix']},
  {id:'MatrixInverse',command:'Inverse',label:'逆矩阵',group:'command',kind:'matrix',inputs:['matrix']},
  {id:'MatrixEntry',command:'Entry',label:'矩阵元素',group:'command',kind:'scalar',inputs:['matrix'],scalars:2,fields:['行号','列号']},
  {id:'MatrixDet',command:'Det',label:'行列式',group:'command',kind:'scalar',inputs:['matrix']},
  {id:'MatrixInertia',command:'Inertia',label:'实对称矩阵惯性指数',group:'command',kind:'matrix',inputs:['matrix'],description:'依次给出正, 负, 零惯性指数.'},
  {id:'MatrixDual',command:'DualTransform',label:'对偶变换矩阵',group:'command',kind:'matrix',inputs:['matrix'],description:'求逆转置, 作用于平面系数列.'},
  {id:'MatrixRref',command:'Rref',label:'行最简形',group:'command',kind:'matrix',inputs:['matrix']},
  {id:'MatrixKernel',command:'Kernel',label:'核空间基',group:'command',kind:'matrix',inputs:['matrix'],description:'每列为一个基向量. 满列秩时基为空.'},
  {id:'MatrixNullity',command:'Nullity',label:'核空间维数',group:'command',kind:'scalar',inputs:['matrix']},
  {id:'MatrixSolve',command:'Solve',label:'线性方程组',group:'command',kind:'matrix',inputs:['matrix','matrix'],description:'解 AX = B. 自由变量取零得到特解, 通解见卡片.'},
  {id:'MatrixOuter',command:'Outer',label:'外积矩阵',group:'command',kind:'matrix',inputs:['matrix','matrix'],description:'用行或列表示 u 和 v, 返回 u vᵀ.'},
  {id:'MatrixOuterVectors',command:'Outer',label:'向量外积矩阵',group:'command',kind:'matrix',inputs:['vector','vector'],description:'返回 u vᵀ, 不取复共轭.'},
  {id:'MatrixRank',command:'Rank',label:'矩阵的秩',group:'command',kind:'scalar',inputs:['matrix']},
];
export const linearBranches:readonly ToolDescriptor[]=(['matrix','scalar'] as const).flatMap((input):ToolDescriptor[]=>[
  {id:'BranchParameter_'+input,command:'BranchParameter',label:'例外参数值',group:'command',kind:'scalar',
    inputs:[input],scalars:1,fields:['序号'],defaults:['1'],description:'按升序取实参数分支的第 i 个例外值, 包括禁点.'},
  {id:'AtBranch_'+input,command:'AtBranch',label:'例外参数处的结果',group:'command',kind:input,
    inputs:[input],scalars:1,fields:['序号'],defaults:['1'],description:'按实参数分支的序号代入原矩阵, 重新消元.'}
]);
export const symmetries=symmetryTools(BASIC_IMPORT);
export const spherical=sphericalTools(BASIC_IMPORT);
const definitions:readonly ToolDescriptor[]=[
  ...vectorTools,...matrixOperations,...linearBranches,
  {id:'MatrixRealPart',command:'Re',label:'矩阵的实部',group:'command',kind:'matrix',inputs:['matrix']},
  {id:'MatrixImaginaryPart',command:'Im',label:'矩阵的虚部',group:'command',kind:'matrix',inputs:['matrix']},
  {id:'RealBlock',command:'RealBlock',label:'复矩阵的实表示',description:'按实部, 虚部的顺序, 将 A+iB 写成分块矩阵 ((A,-B),(B,A)).',group:'command',kind:'matrix',inputs:['matrix']},
  {id:'RealBlockBudget',command:'RealBlock',label:'复矩阵的实表示',description:'指定加倍后的最大行列数, 至多 64.',group:'command',kind:'matrix',inputs:['matrix'],scalars:1,fields:['最大行列数'],defaults:['64']},
  {id:'Matrix',command:'Matrix',label:'矩阵',group:'linear',kind:'matrix',inputs:[],description:'Matrix(n) 创建单位阵, Matrix(m,n) 创建零阵. 超过 8 行或列时用 Matrix(m,n,(第一行),...), 最多 64 行和 64 列.'},
  {id:'Complex',label:'复数',group:'command',kind:'scalar',inputs:[],command:'Complex',scalars:2,fields:['实部','虚部'],defaults:['1','2'],description:'按实部和虚部输入, 两项可引用自由实符号.'},
  ...(['Re','Im','Conjugate','AbsSquared'] as const).map((id,i):ToolDescriptor=>({id,command:id,label:['实部','虚部','复共轭','模平方'][i],group:'command',kind:'scalar',inputs:[],scalars:1,fields:['表达式'],defaults:['Z']})),
  {id:'Symbol',label:'自由符号',group:'command',kind:'scalar',inputs:[],command:'Symbol',description:'声明一个待代入的实数符号.'},
  ...(['Simplify','Expand','Factor'] as const).map((id,i):ToolDescriptor=>({id,command:id,label:['化简','展开','因式分解'][i],group:'command',kind:'scalar',inputs:[],scalars:1,fields:['表达式'],defaults:['f']})),
  {id:'Substitute',label:'代入',group:'command',kind:'scalar',inputs:['scalar','scalar'],command:'Substitute',scalars:1,fields:['代入值'],description:'指定表达式, 自由符号和代入值.'},
  {id:'MatrixSubstitute',label:'矩阵代入',group:'command',kind:'matrix',inputs:['matrix','scalar'],command:'Substitute',scalars:1,fields:['代入值'],defaults:['2']},
  {id:'Scalar',label:'数值',group:'numeric',kind:'scalar',inputs:[],command:'Scalar',scalars:1,fields:['表达式'],defaults:['1'],description:'输入实数或公式, 可引用数值, x(A), y(A), z(A) 和 Distance(A,B).'},
  {id:'Slider',label:'滑动条',group:'numeric',kind:'scalar',inputs:[],command:'Slider',scalars:3,fields:['下限','上限','步长'],defaults:['0','10','0.1'],description:'设置范围和步长. 展开对象卡片拖动或播放.'},
  {id:'Distance',label:'两点距离',group:'numeric',kind:'scalar',inputs:['point','point'],command:'Distance',description:'依次选择两个有限实点, 计算欧氏距离.'},
  ...angleTools,
  {id:'Point',label:'空间点',group:'point',kind:'point',inputs:[],command:'Point',scalars:3},
  {id:'CircleCenter',label:'圆心',group:'command',kind:'point',inputs:['circle'],command:'Center',description:'取圆心.'},
  {id:'SphereCenter',label:'球心',group:'command',kind:'point',inputs:['sphere'],command:'Center',description:'取球心.'},
  {id:'Foot',label:'垂足',group:'command',kind:'point',inputs:['point','line'],command:'Foot',description:'取有限点对直线, 线段或射线所在载线的垂足.'},
  {id:'Polygon',command:'Polygon',label:'多边形',group:'polytopes',kind:'polygon',inputs:['point','point','point'],description:'按顺序选择顶点. 前三点确定平面, 再点首点或点击完成闭合.'},
  {id:'CompletePentahedron',command:'CompletePentahedron',label:'完全五面体',group:'polytopes',kind:'pentahedron',inputs:Array(7).fill('point'),description:'先选四个不共面的点, 再在辅助四面体的三条不同棱上各取一点确定第五面.'},
  {id:'PolygonPlane',command:'PolygonPlane',label:'多边形所在平面',group:'command',kind:'plane',inputs:['polygon']},
  {id:'PolygonPoint',command:'PolygonPoint',label:'三点定面上的点',group:'command',kind:'point',inputs:['point','point','point'],scalars:2},
  {id:'EdgePoint',command:'EdgePoint',label:'棱上点',group:'command',kind:'point',inputs:['point','point'],scalars:1},
  {id:'PointOnPolygon',command:'Point',label:'多边形所在平面上的点',group:'command',kind:'point',inputs:['polygon'],scalars:2},
  {id:'PointInPolygon',command:'PointInPolygon',label:'多边形内的点',group:'command',kind:'point',inputs:['polygon'],scalars:2},
  {id:'CheckedPolygonPoint',command:'CheckedPolygonPoint',label:'限制点在多边形内',group:'command',kind:'point',inputs:['polygon','point']},
  {id:'RegularApex',command:'RegularApex',label:'正四面体顶点',group:'command',kind:'point',inputs:['point','point','point']},
  {id:'FaceTriangle',command:'FaceTriangle',label:'四面体面三角形',group:'command',kind:'triangle',inputs:['tetrahedron'],scalars:1},
  {id:'FacePolygon',command:'FacePolygon',label:'四面体面多边形',group:'command',kind:'polygon',inputs:['tetrahedron'],scalars:1},
  {id:'PentahedronRegion',command:'PentahedronRegion',label:'五面体面多边形',group:'command',kind:'polygon',inputs:['pentahedron'],scalars:2},
  {id:'PolygonArea',command:'PolygonArea',label:'多边形面积',kind:'scalar',group:'numeric',inputs:['point','point','point'],description:'按轮廓顺序选择共面顶点, 再点首点或点击完成. 自交时取代数面积的绝对值.'},
  {id:'PolygonAreaOf',command:'PolygonArea',label:'多边形面积',group:'command',kind:'scalar',inputs:['polygon']},
  ...(['circle','sphere','quadric','curve','surface'] as const).map((kind,i):ToolDescriptor=>({
    id:'PointOn'+kind[0].toUpperCase()+kind.slice(1),label:['圆上点','球面上点','二次曲面上点','曲线上点','曲面上点'][i],
    group:'command',kind:'point',inputs:[kind],command:'Point',scalars:3,fields:['x','y','z'],description:i<2?'把指定位置投影到载体上, 保留可计算的精确坐标.':'按给定位置在载体上数值定位.'
  })),
  {id:'PointOnSphereChart',label:'球面上点',group:'command',kind:'point',inputs:['sphere'],command:'SphereChart',
    scalars:3,fields:['u','v','极向 (±1)'],defaults:['0','0','1'],
    description:'用球极投影参数 u, v 确定球面位置. 原点对应北极时取 1, 对应南极时取 -1.'},
  {id:'PointOnLine',label:'直线上点',group:'command',kind:'point',inputs:['line'],command:'Point',scalars:1},
  {id:'PointOnPlane',label:'平面上点',group:'command',kind:'point',inputs:['plane'],command:'Point',scalars:2},
  {id:'Line',label:'两点直线',group:'line',kind:'line',inputs:['point','point'],command:'Line'},
  {id:'Segment',label:'线段',group:'line',kind:'segment',inputs:['point','point'],command:'Segment'},
  {id:'Ray',label:'射线',group:'line',kind:'line',inputs:['point','point'],command:'Ray'},
  {id:'Plane',label:'三点平面',group:'plane',kind:'plane',inputs:['point','point','point'],command:'Plane',defaultRegion:'full'},
  {id:'PlanePointLine',label:'点线平面',group:'plane',kind:'plane',inputs:['point','line'],command:'Plane',defaultRegion:'full'},
  {id:'PlaneLines',label:'两线公共平面',group:'plane',kind:'plane',inputs:['line','line'],command:'Plane',defaultRegion:'full'},
  {id:'SphereCenterPoint',label:'球心与一点',group:'sphere',kind:'sphere',inputs:['point','point'],command:'Sphere'},
  {id:'SpherePower',label:'球幂',command:'SpherePower',group:'sphere',inputs:['point','sphere'],kind:'scalar',description:'选择一点和一个球, 计算到球心的距离平方减去半径平方.'},
  {id:'RadicalPlane',label:'两球根面',command:'Radical',group:'sphere',inputs:['sphere','sphere'],kind:'plane',defaultRegion:'full',description:'选择两个球, 作等幂平面.'},
  {id:'RadicalAxis',label:'三球根轴',command:'Radical',group:'sphere',inputs:['sphere','sphere','sphere'],kind:'line',description:'选择三个球, 作等幂直线.'},
  {id:'RadicalCenter',label:'四球根心',command:'Radical',group:'sphere',inputs:['sphere','sphere','sphere','sphere'],kind:'point',description:'选择四个球, 作等幂点.'},
  {id:'HomothetyCenter',label:'两球位似中心',command:'HomothetyCenter',group:'sphere',inputs:['sphere','sphere'],kind:'point',
    scalars:1,branches:['外位似中心','内位似中心'],description:'选择两个球, 作外位似中心与内位似中心.'},
  {id:'SphereFourPoints',label:'四点外接球',group:'sphere',kind:'sphere',inputs:['point','point','point','point'],command:'Sphere'},
  {id:'SphereRadius',label:'球(球心与半径)',description:'选择球心, 输入正实半径, 创建球.',group:'sphere',kind:'sphere',inputs:['point'],scalars:1,command:'Sphere'},
  {id:'SphereCircles',label:'球(两圆)',description:'选择两个圆, 检查是否存在唯一包含两圆的球. 若不存在唯一解将提示原因.',group:'sphere',kind:'sphere',inputs:['circle','circle'],command:'Sphere'},
  {id:'CircleThreePoints',label:'圆(三点)',description:'依次选择三个不共线的点, 创建它们的外接圆.',group:'circle',kind:'circle',inputs:['point','point','point'],command:'Circle'},
  {id:'CircleCenterPointPlane',label:'圆(圆心, 点与面)',description:'先选圆心, 再选圆上一点和所在平面. 两点应在平面上.',group:'circle',kind:'circle',inputs:['point','point','plane'],command:'Circle'},
  axisCircle,
  {id:'CircleCenterPointTriangle',label:'圆(圆心, 点与三角形)',description:'用三角形所在平面作圆, 两点应在平面上.',group:'command',kind:'circle',inputs:['point','point','triangle'],command:'Circle'},
  {id:'IntersectLines',label:'交点(两线)',description:'选择两条线, 创建唯一交点. 线段和射线包含端点, 不含延长线.',group:'intersection',kind:'point',inputs:['line','line'],command:'Intersect'},
  {id:'IntersectLinePlane',label:'交点(线与面)',description:'选择线与平面, 创建唯一交点. 线段和射线仅在自身范围内求交.',group:'intersection',kind:'point',inputs:['line','plane'],command:'Intersect'},
  {id:'IntersectTetrahedronPlane',label:'四面体截面',description:'选择四面体和平面, 创建截面多边形. 仅接触顶点或棱时退化.',group:'intersection',kind:'polygon',inputs:['tetrahedron','plane'],command:'Intersect'},
  {id:'IntersectPlanes',label:'交线(两面)',description:'选择两个不同平面, 创建其射影交线.',group:'intersection',kind:'line',inputs:['plane','plane'],command:'Intersect'},
  {id:'IntersectLineSphere',label:'交点(线与球)',description:'选择直线和球, 再指定根式分支 1 或 2. 重根合并为分支 1, 重数为 2. 超出精确根式表示范围时将提示无法解析求解.',group:'intersection',kind:'point',inputs:['line','sphere'],scalars:1,command:'Intersect'},
  {id:'IntersectLineQuadric',label:'交点(线与二次曲面)',description:'选择直线和二次曲面, 再指定根式分支 1 或 2. 支持可表示的精确根式分支.',group:'intersection',kind:'point',inputs:['line','quadric'],scalars:1,command:'Intersect'},
  {id:'IntersectCirclePlane',label:'交点(圆与平面)',description:'选择圆与平面, 指定分支 1 或 2. 重合平面包含整个圆.',group:'intersection',kind:'point',inputs:['circle','plane'],scalars:1,command:'Intersect'},
  {id:'IntersectLineCircle',label:'交点(线与圆)',description:'选择直线和圆, 再指定分支 1 或 2. 横截圆平面时至多一个交点, 使用分支 1.',group:'intersection',kind:'point',inputs:['line','circle'],scalars:1,command:'Intersect'},
  {id:'IntersectSpherePlane',label:'交圆(球与面)',description:'选择球和平面, 创建它们的非退化交圆. 非实圆保留数学定义.',group:'intersection',kind:'circle',inputs:['sphere','plane'],command:'Intersect'},
  {id:'IntersectSpheres',label:'交圆(两球)',description:'选择两个球, 作两球在有限空间中的交圆 (不含无穷远处的共同绝对二次曲线).',group:'intersection',kind:'circle',inputs:['sphere','sphere'],command:'Intersect'},
  {id:'EllipticQuartic',label:'椭圆四次曲线',group:'ellipticQuartic',kind:'curve',inputs:Array(8).fill('point'),command:'EllipticQuartic',description:'选择八个独立约束二次曲面的点, 或直接选择两个二次曲面, 构造光滑交线.'},
  {id:'QuadricPoints',label:'九点二次曲面',group:'quadric',kind:'quadric',inputs:Array(9).fill('point'),command:'Quadric'},
  {id:'QuadricLines',label:'三异面线二次曲面',group:'quadric',kind:'quadric',inputs:['line','line','line'],command:'Quadric'},
  {id:'Midpoint',label:'中点',group:'point',kind:'point',inputs:['point','point'],command:'Midpoint'},
  {id:'PerpendicularLinePlane',label:'过点垂直于平面的直线',group:'line',kind:'line',inputs:['point','plane'],command:'PerpendicularLine'},
  {id:'CommonPerpendicular',label:'异面直线公垂线',group:'line',kind:'line',inputs:['line','line'],command:'PerpendicularLine',description:'选择两条异面直线, 作公垂线.'},
  {id:'CommonPerpendicularFoot',label:'公垂足',group:'command',kind:'point',inputs:['line','line'],command:'CommonPerpendicularFoot',scalars:1,branches:['第一条直线上的垂足','第二条直线上的垂足']},
  {id:'PerpendicularLineLine',label:'过点与直线相交的垂线',group:'line',kind:'line',inputs:['point','line'],command:'PerpendicularLine'},
  {id:'PerpendicularLineTetrahedron',label:'四面体面垂线',group:'line',kind:'line',inputs:['point','tetrahedron'],command:'PerpendicularLine',
    description:'过一点分别作四个面的垂线. 可在命令末尾指定所对顶点的序号, 只作一条.',
    scalars:1,branches:['1','2','3','4'],fields:['所对顶点序号'],defaults:['1']},
  {id:'ParallelLine',label:'过点的平行线',group:'line',kind:'line',inputs:['point','line'],command:'ParallelLine'},
  {id:'PerpendicularPlanePointLine',label:'过点垂直于直线的平面',group:'plane',kind:'plane',inputs:['point','line'],command:'PerpendicularPlane',defaultRegion:'full'},
  {id:'PerpendicularPlaneLinePlane',label:'过直线垂直于平面的平面',group:'plane',kind:'plane',inputs:['line','plane'],command:'PerpendicularPlane',defaultRegion:'full'},
  {id:'ParallelPlane',label:'过点的平行面',group:'plane',kind:'plane',inputs:['point','plane'],command:'ParallelPlane',defaultRegion:'full'},
  ...bisectorTools,
  {id:'Tetrahedron',label:'四面体',group:'polyhedron',kind:'tetrahedron',inputs:Array(4).fill('point'),command:'Tetrahedron'},
  ...algebraTools,
  {id:'Curve',label:'参数曲线',description:'输入 x(t), y(t), z(t) 和显示区间. 多项式保留精确形式, 三角函数等作实数预览.',group:'equation',kind:'curve',inputs:[],scalars:5,command:'Curve'},
  {id:'Surface',label:'参数曲面',description:'输入 x(u,v), y(u,v), z(u,v) 和 u,v 的实显示区间. 支持多项式与实函数预览.',group:'equation',kind:'surface',inputs:[],scalars:7,command:'Surface'},
  {id:'Locus',label:'轨迹',description:'选择要跟踪的点. 若该点依赖多个可调参数, 再指定驱动它的滑动条或约束动点. 生成实曲线预览.',group:'equation',kind:'curve',inputs:['point','point'],command:'Locus'},
  {id:'LocusSlider',label:'轨迹',group:'command',kind:'curve',inputs:['point','scalar'],command:'Locus'},
  ...symmetries,
  ...spherical,
  ...differentialTools,
];
const names:Record<string,string>={Point:'点',PointOnLine:'点(线上)',PointOnPlane:'点(面上)',Line:'直线',Plane:'平面(三点)',PlanePointLine:'平面(点与线)',PlaneLines:'平面(两线)',SphereCenterPoint:'球(球心与点)',SphereFourPoints:'球(四点)',QuadricPoints:'二次曲面(九点)',QuadricLines:'二次曲面(三线)',PerpendicularLinePlane:'垂线(点与面)',PerpendicularLineLine:'垂线(点与线)',ParallelLine:'平行线(点与线)',PerpendicularPlanePointLine:'垂面(点与线)',PerpendicularPlaneLinePlane:'垂面(线与面)',ParallelPlane:'平行面(点与面)'};
const descriptions:Record<string,string>={
  Point:'在空白处单击确定水平位置, 移动鼠标确定高度, 再次单击完成. 点击线或面可创建受约束点.',
  PointOnLine:'点击直线, 线段或射线创建其上的点. 拖动该点只改变沿路径的位置.',PointOnPlane:'点击平面创建其上的点. 拖动该点保持在平面内.',
  Line:'选择两点, 或一个点与方向向量. 空白处可补建点.',Segment:'依次选择起点和终点, 创建两点之间的线段.',Ray:'依次选择起点和方向点, 创建从第一点经过第二点的射线.',
  Plane:'依次选择三个不共线的点, 创建通过三点的平面.',PlanePointLine:'选择一点和一条直线, 创建包含二者的平面. 点应在线外.',PlaneLines:'选择两条不同且共面的直线, 创建其公共平面. 异面或重合时不能唯一创建.',
  SphereCenterPoint:'先选择球心, 再选择球面上一点.',SphereFourPoints:'依次选择四个不共面的有限点, 创建通过它们的球.',
  QuadricPoints:'依次选择九点, 通过精确秩检查创建唯一二次曲面. 特殊配置可能不唯一.',QuadricLines:'选择三条两两异面的直线, 创建包含三线的二次曲面.',
  Midpoint:'依次选择两点, 创建两点的仿射中点.',PerpendicularLinePlane:'选择一点和平面, 创建过该点且垂直于平面的直线.',PerpendicularLineLine:'选择线外一点和直线, 创建过该点并与原线相交的垂线.',ParallelLine:'选择一点和直线, 创建过该点且平行于原线的直线.',
  PerpendicularPlanePointLine:'选择一点和直线, 创建过该点且垂直于直线的平面.',PerpendicularPlaneLinePlane:'选择直线和平面, 创建包含该线且垂直于原面的平面. 原线已垂直原面时不唯一.',ParallelPlane:'选择一点和平面, 创建过该点且平行于原面的平面.',Tetrahedron:'依次选择四个不共面的点, 创建四面体及其棱面.',
};
export const tools:readonly ToolDescriptor[]=definitions.map(t=>({...t,label:names[t.id]??t.label,description:descriptions[t.id]??t.description}));
export const kindNames:Record<ObjectKind,string>={metric:'度量',tensor:'张量',movingFrame:'移动标架',kleinQuadric:'Klein 二次超曲面',lieSphere:'定向球',quadricSystem:'二次曲面系',sphereFamily:'球族',lineFamily:'直线族',projectiveMap:'射影变换',isoconjugation:'等度共轭',list:'列表',matrix:'矩阵',vector:'向量',point:'点',line:'直线',segment:'线段',plane:'平面',sphere:'球',quadric:'二次曲面',circle:'圆',curve:'曲线',surface:'曲面',scalar:'标量',pointSet:'交点集',triangle:'三角形',polygon:'多边形',tetrahedron:'四面体',pentahedron:'完全五面体'};
export const toolSignature=(t:ToolDescriptor)=>t.inputs.map(k=>'['+kindNames[k]+']').concat(Array.from({length:t.scalars??0},(_,i)=>['Curve','Surface'].includes(t.id)&&i<3?'[表达式]':'[数值]')).join(', ');
const coreById=new Map(tools.map(tool=>[tool.id,tool]));
export const descriptor=(id:string)=>coreById.get(id);
export function orderedInputs(tool:ToolDescriptor,definitions:readonly Pick<ConstructionDefinition,'id'|'kind'>[],partial=false):string[]|null{
  const paired=projectivePairing(tool.id);
  if(paired)return paired.accepts(definitions.map(d=>d.kind),partial)?definitions.map(d=>d.id):null;
  if(tool.command==='DoubleInversion'){
    if(definitions.length>tool.inputs.length||!partial&&definitions.length!==tool.inputs.length)return null;
    return definitions.every((d,i)=>compatibleKind(d.kind,tool.inputs[i]))?definitions.map(d=>d.id):null;
  }
  if(tool.command==='SurfacePencil'||tool.group==='tetraTransform'&&/^(Isoconjugation|Isoconjugate|PivotQuartic|ComplexQuartic|PivotSeptic)$/.test(tool.command)){
    if(definitions.length>tool.inputs.length||!partial&&definitions.length!==tool.inputs.length)return null;
    return definitions.every((d,i)=>compatibleKind(d.kind,tool.inputs[i]))?definitions.map(d=>d.id):null;
  }
  if(tool.command==='Locus'){
    if(!partial&&definitions.length!==2&&!(tool.id==='Locus'&&definitions.length===1))return null;
    return definitions.every((d,i)=>d.kind===tool.inputs[i])?definitions.map(d=>d.id):null;
  }
  if(tool.id==='PolygonArea'||tool.id==='Polygon')return definitions.every(d=>d.kind==='point')&&(partial||definitions.length>=3)?definitions.map(d=>d.id):null;
  if(partial && definitions.length>tool.inputs.length || !partial && definitions.length!==tool.inputs.length)return null;
  // A symmetry's source and reference, and the edge in a dihedral
  // measurement, have fixed slots. A segment may stand for the axis.
  if(symmetryAction(tool.command)||tool.id==='AnglePointLinePoint')
    return definitions.every((d,i)=>i===0?d.kind===tool.inputs[i]:compatibleKind(d.kind,tool.inputs[i]))?definitions.map(d=>d.id):null;
  // Map anchors and five-point frames are ordered. Never try to permute up
  // to fourteen point slots when an invalid element is entered.
  // A single curve or pencil and its geometric arguments have disjoint
  // kinds. Keep point order, but allow the carrier to be picked last.
  const mixedCarrier=/^Quartic/.test(tool.id)&&['curve','quadricSystem'].includes(tool.inputs[0])&&tool.inputs.length>1;
  if(tool.projectiveRelation&&!mixedCarrier||tool.command==='Image'||tool.command==='Preimage')
    return definitions.every((d,i)=>compatibleKind(d.kind,tool.inputs[i]))?definitions.map(d=>d.id):null;
  if(/^(Bary)?(ProjectiveMap|SemilinearMap)$/.test(tool.command))
    return definitions.every((d,i)=>d.kind===tool.inputs[i])?definitions.map(d=>d.id):null;
  // The common in-order case needs no search. For mixed inputs, fill slots
  // in declaration order, preserving pick order among equal kinds. The only
  // overlap is segment -> line. Reserve segments needed by segment slots.
  if(definitions.every((d,i)=>compatibleInput(d,tool.inputs[i],tool.id)))return definitions.map(d=>d.id);
  if(tool.inputs.every(kind=>kind===tool.inputs[0]))return null;
  const remaining=definitions.slice(),ordered:string[]=[];
  let needed=tool.inputs.filter(k=>k==='segment').length;
  let segments=needed?remaining.filter(d=>d.kind==='segment').length:0;
  for(const slot of tool.inputs){
    const i=remaining.findIndex(d=>compatibleInput(d,slot,tool.id)&&
      !(needed&&slot==='line'&&d.kind==='segment'&&segments<=needed));
    if(i<0){
      if(!partial)return null;
    }else{
      const [chosen]=remaining.splice(i,1);
      if(chosen.kind==='segment')segments--;
      ordered.push(chosen.id);
    }
    if(slot==='segment')needed--;
  }
  if(remaining.length)return null;
  return partial?definitions.map(d=>d.id):ordered;
}
export function resolveTool(command:string,inputs:readonly ConstructionDefinition[],scalarCount:number,available:readonly ToolDescriptor[]=tools):{tool:ToolDescriptor;inputs:string[]}{
  const options=available.filter(tool=>tool.command.toLowerCase()===command.toLowerCase() &&
    ((tool.scalars??0)===scalarCount||scalarCount+1===tool.scalars&&tool.branches?.length));
  const matches=options.flatMap(tool=>{const order=orderedInputs(tool,inputs);return order?[{tool,inputs:order}]:[];});
  if(matches.length!==1)throw new Error(matches.length?'工具重载不明确, 请使用具体作法':'工具参数类型或数量不匹配');
  return matches[0];
}

/** UI dispatchers are not serialized tools. */
export const unifiedTools={
  Radical:{label:'根面, 根轴与根心',description:'依次选球. 选两球完成得根面, 三球得根轴, 四球得根心.',signature:'[球] × 2 至 4'},
  PerpendicularLine:{label:'垂线',description:'过一点作直线或平面的垂线. 选两条异面直线作公垂线. 选四面体时, 过该点分别作四个面的垂线.',signature:'[点], [直线 / 平面 / 四面体] 或 [异面直线] × 2'},
  PerpendicularPlane:{label:'垂面',description:'选择直线和点, 或直线和平面.',signature:'[直线], [点 / 平面]'},
  AutoPlane:{label:'平面',description:'选择三点, 点与线, 两线, 圆或圆锥曲线确定平面.',signature:'[点], [点], [点] / [点], [直线] / [直线], [直线] / [圆或圆锥曲线]'},
  AutoQuadric:{label:'二次曲面',description:'选择九个点确定唯一二次曲面, 或选择三条两两异面的直线作包含它们的二次曲面.',signature:'[点] × 9 或 [异面直线] × 3'},
  AutoIntersect:{label:'求交',description:'选择两条线, 线与面或两个面, 作交点, 交点集或交线. 用平面截四面体可作截面多边形. 三个曲面求交可用 Intersect(F,G,H).',signature:'[直线 / 圆 / 曲线 / 平面 / 球 / 二次曲面 / 曲面] × 2 或 [四面体], [平面]'},
  AutoIntersectPoint:{label:'交点',description:'选择两条直线, 圆与平面, 直线与平面, 或直线与圆, 球, 二次曲面. 支持两条曲线, 曲线与曲面. 三曲面可用 Intersect(F,G,H).',signature:'[直线], [直线 / 平面 / 圆 / 球 / 二次曲面] 或 [圆], [平面] 或 [线 / 曲线], [曲面] 或 [曲线], [曲线]'},
  AutoIntersectCurve:{label:'相交曲线',description:'选择两平面得到交线, 球与平面或两球得到交圆. 也可选择两个隐式曲面, 或将参数曲面与隐式曲面求交. 两球输出有限空间中的交圆, 不含共同的绝对二次曲线.',signature:'[平面], [平面] / [球], [平面] / [球], [球] 或 [参数曲面 / 隐式曲面], [隐式曲面 / 平面 / 球 / 二次曲面]'},
} as const;
export function toolCandidates(id:string){
  if(id==='Locus'||id==='Radical'||id==='PolygonArea')return tools.filter(t=>t.command===id);
  if(symmetryAction(id))return symmetries.filter(t=>t.command===id);
  if(['PerpendicularLine','PerpendicularPlane','Angle','AngleBisector','AngleBisectorPlane'].includes(id))return tools.filter(t=>t.command===id);
  if(id==='AutoPlane')return tools.filter(t=>t.command==='Plane'&&t.id!=='InversionAsPlane');
  if(id==='AutoQuadric')return tools.filter(t=>t.id==='QuadricPoints'||t.id==='QuadricLines');
  if(id==='AutoIntersect')return tools.filter(t=>t.command==='Intersect');
  if(id==='AutoIntersectPoint')return tools.filter(t=>t.command==='Intersect'&&(t.kind==='point'||t.kind==='pointSet'));
  if(id==='AutoIntersectCurve')return tools.filter(t=>t.id.startsWith('Intersect')&&t.kind!=='point'&&t.kind!=='pointSet');
  const tool=descriptor(id);
  return tool?[tool]:[];
}
