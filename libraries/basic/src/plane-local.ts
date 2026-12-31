import type {ConstructionResult,DisplayVector3 as Vec,ExactComplexInput as Scalar,GeometryValue,HomogeneousInput,
  KernelPort,MatrixValue,PlaneLocalFrame,PlaneLocalInspection,PlaneLocalQuery,ScalarValue} from '@projective3d/contracts';
import {readPlaneLocalFrame} from '@projective3d/contracts';
import {basicLibrary,checkedConstruction,complexLiteral,compute,output,type ConstructionRegistry} from '@projective3d/library';
import {finiteBasis,pointCoordinates,projectiveValue} from './numeric-projective.ts';
import {add,cross,dot,norm,NumericCheck,scaleOf,shapeCondition,sub,trusted,uncertain,unit} from './numeric-vector.ts';

type Chart={
  create(values:readonly string[]):ConstructionResult;
  read(point:GeometryValue):PlaneLocalInspection;
};
type Entries=MatrixValue['entries'];
const fromBary:Entries=[['0','1','0'],['0','0','1'],['1','1','1']];
const zero=(z:Scalar)=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0';
const format=(z:Scalar)=>typeof z==='string'?z:z[1]==='0'?z[0]:'Complex('+z.join(',')+')';
const real=(kernel:KernelPort,source:string)=>compute(kernel,{protocolVersion:1,op:'real',source}) as ScalarValue;
const finiteMode=(mode:PlaneLocalFrame['mode'])=>mode==='cartesian'||mode==='affine';

// Only kernel-normalized values are tested for zero. All operations, including
// division by a complex pivot, stay in the original exact number field.
function matrix(kernel:KernelPort,tool:'MatrixMultiply'|'MatrixSolve',a:Entries,b:Entries){
  const result=compute(kernel,{protocolVersion:1,op:'construct',tool,
    matrices:[{entries:a,dimension:0},{entries:b,dimension:0}]}) as GeometryValue;
  if(result.matrix?.linear?.free.length)throw new Error('局部坐标系退化');
  return result.matrix!.entries;
}
function column(kernel:KernelPort,m:Entries,x:readonly Scalar[],solve=false){
  return matrix(kernel,solve?'MatrixSolve':'MatrixMultiply',m,x.map(z=>[z])).map(row=>row[0]);
}
function normalize(kernel:KernelPort,values:readonly Scalar[],weight:Scalar){
  const pivot=zero(weight)?values.find(z=>!zero(z)):weight;
  if(!pivot)throw new Error('齐次坐标不能全为 0');
  return matrix(kernel,'MatrixSolve',[[pivot]],[values])[0];
}
function input(mode:PlaneLocalFrame['mode'],values:readonly string[]){
  if(values.length!==(finiteMode(mode)?2:3)||values.some(v=>!v.trim()))throw new Error('请输入完整坐标');
  const xyz=values.map(v=>complexLiteral(v.trim()));
  if(finiteMode(mode))xyz.push('1');
  return xyz;
}

function lengthUnit(kernel:KernelPort,frame:PlaneLocalFrame){
  if(frame.mode!=='cartesian')return '1';
  const s=real(kernel,frame.unit).exact!;
  if(s==='0'||real(kernel,'sqrt(('+s+')^2)/('+s+')').exact!=='1')throw new Error('单位长度须为正数');
  return s;
}

// The three columns are the coordinates of A, B and C. The last row is
// the affine weight. Reversing the second axis keeps the first axis fixed.
function basisMatrix(kernel:KernelPort,frame:PlaneLocalFrame,sides:readonly string[],scale:string):Entries{
  if(frame.mode!=='cartesian')return fromBary;
  const [a,b,c]=sides;
  const x=real(kernel,'sqrt('+c+')').exact!;
  const foot=real(kernel,'(('+b+')+('+c+')-('+a+'))/(2*('+x+'))').exact!;
  const height=real(kernel,'sqrt(('+b+')-('+foot+')^2)').exact!;
  const units=(s:string)=>'('+s+')/('+scale+')';
  return [['0',units(x),units(foot)],['0','0',frame.orientation+'*'+units(height)],fromBary[2]];
}

