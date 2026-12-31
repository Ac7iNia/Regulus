import {metadataOnly} from '../descriptor-mode.ts';
import type {ObjectKind} from '@projective3d/contracts';
import type {ExtensionTool} from '@projective3d/library';
export {quadraticContains} from './quadratic.ts';
import {battagliniComplex,quadraticSectionLine} from './quadratic.ts';
import {LINE_GEOMETRY_IMPORT,evaluate} from './evaluate.ts';
import {algebraicIntersection} from '../projective/qcomplex-congruence.ts';
export {LINE_GEOMETRY_IMPORT,familyName,fixedLineFamily,fixedQuadraticFamily} from './evaluate.ts';

// Shared names dispatch to existing definitions. A family intersection
// imposes its two sets of constraints, not an extra transversal condition.
export const lineGeometryAliases:Readonly<Record<string,string>>={
  LineStar:'LineFamily',LineField:'LineFamily',LineFieldTriangle:'LineFamily',
  LinePencil:'LineFamily',LinePencilTriangle:'LineFamily',PencilLines:'LineFamily',
  SpecialComplex:'LineComplex',AssociatedComplex:'LineComplex',IntersectFamilies:'Transversals'
};

const F='lineFamily',K='kleinQuadric',L='line',M='matrix',P='point',T='tetrahedron';
const chart='参数图',branch='分支';
const pairs=['12','13','14','23','24','34'];
const coordinates=['s','t','u','v'];
const complexDefaults=['1','0','0','0','0','1'];
const chartHelp='参数图 0, 1, 2 分别在 z=0/1, x=0/1, y=0/1 两张平行平面上各取一点确定直线.';
const menu=new Set(['KleinQuadric','FreeLine','LineStar','LineField','LinePencil','LineComplex','LineCongruence',
  'Transversals','Regulus','OppositeRegulus','Axis','MemberLine','IntersectFamilies','AssociatedComplex','KleinSection']);
const tools:ExtensionTool[]=[];

function add(id:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,
  options:{command?:string;op?:string;fields?:string[];defaults?:string[]}={}){
  const {command=id,op=id,fields,defaults}=options;
  tools.push({id,label,kind,inputs,description,command,fields,defaults,scalars:fields?.length,
    group:menu.has(id)?'lineGeometry':'command',library:LINE_GEOMETRY_IMPORT,
    evaluate:metadataOnly?undefined:algebraicIntersection(op,evaluate(op,fields?.length))});
}

add('KleinQuadric','Klein 二次超曲面',K,[],'以 Plücker 坐标描述所有射影直线.');
add('FreeLine','双平面直线',L,[],'连接 (s,t,0) 与 (u,v,1).',{fields:coordinates,defaults:['0','0','0','0']});
add('FreeLineChart','双平面直线',L,[],chartHelp,
  {command:'FreeLine',fields:[...coordinates,chart],defaults:['0','0','0','0','0']});
add('Plucker','Plücker 坐标列',M,[L],'按 12, 13, 14, 23, 24, 34 返回世界坐标列.');
add('BaryPlucker','重心 Plücker 坐标列',M,[T,L],'给出标架和直线, 取重心坐标列.',{command:'Plucker',op:'Plucker'});
add('LineStar','点星',F,[P],'选一点, 取经过它的全部直线.');
add('LineField','平面线场',F,['plane'],'选一平面, 取平面内的全部直线.');
add('LineFieldTriangle','三角形所在平面的线场',F,['triangle'],'取三角形所在平面内的全部直线.',{op:'LineField',command:'LineField'});
add('LinePencil','直线束',F,[P,'plane'],'选择中心及其所在平面, 或选两条相交直线.');
add('LinePencilTriangle','三角形所在平面的直线束',F,[P,'triangle'],'取三角形所在平面内过所选点的全部直线.',{op:'LinePencil',command:'LinePencil'});
add('PencilLines','两线确定直线束',F,[L,L],'取与所选两条相交直线共面共点的直线.',{command:'LinePencil'});

add('LineComplex','线性线丛',F,[],'按 12, 13, 14, 23, 24, 34 输入 Plücker 线性方程的六个系数.',
  {fields:pairs,defaults:complexDefaults});
