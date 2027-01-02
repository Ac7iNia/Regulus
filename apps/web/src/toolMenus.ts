import {kindNames,BASIC_IMPORT,toolSignature,unifiedTools,type ToolGroup} from '@projective3d/basic';
import type {LibraryImport} from '@projective3d/contracts';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {TETRA_IMPORT} from '@projective3d/basic/tetrahedron';
import {descriptor,tools,hasLibrary} from './toolkit.ts';
import {groups,centerPicker,specialPicker,isTetraLocus,movedQuartic,tetraAnchor,lineEntry,spherePickers,ordered,preferred,toolLayout,personalGroup,type RailGroup,type ToolShelf,type Layout} from './toolShelf.ts';
import {variants,type PersonalChoice} from './personalDispatch.ts';
import {polarityPicker} from './polarity.ts';
import {sphericalTool} from './sphericalConstruction.ts';
import {sphereToolEntry} from './sphereToolInputs.ts';
import {lineFamilyEntries,lineFamilyEntry} from './lineFamilyEntries.ts';
import {curveEntry,curveGroups} from './curveTools.ts';
import {mapTools} from './mapTools.ts';

// Share complete planar groups. Only mixed groups need a per-tool filter.
// This is about whether the construction makes sense on the sheet. Abstract
// outputs (numbers, matrices, families, etc.) remain usable in the object tree.
const planarGroups=new Set<ToolGroup>(['point','line','circle','conic','triangle','numeric','linear','symmetry']);
const planarTools=new Set([
  'Polygon','Locus','Tangent','CurvatureCircle','CurvatureCenter','ArcScale',
  'AutoIntersect','SectionPoint','ImplicitCurve','Curve','IdealPoint','CircularPoint','CrossRatio','Harmonic',
  'LinePencil','Transversals','Axis','MemberLine'
]);
const spatialTools=new Set(['CircleAxisPoint']);

const mergedSphereTools=new Set([...spherePickers.values()].flat());
const choicesFor=(group:ToolGroup)=>tools.filter(t=>group==='sphereGeometry'?t.group===group&&t.id===t.command&&!mergedSphereTools.has(t.id):
  (t.id==='SectionPoint'?'intersection':t.group)===group&&
  !['CubicIdealPoint','KleinSection','OppositeRegulus','QuadricRegulus','SphereRegulus'].includes(t.id)&&(group==='lineGeometry'||!t.id.startsWith('Intersect')&&(!t.library||t.id===t.command||group==='conic')));
