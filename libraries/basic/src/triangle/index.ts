import {mathLimits} from '@projective3d/contracts';
import {metadataOnly} from '../descriptor-mode.ts';
import {BASIC_IMPORT} from '../catalog.ts';
import type {ConstructionDefinition,Equation,GeometryValue,HomogeneousInput,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {complexLiteral,compute,displayFraction,geometryRequest,guarded,numericPaths,output,surfaceResolution,tetrahedronFaces,type ExtensionTool} from '@projective3d/library';
import {centers,centerSymbol} from './centers.ts';
import {cubics} from './cubics.ts';
import {planeContour} from './plane-contour.ts';
import {featureEvaluator,namedFeatures} from './features.ts';

export const TRIANGLE_IMPORT={...BASIC_IMPORT};
export interface Entry {index:number;name:string;detail:string;source?:string;aliases?:readonly string[]}
// Catalog numbers are external identifiers, never array positions.
export {centers,cubics,namedFeatures};
export const numberLabel=(cubic:boolean,i:number)=>cubic?'K'+String(i).padStart(3,'0'):'X('+i+')';
export function catalogNumber(text:string,cubic:boolean){
  const match=text.trim().normalize('NFKC').match(cubic?/^K?(\d+)$/i:/^(?:X\((\d+)\)|X?(\d+))$/i);
  if(match)return Number(match[1]??match[2]);
}

// These are initial names, not references. Moving a vertex or changing
// notation must never rename a previously created object.
export function triangleFeatureName(id:string,anchor:ConstructionDefinition,values:readonly string[],existing:readonly ConstructionDefinition[]){
  let base:string,preferred:string|undefined;
  if(id.startsWith('TriangleCenter')||id.startsWith('TriangleCubic')){
    const cubic=id.startsWith('TriangleCubic'),index=catalogNumber(values[0],cubic);
    if(!index||!Number.isSafeInteger(index))return;
    let suffix='';
    if(id==='TriangleCenterFaces'){
      const i=Number(values[1])-1;
      if(!Number.isInteger(i)||i<0||i>3)return;
      const vertex=anchor.inputs.length===4&&existing.find(d=>d.id===anchor.inputs[i]);
      suffix='_'+(vertex&&vertex.kind==='point'&&/^[\p{L}\p{N}_]+$/u.test(vertex.name)?vertex.name:'ABCD'[i]);
    }
    base=cubic?numberLabel(true,index):'X_'+index+suffix;
    const symbol=!cubic&&centerSymbol(index);
    if(symbol)preferred=symbol+suffix;
  }else{
    const command=id.slice('Triangle'.length).replace(/Frame$/,'');
    const line=namedFeatures.find(f=>f.kind==='line'&&f.command===command);
    if(!line)return;
    base=line.command.replace(/(Line|Axis)$/,'');
  }
  const used=new Set(existing.map(d=>d.name));
  if(preferred&&!used.has(preferred))return preferred;
  if(!used.has(base))return base;
  let n=2;
  while(used.has(base+'_'+n))n++;
  return base+'_'+n;
}

const vertices:ObjectKind[]=['point','point','point'];
// The world polynomial may contain radicals. Preserve the kernel's
// numerical projection separately for view-only resampling.
const projections=new WeakMap<GeometryValue,number[]>();
const resampleCubic:NonNullable<ToolSpecification['resample']>=(d,value)=>{
  const preview=projections.get(value);
  try{
    if(!preview)throw new Error('曲线系数超出显示范围');
    const sampledMap=planeContour(preview,value.triangleCubic!.polynomial[1],d.appearance?.bounds??10,surfaceResolution(d,225));
    return {status:'valid',value,display:[],sampledMap};
  }catch(error){return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:'暂无可见弧段'};}
};
const evaluate=(command:string,count:number):ToolSpecification['evaluate']=>(d,inputs,kernel)=>{
  const args=[...(d.parameters.scalars??[])];
  if(count!==args.length)return {status:'invalid',reason:'请检查三角形工具的参数个数'};
  const cubic=command==='TriangleCubic';
  if(cubic||command==='TriangleCenter'){
    const n=catalogNumber(args[0],cubic);
    if(!n||!(cubic?cubics:centers).some(c=>c.index===n))
      return {status:'invalid',reason:cubic?'此三次曲线编号尚未收录':'此 ETC 编号尚未收录'};
    args[0]=String(n);
    // A Euclidean centre can reuse a tower-valued vertex in both adjacent
    // lengths, their normalization and the final barycentric products. Bound
    // the unreduced expression before constructing another radical extension.
    if(!cubic&&d.parameters.finiteReal&&[1,7,8,9,10,11,12,21,40].includes(n)){
      const cost=inputs.reduce((total,v)=>total+(v.coordinates??[]).flat().reduce((s,x)=>
        s+(x.includes('sqrt(')?x.length:0),0),0);
      if(cost*8>mathLimits.scalar)
        return {status:'unsupported',precisionLimit:true,reason:'三角形中心的嵌套根式超出精确展开预算'};
    }
  }
  const request=geometryRequest(command,inputs,args.map(complexLiteral));
  const result=compute(kernel,request) as GeometryValue;
  if(cubic){
    const {polynomial,preview,...base}=result as GeometryValue&{polynomial:Equation[];preview:number[]|null};
    const rational=polynomial.every(e=>e.terms.every(t=>/^-?\d+(?:\/\d+)?$/.test(t.coefficient)));
    const value:GeometryValue={...base,triangleCubic:{index:Number(args[0]),polynomial,vertices:rational?undefined:request.points},equations:rational?polynomial:undefined};
    if(preview){
      projections.set(value,preview);
      // Keep radicals intact in the mathematical result. Their evaluated
      // coefficients can still drive the numeric foot on the two equations.
      if(!rational)numericPaths.set(value,{equations:polynomial.map((equation,i)=>({
        ...equation,terms:equation.terms.map(({powers},j)=>({
          powers,coefficient:displayFraction(preview[i?4+j:powers.indexOf(1)])
        }))
      }))});
    }
    return resampleCubic(d,value,kernel);
  }
  return output(kernel,result.kind==='line'?{...result,extent:'line'}:result);
};

