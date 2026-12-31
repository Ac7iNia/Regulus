import type {ConstructionDefinition,DisplayVector3,GeometryValue,ToolSpecification} from '@projective3d/contracts';
import {output,precisionLimit} from '@projective3d/library';
import {quadraticApex,specialKinds,specialLocus,type SpecialKind} from './special-apex.ts';
import {certified,trusted} from './numeric-vector.ts';
import {apexParameter,exactApex} from './special-apex-exact.ts';
import {pointPreview} from './numeric-construction.ts';

export function specialKind(d?:ConstructionDefinition){
  if(d?.tool.package!=='projective3d.basic'||d.tool.name!=='SpecialApex'||d.inputs.length!==3)return;
  const args=d.parameters.scalars;
  const kind=specialKinds.find(k=>k===args?.[0]);
  if(kind&&args&&(args.length===2||args.length===3&&args[2]==='2'&&quadraticApex(kind)))return kind;
}

export function checkedApex(kind:SpecialKind,base:readonly DisplayVector3[],t?:number,inputBound=0,quadratic=quadraticApex(kind)){
  const locus=specialLocus(kind,base,quadratic);
  const parameter=t??locus.initial;
  return certified(pointPreview(locus.at(parameter)),locus.residual(parameter),locus.condition,inputBound);
}

export const numericApex:ToolSpecification['evaluate']=(d,inputs,kernel)=>{
  const kind=specialKind(d);
  if(!kind||!inputs.every(trusted))return {status:'invalid',reason:'特殊四面体需要三个可验证的有限实点'};
  try{
    const base=inputs.map(value=>{
      const result=output(kernel,value);
      if(result.status!=='valid'||!result.display?.[0])throw Error('底面需要三个有限实点');
      return result.display[0];
    });
    const [,parameter,version]=d.parameters.scalars!;
    return checkedApex(kind,base,Number(parameter),inputs.reduce((sum,v)=>sum+(v.precision?.errorBound??0),0),version==='2');
  }catch(e){
    return {status:'invalid',reason:e instanceof Error?e.message:'无法确定第四顶点'};
  }
};

export const evaluateApex:ToolSpecification['evaluate']=(d,inputs,kernel)=>{
  const kind=specialKind(d);
  if(!kind||inputs.length!==3||!inputs.every(trusted))return {status:'invalid',reason:'特殊四面体需要三个可验证的有限实点'};
  const [,parameter,version]=d.parameters.scalars!;
  const t=apexParameter(parameter);
  if(!t)return {status:'invalid',reason:'无效的顶点参数'};
  const [num,den]=t,abs=num<0n?-num:num;
  const discrete=kind==='equifacial'||kind==='trirectangular';
  if(!abs||(discrete?abs!==den:abs>=den))return {status:'invalid',reason:'无效的顶点参数'};
  if(inputs.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))
    return numericApex(d,inputs,kernel);
  if(inputs.some(v=>v.kind!=='point'||!v.coordinates))return {status:'invalid',reason:'底面需要三个有限实点'};
  if(kernel.interactive){
    const preview=numericApex(d,inputs,kernel);
    if(preview.status==='valid')return preview;
  }
  // Keep the short integer formula for rational bases. Never use rounded
  // display values to accept or reject an exact input.
  const fast=exactApex(kind,inputs,parameter,kernel);
  if(fast)return fast;
  const r=kernel.evaluate({protocolVersion:1,op:'construct',tool:'SpecialApex:'+kind,
    points:inputs.map(p=>p.coordinates!),scalars:[num+'/'+den,...version?[version]:[]]});
  if(r.status==='exact')return output(kernel,r.value as GeometryValue);
  if(precisionLimit(r))return {status:'unsupported',precisionLimit:true,reason:'第四顶点超出精确数域'};
  if(r.status==='unsupported')return {status:'unsupported',reason:'第四顶点超出当前精确计算范围'};
  const reason='reason' in r?r.reason:'';
  return {status:'invalid',reason:reason.includes('acute base')?'此四面体需要锐角底面':
    reason.includes('120')?'等角四面体的底面各角须小于 120 度':
    reason.includes('collinear')?'底面三点共线或重合':'底面需要三个有限实点'};
};
