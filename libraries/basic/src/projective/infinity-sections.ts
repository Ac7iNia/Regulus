import type {
  ConstructionResult,Equation,ExactComplexInput,GeometryValue,HomogeneousInput,KernelPort,LibraryImport,
  ToolSpecification,
} from '@projective3d/contracts';
import {
  compute,conicResult,exactConicForm,geometryRequest,intersectEquations,output,worldEquation,type ExtensionTool,
} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {exactSurface} from '../singular-polynomial.ts';
import {conicPoint,quarticSection} from '../twisted-cubic/asymptote.ts';
import {directions,idealParameter} from '../twisted-cubic/infinity.ts';
import {zero} from './quartics-field.ts';
import {indices} from './deep-indices.ts';

const plane:HomogeneousInput=['0','0','0','1'];
const infinity:Equation={degree:1,terms:[{powers:[0,0,0,1],coefficient:'1'}]};
class NonIsolated extends Error{}
type Root={coordinates:HomogeneousInput;multiplicity:number};
type Direction=Root&{index:number;real:boolean};

function exact(v:GeometryValue){
  if(v.approximate||v.precision&&v.precision.tier!=='exact')throw new Error('无穷远截面需要精确输入');
}

function section(v:GeometryValue,kernel:KernelPort):ConstructionResult{
  exact(v);
  if(v.kind==='sphere'){
    const absolute=compute(kernel,geometryRequest('AbsoluteConic',[])) as GeometryValue;
    return conicResult(absolute,null,0,0);
  }
  // The world quadric coefficients can be genuinely complex. Restrict
  // directly, without conversion to a real polynomial or a preview mesh.
  let coefficients:readonly ExactComplexInput[];
  if(v.kind==='quadric'&&v.coefficients){
    coefficients=v.coefficients.map((c,i)=>[3,6,8,9].includes(i)?'0':c);
  }else{
    const world=worldEquation(exactSurface(v));
    const restriction={degree:world.degree,terms:world.terms.filter(t=>!t.powers[3])};
    if(!restriction.terms.length)throw new NonIsolated('曲面包含无穷远平面, 截面不是曲线');
    const curve:GeometryValue={kind:'curve',points:[],equations:[infinity,restriction],split:{status:'coprime'}};
    if(world.degree!==2)return {status:'valid',value:curve,display:null,displayReason:'only-at-infinity'};
    coefficients=exactConicForm(curve).coefficients;
  }
  if(coefficients.every(zero))throw new NonIsolated('曲面包含无穷远平面, 截面不是曲线');
  const {preview,...value}=compute(kernel,{protocolVersion:1,op:'construct',tool:'FixedConic',
    indices:[0,1,2],scalars:[...plane,...coefficients]}) as GeometryValue&{preview:number[]|null};
  return conicResult(value,null,0,0);
}

// Same disjoint world charts as the diagnostics. For example, after
// setting X=0 the cusp X³=Y²W, Z=0 has slice length 1 but local length 3.
// Length-only certificates never yield coordinates or extraction slots.
function implicitRoots(forms:Equation[]):Root[]{
  const result=intersectEquations([...forms,infinity],{deep:true,complex:'extended'});
  if(result.status!=='valid')throw new Error(result.reason);
  const s=result.value.system!;
  if(s.common||s.commonCurve||s.commonCurveGenerators||s.commonCurves?.length)
    throw new NonIsolated('曲线含无穷远分量, 截面不是孤立点');
  const roots:Root[]=[];
  for(const [i,chart] of s.charts.entries()){
    if(chart.status==='empty')continue;
    if(chart.status==='component')throw new NonIsolated('曲线含无穷远分量, 截面不是孤立点');
    if(!i||chart.status!=='finite')throw new Error('无穷远截面分离未完成');
    const add=(p?:readonly ExactComplexInput[],multiplicity?:number)=>{
      if(!p||!multiplicity||p.length<3-i)throw new Error('无穷远点坐标或局部交长未认证');
      const coordinates:HomogeneousInput=i===1?['1',p[0],p[1],'0']:i===2?['0','1',p[0],'0']:['0','0','1','0'];
      roots.push({coordinates,multiplicity});
    };
    for(const r of chart.roots)add(r.exact,r.localMultiplicity);
    for(const r of chart.complexRoots??[])add(r.coordinates,r.localMultiplicity);
  }
  return roots;
}