for(const [suffix,first,second] of [
  ['','quadric','quadric'],['Sphere','quadric','sphere'],['Spheres','sphere','sphere']
] as const){
  tools.push({library:LINE_GEOMETRY_IMPORT,id:'BattagliniComplex'+suffix,command:'BattagliniComplex',
    kind:F,group:suffix?'command':'lineGeometry',inputs:[first,second],label:'Battaglini 调和二次线丛',
    description:'选择两张二次曲面或球. 一条直线分别截得两对点, 两对点调和分离时属于此线丛. 重合二次曲面给出切线条件.',
    evaluate:metadataOnly?undefined:battagliniComplex});
}
add('BaryLineComplex','重心线性线丛',F,[T],'输入四面体标架下的六个系数.',{fields:pairs,defaults:complexDefaults});
add('ComplexMatrix','反对称矩阵确定线丛',F,[M],'选择非零四阶反对称矩阵.',{command:'LineComplex'});
add('BaryComplexMatrix','重心反对称矩阵确定线丛',F,[T,M],'选择标架和非零四阶反对称矩阵.',{command:'BaryLineComplex',op:'ComplexMatrix'});
add('ComplexThrough','五线确定线丛',F,[L,L,L,L,L],'选择五条独立的直线.',{command:'LineComplex'});
add('SpecialComplex','特殊线性线丛',F,[L],'选择一条轴线, 取与它相交的全部直线.',{op:'Transversals'});
add('AssociatedComplex','扭三次曲线关联线丛',F,['curve'],'选扭三次曲线, 作与它具有相同零配极的线丛.');
add('LineCongruence','线性线汇',F,[L,L],'选择两条准线, 取同时与它们相交的全部直线.',{op:'Transversals'});
add('CongruenceComplexes','两线丛相交',F,[F,F],'选择两个线性或二次线丛, 取交集.',{op:'CongruenceComplexes',command:'LineCongruence'});
add('Regulus','Regulus',F,[L,L,L],'选择三条准线, 取全部公共截线. 准线两两异面时得到非退化 Regulus.',{op:'Transversals'});
add('QuadricRegulus','二次曲面上的 Regulus',F,['quadric',L],'选择光滑二次曲面与其上一条直线, 取该线所属的 Regulus.',{command:'Regulus'});
add('SphereRegulus','球面上的 Regulus',F,['sphere',L],'选择球与其上一条虚直线, 取该线所属的 Regulus.',{command:'Regulus',op:'QuadricRegulus'});
add('OppositeRegulus','另一 Regulus',F,[F],'选择非退化 Regulus, 取与其全部成员相交的另一 Regulus.');
for(const n of [4,1,2,3,5]){
  add(n===4?'Transversals':'Transversals'+n,'公共截线',F,Array<ObjectKind>(n).fill(L),
    '选取 '+n+' 条直线, 保留所有公共截线及重数.',{command:'Transversals',op:'Transversals'});
}
add('IntersectFamilies','直线族相交',F,[F,F],'选择两个直线族, 联立全部约束.',{command:'Intersect',op:'Intersect'});
add('KleinSection','Klein 截面',F,[M],'选择六列矩阵, 每行给出一个 Plücker 线性约束.');
add('KleinCut','Klein 截面',F,[K,M],'用六列矩阵截取 Klein 二次超曲面.',{command:'KleinSection',op:'KleinSection'});
add('FamilyCut','直线族截面',F,[F,M],'用六列矩阵添加线性条件.',{command:'KleinSection'});
add('BaryKleinSection','重心 Klein 截面',F,[T,M],'按四面体标架解读六列矩阵.',{op:'KleinSection'});
add('BaryKleinCut','重心 Klein 截面',F,[T,K,M],'按四面体标架解读六列矩阵.',{command:'BaryKleinSection',op:'KleinSection'});
add('BaryFamilyCut','重心直线族截面',F,[T,F,M],'按四面体标架向直线族添加线性条件.',{command:'BaryKleinSection',op:'FamilyCut'});
add('FamilyMatrix','线丛反对称矩阵',M,[F],'取线性线丛对应的世界标架反对称矩阵.');
add('BaryFamilyMatrix','重心线丛反对称矩阵',M,[T,F],'取四面体标架下线性线丛的反对称矩阵.',{op:'FamilyMatrix'});
add('FamilyNullPlane','零极面','plane',[F,P],'选择一般线性线丛和点, 取零极面.',{command:'NullPolarity'});
add('FamilyNullPole','零极点',P,[F,'plane'],'选择一般线性线丛和平面, 取零极点.',{command:'NullPolarity'});
add('FamilyNullLine','零极线',L,[F,L],'选择一般线性线丛和直线, 取零极线.',{command:'NullPolarity'});
add('TransformFamily','直线族的射影像',F,[M,F],'按世界坐标中的可逆矩阵变换直线族.',{command:'Transform'});
add('MapImageFamily','直线族的射影像',F,['projectiveMap',F],'按命名射影变换求直线族的像.',{command:'Transform',op:'TransformFamily'});
add('MapStrictImageFamily','直线族的射影像',F,['projectiveMap',F],'按空间直射变换求直线族的像.',{command:'Image',op:'TransformFamily'});
add('MapPreimageFamily','直线族的射影原像',F,['projectiveMap',F],'按空间直射变换求直线族的原像.',{command:'Preimage',op:'TransformFamily'});
add('BaryTransformFamily','直线族的重心射影像',F,[T,M,F],'按四面体标架中的可逆矩阵变换直线族.',{command:'BaryTransform',op:'TransformFamily'});

