import type {ConstructionDefinition as Definition,ObjectKind,OdeSolverMode} from '@projective3d/contracts';
import {basicLibrary,type ExtensionTool} from '@projective3d/library';
import {bindExpressions,compile} from '../expressions.ts';

const tools:ExtensionTool[]=[];
function tool(command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],fields:string[]=[],defaults:string[]=[],description=label,id=command){
  tools.push({id,label,command,kind,inputs,group:'command',library:basicLibrary,acceptsNumeric:true,acceptsPreview:true,
    ...fields.length&&{fields,defaults,scalars:fields.length},description});
}
const M='metric',T='tensor',P='point',V='vector';
const entries=['g11','g12','g22'],unit=['1','0','1'];
tool('Metric','二维度量',M,[],entries,unit,'按上三角输入局部坐标 u,v 的三个分量, 可追加 u 和 v 的上下界. 默认逐点正定, 末尾可加 nondegenerate 或 dd.');
tool('Metric','三维度量',M,[],['g11','g12','g13','g22','g23','g33'],['1','0','0','1','0','1'],'按上三角输入局部坐标 u,v,w 的六个分量.','Metric3');
tool('Metric','曲面自定义度量',M,['surface'],entries,unit,'在已有参数曲面的局部坐标中指定度量.','MetricSurface');
for(const [kind,suffix] of [['surface',''],['sphere','Sphere'],['quadric','Quadric']] as const)
  tool('InducedMetric','诱导度量',M,[kind],[],[],'从欧氏空间诱导度量. 参数面取点的 x,y 作为参数, 隐式面使用面上点的局部切平面.','InducedMetric'+suffix);
tool('FlatTorus','平坦环面',M,[],['a1','a2','b1','b2'],['1','0','0','1'],'输入两个线性无关的平面格向量.');
tool('FlatTorus','平坦环面',M,[V,V],[],[],'由两个共面的 xy 格向量建立平坦环面.','FlatTorusVectors');
tool('ChartTransition','二维换图',M,[M],['U','V','逆 u','逆 v'],['u','v','u','v'],'正向映射与逆映射分别用 u,v 表示. 在使用点验证互逆性.');
tool('ChartTransition','三维换图',M,[M],['U','V','W','逆 u','逆 v','逆 w'],['u','v','w','u','v','w'],'正向映射与逆映射分别用 u,v,w 表示.','ChartTransition3');
tool('SphereAtlas','球面双球极图册',M,[],['半径'],['1'],'以单位化球极坐标定义圆球度量和南北两张图.');
tool('Tensor','自定义分量张量',T,[M,P],['上指标数','下指标数','分量1','分量2'],['1','0','1','0'],'指定度量, 点, 上下指标数及全部分量. 上指标在前, 最后一个指标变化最快.');
for(const [name,label] of [['MetricTensor','度量张量'],['Christoffel','Christoffel 符号'],['RiemannTensor','Riemann 曲率张量'],['RicciTensor','Ricci 张量'],['ScalarCurvature','标量曲率']])
  tool(name,label,name==='ScalarCurvature'?'scalar':T,[M,P],[],[],label+'. 抽象度量使用点的世界坐标, 参数面取点的 x,y 作为 u,v, 隐式面使用面上点.');
tool('TensorProduct','张量积',T,[T,T]);
tool('Contract','指标缩并',T,[T],['指标1','指标2'],['1','2'],'指定一个上指标和一个下指标, 从 1 起按全局槽位编号.');
for(const [name,label] of [['RaiseIndex','升指标'],['LowerIndex','降指标']])
  tool(name,label,T,[T,M],['指标'],['1'],'使用该点所属度量, 指标从 1 起.');