export const transversalEntry={id:'Transversals',label:'相交的全体直线',description:'选择载线求公共截线, 或选择两个直线族取交集. 两条异面直线确定线性线汇, 三条两两异面直线的公共截线构成另一组 Regulus.',signature:'[直线] × 1 至 5 或 [直线族] × 2'};
const menus=groups.map(([group,label])=>{
  const choices=choicesFor(group).filter(t=>!['Plane','PerpendicularLine','PerpendicularPlane','Radical','NullPolarity','Quadric'].includes(t.command)
    &&!(group==='lineGeometry'&&(t.id==='FreeLine'||lineEntry(t.id)!==t.id)));
  if(group==='twistedCubic')choices.sort((a,b)=>Number(b.id==='TwistedCubic')-Number(a.id==='TwistedCubic'));
  if(group==='linear')choices.sort((a,b)=>Number(a.kind==='matrix')-Number(b.kind==='matrix'));
  if(group==='differential'){
    const order=['MovingFrame','Tangent','OsculatingPlane','NormalPlane','RectifyingPlane','CurvatureCircle',
      'CurvatureCenter','ArcScale','SurfaceParameters','TangentPlane','UnitNormal','PrincipalDirection'];
    choices.sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));
  }
  const dispatchers:(keyof typeof unifiedTools)[]=group==='plane'?['AutoPlane','PerpendicularPlane']:
    group==='intersection'?['AutoIntersect']:group==='quadric'?['AutoQuadric']:[];
  const entries=[
    ...dispatchers.map(id=>({id,...unifiedTools[id]})),
    ...choices.map(t=>{
      if(group==='sphereGeometry')return sphereToolEntry(t);
      if(t.id==='Polygon'||t.id==='CompletePentahedron')return {id:t.id,label:t.label,description:t.description??'',
        signature:t.id==='Polygon'?'[点] × 3 或更多':'[点] × 7'};
      if(group==='differential'){
        const curve='[曲线或圆]',surface='[曲面或球]';
        const signature=t.id==='MovingFrame'?'[曲线或曲面], [点]':t.id==='SurfaceParameters'?'[参数曲面], [点]':
          t.id==='ArcScale'?curve+', [等分数]':(['UnitNormal','TangentPlane','PrincipalDirection'].includes(t.id)?surface:curve)+', [点] 或 [移动标架]';
        return {id:t.id,label:t.label,description:t.description??'',signature};
      }
      if(t.id==='SylvesterPentahedron')return {id:t.id,label:t.label,description:t.description??'',signature:'[三次曲面]'};
      if(group==='cubic')return {id:t.id,label:t.label,description:t.description??'',
        signature:'[公共截线], [两两异面的直线] × 5'+(t.id==='CubicSurface'?' 或 [双六]':'')};
      if(t.id==='TriangleCenter')return {id:t.id,label:'三角形特征对象',signature:'[点] × 3 或 [三角形] 或 [四面体]',
        description:'选三个顶点或一个三角形, 再选特征点, 直线, 圆或三次曲线. 选四面体可同时作出四个面的同一种特征点.'};
      if(t.id==='Angle')return {id:t.id,label:t.label,description:t.description??'',signature:'[点] × 3 / [点], [直线], [点] / [直线 / 平面] × 2 / [向量] × 2'};
      if(t.id==='AngleBisector')return {id:t.id,label:t.label,description:t.description??'',signature:'[点] × 3 / [直线] × 2'};
      if(t.id==='AngleBisectorPlane')return {id:t.id,label:t.label,description:t.description??'',signature:'[点] × 4 / [平面] × 2'};
      if(t.id==='Locus')return {id:t.id,label:t.label,description:t.description??'',signature:'[点], 可选 [上游附着点 / 滑动条]'};
      if(group==='lineGeometry'&&t.id==='LinePencil')return {id:t.id,label:'点星, 线场与直线束',description:'选一点作点星, 选平面或三角形作线场. 选点和所在平面, 或两条相交直线作直线束.',signature:'[点] / [平面或三角形] / [点], [平面或三角形] / [直线] × 2'};
      if(group==='lineGeometry'&&t.id==='LineComplex')return {id:t.id,label:t.label,description:'输入六个 Plücker 线性系数, 或选反对称矩阵, 五条独立直线, 轴线或扭三次曲线.',signature:'[系数] × 6 / [矩阵] / [直线] × 1 或 5 / [扭三次曲线]'};
      if(group==='lineGeometry'&&t.id==='Transversals')return transversalEntry;
      if(t.id==='IdealPoint')return {id:t.id,label:t.label,description:'取载线的无穷远点, 或按序号提取曲线的无穷远点.',signature:'[直线 / 线段 / 射线] 或 [圆 / 二次曲线 / 扭三次曲线 / 椭圆四次曲线], [序号]'};
      if(t.id==='Asymptote')return {id:t.id,label:t.label,description:t.description??'',signature:'[圆 / 二次曲线 / 扭三次曲线 / 椭圆四次曲线], [序号]'};
      if(group==='symmetry'){
        const reference=t.id==='Rotate'?'[旋转轴], [弧度]':t.id==='Mirror'?'[镜面]':t.id==='Invert'?'[反演球]':'[中心点]';
        return {id:t.id,label:t.label,description:t.description??'',signature:'[原像], '+reference};
      }
      const signature=group==='triangle'&&t.id!=='Triangle'?'[点] × 3 或 [三角形]'+(t.id==='TriangleCoordinates'?', [点 / 直线]':toolSignature(t).split(', ').slice(3).map(s=>', '+s).join('')):t.id==='EllipticQuartic'?'[点] × 8 / [二次曲面] × 2 / [球] 与 [二次曲面] / [二次曲面束]':t.id==='TwistedCubic'||t.id==='WeddleQuartic'?'[点] × 6':t.id==='PolygonArea'?'[点] × 3 或更多':t.id==='CrossRatio'?'[点 / 线 / 平面] × 4 或 [圆 / 二次曲线 / 扭三次曲线], [点] × 4':t.id==='Point'?'空白处 / [线 / 圆 / 平面 / 曲线 / 曲面]':t.id==='Line'?'[点], [点 / 向量]':toolSignature(t).replace('[四面体]','[点] × 4 或 [四面体]')
        .replaceAll('[数值]',/Implicit/.test(t.id)?'[多项式]':t.id==='Scalar'?'[表达式]':'[数值]')
        .replace('[曲线]',group==='twistedCubic'?'[扭三次曲线]':'[曲线]');
      const entry={id:t.id,label:t.label,description:t.description??''};
      return {...entry,signature:t.id==='CircularPoint'?'[点] × 3 或 [三角形 / 平面]':
        t.id==='Harmonic'?'[点] × 3 或 [点], [异面直线] × 2':signature};
    })
  ];
  if(group==='ellipticQuartic'||group==='spaceCurve'||group==='quadric')entries.push(...curveGroups[group].map(curveEntry));
  if(group==='lineGeometry')entries.splice(entries.findIndex(e=>e.id==='LinePencil')+1,0,
    ...lineFamilyEntries.filter(t=>lineEntry(t.id)===t.id));
  if(group==='sphere')entries.push({id:'Radical',...unifiedTools.Radical});
  if(group==='line')entries.push({id:'PerpendicularLine',...unifiedTools.PerpendicularLine});
  if(group==='polyhedron'){
    entries.push(specialPicker,centerPicker);
    for(const {id,label,description} of choicesFor('tetraTransform')){
      if(isTetraLocus(id)||movedQuartic(id)||id==='Isoconjugation')continue;
      const signature=id==='Isoconjugate'?'('+tetraAnchor+', [不动点]) 或 [等度共轭], [点 / 直线 / 平面]':
        tetraAnchor+(id==='Isoconjugation'?', [不动点]':id==='Isogonal'?', [点 / 直线 / 平面]':', [点]');
      entries.push({id,label,description:description??'',signature});
    }
  }
  return {group,label,entries};
});
export type Entry={id:string;label:string;signature:string;description:string;version?:string;strokes?:number[][];strokeStyles?:import('@projective3d/document').ToolPresentation['strokeStyles']};
export const constructionEntries=[
  {group:'quartic',id:'TetrahedronQuartics',label:'四面体四次曲面',signature:'[等度共轭] 或 [四面体], [不动点] 或 [四面体]',
    description:'选择四面体四次曲面类型及所需对象. 等角共轭和等截共轭只需指定四面体.'},
  {group:'projective',id:'Cremona',label:'Cremona 变换',signature:'[三角形 / 四面体 / 等度共轭]',description:'创建标准变换, 等度共轭或等角共轭, 求像和严格变换.'},
  {group:'projective',id:'JoinLocus',label:'对应生成几何',signature:'[射影变换 / 对应] / [参数曲线或面族] × 2',description:'连接对应点或求对应平面的交线, 也可从两条曲线或两个平面族开始.'},
  {group:'equation',id:'RuledSurface',label:'直纹曲面',signature:'[曲线], [曲线 / 点] 或 [直线列]',description:'通过准线, 切线或 Plücker 参数构造直纹曲面.'},
  {group:'lineGeometry',id:'QuadraticComplex',label:'二次线丛',signature:'[矩阵 / 直线组 / 射影变换]',description:'构造二次线丛或提取奇异曲面.'},
  {group:'lineGeometry',id:'ComplexCone',label:'线丛锥面与包络',signature:'[二次线丛], [点 / 平面]',description:'作过点的锥面或平面内的包络二次曲线.'},
  {group:'lineGeometry',id:'FocalSurface',label:'线汇与焦面',signature:'[准线 / 曲面 / 线汇]',description:'创建线汇, 提取成员, 焦点, 焦平面或焦面.'}
] as const;
export type ConstructionEntry=typeof constructionEntries[number]['id'];
export function constructionEntry(id:string|null):id is ConstructionEntry{
  return constructionEntries.some(e=>e.id===id);
}

