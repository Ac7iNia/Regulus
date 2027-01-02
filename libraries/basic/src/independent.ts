import type {ConstructionDefinition, ExactComplexInput, GeometryValue, HomogeneousInput, IndependentBuilder, KernelPort, ToolReference} from '@projective3d/contracts';
import {compute, guarded, output, conicResult, surfaceResolution, sameLibrary, type ConstructionRegistry} from '@projective3d/library';
import {BASIC_IMPORT} from './catalog.ts';
import {barycentricFrame,directMap,equationLiteral,fixedPair,frozenPolynomials,registerFixedPolynomials} from './detach-polynomial.ts';
import {fixedIntersection,parameterLiteral,registerFixedIntersections} from './fixed-intersection.ts';
import {fixedSolution,matrixLiteral} from './matrix-literal.ts';
import {registerFixedRelations,relationLiteral} from './projective/fixed-relations.ts';
import {polynomialTools} from './expressions.ts';
import {scalarOf} from './quantities.ts';
import {frozenName,frozenKinds,frozenValue} from '@projective3d/library';

// The order of the basis matters to Point(line,t) and Point(plane,u,v).
// Only exact coefficients go in the file. Rank, patches and GPU data are recomputed.
const sizes={vector:8,line:8,segment:8,plane:12,triangle:12,tetrahedron:16,sphere:5,circle:9,quadric:10,scalar:2} as const;
type LiteralKind=keyof typeof sizes;
function reference(name:string):ToolReference{
  return {package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name};
}
function fixedName(kind:LiteralKind){return 'Fixed'+kind[0].toUpperCase()+kind.slice(1);}

