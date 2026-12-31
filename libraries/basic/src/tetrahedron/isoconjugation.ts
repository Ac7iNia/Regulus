import {metadataOnly} from '../descriptor-mode.ts';
import type {ConstructionDefinition,ConstructionResult,ExactComplexInput,GeometryValue,HomogeneousInput,KernelPort,KernelRequest,LibraryImport,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {compute,geometryRequest,guarded,output,type ExtensionTool} from '@projective3d/library';
import {lineImage} from './isogonal-line.ts';
import {planeImage,resampleIsogonal,weightedPreview} from './isogonal-plane.ts';
import {pivotSeptic} from './pivot-septic.ts';

type Evaluate=ToolSpecification['evaluate'];
type Anchor=readonly HomogeneousInput[];
type QuarticReply={constraint:ExactComplexInput[];coefficients:[string,string][];preview:number[]|null};

// Both ways of selecting an involution carry the original four ordered
// vertices and fixed point. The current display frame plays no role.
function anchor(inputs:readonly GeometryValue[]):Anchor{
  const map=inputs[0]?.isoconjugation;
  return map?[...map.frame,map.fixedPoint]:geometryRequest('',inputs).points!;
}

const makeMap:Evaluate=(_,inputs,kernel)=>{
  const points=anchor(inputs);
  const {pole}=compute(kernel,{protocolVersion:1,op:'construct',tool:'Isoconjugation',points}) as {pole:HomogeneousInput};
  return {status:'valid',display:[],value:{kind:'isoconjugation',points:[],
    isoconjugation:{frame:points.slice(0,4),fixedPoint:points[4],pole}}};
};

const conjugate:Evaluate=(d,inputs,kernel)=>{
  const target=inputs.at(-1)!,points=anchor(inputs.slice(0,-1));
  if(target.kind==='plane')return planeImage(d,points,target.coordinates!,kernel);
  if(target.kind==='line'||target.kind==='segment')return lineImage(d,points,[target.points[0],target.points[1]],kernel);
  const point=compute(kernel,{protocolVersion:1,op:'construct',tool:'Isoconjugate',points:[...points,target.coordinates!]}) as GeometryValue;
  return output(kernel,point);
};

const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
const powers=pairs.flatMap(([i,j])=>[[i,j],[j,i]].map(([a,b])=>[0,1,2,3].map(k=>k===a?2:k===b?0:1)));
const quartic:Evaluate=(d,inputs,kernel)=>{
  const carrier=inputs.at(-1)!,points=anchor(inputs.slice(0,-1));
  const family=carrier.lineFamily;
  if(carrier.kind==='lineFamily'&&(!family||!['complex','special'].includes(family.type)||family.constraints.length!==1))
    return {status:'invalid',reason:'请选择一般或特殊线性线丛'};
  if(carrier.kind==='curve'&&!carrier.cubic)return {status:'invalid',reason:'请选择非退化扭三次曲线'};
  const scalars=carrier.cubic?.entries??family?.constraints[0];
  const request=geometryRequest(scalars?'ComplexQuartic':'PivotQuartic',[carrier],scalars);
  return quarticImage(d,kernel,points,request);
};
function quarticImage(d:ConstructionDefinition,kernel:KernelPort,points:Anchor,request:Extract<KernelRequest,{op:'construct'}>){
  const frame=points.slice(0,4),fixedPoint=points[4];
  const {constraint,coefficients,preview}=compute(kernel,{...request,points}) as QuarticReply;
  const active=coefficients.flatMap(([r,i],n)=>r==='0'&&i==='0'?[]:[n]);
  const terms=active.map(i=>({powers:powers[i],coefficient:coefficients[i]}));
  return weightedPreview(d,{kind:'surface',points:[],quartic:{frame,fixedPoint,constraint,terms}},kernel,frame,4,terms,coefficients,active,preview);
}

const septic:Evaluate=(d,inputs,kernel)=>pivotSeptic(d,kernel,anchor(inputs.slice(0,-1)),inputs.at(-1)!.coordinates!);

// One visible tool per command. Different input and output contracts have
// separate qualified references so redefining a carrier cannot change type.
export function isoconjugationTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,label:string,kind:ObjectKind,description:string,evaluate:Evaluate|undefined,target?:ObjectKind,suffix=''){
    const variants:[string,ObjectKind[]][]=[['Points',['point','point','point','point','point']],['',['tetrahedron','point']]];
    if(target)variants.push(['Map',['isoconjugation']]);
    for(const [tag,base] of variants){
      tools.push({id:command+suffix+tag,command,label,library,kind,group:'tetraTransform',
        description,inputs:target?[...base,target]:base,evaluate,
        resample:metadataOnly?undefined:kind==='surface'?resampleIsogonal:undefined});
    }
  }
  add('Isoconjugation','创建等度共轭','isoconjugation','选四个顶点或四面体, 再选不在任何面上的不动点.',metadataOnly?undefined:makeMap);
  add('Isoconjugate','等度共轭','point','选标架与不动点或已有等度共轭, 再选点, 直线或平面. 线段和射线取载线.',metadataOnly?undefined:conjugate,'point');
  add('Isoconjugate','直线的等度共轭像','curve','选等度共轭及载线, 求像的射影闭包.',metadataOnly?undefined:conjugate,'line','Line');
  add('Isoconjugate','平面的等度共轭像','surface','选等度共轭及平面, 求像的射影闭包.',metadataOnly?undefined:conjugate,'plane','Plane');
  add('PivotQuartic','枢轴四次曲面','surface','选标架与不动点或已有等度共轭, 再选枢轴. 共轭连线与枢轴相交.',metadataOnly?undefined:quartic,'line');
  add('ComplexQuartic','线丛四次曲面','surface','选标架与不动点或已有等度共轭, 再选线性线丛或扭三次曲线. 共轭连线属于所选线丛.',metadataOnly?undefined:quartic,'lineFamily');
  add('ComplexQuartic','扭三次曲线的线丛四次曲面','surface','以扭三次曲线的零配极确定线丛.',metadataOnly?undefined:quartic,'curve','Cubic');
  add('PivotSeptic','枢点七次曲线','curve','选标架与不动点或已有等度共轭, 再选共轭连线经过的枢点.',metadataOnly?undefined:septic,'point');
  return tools;
}