export type Group={group:RailGroup;primaryEntry?:Entry;label:string;entries:Entry[];layout:Layout};
type Options={imports?:readonly LibraryImport[];personal:PersonalChoice[];planar:boolean;maps:boolean;text:boolean;camera?:boolean;spherical?:boolean};

function sphericalEntry(e:Entry){
  const id=sphericalTool(e.id),tool=id&&descriptor(id);
  if(!tool)return e;
  if(e.id==='Point')return {...e,label:'球面点',signature:'当前球面',description:'单击球面创建附着点, 也可在点工具组中选择经纬度点.'};
  return {...e,label:tool.label,description:tool.description??'',signature:e.id==='CircleCenterPointPlane'?'[球面圆心], [圆周上的点]':'[球面点] × 2'};
}

function planarEntry(e:Entry){
  if(e.id==='Asymptote')return {...e,signature:'[圆 / 二次曲线], [序号]'};
  if(e.id==='IdealPoint')return {...e,signature:'[直线 / 线段 / 射线] 或 [圆 / 二次曲线], [序号]'};
  if(e.id==='Angle')return {...e,signature:'[点] × 3 / [直线] × 2 / [向量] × 2',description:'选择三点, 第二点为角顶点. 也可选择两条载线或两个向量.'};
  if(e.id==='Point')return {...e,signature:'空白处 / [线 / 圆 / 曲线]',description:'在当前平面内单击定位, 或在载体上创建附着点.'};
  if(e.id==='AutoIntersect')return {...e,signature:'[线 / 圆 / 曲线] × 2 或 [当前平面], [空间对象]',description:'选择同一平面内的两个对象, 或点击当前平面后选择要截取的空间对象.'};
  if(e.id==='CircleCenterPointPlane')return {...e,label:'圆(圆心与一点)',signature:'[圆心], [圆上一点]',description:'依次选圆心和圆上一点, 采用当前视图所在平面.'};
  if(e.id==='LinePencil')return {...e,signature:'[点] / [直线] × 2 / 当前平面',description:'选中心点或两条相交直线作直线束. 也可切换到点星, 或取当前平面的线场.'};
  if(e.id==='Transversals')return {...e,description:'选择载线求空间公共截线, 或选择两个直线族取交集.'};
  if(e.id==='Harmonic')return {...e,signature:'[点] × 3',description:'依次选择三个互异的共线点, 求第四个调和点.'};
  if(e.id==='CrossRatio')return {...e,signature:'[点 / 线] × 4 或 [圆 / 二次曲线], [点] × 4',description:'选四个共线点或四条共点直线, 或先选圆或二次曲线再依次选其上四点.'};
  if(e.id==='Mirror')return {...e,label:'轴对称',signature:'[原像], [对称轴]',description:'先选原像, 再选对称轴.'};
  if(e.id==='Invert')return {...e,label:'圆反演',signature:'[原像], [反演圆]',description:'先选点, 直线或圆, 再选同一平面内的反演圆.'};
  if(e.id==='Rotate')return {...e,label:'绕点旋转',signature:'[原像], [中心点], [弧度]',description:'先选原像, 再选旋转中心, 输入弧度. 正角逆时针.'};
  if(e.id==='CircularPoint')return {...e,signature:'当前平面',description:'同时创建当前平面上的两个虚圆点.'};
  if(e.id==='PerpendicularLine')return {...e,signature:'[点], [直线]',description:'选择线外一点和直线, 作过该点的垂线.'};
  return e;
}