export function detachLabel(d:ConstructionDefinition){
  if(!d.inputs.length)return undefined;
  if(sameLibrary(d.tool,BASIC_IMPORT)){
    if(d.tool.name==='PointOnLine')return '脱离路径约束';
    if(d.tool.name==='PointOnPlane')return '脱离平面约束';
  }
  return '解除构造依赖';
}
export function detachRestriction(d:ConstructionDefinition,value:GeometryValue){
  if(value.regionDomain||value.simsonEnvelope?.sourceDomain)return '解除依赖会丢失数学区域';
  if(!d.inputs.length&&!d.internal)return '对象已经独立';
  if(value.symbolic||value.symbolicMatrix||value.symbolicComplex)return '请先代入所有自由符号';
  if(value.approximate&&value.scalar?.angleCosine?.exact!==undefined)return '角度保留精确余弦, 暂不支持解除依赖';
  if(value.approximate)return '仅有数值预览, 无法保留精确值';
  if(value.birational)return '解除依赖会丢失双有理变换的复合步骤和例外集';
  if(value.lineFamily?.enumerated)return '请先按序号取成员直线再解除依赖';
  if(value.classicSurface&&d.inputs.length)return '解除依赖会丢失经典曲面构型';
  if(d.kind==='point'&&value.coordinates)return;
  if(!d.tool.package.startsWith('projective3d.personal.')&&(value.section||value.surfaceSection||value.system))return;
  if(value.quadricSystem||d.kind==='matrix'||value.projectiveMap||value.isoconjugation||value.quartic||value.interpolatedQuartic||value.symmetricQuartic||value.septic||value.simsonEnvelope||value.steinerInversePedal||value.isogonalSurface||value.lineFamily||Object.hasOwn(sizes,d.kind))return;
  if(d.kind==='curve'&&value.complexSection)return;
  if(d.kind==='curve'&&value.conic&&value.plane&&value.coefficients)return;
  if(d.kind==='curve'&&value.equations?.length===2||d.kind==='surface'&&value.equations?.length===1)return;
  if(value.triangleCubic||value.isogonalCurve)return;
  if(directMap(d,value)||value.cubic||value.parameterMap?.homogeneous==='world')return;
  if(sameLibrary(d.tool,BASIC_IMPORT)&&polynomialTools.includes(d.tool.name)&&d.parameters.expressions)return;
  return '此类对象尚不支持解除依赖';
}
function independentPoint(point:HomogeneousInput,kernel:KernelPort):HomogeneousInput{
  const info=compute(kernel,{protocolVersion:1,op:'point',point}) as {coordinates:HomogeneousInput;reality:string;location:string};
  // Non-real and ideal points remain projective literals, with no affine drag handle.
  if(info.reality!=='real'||info.location!=='finite')return info.coordinates;
  const [x,y,z]=compute(kernel,{protocolVersion:1,op:'affine-real',point}) as string[];
  return [x,y,z,'1'];
}
function literalOf(value:GeometryValue):readonly ExactComplexInput[]{
  switch(value.kind){
    case 'vector':return [...value.points[0],...value.vector!.components,String(value.vector!.dimension)];
    case 'line':case 'segment':case 'plane':case 'triangle':case 'tetrahedron':return value.points.flat();
    case 'quadric':return value.coefficients!;
    case 'sphere':return [...value.center!,value.radiusSquared!];
    case 'circle':return [...value.center!,value.radiusSquared!,...value.plane!];
    case 'scalar':{
      if(value.measure&&value.measure.value[1]!=='0')return [value.measure.value,String(value.measure.dimension)];
      const scalar=scalarOf(value);
      if(scalar.exact!==undefined)return [scalar.exact,String(scalar.dimension)];
    }
  }
  throw new Error('无法保存精确数学值');
}
export const independentDefinition:IndependentBuilder=(d,value,inputs,kernel)=>{
  const reason=detachRestriction(d,value);
  if(reason)throw new Error(reason);
  const base={...d,inputs:[]};
  if(d.kind==='point'){
    return {...base,tool:reference('Point'),parameters:{coordinates:independentPoint(value.coordinates!,kernel)}};
  }
  if(value.complexSection){
    const {plane,real,imaginary}=value.complexSection;
    const scalars=[plane,real,imaginary].map(e=>e.terms.length?equationLiteral(e):'0');
    return {...base,tool:reference('FixedComplexSection'),parameters:{scalars}};
  }
  if(value.section||value.surfaceSection||value.system){
    const mode=d.tool.name==='DeepIntersectBudget'?'extended':d.tool.name==='DeepIntersect'?'tower':undefined;
    return {...base,...fixedIntersection(value,inputs,mode)};
  }
  if(value.lineFamily)throw new Error('请先导入相应版本的直线几何库');
  if(d.kind==='matrix')return {...base,...(relationLiteral(d,value)??matrixLiteral(value.matrix!))};
  if(d.kind==='curve'||d.kind==='surface'){
    if(value.conic&&value.plane&&value.coefficients){
      // Preserve the dual form itself, since the adjugate may have rank one.
      return {...base,tool:reference('FixedConic'),parameters:{
        literal:[...value.plane,...(value.conic.dual??value.coefficients)],indices:value.conic.axes}};
    }
    if(value.cubic)throw new Error('请先导入相应版本的扭三次曲线库');
    if(value.triangleCubic&&!value.equations)throw new Error('请先导入相应版本的三角形库');
    const map=value.parameterMap;
    if(map?.homogeneous==='world'&&!directMap(d,value)){
      const surface=d.kind==='surface';
      return {...base,tool:reference(surface?'FixedHomogeneousSurface':'FixedHomogeneousCurve'),
        parameters:{scalars:[...map.polynomials.map(p=>parameterLiteral(p,surface?'uv':'t')),...map.realPlotRanges]}};
    }
    const frame=barycentricFrame(d,value);
    if(/^(Bary)?Implicit(Curve|Surface)Budget$/.test(d.tool.name)){
      const all=frozenPolynomials(d,inputs,kernel);
      if(!frame)return {...base,parameters:{scalars:all}};
      const scalars=all.slice(0,-1);
      return {...base,tool:reference((frame?'Fixed':'')+d.tool.name.replace(/Budget$/,'')),
        parameters:{...(frame&&{literal:frame.flat()}),scalars}};
    }
    if(frame)return {...base,tool:reference('Fixed'+d.tool.name.replace(/Points$/,'')),
      parameters:{literal:frame.flat(),scalars:frozenPolynomials(d,inputs,kernel)}};
    if(value.equations&&(!sameLibrary(d.tool,BASIC_IMPORT)||!d.parameters.expressions||/^(PolarSurface|SurfacePencil|PedalVolumeCubic|DesmicQuartic)/.test(d.tool.name))){
      if(value.equations.length===2&&value.equations.some(e=>e.frame||e.sourceChart))
        return {...base,tool:reference('FixedImplicitPair'),parameters:fixedPair(value.equations)};
      return {...base,tool:reference(d.kind==='curve'?'ImplicitCurve':'ImplicitSurface'),
        parameters:{scalars:value.equations.map(equationLiteral)}};
    }
    return {...base,parameters:{scalars:frozenPolynomials(d,inputs,kernel)}};
  }
  const extent=d.kind==='line'||d.kind==='segment'?value.extent??(d.kind==='segment'?'segment':'line'):undefined;
  return {...base,tool:reference(fixedName(d.kind as LiteralKind)),parameters:{literal:literalOf(value),extent}};
};