add('Axis','轴线或准线',L,[F],'选特殊线性线丛或线性线汇, 按序号取轴线或准线.',{fields:['序号'],defaults:['1']});
add('FirstAxis','首条轴线或准线',L,[F],'取第一条孤立轴线或准线.',{op:'Axis',command:'Axis'});
add('MemberLine','取成员直线',L,[F],'选择有限直线集, 按序号取出一条直线.',{fields:['序号'],defaults:['1']});
add('FirstMember','首条成员直线',L,[F],'取第一条孤立成员直线.',{command:'MemberLine',op:'MemberLine'});
add('MemberCheck','验证成员',L,[F,L],'若直线满足约束则返回该直线.',{command:'MemberLine'});
add('MemberThrough','过点的成员直线',L,[F,P],'取经过所选点的唯一成员.',{command:'MemberLine'});
add('MemberOnLine','沿准线取成员',L,[F,L],'取经过载线给定参数点的唯一成员.',{command:'MemberLine',fields:['t'],defaults:['0']});
add('MemberThroughXY','线性线汇成员',L,[F],'取经过 (s,t,0) 的唯一成员.',{command:'MemberLine',fields:['s','t'],defaults:['0','0']});
add('MemberThroughChart','线性线汇成员',L,[F],chartHelp,{command:'MemberChart',fields:['s','t',chart],defaults:['0','0','0']});
add('MemberPartial','线丛成员',L,[F],'给出 s, t, u, 解出 v.',{command:'MemberLine',fields:['s','t','u'],defaults:['0','0','0']});
add('MemberPartialChart','线丛成员',L,[F],chartHelp+' "交换" 为 0 时由 u 解 v, 为 1 时由 v 解 u.',
  {command:'PartialMember',fields:['s','t','x',chart,'交换'],defaults:['0','0','0','0','0']});
add('MemberCoordinates','双平面成员',L,[F],'验证由 (s,t,0) 与 (u,v,1) 确定的直线是否属于该直线族.',
  {command:'MemberLine',fields:coordinates,defaults:['0','0','0','0']});
add('MemberCoordinatesChart','双平面成员',L,[F],chartHelp,
  {command:'MemberChart',fields:[...coordinates,chart],defaults:['0','0','0','0','0']});
tools.push({library:LINE_GEOMETRY_IMPORT,id:'QuadraticSectionLine',command:'QuadraticSectionLine',group:'command',
  label:'二次线丛截面成员',kind:L,inputs:[F],fields:['s','t','u',chart,branch],scalars:5,defaults:['0','0','0','0','1'],
  description:'给定双平面参数 s, t, u, 解出实数 v 并按分支取直线. '+chartHelp,
  evaluate:metadataOnly?undefined:quadraticSectionLine});
