import type {ConstructionDefinition as Definition,ConstructionResult} from '@projective3d/contracts';
import {orderedInputs} from '@projective3d/basic';
import {descriptor,toolCandidates} from './toolkit.ts';
import {sphereConstraintCandidate,spherePickerTarget} from './sphereToolInputs.ts';

export type Method={id:string;label:string;hint:string;min:number;max:number;scalar?:string;group?:string};
const span=['SpherePencil','SphereSeries','SphereCongruence','SphereComplex'];
const spanLabels=['二球成束','三球张成球列','四球张成球汇','五球张成球丛'];
const spanHints=['两个不同的球须定向接触.','取三个独立对象张成的球列.','取四个独立对象张成的球汇.','取五个独立对象张成的球丛.'];
const methods:Record<string,Method[]>={
  '@SphereFamilies':[
    {id:'free',label:'自由张成',group:'由对象张成',min:2,max:5,hint:'选择 2 至 5 个对象. 两球成束须定向接触.'},
    ...span.map((id,i)=>({id,label:spanLabels[i],group:'由对象张成',min:i+2,max:i+2,hint:spanHints[i]})),
    {id:'through',label:'过载体的球列',group:'从线或圆构造',min:1,max:1,hint:'取包含这条直线或圆的所有球或平面.'},
    {id:'PointCircle',label:'载体上的点球列',group:'从线或圆构造',min:1,max:1,hint:'把直线或圆上的每个点看作零半径球.'},
    {id:'SphereSpan',label:'扩张已有球族',group:'已有球族运算',min:2,max:2,hint:'张成两个球族, 或在已有球族中加入一个对象.'},
    {id:'SphereIntersection',label:'两族求交',group:'已有球族运算',min:2,max:2,hint:'取两个线性球族的共同成员.'},
    {id:'OppositeSphereSeries',label:'相应球列',group:'已有球族运算',min:1,max:1,hint:'取非退化球列的正交补.'}
  ],
  '@SphereConstraints':[
    {id:'TangentSpheres',label:'定向接触',min:1,max:5,hint:'与各对象按方向接触. 选择点表示经过该点.'},
    {id:'OrthogonalSpheres',label:'正交',min:1,max:4,hint:'与各球或平面正交. 点球没有法向.'},
    {id:'FixedRadiusComplex',label:'定有向半径',min:0,max:0,scalar:'有向半径',hint:'正值外向, 负值内向, 零表示点球.'},
    {id:'AngleComplex',label:'定角',min:1,max:1,scalar:'夹角 (弧度)',hint:'相对指定球或平面的定向法向量测量夹角.'},
    {id:'CommonSphere',label:'四对象无向公切',min:4,max:4,hint:'忽略方向求公切球. 结果可能包含平面.'}
  ],
  '@AbsoluteElements':[
    {id:'InfinityPlane',label:'无穷远平面',min:0,max:0,hint:'取世界齐次坐标中 W 为零的平面.'},
    {id:'AbsoluteConic',label:'球圆',min:0,max:0,hint:'取无穷远平面上的绝对二次曲线, 无实点.'},
    {id:'CircularPoint',label:'虚圆点',min:1,max:3,hint:'选平面, 三角形或三个点, 作所在平面与球圆的交点.'}
  ]
};
export const constructionMethods=(key:string|null)=>key&&Object.hasOwn(methods,key)?methods[key]:undefined;
export function methodAccepts(id:string,d:Definition,result?:ConstructionResult){
  if(d.internal||result?.status!=='valid'||result.value.precision?.tier==='preview-only'||
    result.value.approximate&&!(result.value.precision?.tier==='certified-numeric'&&result.value.precision.certified))return false;
  if(id==='CircularPoint')return ['point','plane','triangle'].includes(d.kind);
  if(id==='through'||id==='PointCircle')return d.kind==='circle'||d.kind==='line';
  if(id==='OppositeSphereSeries')return d.kind==='sphereFamily'&&
    spherePickerTarget('SphereSeries',d,result)?.id==='OppositeSphereSeries';
  if(id==='SphereIntersection'||id==='SphereSpan'&&d.kind==='sphereFamily')
    return d.kind==='sphereFamily'&&!!result.value.sphereFamily&&!result.value.sphereFamily.unions;
  return sphereConstraintCandidate(id,d,result);
}
// Seed a new method from its source, without losing an original family or
// carrier that the previous method did not accept. Never silently truncate
// an oversized selection. Keep the source draft for a return trip.
export function methodSeed(method:Method,ids:readonly string[],definitions:readonly Definition[],
  results:ReadonlyMap<string,ConstructionResult>,editing=false){
  const inputs:Definition[]=[];
  const byId=new Map(definitions.map(d=>[d.id,d]));
  for(const id of ids){
    const d=byId.get(id);
    if(!d||inputs.includes(d)||!methodAccepts(method.id,d,results.get(id))||
      !acceptsRole(method.id,inputs.length,d,inputs)||
      method.id==='CircularPoint'&&inputs.length&&inputs[0].kind!=='point')continue;
    inputs.push(d);
  }
  const overflow=inputs.length>method.max;
  const skipped=ids.filter(key=>!inputs.some(d=>d.id===key));
  const point=skipped.some(key=>byId.get(key)?.kind==='point');
  return {ids:overflow&&(!editing||!method.max)?[]:inputs.map(d=>d.id),notice:!method.max?undefined:
    overflow?'选择超过 '+method.max+' 项, 本次未带入.':!skipped.length?undefined:
    point&&['OrthogonalSpheres','AngleComplex'].includes(method.id)?'点没有法向, 已略过不适用的对象.':'已略过不符合当前作法的对象.'};
}
export function methodTarget(method:Method,inputs:Definition[]){
  if(inputs.length<method.min||inputs.length>method.max||new Set(inputs.map(d=>d.id)).size!==inputs.length)return;
  const id=method.id==='free'?span[inputs.length-2]:method.id;
  if(id==='through')return inputs[0].kind==='line'?'SphereSeriesLine':'SphereSeriesCircle';
  if(span.includes(id))return orderedInputs(descriptor(id)!,inputs)?id:undefined;
  return toolCandidates(id).find(t=>orderedInputs(t,inputs))?.id;
}
export function methodRole(id:string,i:number){
  if(id==='through'||id==='PointCircle')return '直线或圆';
  if(id==='OppositeSphereSeries')return '球列';
  if(id==='SphereSpan')return i?'球族或对象':'已有球族';
  if(id==='SphereIntersection')return '球族 '+(i+1);
  if(id==='CircularPoint')return i?'点 '+(i+1):'平面, 三角形或点';
  return (id==='free'||span.includes(id)?'生成对象 ':'约束对象 ')+(i+1);
}
export function acceptsRole(id:string,i:number,d:Definition,inputs:Definition[]){
  if(id==='SphereSpan'&&!i)return d.kind==='sphereFamily';
  if(id==='CircularPoint'&&(i||inputs.length>1))return d.kind==='point';
  return true;
}
