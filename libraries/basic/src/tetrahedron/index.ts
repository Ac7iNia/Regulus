import {metadataOnly} from '../descriptor-mode.ts';
import {mathLimits} from '@projective3d/contracts';
import {BASIC_IMPORT} from '../catalog.ts';
import {isoconjugationTools,fixedInvolutionTools} from './isoconjugation.ts';
import {metricTools} from './metric.ts';
import {fixedIsogonalPlane,isogonalPlane,resampleIsogonal} from './isogonal-plane.ts';
import {fixedIsogonalLine,isogonalLine} from './isogonal-line.ts';
import {compute,geometryMatrixTools,transformationTools,transformationDescriptors,implicitTools,mapTool,sameLibrary,vertexName} from '@projective3d/library';
import type { PointEditBuilder,KernelPort,BaryDrag, ViewOptions, DisplayVector3, ConstructionResult, ConstructionDefinition, ExactComplexInput, FrameBindingBuilder, GeometryValue, HomogeneousInput, ObjectKind } from '@projective3d/contracts';
import { complexLiteral, geometryRequest, type ExtensionTool } from '@projective3d/library';

export {tetraQuartics,quarticGroups} from './quartic-catalog.ts';
export const TETRA_IMPORT={...BASIC_IMPORT};
export const fixedInvolutions=/* @__PURE__ */ fixedInvolutionTools(TETRA_IMPORT);
export const fixedPlaneImage=/* @__PURE__ */ fixedIsogonalPlane(TETRA_IMPORT);
export const fixedLineImage=/* @__PURE__ */ fixedIsogonalLine(TETRA_IMPORT);
function tool(id:string,label:string,kind:ObjectKind,description:string,fields?:string[],defaults?:string[]):ExtensionTool {
  return {library:TETRA_IMPORT,group:id==='Frame'?'polyhedron':id.startsWith('Bary')?'command':'tetrahedron',id,command:id,label,kind,inputs:id==='Frame'?['point','point','point','point']:['tetrahedron'],
    description,fields,defaults,scalars:fields?.length,defaultRegion:kind==='plane'?'full':undefined};
}
const catalog:ExtensionTool[]=[
  tool('Frame','四点标架','tetrahedron','依次选择四个不共面的有限实点, 建立有序标架, 不附加棱面.'),
  tool('BaryVector','重心坐标向量','vector','选择四面体, 输入分量和为 0 的四个向量分量.',['v1','v2','v3','v4'],['-1','1','0','0']),
  tool('BaryPoint','重心坐标点','point','选择四面体, 按顶点顺序输入四个齐次权重.',['λ1','λ2','λ3','λ4'],['1','1','1','1']),
  tool('BaryPlane','重心坐标平面','plane','选择四面体, 输入关于四个重心坐标的线性方程系数.',['u1','u2','u3','u4'],['1','0','0','0']),
  tool('BaryLine','重心坐标直线','line','选择四面体, 输入六个 Plücker 分量.',['12','13','14','23','24','34'],['1','0','0','0','0','0']),
  tool('BaryQuadric','重心坐标二次曲面','quadric','选择四面体, 输入四个平方项及六个交叉项系数.',['λ1²','λ2²','λ3²','λ4²','λ1λ2','λ1λ3','λ1λ4','λ2λ3','λ2λ4','λ3λ4'],['1','1','1','1','-1','-1','-1','-1','-1','-1']),
  tool('Centroid','重心','point','选择四面体, 构造四个顶点的等权重心. 四条中线交于此点, 从顶点到对面重心的中线被分为 3:1.'),
  tool('Incenter','内心','point','选择四面体, 以四个对面的面积为权重构造内心. 它位于四面体内部, 到四个面所在平面的距离相等, 是内切球的球心.'),
  tool('Circumcenter','外心','point','选择四面体, 构造到四个顶点等距的点. 六条棱的中垂面交于此点, 它是外接球的球心, 可能在四面体外部.'),
  tool('MongePoint','Monge 点','point','选择四面体, 作其外心关于重心的对称点. 过每条棱的中点作垂直于对棱的平面, 六个平面共交于 Monge 点.'),
  tool('Symmedian','共轭重心','point','选择四面体, 作重心的等角共轭点, 每个顶点的权重为对面面积的平方. 它与重心重合当且仅当四个面的面积相等.'),
  tool('IsogonalCircumcenter','共轭外心','point','选择四面体, 作外心的等角共轭点. 当外心不在任何面上时, 它与外心对应的重心分量之积成比例于各对面面积的平方. 外心在棱的载线上时无定义.'),
  {...tool('Isogonal','等角共轭','point','先选四面体, 再选点, 直线或平面. 线段和射线取整条所在直线. 无穷远平面的像为 Simson-Wallace 三次曲面.'),group:'tetraTransform',inputs:['tetrahedron','point']},
  {...tool('Isogonal','直线的等角共轭像','curve','再选一条载线, 作其等角共轭像的射影闭包.'),
    id:'IsogonalLine',group:'tetraTransform',inputs:['tetrahedron','line'],evaluate:metadataOnly?undefined:isogonalLine},
  {...tool('Isogonal','平面的等角共轭像','surface','再选一个平面, 作其等角共轭像的射影闭包.'),
    id:'IsogonalPlane',group:'tetraTransform',inputs:['tetrahedron','plane'],evaluate:metadataOnly?undefined:isogonalPlane,resample:metadataOnly?undefined:resampleIsogonal},
  {...tool('NearPoint','迩对应点','point','再选一点, 将其一个重心分量变号. 可同时创建调和四面体.',['序号 1-4'],['1']),
    group:'tetraTransform',inputs:['tetrahedron','point'],branches:['1','2','3','4']},
  {...tool('FarPoint','遐对应点','point','再选一点, 将其两个重心分量同时变号. 可与所选点一起创建伴随调和四面体.',['序号 1-3'],['1']),
    group:'tetraTransform',inputs:['tetrahedron','point'],branches:['1, 2 | 3, 4','1, 3 | 2, 4','1, 4 | 2, 3']},
  tool('FaceCenter','对面重心','point','选择四面体和顶点序号, 构造其对面三角形的重心.',['顶点序号 1-4'],['1']),
  tool('Altitude','高线','line','选择四面体和顶点序号, 过该点作对面的垂线.',['顶点序号 1-4'],['1']),
  tool('Insphere','内切球','sphere','选择四面体, 构造与四面相切的内切球.'),
  tool('Circumsphere','外接球','sphere','选择四面体, 构造经过四个顶点的球.'),
  ...implicitTools(TETRA_IMPORT,true),mapTool(TETRA_IMPORT,true,false),mapTool(TETRA_IMPORT,true,true),
];

