import type {ObjectKind} from '@projective3d/contracts';
import type {ToolDescriptor} from '@projective3d/library';

// A single public command has separate stable signatures for point picks,
// local parameters, and readings from a previously constructed frame.
type Entry=[string,string,ObjectKind,string];
const curves:Entry[]=[
  ['Tangent','切线','line','沿曲线的切方向作直线.'],
  ['OsculatingPlane','密切平面','plane','作包含切向量和主法向量的平面.'],
  ['NormalPlane','法平面','plane','作过所选点且垂直于切线的平面.'],
  ['RectifyingPlane','从切平面','plane','作包含切向量和副法向量的平面.'],
  ['CurvatureCircle','曲率圆','circle','作与曲线在所选点有相同切线和曲率的密切圆.'],
  ['CurvatureCenter','曲率中心','point','沿主法向量取一个曲率半径, 得到密切圆的圆心.'],
  ['Curvature','曲率','scalar','求曲线在所选点的曲率.'],
  ['Torsion','挠率','scalar','求曲线在所选点的有符号挠率.'],
  ['ParameterT','曲线参数','scalar','读取标架所在点对应的曲线参数.']
];
const surfaces:Entry[]=[
  ['SurfaceParameters','曲面参数','movingFrame','选择参数曲面和面上一点, 查看 u, v 和两条等参线.'],
  ['TangentPlane','切平面','plane','作与曲面在所选点相切的平面.'],
  ['UnitNormal','单位法向量','vector','从所选点沿曲面法向画一个单位向量.'],
  ['PrincipalDirection','主方向','line','过所选点作两条主方向直线. 脐点处没有唯一的主方向.'],
  ['PrincipalCurvature','主曲率','scalar','按从大到小的顺序求两条主曲率.'],
  ['GaussianCurvature','高斯曲率','scalar','求两条主曲率的乘积.'],
  ['MeanCurvature','平均曲率','scalar','求两条有符号主曲率的平均值.'],
  ['ParameterU','第一曲面参数','scalar','读取标架所在点的参数 u.'],
  ['ParameterV','第二曲面参数','scalar','读取标架所在点的参数 v.']
];
const frame:Entry=['MovingFrame','移动标架','movingFrame','选择曲线或曲面, 再选其上一点. 拖动点可在属性中查看标架和曲率的变化.'];
const arcs:Entry[]=[
  ['ArcScale','弧长刻度','curve','在曲线的参数区间或一整圆上按弧长等分, 标出刻度.'],
  ['ArcLength','弧长','scalar','计算参数区间内的弧长或整圆的周长.']
];
const entries=[frame,...curves,...arcs,...surfaces];
export const differentialCommands=new Set(entries.map(([command])=>command));
export const differentialTools:ToolDescriptor[]=[];
const interactive=new Set<string>();

for(const entry of entries){
  const [command,label,kind,description]=entry;
  const pair=command==='PrincipalDirection'||command==='PrincipalCurvature';
  const onCurve=entry===frame||curves.includes(entry),onSurface=entry===frame||surfaces.includes(entry);
  const add=(suffix:string,inputs:ObjectKind[],fields:string[]=[],pick=false)=>{
    const id=command+suffix;
    const slots=pair?[...fields,'序号']:fields;
    differentialTools.push({id,command,label,kind,description,inputs,
      group:!suffix&&kind!=='scalar'?'differential':'command',
      ...slots.length?{scalars:slots.length,fields:slots,defaults:slots.map(field=>field==='等分数'?'10':field==='序号'?'1':'0')}:{},
      ...pair?{branches:command==='PrincipalDirection'?['第一主方向','第二主方向']:['第一主曲率','第二主曲率']}:{},...kind==='plane'?{defaultRegion:'full'}:{}});
    if(pick)interactive.add(id);
  };
  if(arcs.includes(entry)){
    for(const source of ['curve','circle'] as const){
      const suffix=source==='curve'?'':'Circle';
      add(suffix,[source],[],command!=='ArcScale');
      if(command==='ArcScale')add(suffix+'Divisions',[source],['等分数'],true);
    }
    continue;
  }
  if(command==='UnitNormal')add('At',['curve'],['t']);
  if(onCurve){
    // Exact twisted cubics keep the original Tangent / OsculatingPlane IDs.
    if(command!=='Tangent'&&command!=='OsculatingPlane')add('',['curve','point'],[],true);
    add('OnCircle',['circle','point'],[],true);
    add('At',['curve'],['t']);
    add('OnCircleAt',['circle'],['t']);
  }
  if(onSurface){
    add(onCurve||command==='TangentPlane'?'Surface':'',['surface','point'],[],true);
    add('SurfaceAt',['surface'],['u','v']);
    if(!['TangentPlane','SurfaceParameters','ParameterU','ParameterV'].includes(command)){
      add('Sphere',['sphere','point'],[],true);
      add('Quadric',['quadric','point'],[],true);
    }
  }
  if(kind!=='movingFrame')add('OfFrame',['movingFrame'],[],true);
}
export function differentialInputs(t:ToolDescriptor){
  return t.inputs[0]==='quadricSystem'||interactive.has(t.id)||['Tangent','OsculatingPlane','TangentPlane','TangentPlaneSphere'].includes(t.id);
}