// Build the full menu before promoting favorites. This preserves membership
// and the relative positions of entries unavailable in the current pane.
export function toolMenus(state:ToolShelf,{imports,personal,planar,maps,text,camera,spherical}:Options){
  const result:Group[]=[];
  function add(group:RailGroup,label:string,entries:Entry[],ids=entries.map(t=>t.id)){
    if(!entries.length)return;
    const layout=toolLayout(state,group,ids);
    result.push({group,label,layout,entries:ordered(layout,entries,e=>e.id)});
  }
  const assigned=new Map<RailGroup,Entry[]>();
  for(const choice of personal){
    if(choice.parent)continue;
    const available=variants(choice,planar);
    if(!available.length)continue;
    const {tool,alias}=choice,profile=tool.presentation;
    const group=personalGroup(profile?.group);
    const entries=assigned.get(group)??[];
    const signature=available.map(t=>t.args.map(a=>'['+kindNames[a.kind]+' '+a.name+']').join(', ')).join(' 或 ');
    const description=available.map(t=>t.presentation?.description??
      '生成'+t.outputs.map(id=>kindNames[t.nodes[Number(id)-t.args.length].kind]).join(', ')).join(' / ');
    entries.push({id:tool.library.package,label:profile?.name??alias,version:tool.library.version,
      signature,description,strokes:profile?.strokes,strokeStyles:profile?.strokeStyles});
    assigned.set(group,entries);
  }
  for(const [group,entries] of assigned){
    if(group==='personal'||group.startsWith('personal:'))add(group,group==='personal'?'个人':group.slice(9),entries);
  }
  for(const {group,label,entries:all} of menus){
    const ids=all.map(t=>t.id);
    const entries=all.filter(e=>(!spherical||!lineFamilyEntry.has(e.id))&&(!planar||!spatialTools.has(e.id)&&(planarGroups.has(group)||planarTools.has(e.id)))
      &&hasLibrary(imports,e.id===centerPicker.id?TETRA_IMPORT:descriptor(e.id==='@LineSpan'?'LineSpan':e.id)?.library??BASIC_IMPORT));
    if(planar&&group==='conic'){
      const asymptote=menus.find(m=>m.group==='spaceCurve')?.entries.find(e=>e.id==='Asymptote');
      if(asymptote&&hasLibrary(imports,descriptor(asymptote.id)?.library??BASIC_IMPORT)){
        entries.push(asymptote);
        ids.push(asymptote.id);
      }
    }
    if(group==='projective'){
      const picker=polarityPicker(imports,planar);
      ids.push('Polarity');
      if(picker)entries.push(picker);
    }
    for(const t of mapTools)if(group===t.group){
      ids.push(t.id);
      if(maps&&(group==='projective'||!planar&&!spherical)&&hasLibrary(imports,PROJECTIVE_IMPORT))entries.push(t);
    }
    for(const t of constructionEntries)if(group===t.group){
      if(t.id==='TetrahedronQuartics'){
        ids.unshift(t.id);
        if(!planar&&!spherical&&hasLibrary(imports,TETRA_IMPORT))entries.unshift(t);
      }else{
        ids.push(t.id);
        if(!planar&&!spherical&&maps&&hasLibrary(imports,PROJECTIVE_IMPORT))entries.push(t);
      }
    }
    const own=assigned.get(group)??[];
    const base=planar?entries.map(planarEntry):spherical?entries.map(sphericalEntry):entries;
    add(group,label,base.concat(own),ids.concat(own.map(e=>e.id)));
  }
  if(text)add('text','页面文本',[{id:'PageText',label:'页面文本',signature:'',description:''}]);
  if(camera&&!planar)add('camera','新建摄像机',[{id:'NewCamera',label:'新建摄像机',signature:'',
    description:'按此视图的取景和灯光新建摄像机, 并打开它的窗口.'}]);
  const layout=toolLayout(state,'all',[...assigned.keys()]);
  return {layout,available:ordered(layout,result,m=>m.group)};
}

