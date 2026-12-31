import type {ExactComplexInput,GeometryValue,KernelPort,MetricValue,NumericMode} from '@projective3d/contracts';
import {checkRationalIncidence,dd,ddDiv,displayVertices,numericParameter,type DD,type Rational} from '@projective3d/library';
import {chartProgram} from './program.ts';

export function constant(source:string,mode:NumericMode):DD{
  const program=chartProgram([source],2,1,mode);
  if(program.inputs)throw new RangeError('此参数必须为常量');
  const w=program.evaluate(program.workspace(),[0,0]);
  return dd(w.hi[0],w.lo[0]);
}
function real(z:ExactComplexInput,mode:NumericMode){
  if(typeof z==='string')return constant(z,mode);
  if(z[1]!=='0')throw new RangeError('需要实坐标');
  return constant(z[0],mode);
}
export function vector(v:GeometryValue,n:number,mode:NumericMode,interactive=false){
  if(v.flowVector&&(v.precision?.certified||interactive&&v.precision?.tier==='preview-only')){
    if(n===2&&v.flowVector[2].hi!==0)throw new RangeError('二维图需要 z 分量为零的向量');
    return v.flowVector.slice(0,n);
  }
  if(!v.vector&&!v.precision?.certified)throw new RangeError('向量尚未数值认证');
  const a=v.vector?.components.map(z=>real(z,mode))??v.previewVector?.map(x=>dd(x));
  if(!a||a.length!==3||n===2&&a[2].hi!==0)throw new RangeError('二维图需要 z 分量为零的向量, 三维图需要实向量');
  return a.slice(0,n);
}
// Keep original rational coordinates only for this checked argument. An
// integration step or a copy of the numerical position gets no such proof.
const rationalInputs=new WeakMap<readonly DD[],readonly Rational[]>();
export function rationalPosition(p:readonly DD[]){return rationalInputs.get(p);}
export function position(v:GeometryValue,g:MetricValue,kernel:KernelPort){
  const implicit=g.carrier&&!numericParameter(g.carrier,kernel);
  const n=implicit?3:g.dimension,mode=implicit?'dd':g.mode;
  if(v.flowPoint&&(v.precision?.certified||kernel.interactive))return v.flowPoint.slice(0,n);
  const coords=v.coordinates??v.points[0];
  if(!coords&&v.previewPoint&&v.precision?.certified)return v.previewPoint.slice(0,n).map(x=>dd(x));
  if(!coords)throw new RangeError('请选择有限实点');
  if(coords.every(z=>typeof z==='string'||z[1]==='0')){
    const w=real(coords[3],mode);
    if(!w.hi)throw new RangeError('无穷远点没有局部坐标');
    const exact=implicit&&!v.approximate?checkRationalIncidence(g.carrier!,coords):undefined;
    const point=coords.slice(0,n).map(z=>ddDiv(real(z,mode),w));
    if(exact)rationalInputs.set(point,exact);
    return point;
  }
  if(g.mode==='dd')throw new RangeError('请先给出实齐次代表');
  return displayVertices([coords],kernel)[0].slice(0,n).map(x=>dd(x));
}
