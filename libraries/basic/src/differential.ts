import type {ConstructionDefinition,ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort,LocalFrame,SampledMap,ToolSpecification} from '@projective3d/contracts';
import {basicLibrary,numericPaths,output,rememberQuadricTangent,represented,type ConstructionRegistry,type ToolDescriptor} from '@projective3d/library';
import {previewGenerators} from './projective/generators.ts';
import {certified,add,bounded,cross,dot,norm,sub,unit,trusted} from './numeric-vector.ts';
import {numericalPolarity} from './numeric-polarity.ts';
import {compile,expressionKinds} from './expressions.ts';
import {DomainError,numberOf,quantities} from './quantities.ts';
import {resolveParameters} from './dynamic.ts';
import {arcScale,curveFrame} from './differential-curve.ts';
import {surfaceFrame} from './differential-surface.ts';
import {differentialTools} from './differential-tools.ts';

function quantity(approximation:number|undefined,dimension:number,reason?:string):ConstructionResult{
  if(approximation===undefined||!Number.isFinite(approximation))throw new Error(reason??'此处无法确定该特征量');
  return {status:'valid',display:[],value:{kind:'scalar',points:[],approximate:true,scalar:{approximation,dimension}}};
}

function paths(lines:readonly (readonly Vec[])[]):SampledMap{
  const vertices:number[]=[],indices:number[]=[];
  for(const line of lines)for(const [i,p] of line.entries()){
    if(!bounded(p))throw new Error('刻度或参数线超出显示范围');
    const j=vertices.length/3;
    if(i)indices.push(j-1,j);
    vertices.push(...p);
  }
  return {vertices,indices,normals:[]};
}

const perpendicular=(n:Vec)=>unit(cross(n,Math.abs(n[0])<.8?[1,0,0]:[0,1,0]));
function arcMarks(source:GeometryValue,n:number,kernel:KernelPort):ConstructionResult{
  if(!Number.isInteger(n)||n<2||n>256)throw new DomainError('弧长等分数须为 2 到 256 的整数');
  const {ticks,length}=arcScale(source,n,kernel);
  const lines:Vec[][]=[];
  const size=Math.min(length/n*.09,.085);
  for(const [i,{point:p,tangent:t,normal}] of ticks.entries()){
    if(i===n&&source.kind==='circle')continue;
    // Prefer the xy plane for a straight segment, also when drawn in plan view.
    const axis=normal??(Math.hypot(t[0],t[1])>0?unit([-t[1],t[0],0]):perpendicular(t));
    const half=i%5===0?size*1.4:size;
    lines.push([add(p,axis,-half),add(p,axis,half)]);
  }
  const value:GeometryValue={kind:'curve',points:[],approximate:true,arcScale:{length,divisions:n}};
  // Arc scales are disjoint segments, not a polyline joining the ticks.
  numericPaths.set(value,{locate:([x,y,z])=>{
    const p:Vec=[x,y,z];
    let best=Infinity,point:number[]|undefined;
    for(const [a,b] of lines){
      const d=sub(b,a),t=Math.max(0,Math.min(1,dot(sub(p,a),d)/dot(d,d)));
      const q=add(a,d,t),distance=norm(sub(q,p));
      if(distance<best){best=distance;point=[...q];}
    }
    return point;
  }});
  return {status:'valid',value,display:[],sampledMap:paths(lines)};
}