export function toolRail(state:ToolShelf,available:Group[],active:string|null){
  const starred=(e:Entry)=>state.members.includes(e.id);
  const hasFavorites=available.some(m=>state.favorites.includes(m.group)||m.entries.some(starred));
  const only=state.only&&hasFavorites;
  const visible=available.map(m=>{
    const entries=m.entries.filter(e=>!starred(e));
    const show=!only||state.favorites.includes(m.group)||entries.some(e=>e.id===active);
    return {...m,entries:show?entries:[],pinned:m.entries.filter(starred)};
  }).filter(m=>m.entries.length||m.pinned.length);
  return {visible,hasFavorites,only};
}

const windows:Record<string,Entry[]>={
  projective:[{id:'@AbsoluteElements',label:'无穷远与绝对元素',signature:'无穷远平面 / 球圆 / 虚圆点',description:'选择绝对元素. 虚圆点需要指定所在平面.'}],
  sphereGeometry:[
    {id:'@SphereFamilies',label:'球族构造与运算',signature:'[点 / 球 / 平面 / 定向球] × 2 至 5 / [线或圆] / [球族]',description:'由对象张成球族, 从线或圆构造球列, 或对已有球族做运算.'},
    {id:'@SphereConstraints',label:'约束球族',signature:'定向接触 / 正交 / 定半径 / 定角 / 无向公切',description:'选择约束和对象, 确认后创建球族.'}
  ]
};
const primary:Record<string,string[]>={
  projective:['IdealPoint','CrossRatio','Harmonic','Polarity','@AbsoluteElements','MapCreate','CorrespondenceCreate','Cremona'],
  lineGeometry:['LinePencil','@LineSpan','Transversals','LineComplex','MemberLine','QuadraticComplex','FocalSurface','KleinCreate'],
  sphereGeometry:['FlipSphere','AsSphere','SphereContactPoint','DoubleInversion','DupinCyclide','SphereMember','@SphereFamilies','@SphereConstraints']
};
const summaries:Record<string,Partial<Entry>>={
  EllipticQuartic:{signature:'[点] × 8 / [二次曲面] × 2 / [球] 与 [二次曲面] / [二次曲面束]'},
  HomothetyCenter:{signature:'[球] × 2'},
  CorrelationCreate:{signature:'[矩阵] / [点面对应] × 4 至 6 / [二次曲线或曲面] / [线性线丛] / [扭三次曲线]'},
  MemberLine:{signature:'按序号或参数 / 过点 / 沿准线 / 验证所属'},
  Midpoint:{label:'中点与中心',signature:'[点] × 2 / [圆或球] / [圆锥曲线或二次曲面] / [有限定向球] / [椭圆四次曲线或二次曲面束]',description:'选两点作中点, 选曲线取中心, 或选二次曲面束取中心轨迹.'}
};
const combined:Record<string,Partial<Entry>>={
  MapCreate:{signature:'[对应元素] / [矩阵] / [投影中心与平面] / [曲线或曲面]',description:'直射保持对象类型, 对射使点与平面或点与直线互换. 可定义变换或用已有变换求像.'},
  CorrespondenceCreate:{signature:'[元素对] / [载体] / [矩阵] / [曲线或面族] × 2',description:'建立对应或对合, 求纤维, 或由对应元素生成曲面, 线汇和线丛.'},
  '@LineSpan':{signature:'[直线] × 2 至 5 / [直线族] × 2 / [直线族], [直线] / [Regulus]',description:'构造包含所选直线的直线族. 可限定三线或四线, 也可从已有 Regulus 取另一族.'},
  MemberLine:{signature:'[直线族], [序号 / 参数 / 点 / 直线]',description:'取轴线, 准线或成员直线, 也可验证给定直线是否属于该族.'},
  QuadraticComplex:{signature:'[矩阵 / 19 条直线 / 变换 / 两张二次曲面 / 二次线丛]',description:'构造二次线丛或求奇异对象. 也可作过点的锥面或平面内的包络.'},
  KleinCreate:{signature:'Klein 二次超曲面 / [空间变换] / [四阶或六阶矩阵]',description:'创建 Klein 二次超曲面, 在直线空间中构造变换或反求空间变换.'}
};
const topics:Record<string,string>={
  MapCreate:'射影变换','@LineSpan':'张成直线族',Transversals:'公共截线与族相交',MemberLine:'取线与验证',KleinCreate:'Klein 空间',
  FlipSphere:'定向与反向',AsSphere:'提取载体'
};
export function constructionPalette(groups:Group[],state:ToolShelf,main:boolean){
  // The rail keeps every preset ID for favorites, recall and custom
  // dividers. The short index is a projection, never a storage migration.
  const rail=groups.map(g=>{
    const required=g.group==='projective'?'InfinityPlane':'TangentSpheres';
    const extra=main&&g.entries.some(e=>e.id===required)?windows[g.group]??[]:[];
    const entries=g.entries.map(e=>summaries[e.id]?{...e,...summaries[e.id]}:e);
    if(!extra.length)return {...g,entries};
    const layout=toolLayout(state,g.group,[...g.layout.order,...extra.map(e=>e.id)]);
    return {...g,layout,entries:ordered(layout,entries.concat(extra),e=>e.id)};
  });
  const index=main?rail.map(g=>{
    const ids=primary[g.group];
    if(!ids)return g;
    const entries=g.entries.filter(e=>ids.includes(e.id)||e.id.startsWith('projective3d.personal.'))
      .map(e=>({...e,...combined[e.id],label:topics[e.id]??e.label}));
    if(!state.layouts[g.group])entries.sort((a,b)=>(ids.indexOf(a.id)+1||99)-(ids.indexOf(b.id)+1||99));
    // Keep the full order and divider anchors for custom layouts. The default
    // projected order must match the visible menu, including during edits.
    return {...g,entries,layout:state.layouts[g.group]?g.layout:
      {order:[...new Set([...entries.map(e=>e.id),...g.layout.order])],after:g.layout.after}};
  }):rail;
  return {rail,index};
}

// A preset is a concrete action, not an alias for the first method of its
// parent. Only project the normal rows. Pins, recent tools and recall keep
// their exact IDs, even if several presets have the same parent.
export function constructionRail(state:ToolShelf,full:Group[],index:Group[],active:string|null){
  const all=toolRail(state,full,active);
  if(full===index)return {...all,complete:all.visible};
  const visible=all.visible.map(g=>{
    const short=index.find(m=>m.group===g.group);
    if(!short||!primary[g.group])return g;
    const entries=short.entries.filter(e=>g.entries.some(t=>t.id===e.id));
    // Once all primary actions are pinned, show the remaining presets directly.
    if(!entries.length)return g;
    const preset=preferred(g.entries,active,state.recent[g.group]);
    const primaryEntry=preset&&[active,state.recent[g.group]].includes(preset.id)&&!entries.some(e=>e.id===preset.id)?preset:undefined;
    return {...g,entries,layout:short.layout,primaryEntry};
  });
  return {...all,visible,complete:all.visible};
}