export function registerIndependentTools(registry:ConstructionRegistry){
  for(const kind of frozenKinds)registry.register({
    reference:reference(frozenName(kind)),output:kind,inputs:[],domain:'Frozen numeric world coordinates',
    degeneracy:'Validated finite numeric carrier required',guarantee:'dynamic-expression',
    evaluate:guarded((d,_,kernel)=>{
      const value=frozenValue(d);
      return kind==='scalar'?{status:'valid',display:[],value}:output(kernel,value);
    })
  });
  registerFixedIntersections(registry);
  registerFixedRelations(registry);
  registerFixedPolynomials(registry);
  registry.register(fixedSolution);
  registry.register({
    reference:reference('FixedConic'),output:'curve',inputs:[],domain:'Independent plane conic or dual envelope',
    degeneracy:'Recover ranks from the exact form',guarantee:'exact-supported-field',
    evaluate:guarded((d,_,kernel)=>{
      const {literal,indices}=d.parameters;
      const {preview,...value}=compute(kernel,{protocolVersion:1,op:'construct',tool:'FixedConic',
        scalars:literal,indices}) as GeometryValue&{preview:number[]|null};
      return conicResult(value,preview,surfaceResolution(d,192),d.appearance?.bounds??10);
    })
  });
  for(const kind of Object.keys(sizes) as LiteralKind[]){
    const name=fixedName(kind);
    registry.register({
      reference:reference(name),output:kind,inputs:[],domain:'Independent exact '+kind,
      degeneracy:'Revalidate literal data in the exact kernel',guarantee:'exact-supported-field',
      evaluate:guarded((d,_,kernel)=>{
        const raw=d.parameters.literal;
        if(!raw||raw.length!==sizes[kind])return {status:'invalid',reason:'独立对象的参数数量错误'};
        const vector=(i:number):HomogeneousInput=>[raw[i],raw[i+1],raw[i+2],raw[i+3]];
        const run=(tool:string,scalars:readonly ExactComplexInput[],points:HomogeneousInput[]=[],planes:HomogeneousInput[]=[])=>output(kernel,
          compute(kernel,{protocolVersion:1,op:'construct',tool,scalars,points,planes}) as GeometryValue);
        switch(kind){
          case 'vector':return output(kernel,compute(kernel,{protocolVersion:1,op:'construct',tool:'VectorAt',
            points:[vector(0)],vectors:[{components:raw.slice(4,7),dimension:Number(raw[7])}]}) as GeometryValue);
          case 'line':case 'segment':{
            const points=[vector(0),vector(4)] as const;
            compute(kernel,{protocolVersion:1,op:'line',line:points});
            if(kind==='segment')for(const point of points)compute(kernel,{protocolVersion:1,op:'affine-real',point});
            return output(kernel,{kind,points,extent:d.parameters.extent??(kind==='segment'?'segment':'line')});
          }
          case 'plane':{
            const points=[vector(0),vector(4),vector(8)] as const;
            const {coordinates}=compute(kernel,{protocolVersion:1,op:'plane-through',points}) as {coordinates:HomogeneousInput};
            return output(kernel,{kind,points,coordinates});
          }
          case 'triangle':return run('Triangle',[],[vector(0),vector(4),vector(8)]);
          case 'tetrahedron':{
            const points=[vector(0),vector(4),vector(8),vector(12)] as const;
            compute(kernel,{protocolVersion:1,op:'tetrahedron',points});
            return output(kernel,{kind,points});
          }
          case 'quadric':return run('QuadricForm',raw);
          case 'sphere':return run(name,[raw[4]],[vector(0)]);
          case 'circle':return run(name,[raw[4]],[vector(0)],[vector(5)]);
          case 'scalar':{
            const [source,unit]=raw;
            if(typeof unit!=='string'||!/^[-]?\d+$/.test(unit)||Math.abs(Number(unit))>1024)
              return {status:'invalid',reason:'独立标量或量纲无效'};
            if(typeof source!=='string')return run('FixedMeasure',raw);
            const v=compute(kernel,{protocolVersion:1,op:'real',source}) as {exact:string;approximation:number|null};
            return {status:'valid',value:{kind,points:[],scalar:{...v,dimension:Number(unit)}},display:[]};
          }
        }
      })
    });
  }
}