const evaluateCenter=/* @__PURE__ */ evaluate('TriangleCenter',1);
const orientedFeatures:ExtensionTool[]=([
  ['Brocard1','第一 Brocard 点','point','按 A, B, C 的次序取满足 ∠PAB = ∠PBC = ∠PCA 的内点.'],
  ['Brocard2','第二 Brocard 点','point','按 A, C, B 的次序取满足 ∠PAC = ∠PCB = ∠PBA 的内点.'],
  ['AreaVector','有向面积向量','vector','按三角形的顶点次序取 (AB × AC) / 2.'],
  ['ReverseAreaVector','反向面积向量','vector','按相反的顶点次序取 (AC × AB) / 2.']
] as const).map(([id,label,kind,description])=>({
  library:TRIANGLE_IMPORT,group:'command',command:id,id,label,kind,description,inputs:['triangle'],
  evaluate:metadataOnly?undefined:evaluate('Triangle'+id,0)
}));
const faceCenter:ExtensionTool={
  library:TRIANGLE_IMPORT,id:'TriangleCenterFaces',command:'TriangleCenter',group:'command',kind:'point',
  label:'四面体各面的三角形特征点',description:'按所对顶点选择一个面. 省略顶点序号时, 在四个面上分别作同一种特征点.',
  inputs:['tetrahedron'],fields:['ETC 编号','所对顶点序号'],defaults:['1','1'],scalars:2,branches:['1','2','3','4'],
  evaluate:metadataOnly?undefined:(d,[tetrahedron],kernel)=>{
    const args=d.parameters.scalars;
    if(args?.length!==2||!/^[1-4]$/.test(args[1]))return {status:'invalid',reason:'所对顶点的序号应为 1 至 4'};
    const points=tetrahedronFaces[Number(args[1])-1].map(i=>tetrahedron.points[i]);
    return evaluateCenter({...d,parameters:{scalars:[args[0]]}},[{kind:'triangle',points}],kernel);
  }
};