// Keep both historical anchors available to the file loader, outside the authoring catalog.
const retired=new Set(['FaceCenter','Altitude','Insphere','Circumsphere']);
export const legacyTetrahedronTools=[
  ...catalog.filter(t=>retired.has(t.id)),
  ...overloads({...tool('Isotomic','等截共轭','point','读取旧版共轭点.'),inputs:['tetrahedron','point']}),
];
function overloads(t:ExtensionTool):ExtensionTool[]{
  if(t.id==='Frame')return [t];
  const description='依次选择四点, 或选择一个四面体. '+t.description.replace(/^选择四面体, /,'');
  return [{...t,id:t.id+'Points',inputs:['point','point','point','point',...t.inputs.slice(1)],description},{...t,description}];
}
// For old drawings and explicit legacy commands only. No picker or palette entry.
export const legacyMeasures=overloads(tool('Measure','数值','scalar','读取旧版特征量定义.',['表达式']));
import {orbitTools} from './orbit.ts';
export const tetrahedronTools=[...catalog.filter(t=>!retired.has(t.id)).flatMap(overloads),...isoconjugationTools(TETRA_IMPORT),...geometryMatrixTools(TETRA_IMPORT,true),...(metadataOnly?transformationDescriptors:transformationTools)(TETRA_IMPORT,true),...metricTools(TETRA_IMPORT),...orbitTools(TETRA_IMPORT)];

interface Magnitude {squared:string;approximation:number|null}
interface Angle {numerator:string;denominatorSquared:string;degrees:number|null}
export interface Metrics {
  gram:string[][];signedVolume:string;volume:string;approximation:number|null;
  areas:Magnitude[];edges:{vertices:number[];length:Magnitude;dihedral:Angle}[];
  angles:{vertices:number[];angle:Angle}[];
}
type PointWeights={coordinates:HomogeneousInput;normalized:HomogeneousInput|null};
export type Inspection=Metrics|PointWeights|{coordinates:ExactComplexInput[];normalized?:never;vector?:boolean}|{error:string};
export function inspectFrame(frame:GeometryValue,object?:GeometryValue){
  return object?geometryRequest('FrameCoordinates',[frame,object]):geometryRequest('TetraMetrics',[frame]);
}