function exactChart(kernel:KernelPort,frame:PlaneLocalFrame,points:readonly HomogeneousInput[],scale:string):Chart{
  const triangle=compute(kernel,{protocolVersion:1,op:'construct',tool:'Triangle',points}) as GeometryValue;
  const m=basisMatrix(kernel,frame,triangle.sideSquares!,scale);
  return {
    create(values){
      const xyz=input(frame.mode,values);
      // The identity multiplication also canonicalizes arbitrary complex literals.
      const weights=frame.mode==='barycentric'?column(kernel,identity,xyz):column(kernel,m,xyz,true);
      if(weights.every(zero))throw new Error('齐次坐标不能全为 0');
      // TrianglePoint's extra weights imply that the *first* input is a
      // triangle/vertex in object exports. Our first input is the support.
      const {triangleWeights:_,...point}=compute(kernel,{protocolVersion:1,op:'construct',tool:'TrianglePoint',points,scalars:weights}) as GeometryValue;
      return output(kernel,point);
    },
    read(point){
      if(!point.coordinates)throw new Error('无法读取点坐标');
      const r=compute(kernel,{protocolVersion:1,op:'construct',tool:'TriangleCoordinates',points:[...points,point.coordinates]}) as GeometryValue;
      const weights=r.matrix!.entries.map(row=>row[0]);
      const xyw=column(kernel,m,weights);
      const ideal=zero(xyw[2]);
      const coords=normalize(kernel,frame.mode==='barycentric'?weights:xyw,xyw[2]);
      return {ideal,coordinates:(finiteMode(frame.mode)&&!ideal?coords.slice(0,2):coords).map(format)};
    }
  };
}
const identity:Entries=[['1','0','0'],['0','1','0'],['0','0','1']];

// For certified inputs use a real basis with its own residual and condition
// estimates. A zero affine weight is still determined from the exact literals.
function numericChart(kernel:KernelPort,frame:PlaneLocalFrame,inputs:readonly GeometryValue[],scale:string):Chart{
  const number=(z:Scalar)=>{
    if(typeof z!=='string'&&z[1]!=='0')throw new Error('数值标架需要实坐标');
    const v=real(kernel,format(z));
    if(v.approximation===null||!Number.isFinite(v.approximation)||v.approximation===0&&v.exact!=='0')return uncertain();
    return v.approximation;
  };
  const points=inputs.slice(1).flatMap(v=>finiteBasis(v,kernel));
  if(points.length!==3)return uncertain();
  const [a,b,c]=points,support=finiteBasis(inputs[0],kernel).slice(0,3);
  if(support.length!==3)return uncertain();
  const [o,s,t]=support,normal=unit(cross(sub(s,o),sub(t,o)));
  const condition=Math.max(1,shapeCondition(points),shapeCondition(support));
  const residual=points.map(p=>dot(sub(p,o),normal)/scaleOf(o,p));
  function guard(sources:readonly GeometryValue[]){
    const check=new NumericCheck(sources);
    if(!(condition*check.resolution<1))return uncertain();
    check.measure(...residual);
    check.amplify(condition);
    return check;
  }
  const u=sub(b,a),v=sub(c,a),n=unit(cross(u,v)),length=number(scale);
  const x=frame.mode==='cartesian'?add([0,0,0],unit(u),length):u;
  const y=frame.mode==='cartesian'?add([0,0,0],cross(n,unit(u)),frame.orientation*length):v;
  const area=dot(cross(x,y),n);
  if(!Number.isFinite(area)||area===0)return uncertain();
  const world=(i:number,j:number,w:number)=>add(add(add([0,0,0],a,w),x,i),y,j);
  const local=(p:Vec,w:number)=>{
    const d=add(p,a,-w);
    return [dot(cross(d,y),n)/area,dot(cross(x,d),n)/area];
  };
  const certify=(sources:readonly GeometryValue[],check:NumericCheck)=>{
    const r=checkedConstruction(check.finish({status:'valid',display:null,value:{kind:'point',points:[],approximate:true}}),sources);
    if(r.status!=='valid')throw new Error(r.reason);
  };
  certify(inputs,guard(inputs));
  return {
    create(values){
      const check=guard(inputs);
      const xyz=column(kernel,frame.mode==='barycentric'?fromBary:identity,input(frame.mode,values));
      const [i,j,w]=normalize(kernel,xyz,xyz[2]).map(number);
      const p=world(i,j,w),[r,s]=local(p,w),magnitude=Math.max(1,Math.abs(i),Math.abs(j));
      check.measure((r-i)/magnitude,(s-j)/magnitude,dot(add(p,o,-w),normal)/scaleOf(p,o));
      const value=projectiveValue('point',[...p,w],check,magnitude*scaleOf(...points,x,y),undefined,w===0);
      return check.finish(output(kernel,value));
    },
    read(point){
      const sources=[...inputs,point],check=guard(sources);
      const [a,b,c,w]=pointCoordinates(point,kernel),p:Vec=[a,b,c],ideal=w===0;
      const [i,j]=local(p,w);
      const coords=frame.mode==='barycentric'?[w-i-j,i,j]:[i,j,w];
      const pivot=ideal?coords.reduce((a,b)=>Math.abs(a)>=Math.abs(b)?a:b):w;
      if(!Number.isFinite(pivot)||!pivot)return uncertain();
      check.measure(norm(sub(world(i,j,w),p))/scaleOf(p));
      check.amplify(condition*Math.max(1,norm(x),norm(y))/Math.abs(pivot));
      certify(sources,check);
      const visible=finiteMode(frame.mode)&&!ideal?coords.slice(0,2):coords;
      const coordinates=visible.map(z=>{
        const value=z/pivot;
        if(!Number.isFinite(value))return uncertain();
        return String(Number(value.toPrecision(12)));
      });
      return {ideal,coordinates,approximate:true};
    }
  };
}