// Nonrational world coefficients cannot be round-tripped by ImplicitCurve.
// Preserve this library's original cubic number and ordered exact anchors.
const evaluateCubic=/* @__PURE__ */ evaluate('TriangleCubic',1);
export const fixedTriangleCubic:ToolSpecification={
  reference:{package:TRIANGLE_IMPORT.package,version:TRIANGLE_IMPORT.version,name:'FixedTriangleCubic'},
  resample:resampleCubic,
  inputs:[],output:'curve',domain:'Gibert cubic in a fixed ordered triangle',
  degeneracy:'Revalidate the triangle and the domain of the catalog formula',guarantee:'exact-supported-field',
  literalFrom:({triangleCubic:c})=>c?.vertices?{literal:c.vertices.flat(),scalars:[String(c.index)]}:undefined,
  evaluate:/* @__PURE__ */ guarded((d,_,kernel)=>{
    const raw=d.parameters.literal;
    if(raw?.length!==12)return {status:'invalid',reason:'三次曲线需要完整的三角形顶点'};
    const points=[0,4,8].map((i):HomogeneousInput=>[raw[i],raw[i+1],raw[i+2],raw[i+3]]);
    return evaluateCubic(d,[{kind:'triangle',points}],kernel);
  }),
};

function tool(id:string,label:string,kind:ObjectKind,description:string,extra:ObjectKind[]=[],fields?:string[],defaults?:string[],menu=true):ExtensionTool[]{
  const shared={library:TRIANGLE_IMPORT,group:menu?'triangle' as const:'command' as const,
    command:id,kind,label,description,fields,defaults,scalars:fields?.length,evaluate:metadataOnly?undefined:evaluate(id,fields?.length??0),
    resample:metadataOnly?undefined:id==='TriangleCubic'?resampleCubic:undefined};
  const first={...shared,id,inputs:[...vertices,...extra]};
  if(id==='Triangle')return [first];
  return [first,{...shared,id:id+'Frame',inputs:['triangle',...extra]}];
}
export const triangleTools:ExtensionTool[]=[
  ...tool('Triangle','三角形','triangle','依次选择三个不共线的有限实点, 同时创建三条可单独选取的边.'),
  ...tool('TriangleCenter','三角形特征点','point','选三点或一个三角形, 按名称或 ETC 编号作特征点.',[],['ETC 编号'],['1']),
  faceCenter,
  ...orientedFeatures,
  ...namedFeatures.flatMap(feature=>tool('Triangle'+feature.command,feature.name,feature.kind,feature.detail,[],undefined,undefined,false)
    .map(t=>({...t,command:feature.command,evaluate:metadataOnly?undefined:featureEvaluator(feature)}))),
  ...tool('TriangleCubic','平面三次曲线','curve','选择三点或一个三角形, 按 Gibert 编号作曲线.',[],['Gibert 编号'],['1'],false),
  ...tool('TrianglePoint','重心坐标点','point','按三角形的顶点顺序输入三个齐次权重.',[],['x','y','z'],['1','1','1'],false),
  ...tool('TriangleLine','重心坐标直线','line','输入三角形重心坐标下的直线系数, 满足 u x + v y + w z = 0.',[],['u','v','w'],['1','-1','0'],false),
  ...tool('TriangleIsogonal','等角共轭','point','选三点或三角形后再选同平面内的一点.',['point']),
  ...tool('TriangleCoordinates','三角形重心坐标','matrix','取同平面点的齐次权重或直线的对偶系数.',['point'],undefined,undefined,false),
  ...tool('TriangleCoordinates','直线重心坐标','matrix','取同平面直线的对偶系数.',['line'],undefined,undefined,false).map(t=>({...t,id:t.id+'Line'})),
  ...tool('TriangleSide','三角形边长','scalar','取第 i 个顶点的对边长.',[],['顶点序号'],['1'],false),
  ...tool('TriangleArea','三角形面积','scalar','取三角形的面积.',[],undefined,undefined,false),
];
