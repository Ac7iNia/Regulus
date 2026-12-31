import type {ConstructionDefinition,ConstructionResult,GeometryValue,HomogeneousInput,
  KernelPort,LibraryImport,ParameterTerm,ToolSpecification} from '@projective3d/contracts';
import {compute,conicResult,cubicPreview,geometryRequest,guarded,numericPaths,output,surfaceResolution} from '@projective3d/library';
import {direction,foot} from '../numeric-vector.ts';

// The degree-one strict image still has the same curve identity when the
// source moves off an edge. Expose rational coefficients to the path solver.
function linearMap(data:NonNullable<GeometryValue['isogonalCurve']>):GeometryValue['parameterMap']{
  const entries=data.entries!.map(z=>typeof z==='string'?z:z[1]==='0'?z[0]:'');
  if(!entries.every(x=>/^-?\d+(?:\/\d+)?$/.test(x)))return;
  const polynomials=Array.from({length:4},(_,i):ParameterTerm[]=>
    entries.slice(2*i,2*i+2).flatMap((coefficient,j)=>coefficient==='0'?[]:[{coefficient,powers:[j,0]}]));
  return {field:'C',homogeneous:'world',variables:['t'],realPlotRanges:['-1','1'],polynomials};
}

type Image=GeometryValue&{isogonalCurve:NonNullable<GeometryValue['isogonalCurve']>;preview?:number[]|null};
export function lineImage(d:ConstructionDefinition,frame:readonly HomogeneousInput[],line:readonly [HomogeneousInput,HomogeneousInput],kernel:KernelPort):ConstructionResult{
  const {isogonalCurve,preview,...value}=compute(kernel,{
    protocolVersion:1,op:'construct',tool:frame.length===5?'IsoconjugateLine':'IsogonalLine',points:frame,lines:[line]
  }) as Image;
  if(value.cubic){
    const result=cubicPreview(d,{cubic:value.cubic,preview:preview??null});
    if(result.status!=='valid')return result;
    const image={...result.value,isogonalCurve},path=numericPaths.get(result.value);
    if(path)numericPaths.set(image,path);
    return {...result,value:image};
  }
  const data={...isogonalCurve,source:[...frame,...line]};
  if(value.conic)return conicResult({...value,isogonalCurve:data},preview??null,surfaceResolution(d,192),d.appearance?.bounds??10);
  const result=output(kernel,value);
  if(result.status!=='valid')return result;
  const image:GeometryValue={...result.value,kind:'curve',isogonalCurve:data,parameterMap:linearMap(data)};
  // A strict degree-one image is the full line, even though the default
  // finite parameter chart only covers part of it.
  const basis=result.display;
  if(basis?.length===2)numericPaths.set(image,{locate:([x,y,z])=>[...foot([x,y,z],basis[0],direction(basis))]});
  return {...result,quadricSupport:'line',value:image};
}

export const isogonalLine:ToolSpecification['evaluate']=(d,inputs,kernel)=>{
  const request=geometryRequest('IsogonalLine',inputs);
  return lineImage(d,request.points!,request.lines![0],kernel);
};

// Nondegenerate cubics already have an independent representation. For
// lower degrees keep the chart and the original excluded source parameters.
export function fixedIsogonalLine(library:LibraryImport):ToolSpecification{
  return {
    reference:{package:library.package,version:library.version,name:'FixedIsogonalLine'},
    inputs:[],output:'curve',domain:'Line image in a fixed ordered tetrahedral frame',
    degeneracy:'Verify the exact source line and remove repeated factors',guarantee:'exact-supported-field',
    literalFrom:({isogonalCurve:s})=>s?.source?{literal:s.source.flat()}:undefined,
    evaluate:guarded((d,_,kernel)=>{
      const raw=d.parameters.literal;
      if(raw?.length!==24&&raw?.length!==28)return {status:'invalid',reason:'缺少精确标架或载线的两个基点'};
      const point=(i:number):HomogeneousInput=>[raw[i],raw[i+1],raw[i+2],raw[i+3]];
      return lineImage(d,(raw.length===28?[0,4,8,12,16]:[0,4,8,12]).map(point),[point(raw.length-8),point(raw.length-4)],kernel);
    })
  };
}