function localChart(kernel:KernelPort,frame:PlaneLocalFrame,inputs:readonly GeometryValue[]):Chart{
  if(!inputs.every(trusted))throw new Error('标架需要精确或已认证的数值');
  const [carrier,...anchors]=inputs;
  if(!carrier||!['plane','polygon','triangle'].includes(carrier.kind)||
    ('triangle' in frame.basis?anchors.length!==1||anchors[0].kind!=='triangle':
      anchors.length!==3||anchors.some(v=>v.kind!=='point')))throw new Error('请选择载面和有序三点');
  const scale=lengthUnit(kernel,frame);
  const vertices=anchors.flatMap(v=>v.approximate?[]:v.kind==='point'&&v.coordinates?[v.coordinates]:v.points);
  const checkPlane=(point:HomogeneousInput)=>{
    if(carrier.approximate)return;
    if(!carrier.coordinates||!compute(kernel,{protocolVersion:1,op:'incident',point,plane:carrier.coordinates}))
      throw new Error('点不在当前载面');
  };
  vertices.forEach(checkPlane);
  const exact=!inputs.some(v=>v.approximate);
  const chart=exact?exactChart(kernel,frame,vertices,scale):numericChart(kernel,frame,inputs,scale);
  return {
    create:chart.create,
    read(point){
      if(point.kind!=='point'||!trusted(point))throw new Error('请选择精确或已认证的点');
      if(!point.approximate&&point.coordinates)checkPlane(point.coordinates);
      return (exact&&point.approximate?numericChart(kernel,frame,inputs,scale):chart).read(point);
    }
  };
}

export const planeLocalSignatures=(['plane','triangle','polygon'] as const).flatMap(kind=>{
  const prefix='LocalPoint'+kind[0].toUpperCase()+kind.slice(1);
  return [
    {name:prefix+'Points',inputs:[kind,'point','point','point'] as const},
    {name:prefix+'Triangle',inputs:[kind,'triangle'] as const}
  ];
});

function failure(error:unknown):Exclude<ConstructionResult,{status:'valid'}>{
  if(error instanceof Error)return {status:'invalid',reason:error.message};
  if(error&&typeof error==='object'&&'reason' in error&&typeof error.reason==='string'){
    if(error.reason.includes('collinear triangle'))return {status:'invalid',reason:'标架三点共线或重合'};
    if(error.reason.includes('triangle needs finite'))return {status:'invalid',reason:'标架需要三个有限实点'};
    if(error.reason.includes('outside triangle'))return {status:'invalid',reason:'点不在当前载面'};
    if('status' in error&&error.status==='unsupported')return {status:'unsupported',reason:'平面坐标超出当前数域或计算限额'};
  }
  return {status:'invalid',reason:'请检查平面标架和坐标值'};
}

export function registerPlaneLocal(registry:ConstructionRegistry){
  const {package:pkg,version}=basicLibrary;
  for(const {name,inputs} of planeLocalSignatures)registry.register({
    reference:{package:pkg,version,name},output:'point',inputs,acceptsNumeric:true,guarantee:'dynamic-expression',
    domain:'Ordered finite real triangle in the chosen support plane',degeneracy:'Zero column or singular local frame',
    evaluate(d,objects,kernel){
      const [mode,...args]=d.parameters.scalars??[];
      const [unit,sign]=mode==='cartesian'?args:['1','1'];
      const frame=readPlaneLocalFrame({mode,unit,orientation:sign==='1'?1:sign==='-1'?-1:undefined,
        basis:d.inputs.length===2?{triangle:d.inputs[1]}:{points:d.inputs.slice(1)}});
      if(!frame)return {status:'invalid',reason:'局部坐标定义无效'};
      try{return localChart(kernel,frame,objects).create(mode==='cartesian'?args.slice(2):args);}
      catch(error){return failure(error);}
    }
  });
}

export function inspectPlaneLocal(kernel:KernelPort,{frame,inputs,point,values}:PlaneLocalQuery):PlaneLocalInspection{
  try{
    const chart=localChart(kernel,frame,inputs);
    const result:PlaneLocalInspection={};
    if(point){
      try{Object.assign(result,chart.read(point));}
      catch(error){result.pointError=failure(error).reason;}
    }
    if(values){
      try{
        const validation=checkedConstruction(chart.create(values),inputs);
        if(validation.status!=='valid')result.inputError=validation.reason;
      }catch(error){result.inputError=failure(error).reason;}
    }
    return result;
  }catch(error){return {error:failure(error).reason};}
}