add('SectionLine','三维截面成员',L,[F],'固定其余基坐标为 1, 指定第 i, j 个分量为 x, y, 解出第 k 个分量.',
  {fields:['i','j','k','x','y',branch],defaults:['1','2','3','0','0','1']});
add('SectionLineKlein','Klein 截面成员',L,[K],'从 Klein 二次超曲面的三维截面取成员.',
  {command:'SectionLine',op:'SectionLine',fields:['i','j','k','x','y',branch],defaults:['1','2','3','0','0','1']});
add('ConicMember','二次截线成员',L,[F],'令第三项为 1, 指定 x 求 y. 末项为 1 时交换前两项.',
  {fields:['x',branch,'交换'],defaults:['0','1','0']});
add('PencilMember','直线束成员',L,[F],'取基坐标为 (x,1) 的成员.',{fields:['x'],defaults:['0']});
add('PlaneMember','点星或线场成员',L,[F],'取基坐标为 (x,y,1) 的成员.',{fields:['x','y'],defaults:['0','0']});
add('RingMember','环上成员',L,[F],'Regulus 或直线束的齐次参数 (s,t). 两项不能同时为零.',{fields:['s','t'],defaults:['1','0']});
add('GridMember','准线网格成员',L,[F],'连接两条准线上分别由 (s,t) 和 (u,v) 指定的点.',{fields:coordinates,defaults:['1','0','1','0']});
add('ParameterJoin','参数两点连线',F,[F,L,L],'两条成员直线在指定参数图中确定一条直线, 取其含投影中心的 Klein 截面.',{fields:[chart],defaults:['0']});
add('ParameterPlane','参数三点定面',F,[F,L,L,L],'三条成员直线在指定参数图中确定一个平面, 取其含投影中心的 Klein 截面.',{fields:[chart],defaults:['0']});
add('ComplexMember','线丛参数点',L,[F],'在线丛的局部参数图取直线. 参数图从 0 开始.',{fields:['x','y','t',chart],defaults:['0','0','0','0']});
for(const [id,label,parameters,description] of [
  ['AxisStar','轴上点星',['s'],'固定轴上点, 取经过它的全部直线.'],
  ['AxialField','过轴平面线场',['m'],'固定过轴平面, 取平面中的全部直线.'],
  ['AxialPencil','含轴直线束',['s','m'],'固定轴点和过轴平面, 取平面内过该点的直线束.'],
  ['SectionPencil','截点直线束',['u','v'],'固定截平面上一点, 连接它和轴上的各点.'],
  ['ChartCongruence','双准线定线性线汇',['t'],'固定束参数 t, 取与轴和第二准线均相交的直线.'],
  ['SumRegulus','等和 Regulus',['a','t'],'固定束参数 t 和半和 a=(s+m)/2, 取对应的 Regulus.'],
  ['DifferenceRegulus','等差 Regulus',['b','t'],'固定束参数 t 和半差 b=(s-m)/2, 取对应的 Regulus.']
] as const){
  const fields=[...parameters,chart];
  add(id,label,F,[F],description+' 选择特殊线性线丛, 参数图为 0 至 3 或 8 至 15.',{fields,defaults:fields.map(()=>'0')});
}
add('ContainingComplex','包含该族的线丛',F,[F],'输入两个约束行号 i, j 与组合系数 s, t 生成线性组合线丛 (i 与 j 允许相同).',{fields:['i','j','s','t'],defaults:['1','1','1','0']});
for(const [i,inputs] of ([[L,L,L],[L,L],[L,L,L,L],[L,L,L,L,L],[F,F],[F,L]] as ObjectKind[][]).entries()){
  add(i?'LineSpan'+i:'LineSpan','张成直线族',F,inputs,'在 Klein 空间中取所选对象张成的线性子空间与超曲面之交. 三条两两异面直线给出包含它们的 Regulus.',{op:'LineSpan',command:'LineSpan'});
}

// Expand the same calculation for four ordered points without introducing
// an extra tetrahedron object into the document.
export const lineGeometryTools=tools.flatMap((tool):ExtensionTool[]=>tool.inputs[0]===T?
  [{...tool,id:tool.id+'Points',inputs:[P,P,P,P,...tool.inputs.slice(1)]},tool]:[tool]);