function build(command:string,d:ConstructionDefinition,inputs:readonly GeometryValue[],params:number[],kernel:KernelPort):ConstructionResult{
  const [carrier,point]=inputs;
  if(command==='ArcLength')return quantity(arcScale(carrier,1,kernel).length,1);
  if(command==='ArcScale')return arcMarks(carrier,params[0]??10,kernel);
  let index:0|1=0;
  if(command==='PrincipalDirection'||command==='PrincipalCurvature'){
    const branch=params.pop();
    if(branch!==1&&branch!==2)throw new DomainError('主方向和主曲率的序号只能是 1 或 2');
    index=branch===2?1:0;
  }
  let frame:LocalFrame;
  let lines:readonly (readonly Vec[])[]|undefined;
  if(carrier.localFrame)frame=carrier.localFrame;
  else if(carrier.kind==='curve'||carrier.kind==='circle'){
    frame={...curveFrame(carrier,point??params[0],kernel),type:'curve'};
  }else{
    const {isolines,...data}=surfaceFrame(carrier,point??[params[0],params[1]],kernel);
    frame={...data,type:'surface'};
    if(command==='SurfaceParameters'){
      if(!frame.parameters||!frame.du||!frame.dv)throw new Error('此工具需要具有 u, v 参数的曲面');
      lines=isolines;
    }
  }
  const p=frame.point;
  if(!bounded(p))throw new Error('标架原点超出显示范围');
  const value:GeometryValue={kind:d.kind,points:[],approximate:true};
  if(d.kind==='movingFrame'){
    const axes=frame.type==='curve'?[frame.tangent,frame.normal,frame.binormal]:
      command==='SurfaceParameters'?[unit(frame.du!),unit(frame.dv!)]:
      [...(frame.directions??[]),frame.normal];
    const display=[p,...axes.flatMap(axis=>axis?[add(p,axis)]:[])];
    return {status:'valid',value:{...value,localFrame:frame},display,
      ...lines?.length?{sampledMap:paths(lines)}:{}};
  }
  function line(axis:Vec){
    return output(kernel,{...value,previewBasis:[p,add(p,axis)],extent:d.parameters.extent??'line'});
  }
  function plane(axis:Vec){
    const u=perpendicular(axis);
    return output(kernel,{...value,previewBasis:[p,add(p,u),add(p,cross(axis,u))]});
  }
  if(frame.type==='curve'){
    const {tangent,normal,binormal,curvature,reason}=frame;
    switch(command){
      case 'UnitNormal':
        if(!normal)throw new Error(reason??'此处无法确定主法向');
        return output(kernel,{...value,previewVector:normal,previewBasis:[p,add(p,normal)]});
      case 'Tangent':return line(tangent);
      case 'NormalPlane':return plane(tangent);
      case 'Curvature':return quantity(curvature,-1,reason);
      case 'Torsion':return quantity(frame.torsion,-1,reason);
      case 'ParameterT':return quantity(frame.parameter,0,'此曲线没有可读取的单一参数');
      case 'RectifyingPlane':case 'OsculatingPlane':case 'CurvatureCenter':case 'CurvatureCircle':{
        if(!normal||!binormal)throw new Error(reason??'此处无法确定主法向和副法向');
        if(command==='RectifyingPlane')return plane(normal);
        if(command==='OsculatingPlane')return plane(binormal);
        if(!curvature||!(curvature>0))throw new Error(reason??'曲率为零或未能确定, 没有有限曲率中心');
        const radius=1/curvature,center=add(p,normal,radius);
        if(!bounded(center)||radius>1e6||!norm(sub(center,p)))throw new Error('曲率半径超出显示精度或范围');
        return output(kernel,command==='CurvatureCenter'?{...value,previewPoint:center}:
          {...value,previewBall:{center,radius,normal:binormal}});
      }
    }
    throw new DomainError('请使用曲面上的移动标架');
  }
  switch(command){
    case 'UnitNormal':return output(kernel,{...value,previewVector:frame.normal,previewBasis:[p,add(p,frame.normal)]});
    case 'TangentPlane':return plane(frame.normal);
    case 'PrincipalDirection':
      if(!frame.directions)throw new Error(frame.reason??'此处无法唯一确定主方向');
      return line(frame.directions[index]);
    case 'PrincipalCurvature':return quantity(frame.principal[index],-1);
    case 'GaussianCurvature':return quantity(frame.gaussian,-2);
    case 'MeanCurvature':return quantity(frame.mean,-1);
    case 'ParameterU':case 'ParameterV':return quantity(frame.parameters?.[command==='ParameterU'?0:1],0,'没有可读取的曲面参数');
  }
  throw new DomainError('请使用曲线上的移动标架');
}