function rootsOf(v:GeometryValue,kernel:KernelPort):{degree:number;roots:Root[]}{
  if(v.cubic){
    const cubic=v.cubic;
    const roots=directions(cubic).map(({multiplicity},i)=>{
      const request=geometryRequest('CubicIdealPoint',[],idealParameter(cubic,i));
      const p=compute(kernel,{...request,coefficients:cubic.entries}) as GeometryValue;
      return {coordinates:p.coordinates!,multiplicity};
    });
    return {degree:3,roots};
  }
  const equations=v.equations??v.triangleCubic?.polynomial;
  if(v.kind==='circle'||v.conic||equations?.length===2&&equations.some(e=>e.degree===1)&&equations.some(e=>e.degree===2)){
    const form=exactConicForm(v);
    if(form.plane.slice(0,3).every(zero))throw new NonIsolated('曲线位于无穷远平面内');
    const roots=[0,1].flatMap(i=>conicPoint(kernel,form,i)??[]);
    return {degree:2,roots};
  }
  if(equations?.length!==2)throw new Error('缺少可认证的齐次曲线方程');
  const forms=equations.map(worldEquation);
  if(forms.some(e=>e.terms.every(t=>t.powers[3])))throw new NonIsolated('曲线含无穷远分量, 截面不是孤立点');
  if(v.ellipticQuartic){
    const at=quarticSection(forms);
    return {degree:4,roots:[0,1,2,3].flatMap(i=>at(i)??[])};
  }
  return {degree:forms[0].degree*forms[1].degree,roots:implicitRoots(forms)};
}

function resolveDirections(v:GeometryValue,kernel:KernelPort):Direction[]{
  exact(v);
  if(v.kind!=='circle'&&v.kind!=='curve')throw new Error('请选择圆或代数曲线');
  const {degree,roots}=rootsOf(v,kernel);
  if(!degree||roots.reduce((n,p)=>n+p.multiplicity,0)!==degree)throw new Error('无穷远截面总重数未认证');
  return roots.map(({coordinates:point,multiplicity},i)=>{
    const {coordinates,location,reality}=compute(kernel,{protocolVersion:1,op:'point',point}) as
      {coordinates:HomogeneousInput;location:string;reality:string};
    if(location!=='at-infinity')throw new Error('无穷远点回代失败');
    return {index:i+1,coordinates,multiplicity,real:reality==='real'};
  });
}

/** One-based slots for distinct exact directions. No sampling or numeric fallback. */
export function infinityDirections(v:GeometryValue,kernel:KernelPort):Direction[]{
  try{return resolveDirections(v,kernel);}
  catch(error){
    if(error instanceof Error)throw error;
    if(error&&typeof error==='object'&&'status' in error&&error.status==='non-unique')
      throw new NonIsolated('曲线含无穷远分量, 截面不是孤立点');
    throw new Error('无穷远点超出精确分离范围');
  }
}

// Sibling extractions on the same immutable graph value share one solve.
const cache=new WeakMap<GeometryValue,Direction[]>();
const evaluate:ToolSpecification['evaluate']=(d,[v],kernel)=>{
  const args=d.parameters.scalars??[];
  try{
    if(d.kind==='curve')return args.length?{status:'invalid',reason:'截线无需序号'}:section(v,kernel);
    const index=args.length===1?indices(kernel,args)[0]:NaN;
    if(!Number.isSafeInteger(index)||index<1)return {status:'invalid',reason:'请输入正整数序号'};
    const roots=cache.get(v)??infinityDirections(v,kernel);
    cache.set(v,roots);
    const point=roots.find(p=>p.index===index);
    if(!point)return {status:'invalid',reason:'没有这个序号的无穷远点'};
    const {coordinates,multiplicity}=point;
    return output(kernel,{kind:'point',points:[coordinates],coordinates,multiplicity});
  }catch(error){
    if(error instanceof NonIsolated)return {status:'invalid',reason:error.message};
    if(error instanceof Error)return {status:'unsupported',reason:error.message};
    throw error;
  }
};

export function infinitySectionTools(library:LibraryImport):ExtensionTool[]{
  const common={library,group:'command' as const,evaluate:metadataOnly?undefined:evaluate};
  return [
    ...(['quadric','sphere','surface'] as const).map((input):ExtensionTool=>({
      ...common,id:'InfinitySection'+input[0].toUpperCase()+input.slice(1),command:'InfinitySection',
      kind:'curve',inputs:[input],label:'无穷远截线',description:'取曲面与无穷远平面的交线.'
    })),
    ...(['curve','circle'] as const).map((input):ExtensionTool=>({
      ...common,id:input==='curve'?'InfinityPointCurve':'InfinityPointCircle',command:'InfinityPoint',
      kind:'point',inputs:[input],fields:['序号'],defaults:['1'],scalars:1,
      label:'无穷远点',description:'按序号取不同的无穷远点, 保留截交重数.'
    }))
  ];
}
