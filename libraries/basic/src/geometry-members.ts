import type {ConstructionResult,DisplayVector3 as Vec,GeometryValue as Value,KernelPort} from '@projective3d/contracts';
import {basicLibrary,compute,geometryRequest,guarded,numericCertificate,output,type ConstructionRegistry} from '@projective3d/library';
import {geometryMemberTools} from './tetrahedron/members.ts';
import {ddBall} from './numeric-dd-basic-source.ts';
import {canonical} from './numeric-map-matrix.ts';
import {exactZero} from './numeric-map-horizon.ts';
import {projectiveInput} from './numeric-polarity.ts';
import {projectiveValue} from './numeric-projective.ts';
import {dot,norm,NumericCheck,scaleOf,uncertain,unit,validRadius} from './numeric-vector.ts';
import {quantities} from './quantities.ts';

function radius(v:Value,kernel:KernelPort):ConstructionResult{
  if(v.approximate){
    const r=v.previewBall?.radius;
    if(!r||!validRadius(r))return uncertain();
    // The stored radius is itself a checked component. Keep both words
    // when available. checkedConstruction adds the source certificate.
    const numericPair=v.precision?.mode==='dd'?ddBall(v).radius:undefined;
    return {status:'valid',display:[],value:{kind:'scalar',points:[],approximate:true,
      scalar:{dimension:1,approximation:r,numericPair},precision:numericCertificate(numericPair?'dd':'f64',0,0)}};
  }
  const square=v.radiusSquared;
  if(!square||typeof square!=='string'&&square[1]!=='0')return {status:'unsupported',reason:'球半径需要实数平方'};
  const text=typeof square==='string'?square:square[0];
  const scalar=quantities(kernel,[]).unary('sqrt',{dimension:2,exact:text,approximation:null});
  return {status:'valid',display:[],value:{kind:'scalar',points:[],scalar}};
}

function circlePlane(v:Value,kernel:KernelPort):ConstructionResult{
  if(v.approximate){
    const ball=v.previewBall;
    if(!ball?.normal)return uncertain();
    const check=new NumericCheck([v]),n=unit(ball.normal);
    check.measure(norm(ball.normal)-1);
    const p=[...n,-dot(n,ball.center)];
    return check.finish(output(kernel,projectiveValue('plane',p,check,2*scaleOf(ball.center),undefined,false)));
  }
  if(!v.plane)return {status:'unsupported',reason:'缺少圆所在的精确平面'};
  return output(kernel,compute(kernel,geometryRequest('HomogeneousPlane',[],v.plane)) as Value);
}

// A line direction is [p14:p24:p34], a plane normal is [a:b:c].
// Normalize the spatial part alone. A real or complex projective
// rescaling of either carrier must leave the resulting vector unchanged.
function direction(v:Value,kernel:KernelPort):ConstructionResult{
  const plane=v.kind==='plane';
  if(v.approximate){
    const check=new NumericCheck([v]),p=projectiveInput(v,kernel,check);
    const xyz=plane?p.slice(0,3):[p[2],p[4],p[5]];
    const magnitude=Math.max(...xyz.map(Math.abs));
    if(!(magnitude>check.resolution*Math.max(...p.map(Math.abs))))return uncertain();
    check.amplify(Math.max(...p.map(Math.abs))/magnitude);
    const [a,b,c]=canonical(xyz,check),previewVector:Vec=[a,b,c];
    return check.finish(output(kernel,{kind:'vector',points:[],approximate:true,
      previewVector,previewVectorDimension:1,previewBasis:[[0,0,0],previewVector]}));
  }
  const p=plane?v.coordinates:(compute(kernel,geometryRequest('Klein:Plucker',[v])) as Value).matrix!.entries.flat();
  if(!p)return {status:'unsupported',reason:'缺少精确坐标'};
  const xyz=plane?p.slice(0,3):[p[2],p[4],p[5]];
  if(xyz.every(exactZero))return {status:'invalid',reason:plane?'无穷远平面没有法向量':'无穷远直线没有唯一仿射方向'};
  const column=compute(kernel,{protocolVersion:1,op:'construct',tool:'PointMatrix',points:[[xyz[0],xyz[1],xyz[2],'0']]}) as Value;
  return output(kernel,compute(kernel,geometryRequest('VectorComponents',[],column.matrix!.entries.flat().slice(0,3))) as Value);
}

export function registerGeometryMembers(registry:ConstructionRegistry){
  for(const [name,input,kind] of geometryMemberTools){
    registry.register({reference:{...basicLibrary,name},output:kind,inputs:[input],acceptsNumeric:true,
      guarantee:'dynamic-expression',domain:'Euclidean carrier',degeneracy:'Missing or indeterminate member',
      evaluate:guarded((d,[v],kernel)=>{
        if(name==='MemberRadius')return radius(v,kernel);
        if(name==='CirclePlane')return circlePlane(v,kernel);
        if(name==='MemberAxis'){
          const family=v.previewLineFamily;
          if(v.approximate?family?.axes?.length!==1||family.constraints.length!==1:v.lineFamily?.type!=='special')
            return {status:'invalid',reason:'轴线成员需要特殊线性线丛'};
          const tool={...basicLibrary,name:'FirstAxis'};
          return registry.resolve(tool)!.evaluate({...d,tool},[v],kernel);
        }
        return direction(v,kernel);
      })});
  }
}