tool('TransformChart','张量或联络换图',T,[T,M],[],[],'选取张量或联络及换图后的度量图册.');
for(const [name,label] of [['MetricLength','度量长度'],['MetricAngle','度量夹角'],['SectionalCurvature','截面曲率']]){
  const count=name==='MetricLength'?1:2;
  tool(name,label,'scalar',[M,P,...Array(count).fill(V)]);
  tool(name,label,'scalar',[M,...Array(count).fill(T)],[],[],label+'. 使用同点切向量张量.',name+'Tensor');
}
const firstFlow=tools.length;
tool('Geodesic','测地线','curve',[M,P,V],['终止时间'],['1'],'按初速度积分, 末尾可加 arcLength 改用弧长. 参数面起点取 x,y 作 u,v, 嵌入面方向为世界切向量.');
for(const [kind,suffix] of [['surface',''],['sphere','Sphere'],['quadric','Quadric']] as const)
  tool('ProjectTangent','投影到切平面',V,[kind,P,V],[],[],'正交投影世界向量. 参数面取点的 x,y 为 u,v, 隐式面使用面上点.','ProjectTangent'+suffix);
tool('ExpMap','指数映射',P,[M,P,V],[],[],'沿给定切向量出发的测地线取时间 1 的点.');
tool('ExpMap','零向量指数映射',P,[M,P],['零向量'],['0'],'零向量的指数映射返回起点.','ExpMapZero');
tool('ParallelTransport','平行移动',V,[M,'curve',V],['终止参数'],['1'],'沿测地线或给定图坐标的参数曲线移动起点切向量. 隐式面使用世界曲线.');
tool('ParallelTransportField','平行向量场','movingFrame',[M,'curve',V],['向量数'],['16'],'沿曲线等参数采样平行移动的切向量, 数量为 2 至 256.');
tool('GeodesicCircle','测地圆','curve',[M,P],['半径'],['1'],'二维正定度量下等长切向量的指数像. 半径应小于单射半径.');
tool('GeodesicGrid','测地极坐标网格','curve',[M,P],['半径'],['1'],'以二维正定度量的正交切标架为起点画等距环和径向线.');
tool('JacobiField','Jacobi 场','movingFrame',['curve',V,V],[],[],'选择测地线, 初始变分向量和初始协变导数. 虚线连接各向量的端点.');
tool('ConjugatePoints','共轭点集','pointSet',['curve'],[],[],'在所选测地线的积分区间检测与起点共轭的点, 记录时刻和数值重数.');
tool('FirstConjugatePoint','首共轭点',P,['curve'],[],[],'在所选测地线上取与起点共轭的第一个点.');
tool('ConjugateLocus','共轭轨迹','curve',[M,P],[],[],'在二维度量上取各方向首个共轭点, 默认搜索半径 8.');
tool('ConjugateLocus','共轭轨迹','curve',[M,P],['搜索半径'],['8'],'按弧长限制首共轭点搜索范围.','ConjugateLocusRadius');
tool('CutLocus','切割轨迹','curve',[M,P],[],[],'求球面, 圆柱和平坦环面的解析切割轨迹. 一般曲面搜索半径默认为 8.');
tool('CutLocus','切割轨迹','curve',[M,P],['搜索半径'],['8'],'限制一般曲面的数值搜索半径. 球面, 圆柱与平坦环面等已知解析解的曲面仍给出完整结果.','CutLocusRadius');
const flows=new Set(tools.slice(firstFlow).map(t=>t.id));
export const flowTool=(id:string)=>flows.has(id);
const solvers=['auto','dopri5','dop853','taylor-ad'];
export const intrinsicTools=tools;
const index=new Map(tools.map(t=>[t.id,t]));
export const intrinsic=(id:string)=>index.get(id);
const local=(id:string)=>id==='Metric3'||id==='ChartTransition3'?3:2;
const chart=(id:string)=>/^(Metric(3|Surface)?|ChartTransition3?)$/.test(id);
const parser=(id:string)=>chart(id)?'MetricChart'+local(id):'Scalar';
export function intrinsicInputs(d:Definition){
  const p=d.parameters;
  if(p.expressions&&p.scalars)throw new Error('度量参数不能重复');
  const sources=p.expressions??p.scalars??[];
  const id=d.tool.name,tool=index.get(id)!;
  if(id==='Tensor'){
    const rank=p.tensorRank;
    if(!rank||rank.length!==2||rank.some(i=>!Number.isSafeInteger(i)||i<0)||rank[0]+rank[1]>2||
      p.tensorKind!=='tensor'||!sources.length||sources.length>9)throw new Error('字面张量只支持零至二阶');
  }else{
    const n=local(id),base=tool.scalars??0,count=sources.length;
    if(count!==base&&!(chart(id)&&(count===base+2*n||id.startsWith('ChartTransition')&&(count===base+1||count===base+2*n+1))))
      throw new Error('请检查度量或张量的参数数量');
  }
  if(chart(id)&&p.metricDimension!==undefined&&p.metricDimension!==local(id))throw new Error('度量维数不符');
  const {kinds}=compile(parser(id),sources);
  if(kinds.some(k=>k!=='scalar')||sources.some(s=>s.includes('#')))throw new Error('这里只能引用实标量');
  return kinds;
}
export function intrinsicDefinition(tool:ExtensionTool,values:readonly string[],existing:readonly Definition[],inputs:readonly string[],name:string):Definition{
  const id=tool.id,raw=[...values],rank=id==='Tensor'?[Number(raw.shift()),Number(raw.shift())] as const:undefined;
  const odeSolver=flowTool(id)&&solvers.includes(raw.at(-1)??'')?raw.pop() as OdeSolverMode:undefined;
  const mode=(tool.kind==='metric'||flowTool(id))&&/^(dd|f64)$/.test(raw.at(-1)??'')?raw.pop() as 'dd'|'f64':undefined;
  const geodesicParam=id==='Geodesic'?(raw.at(-1)==='arcLength'||raw.at(-1)==='time'?raw.pop() as 'arcLength'|'time':'time'):undefined;
  const signed=/^Metric(3|Surface)?$/.test(id)&&raw.at(-1)==='nondegenerate';
  if(signed)raw.pop();
  const {expressions,refs}=bindExpressions(parser(id),raw,existing);
  const result:Definition={id:crypto.randomUUID(),name,kind:tool.kind,tool:{package:basicLibrary.package,version:basicLibrary.version,name:id},
    inputs:[...inputs,...refs],parameters:{
      ...odeSolver&&{odeSolver},...geodesicParam&&{geodesicParam},
      ...expressions.length&&{expressions},...mode&&{precisionMode:mode},
      ...tool.kind==='metric'&&{metricDimension:local(id),metricChartName:id==='SphereAtlas'?'north':local(id)===2?'(u,v)':'(u,v,w)',
        ...!id.startsWith('ChartTransition')&&{metricSignature:signed?'nondegenerate':'riemannian'}},
      ...id==='FlatTorus'&&{periodicLattice:expressions as [string,string,string,string]},
      ...rank&&{tensorKind:'tensor',tensorRank:rank},
      ...id==='Christoffel'&&{tensorKind:'connection'}
    }};
  intrinsicInputs(result);
  return result;
}

