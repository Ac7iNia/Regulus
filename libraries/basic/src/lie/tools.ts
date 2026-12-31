import type {ConstructionResult,GeometryValue,KernelPort,ObjectKind,SphereFamilyData,ToolSpecification} from '@projective3d/contracts';
import {basicLibrary,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {NumericCheck} from '../numeric-vector.ts';
import {intersection,member,polar,section,type Row} from './core.ts';
import {carrierResult,circleRows,lieResult,lieRow} from './conversion.ts';
import {commonSpheres} from './common.ts';
import {contactPoint,doubleInversion} from './transform.ts';
import {contactSphere,sphereAt} from './charts.ts';
import {dupin} from './dupin.ts';

const ball='lieSphere',family='sphereFamily';
const balls=(n:number):ObjectKind[]=>Array(n).fill(ball);
type Inputs=readonly ObjectKind[];
function tool(id:string,label:string,inputs:Inputs,kind:ObjectKind,description:string,command=id,
  fields:string[]=[],defaults=fields.map(()=>'0')):ExtensionTool{
  const surface=kind==='surface';
  return {id,label,inputs,kind,description,command,library:basicLibrary,acceptsNumeric:true,
    group:id===command&&!['ContactSphere','SliceSphere','MobiusInfinity','AsPoint'].includes(id)?'sphereGeometry':'command',
    ...fields.length&&{fields,defaults,scalars:fields.length},
    evaluate:metadataOnly?undefined:evaluator(id,command,fields.length),
    resample:!metadataOnly&&surface?(d,v)=>dupin(v.sphereFamily!,surfaceResolution(d,64)):undefined};
}
const numbered=(command:string,i:number)=>command+(i>1?i:'');
export const lieTools:ExtensionTool[]=[
  tool('OrientedSphere','定向球',['point'],ball,'选择球心并给出有向半径. 正值外向, 负值内向, 零为点球.',undefined,['有向半径'],['1']),
  tool('PointSphere','点球',['point'],ball,'把有限实点提升为零半径的点球.','OrientedSphere'),
  tool('OrientSphere','球的定向',['sphere'],ball,'取普通实球的外向提升.','OrientedSphere'),
  tool('OrientPlane','平面的定向',['plane'],ball,'取实平面的定向提升.','OrientedSphere'),
  tool('FlipSphere','反向',[ball],ball,'反转球或平面的方向, 保持载体不变.'),
  tool('SpherePencil','球束',balls(2),family,'过两个不同且定向接触的球作完全落在 Lie 二次曲面上的直线.'),
  tool('SphereSeries','线性球列',balls(3),family,'取三个线性无关的球张成的射影平面与 Lie 二次曲面的截集.'),
  tool('SphereCongruence','线性球汇',balls(4),family,'取四个线性无关的球张成的三维射影子空间的截集.'),
  tool('SphereComplex','线性球丛',balls(5),family,'取五个线性无关的球张成的超平面截集.'),
  ...[1,2,3,4,5].map(i=>tool(numbered('TangentSpheres',i),'全体接触球',balls(i),family,
    '同时与所选对象定向接触的全部广义球. 对点球即经过该点.','TangentSpheres')),
  ...[1,2,3,4].map(i=>tool(numbered('OrthogonalSpheres',i),'全体正交球',balls(i),family,
    '与各球或平面正交的广义球族, 包括零半径极限.','OrthogonalSpheres')),
  tool('FixedRadiusComplex','定半径球丛',[],family,'取有向半径固定的球丛, 包括无穷远点球.',undefined,['有向半径'],['1']),
  tool('AngleComplex','定角球丛',[ball],family,'取外法向按定向修正后的夹角固定的球丛及其极限.',undefined,['夹角 (rad)'],['1']),
  tool('SphereSpan','线性张成',[family,family],family,'张成两个球族的定义子空间并截取 Lie 二次曲面.'),
  tool('SphereSpanMember','球与球族的张成',[family,ball],family,'将一个定向球加入球族的线性张成.','SphereSpan'),
  tool('SphereIntersection','球族相交',[family,family],family,'对两个线性球族的定义子空间求交.'),
  tool('OppositeSphereSeries','相应球列',[family],family,'取非退化球列的正交补, 显式保留无实成员的情形.'),
  ...[1,2,3,4].map(i=>tool(numbered('SphereMember',i),'提取球族成员',[family],ball,
    '有限集按序号取球, 连续族按角参数取球, 分裂截面可指定分支.','SphereMember',
    Array.from({length:i},(_,j)=>'参数 '+(j+1)))),
  tool('SphereContactPoint','接触点',balls(2),'point','提取两个定向接触球的唯一有限接触点.'),
  tool('CommonSphere','四球公切球',balls(4),family,'枚举四个无向对象的实公切球和平面, 点约束表示过该点.'),
  tool('DoubleInversion','复合反演',balls(3),ball,'按选择顺序对原像施行两次球反演或平面反射.'),
  ...(['circle','line'] as const).flatMap(k=>{
    const suffix=k==='circle'?'Circle':'Line',name=k==='circle'?'圆':'直线';
    return [
      tool('SphereSeries'+suffix,'过'+name+'的球列',[k],family,'作包含这条'+name+'的所有定向球或平面.','SphereSeries'),
      tool(k==='circle'?'PointCircle':'PointCircleLine',name+'的点球列',[k],family,'取'+name+'上的点球列.','PointCircle'),
      tool('DoubleInversion'+suffix,name+'的复合反演',[k,ball,ball],family,'保留经过反演中心时的圆与直线互换.','DoubleInversion')
    ];
  }),
  tool('DupinCyclide','Dupin 环面',balls(3),'surface','由三个球张成的球列和相应实球列构造公共接触点曲面.'),
  tool('DupinFamily','球列的 Dupin 环面',[family],'surface','选择具有相应实球列的非退化球列.','DupinCyclide'),
  tool('LieCenter','提取球心',[ball],'point','提取有限球的球心.'),
  tool('AsSphere','提取普通球',[ball],'sphere','提取非零有限球的无向载体.'),
  tool('AsPlane','提取普通平面',[ball],'plane','提取定向平面的无向载体.'),
  tool('AsPoint','提取点球载体',[ball],'point','提取有限点球的载体.'),
  tool('MobiusInfinity','Möbius 无穷远点',[],ball,'共形紧化的唯一无穷远点球.'),
  tool('SliceSphere','定半径截面取球',[],ball,'由世界球心和有向半径取球.',undefined,['x','y','z','r']),
  tool('ContactSphere','接触截面取球',[ball],ball,'以基准球的接触法向和有向半径取球.',undefined,['u','v','r','投影极点'])
];

export const lieParameterTools=lieTools.filter(t=>t.scalars);

function linear(v:GeometryValue){
  const f=v.sphereFamily;
  if(!f||f.unions)throw new Error('需要单个线性球族');
  return f.basis;
}
function familyResult(f:SphereFamilyData,inputs:readonly GeometryValue[],check=new NumericCheck(inputs)):ConstructionResult{
  check.measure(f.residual);check.amplify(f.condition);
  return check.finish({status:'valid',value:{kind:family,approximate:true,points:[],sphereFamily:f},
    display:f.type==='empty'?null:[]});
}
function angleFamily(inputs:readonly GeometryValue[],k:KernelPort,cosine:number,check?:NumericCheck){
  return familyResult(section(polar(inputs.map(v=>{
    const x=lieRow(v,k);
    if(!x[5])throw new Error('点球没有定向法线');
    x[5]*=cosine;
    return x;
  }))),inputs,check);
}

// Both real literals and evaluated expressions arrive as finite numbers.
// Dynamic evaluations never round-trip through kernel source strings.
export function lieParameters(id:string,inputs:readonly GeometryValue[],k:KernelPort,a:readonly number[],
  check=new NumericCheck(inputs)):ConstructionResult{
  const s=()=>lieRow(inputs[0],k);
  switch(id){
    case 'OrientedSphere':return lieResult(sphereAt(s(),a[0]),check);
    case 'SliceSphere':return lieResult(sphereAt(a,a[3]),check);
    case 'ContactSphere':return lieResult(contactSphere(s(),a[0],a[1],a[2],a[3]),check);
    case 'FixedRadiusComplex':return familyResult(section(polar([[0,0,0,0,-2*a[0],1]])),inputs,check);
    case 'AngleComplex':
      if(a[0]<0||a[0]>Math.PI)throw new Error('夹角应在 0 到 π 之间');
      return angleFamily(inputs,k,a[0]===Math.PI/2?0:Math.cos(a[0]),check);
    case 'SphereMember':case 'SphereMember2':case 'SphereMember3':case 'SphereMember4':
      return lieResult(member(inputs[0].sphereFamily!,a),check,Math.max(1,...a.map(Math.abs)));
    default:throw new Error('不支持此球几何参数');
  }
}
function evaluator(id:string,cmd:string,count:number):ToolSpecification['evaluate']{
  return (d,inputs,k)=>{
    const params=d.parameters.scalars??[];
    if(params.length!==count)throw new Error('数值参数数量不匹配');
    const a=params.map(source=>{
      const q=k.evaluate({protocolVersion:1,op:'real',source});
      const x=q.status==='exact'?(q.value as {approximation:number|null}).approximation:null;
      if(x===null||!Number.isFinite(x))throw new Error('需要有限实参数');
      return x;
    });
    if(count)return lieParameters(id,inputs,k,a);
    const row=(v:GeometryValue)=>lieRow(v,k),s=()=>row(inputs[0]);
    const make=(rows:readonly Row[])=>familyResult(section(rows),inputs);
    switch(cmd){
      case 'MobiusInfinity':return lieResult([0,0,0,0,1,0]);
      case 'OrientedSphere':return lieResult(s());
      case 'FlipSphere':{const x=s();x[5]*=-1;return lieResult(x);}
      case 'LieCenter':{const x=s();if(!x[3])throw new Error('需要有限球心');return carrierResult(sphereAt(x,0),'point');}
      case 'AsPoint':return carrierResult(s(),'point');
      case 'AsSphere':return carrierResult(s(),'sphere');
      case 'AsPlane':return carrierResult(s(),'plane');
      case 'SphereContactPoint':return contactPoint(inputs,k);
      case 'DoubleInversion':return doubleInversion(inputs,k);
      case 'CommonSphere':return familyResult(commonSpheres(inputs.map(row),true),inputs);
      case 'TangentSpheres':return make(polar(inputs.map(row)));
      case 'OrthogonalSpheres':return angleFamily(inputs,k,0);
      case 'OppositeSphereSeries':{
        const f=inputs[0].sphereFamily!;
        if(linear(inputs[0]).length!==3||f.signature[2])throw new Error('请选择非退化球列');
        return make(polar(f.basis));
      }
      case 'SphereSpan':return make([...linear(inputs[0]),...id==='SphereSpanMember'?[row(inputs[1])]:linear(inputs[1])]);
      case 'SphereIntersection':return make(intersection(linear(inputs[0]),linear(inputs[1])));
      case 'PointCircle':return make(circleRows(inputs[0],k));
      case 'DupinCyclide':return dupin(inputs.length===1?inputs[0].sphereFamily!:section(inputs.map(row)),surfaceResolution(d,64));
      default:{
        if(cmd==='SphereSeries'&&inputs.length===1)return make(polar(circleRows(inputs[0],k)));
        const f=section(inputs.map(row));
        if(f.basis.length!==inputs.length)throw new Error('所选球线性相关');
        if(cmd==='SpherePencil'&&f.type!=='pencil')throw new Error('球束要求两球定向接触');
        return familyResult(f,inputs);
      }
    }
  };
}