// Older files may have frame symbols directly in scalars. Only literal
// arithmetic (including exact radicals and complex pairs) can be overwritten.
export function fixedBaryPoint(source:ConstructionDefinition){
  const {scalars,expressions}=source.parameters;
  return source.kind==='point'&&sameLibrary(source.tool,TETRA_IMPORT)&&!expressions&&
    (source.tool.name==='BaryPoint'&&source.inputs.length===1||source.tool.name==='BaryPointPoints'&&source.inputs.length===4)&&
    scalars?.length===4&&scalars.every(s=>!/[a-zA-Z_]/.test(s.replace(/\b(?:Complex|sqrt|alg)\s*\(/gi,'(')));
}
export function bindingMode(source:ConstructionDefinition,frame:ConstructionDefinition){
  if(source.kind!=='point'||frame.kind!=='tetrahedron'||source.parameters.expressions)return;
  if(!source.inputs.length&&(source.parameters.coordinates||
    source.tool.name==='HomogeneousPoint'&&source.parameters.scalars?.length===4))return 'bind';
  if(fixedBaryPoint(source)&&source.inputs[0]!==frame.id)return 'rebind';
}

export function scalarLiteral(z:ExactComplexInput){
  if(typeof z==='string')return z;
  return z[1]==='0'?z[0]:'Complex('+z[0]+','+z[1]+')';
}

export interface PointInspection {
  affine:readonly ExactComplexInput[]|null;
  weights?:PointWeights;
  error?:string;
}
export function pointInspection(kernel:KernelPort,point:GeometryValue,frame?:GeometryValue):PointInspection{
  const {affine}=compute(kernel,geometryRequest('PointCoordinates',[point])) as PointInspection;
  if(!frame)return {affine};
  try{return {affine,weights:compute(kernel,inspectFrame(frame,point)) as PointWeights};}
  catch{return {affine,error:'无法计算当前标架的重心坐标'};}
}
export function fixedPoint(d:ConstructionDefinition){
  return d.kind==='point'&&!d.parameters.expressions&&(!d.inputs.length&&(
    d.tool.name==='Point'&&!!d.parameters.coordinates||d.tool.name==='HomogeneousPoint'&&d.parameters.scalars?.length===4
  )||fixedBaryPoint(d));
}

// Interpret once in the display chart, then write in the *original* definition.
// A view frame used during this operation never becomes an extra graph edge.
export const editPointDefinition:PointEditBuilder=(source,parents,{chart,values},frame,kernel)=>{
  if(!fixedPoint(source))throw new Error('请编辑原始公式或先解除构造依赖');
  const original=fixedBaryPoint(source)?(parents.length===1?parents[0]:{kind:'tetrahedron' as const,points:parents.map(v=>v.coordinates!)}):undefined;
  if(chart==='original')frame=original;
  const bary=chart==='barycentric'||chart==='normalized'||chart==='original';
  if(bary&&frame?.kind!=='tetrahedron')throw new Error('请选择有效的四面体标架');
  if(values.length!==(chart==='affine'?3:4)||values.some(v=>!v||v.length>mathLimits.scalar||/[a-z_]/i.test(v.replace(/\b(?:Complex|sqrt|alg)\s*\(/gi,'('))))
    throw new Error('坐标编辑只接受常数, 引入对象依赖请使用 := 重定义');
  const numbers:ExactComplexInput[]=values.map(complexLiteral);
  if(chart==='affine')numbers.push('1');
  const tool=chart==='normalized'?'NormalizedBaryPoint':bary?'BaryPoint':'HomogeneousPoint';
  const response=kernel.evaluate(geometryRequest(tool,bary?[frame!]:[],numbers));
  if(response.status!=='exact'){
    const reason='reason' in response?response.reason:'';
    throw new Error(reason.includes('sum to one')?'归一化权重之和须为 1':reason.includes('all-zero')?'齐次坐标不能全为 0':'请输入有效的精确坐标');
  }
  const point=response.value as GeometryValue;
  let parameters:ConstructionDefinition['parameters'];
  if(original){
    if(chart==='original')parameters={scalars:values};
    else{
      const weights=compute(kernel,inspectFrame(original,point)) as PointWeights;
      parameters={scalars:(weights.normalized??weights.coordinates).map(scalarLiteral)};
    }
  }else{
    const {affine}=pointInspection(kernel,point);
    const simplified=(z:ExactComplexInput)=>typeof z!=='string'&&z[1]==='0'?z[0]:z;
    const coords:HomogeneousInput=affine?[simplified(affine[0]),simplified(affine[1]),simplified(affine[2]),'1']:point.coordinates!;
    parameters=source.tool.name==='Point'?{coordinates:coords}:{scalars:coords.map(scalarLiteral)};
  }
  return {definition:{...source,parameters},point};
};

export const bindPointDefinition:FrameBindingBuilder=(source,point,frame,anchor,kernel)=>{
  if(sameLibrary(source.tool,TETRA_IMPORT)&&source.tool.name==='BaryPoint'&&source.inputs[0]===frame.id)
    throw new Error('点已绑定到此标架');
  if(!bindingMode(source,frame))throw new Error('请先解除点的构造依赖');
  if(point.kind!=='point'||!point.coordinates||point.approximate||anchor.kind!=='tetrahedron'||anchor.approximate)
    throw new Error('绑定需要精确的点和四面体标架');
  const {coordinates,normalized}=compute(kernel,inspectFrame(anchor,point)) as PointWeights;
  const scalars=(normalized??coordinates).map(scalarLiteral);
  const {package:pkg,version}=TETRA_IMPORT;
  return {...source,tool:{package:pkg,version,name:'BaryPoint'},inputs:[frame.id],parameters:{scalars}};
};

// The definition, not the frame selected in the header, owns these vertices.
export function baryDragData(definitions:readonly ConstructionDefinition[],results:ReadonlyMap<string,ConstructionResult>,
    names:ReadonlyMap<string,string>,anchors:ReadonlyMap<string,number>,notation?:ViewOptions['frameNotation']){
  const data=new Map<string,BaryDrag>();
  const byId=new Map(definitions.map(d=>[d.id,d]));
  for(const d of definitions){
    if(d.worksheet||!fixedBaryPoint(d))continue;
    const p=results.get(d.id);
    if(p?.status!=='valid'||!p.display||p.value.approximate||!p.value.affineWeights)continue;
    const weights=p.value.affineWeights;
    const vertices:DisplayVector3[]=[];
    const carrier=byId.get(d.inputs[0])?.inputs;
    const ids=d.inputs.length===4?d.inputs:carrier?.length===4&&carrier.every(id=>byId.get(id)?.kind==='point')?carrier:[];
    if(d.inputs.length===1){
      // A detached tetrahedron has no parent IDs, but keeps its ordered basis.
      const frame=results.get(d.inputs[0]);
      if(frame?.status!=='valid'||!frame.display||frame.value.approximate)continue;
      vertices.push(...frame.display);
    }else{
      for(const id of ids){
        const vertex=results.get(id);
        if(vertex?.status==='valid'&&vertex.display?.[0]&&!vertex.value.approximate)vertices.push(vertex.display[0]);
      }
    }
    if(vertices.length!==4)continue;
    const preferred=anchors.get(d.id)??0;
    // A unit weight makes AP parallel to the opposite face, including P=A.
    const index=weights[preferred]!==undefined&&weights[preferred]!=='1'?preferred:weights.findIndex(w=>w!=='1');
    if(index<0)continue;
    const labels=vertices.map((_,i)=>names.get(ids[i])??byId.get(ids[i])?.name??vertexName(i,notation,true));
    data.set(d.id,{index,weights,vertices,labels});
  }
  return data;
}

// Only the gesture parameters are rounded by the interaction layer. The
// dependent coefficients are computed from exact normalized literals.
export function movedBaryPoint(d:ConstructionDefinition,data:BaryDrag,parameters:readonly string[]):ConstructionDefinition{
  if(!fixedBaryPoint(d)||data.weights[data.index]==='1')throw new Error('当前点不能按此基准拖动');
  if(![1,2].includes(parameters.length)||parameters.some(v=>!/^[-+]?\d+(?:\.\d+)?$/.test(v)))
    throw new Error('拖动参数无效');
  const [u,v]=parameters,scalars=[...data.weights];
  const [b,c,e]=[0,1,2,3].filter(i=>i!==data.index);
  if(parameters.length===2){
    scalars[b]='('+scalars[b]+')-('+u+')-('+v+')';
    scalars[c]='('+scalars[c]+')+('+u+')';
    scalars[e]='('+scalars[e]+')+('+v+')';
  }else{
    for(const i of [b,c,e])scalars[i]='('+scalars[i]+')*('+u+')';
    scalars[data.index]='1+('+u+')*(('+scalars[data.index]+')-1)';
  }
  function validDepth(s:string){
    let depth=0;
    for(const c of s){
      if(c==='('&&++depth>32)return false;
      if(c===')')depth--;
    }
    return depth===0;
  }
  if(scalars.some(s=>s.length>mathLimits.scalar||!validDepth(s)))throw new Error("精确权重超出输入范围, 本次移动未应用");
  return {...d,parameters:{...d.parameters,scalars}};
}
export * from './metric.ts';
export {reduceMetric} from './reduction.ts';