export function fixedInvolutionTools(library:LibraryImport):ToolSpecification[]{
  // Freeze the world covector of any of the three carriers. This keeps
  // the local frame even if the coefficients are outside the rational field.
  const fixed=(name:string,output:ObjectKind,size:number,literalFrom:ToolSpecification['literalFrom'],
    evaluate:(d:ConstructionDefinition,kernel:KernelPort,frame:Anchor,point:HomogeneousInput,raw:readonly ExactComplexInput[])=>ConstructionResult
  ):ToolSpecification=>({
    reference:{package:library.package,version:library.version,name},
    inputs:[],output,domain:'有序四点标架和精确不动点',degeneracy:'不动点须在四个面外',
    guarantee:'exact-supported-field',literalFrom,resample:output==='surface'?resampleIsogonal:undefined,
    evaluate:/* @__PURE__ */ guarded((d,_,kernel)=>{
      const {literal,coordinates}=d.parameters;
      if(literal?.length!==size||coordinates?.length!==4)return {status:'invalid',reason:'缺少共轭的精确数据'};
      const frame=[0,4,8,12].map((j):HomogeneousInput=>[literal[j],literal[j+1],literal[j+2],literal[j+3]]);
      return evaluate(d,kernel,frame,coordinates,literal.slice(16));
    })
  });
  return [
    fixed('FixedIsoconjugation','isoconjugation',16,
      ({isoconjugation:s})=>s?{literal:s.frame.flat(),coordinates:s.fixedPoint}:undefined,
      (d,k,points,coordinates)=>makeMap(d,[{kind:'tetrahedron',points},{kind:'point',points:[],coordinates}],k)),
    fixed('FixedComplexQuartic','surface',22,
      ({quartic:s})=>s?{literal:[...s.frame.flat(),...s.constraint],coordinates:s.fixedPoint}:undefined,
      (d,k,frame,fixed,row)=>quarticImage(d,k,[...frame,fixed],geometryRequest('ComplexQuartic',[],row))),
    fixed('FixedPivotSeptic','curve',20,
      ({septic:s})=>s?{literal:[...s.frame,s.fixedPoint].flat(),coordinates:s.pivotPoint}:undefined,
      (d,k,frame,pivot,raw)=>pivotSeptic(d,k,[...frame,[raw[0],raw[1],raw[2],raw[3]]],pivot))
  ];
}