// Match structural inputs first. Remaining arguments live in local charts,
// even when e.g. a drawing already contains a point or slider named u.
export function intrinsicCall(command:string,args:string[],lookup:(name:string)=>Definition|undefined){
  const key=command.toLowerCase();
  const matches=tools.filter(t=>t.command.toLowerCase()===key||t.id.toLowerCase()===key);
  if(!matches.length)return;
  const values=[...args];
  if(matches.some(t=>flowTool(t.id))&&solvers.includes(values.at(-1)??''))values.pop();
  if(matches.some(t=>flowTool(t.id)||t.kind==='metric')&&['dd','f64'].includes(values.at(-1)??''))values.pop();
  if(key==='geodesic'&&['time','arcLength'].includes(values.at(-1)??''))values.pop();
  if(key.startsWith('metric')&&values.at(-1)==='nondegenerate')values.pop();
  const candidates=matches.filter(t=>t.inputs.every((k,i)=>lookup(args[i])?.kind===k))
    .sort((a,b)=>b.inputs.length-a.inputs.length);
  const found=candidates.find(t=>{
    if(t.command==='Tensor')return true;
    const count=values.length-t.inputs.length;
    if(t.command==='Metric')return count===t.scalars||count===t.scalars!+2*local(t.id);
    if(t.command==='ChartTransition')return [0,1,2*local(t.id),2*local(t.id)+1].includes(count-t.scalars!);
    return count===(t.scalars??0);
  });
  if(!found)throw new Error('请检查 '+command+' 的对象类型及参数数量');
  return {id:found.id,inputs:args.slice(0,found.inputs.length).map(a=>lookup(a)!),values:args.slice(found.inputs.length)};
}
