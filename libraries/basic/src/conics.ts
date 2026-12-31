import {metadataOnly} from './descriptor-mode.ts';
import type {GeometryValue,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {compute,exactConicForm,output,conicResult,geometryRequest,precisionLimit,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {numericConic,numericCarrierPlane} from './numeric-conic.ts';
import {keepFocalInputs} from './focal-conic.ts';

export function conicTools(library:LibraryImport):ExtensionTool[]{
  function tool(id:string,label:string,description:string,inputs:ObjectKind[],command=id):ExtensionTool{
    return {library,id,command,label,description,inputs,group:'conic',kind:'curve',acceptsPreview:true,acceptsNumeric:true,
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        const steps=surfaceResolution(d,192),radius=d.appearance?.bounds??10;
        if(values.some(v=>v.approximate)){
          try{return numericConic(id,values,kernel,steps,radius,d.parameters.precisionMode);}
          catch(error){return {status:'unsupported',reason:error instanceof Error?error.message:'当前精度无法稳定作图'};}
        }
        const result=kernel.evaluate(geometryRequest(id,values));
        if(result.status!=='exact'){
          // An unsupported radical extension may still have a real drawing.
          // Preserve exact failures of incidence, uniqueness and domain.
          if(precisionLimit(result)&&values.some(v=>v.previewCarrierId)){
            try{return numericConic(id,values,kernel,steps,radius);}catch{/* Keep the kernel diagnostic. */}
          }
          throw result;
        }
        const {preview,...value}=result.value as GeometryValue&{preview:number[]|null};
        return keepFocalInputs(conicResult(value,preview,steps,radius),id,values);
      }};
  }
  function carrier(input:'curve'|'circle',name:string):ExtensionTool{
    return {library,id:input==='curve'?'PlaneConic':'PlaneCircle',command:'Plane',label:'平面('+name+')',
      description:'取'+name+'所在的平面.',inputs:[input],group:'plane',kind:'plane',defaultRegion:'full',acceptsNumeric:true,acceptsPreview:true,
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        if(values[0].approximate){
          try{return numericCarrierPlane(values[0],kernel,d.parameters.precisionMode);}
          catch(error){return {status:'unsupported',reason:error instanceof Error?error.message:'当前精度不足以确定平面'};}
        }
        const {plane:scalars}=exactConicForm(values[0]);
        return output(kernel,compute(kernel,{protocolVersion:1,op:'construct',tool:'HomogeneousPlane',scalars}) as GeometryValue);
      }};
  }
  return [
    carrier('curve','圆锥曲线'),carrier('circle','圆'),
    tool('ConicPoints','五点圆锥曲线','依次选择五个共面点.',Array(5).fill('point'),'Conic'),
    tool('ConicLines','五线包络','依次选择五条共面切线.',Array(5).fill('line'),'Conic'),
    tool('Ellipse','椭圆','选择两个焦点, 再选择椭圆上一点.',['point','point','point']),
    tool('Hyperbola','双曲线','选择两个焦点, 再选择双曲线上一点.',['point','point','point']),
    tool('Parabola','抛物线','选择准线和焦点.',['line','point'])
  ];
}