// Preserve exact projective constructions, including nonreal inputs and
// points at infinity. A failed exact incidence check must never be "repaired"
// by projecting the point onto a surface.
export function differentialSpec(t:ToolDescriptor,original?:ToolSpecification):ToolSpecification{
  const count=t.inputs.length,slots=t.scalars??0;
  return {
    reference:{package:basicLibrary.package,version:basicLibrary.version,name:t.id},
    inputs:t.inputs,output:t.kind,guarantee:'dynamic-expression',acceptsPreview:true,acceptsNumeric:true,
    domain:t.description??t.label,degeneracy:'Regular real branch with resolved derivatives',
    expressionInputs:d=>expressionKinds(d,slots),
    evaluate(d,inputs,kernel){
      const objects=inputs.slice(0,count);
      const tangent=(result:ConstructionResult)=>{
        const [source,x]=objects,p=x?.previewPoint;
        if(t.id==='TangentPlane'&&p&&x.previewCarrierId===d.inputs[0]&&result.status==='valid'){
          const q=output(kernel,source);
          if(q.status==='valid')rememberQuadricTangent(result.value,{source,point:p,directions:()=>previewGenerators(q,p)});
        }
        return result;
      };
      if(objects[0]?.vectorField)return {status:'invalid',reason:'平行向量场不是曲线或曲面的移动标架'};
      if(original&&!objects.some(v=>v.approximate)&&(t.command==='TangentPlane'||objects[0].cubic||objects[0].ellipticQuartic||objects[0].quadricSystem))
        return original.evaluate(d,objects,kernel);
      try{
        const raw=d.parameters.expressions??d.parameters.scalars??[];
        if(raw.length!==slots)throw new DomainError('请检查微分几何命令的参数数量');
        if(original&&t.command==='TangentPlane'&&objects.every(trusted))
          return tangent(numericalPolarity(d,objects,kernel));
        const {expressions,refs}=resolveParameters(kernel,t.id,raw,objects,inputs.slice(count));
        const q=quantities(kernel,refs);
        const params=slots?compile(t.id,expressions).trees.map(tree=>{
          const v=q.evalNode(tree);
          if(v.dimension!==0)throw new DomainError('参数, 序号和等分数需要无量纲实数');
          return numberOf(v);
        }):[];
        const result=tangent(build(t.command,d,objects,params,kernel));
        if(result.status!=='valid'||!result.value.approximate||result.value.arcScale)return result;
        // Test the defining orthonormal frame, never sampled polyline tangents.
        const frame=result.value.localFrame??objects[0]?.localFrame;
        const axes=frame?.type==='curve'?[frame.tangent,frame.normal,frame.binormal]:frame?[frame.normal]:[];
        const v=result.value.previewVector;
        let residual=v?Math.abs(norm(v)-1):0;
        for(const [i,a] of axes.entries())if(a){
          residual=Math.max(residual,Math.abs(norm(a)-1));
          for(const b of axes.slice(i+1))if(b)residual=Math.max(residual,Math.abs(dot(a,b)));
        }
        // A closest-point search can locate a usable chart without proving
        // the inverse parameter unique. Keep that frame and all its derived
        // objects drawable, without issuing a certificate for the seed.
        if(!frame&&!v||inputs.some(x=>!represented(x)&&x.precision?.tier!=='certified-numeric'&&
          !numericPaths.get(x)?.analyticInputs))return result;
        return certified(result,residual);
      }catch(error){
        return {status:error instanceof DomainError?'invalid':'unsupported',
          reason:error instanceof Error?error.message:'当前点没有可确定的实微分数据'};
      }
    }
  };
}
export function registerDifferential(registry:ConstructionRegistry){
  for(const t of differentialTools)registry.register(differentialSpec(t));
}
