import {complexCommands,complexInput,complexResult} from './complex-expressions.ts';
import {complexEquationParameters,complexPairLiteral} from './complex-equation.ts';
import {unit,quantityForm} from './symbolic-units.ts';
import {type AlgebraMode,numericCertificate,numericPaths,represented,validPrecision} from '@projective3d/library';
import {evaluateDynamicScalar,quantityPrecision} from './quantity-error.ts';
import {preview,numericConstructions,numericOnly} from './numeric-construction.ts';
import {coordinateResult,isIdealPoint,joinPoints,projectiveCoordinates} from './numeric-projective.ts';
import {numericGeometry,numericParameterGeometry,numericalParameterized} from './numeric-geometry.ts';
import {numericalFeature} from './numeric-members.ts';
import {algebraicEquationParameters,foldCoefficients,displayParameters,substituteCoefficients} from './coefficients.ts';
import {baryWeights,hasFrameSlots,resolveFrameSlots} from './frame-values.ts';
import {checkedFrame,displayVertices,previewPolynomial,surfaceResolution} from '@projective3d/library';
import type {ExactComplexInput,ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort,ScalarValue,ToolSpecification} from '@projective3d/contracts';
import {sampleRealMap,sampleImplicit} from './real-map.ts';
import {affineImplicit,baryCoefficients,compile,complexFormula,expressionKinds,homogeneousMap,polynomialTools,realMap} from './expressions.ts';
import {DomainError,FieldLimit,numberOf,quantities,scalarOf} from './quantities.ts';
import {lieParameters,lieParameterTools} from './lie/tools.ts';
import {NumericCheck} from './numeric-vector.ts';
import {scalarFrame,symbolicValue} from './symbolic.ts';
import {descriptor,symmetries} from './catalog.ts';
import {rotationResult} from './symmetry.ts';
import {spherePoint} from './spherical.ts';

function scalarResult(scalar:ScalarValue,slider?:GeometryValue['slider']):ConstructionResult{
  return {status:'valid',value:{kind:'scalar',points:[],scalar,slider,approximate:scalar.exact===undefined},display:[]};
}
function analyticSource(result:ConstructionResult,refs:readonly GeometryValue[]){
  if(result.status==='valid'&&refs.every(v=>represented(v)||v.precision?.tier==='certified-numeric')){
    const path=numericPaths.get(result.value);
    if(path)path.analyticInputs=refs.flatMap(v=>v.precision?[v.precision]:[]);
  }
  return result;
}
const projectiveWeights=['LineComplex','BaryLineComplex','BaryLineComplexPoints','QuadraticComplexForm','BaryQuadraticComplexForm','HomogeneousPoint','HomogeneousPlane','PluckerLine','QuadricForm'];
import {surfaceScalarIds} from './polar-surface.ts';
export const expressionTools=[...surfaceScalarIds,'DesmicQuartic','DesmicQuarticPoints','ReyeComplex','ReyeComplexPoints','PedalVolumeCubic','PedalVolumeCubicPoints','MemberPlane','Tetrahedroid','KummerQuartic','HessianQuartic','ProductQuartic','HessianQuarticFrame','ProductQuarticFrame','DiagonalQuadricNet',
  'OrthocentricTetrahedron','IsodynamicTetrahedron','EquifacialTetrahedron','TrirectangularTetrahedron','RegularTetrahedron',
  ...complexCommands,'FreeLine','FreeLineChart','Axis','MemberLine','MemberOnLine','MemberPartial','MemberPartialChart','MemberThroughXY','MemberThroughChart','MemberCoordinates','MemberCoordinatesChart','SectionLine','SectionLineKlein','ConicMember','PencilMember','PlaneMember','LinearList','LinearVector','LinearMatrix','LinearPoint','LinearScalar','LinearSurface','TrianglePoint','TrianglePointFrame','TriangleLine','TriangleLineFrame','CubicPoint','CubicPointPair','Simplify','Factor','Expand','MatrixSubstitute','MatrixEntry','MatrixScale','VectorComponents','Scale','Combine','BaryVector','BaryVectorPoints','Scalar','Substitute','Slider','Point','PointOnLine','PointOnPlane','SphereRadius',...projectiveWeights,...['Point','Plane','Line','Quadric'].flatMap(t=>['Bary'+t,'Bary'+t+'Points']),...polynomialTools];
const rotationTools=symmetries.filter(t=>t.command==='Rotate').map(t=>t.id);
const lieIds=new Set(lieParameterTools.map(t=>t.id));
expressionTools.push('LinearQuadric','PolygonPoint','EdgePoint','PointOnPolygon','SpherePoint','QuadraticSectionLine',...rotationTools,...lieIds);
expressionTools.push('RuledMember','RuledMemberPair','RuledGenerator','RuledGeneratorPair','RuledPlane','RuledPlanePair',
  'PluckerCongruenceChart','CongruenceLine','FocalPoint','FocalPointMember','FocalPlane','FocalPlaneMember',
  'FocalDirection','FocalDirectionMember','FocalPolynomial','FocalDiscriminant','FocalSurface','FocalCurve','FocalDevelopable','ReyeMap',
  'FocalCurveUnit','FocalCurveMember','FocalCurveMemberUnit','FocalDevelopableUnit','FocalDevelopableMember','FocalDevelopableMemberUnit','ConfocalComplex');
const previewTools=['SpherePoint','Distance','Scalar','Substitute',...rotationTools];
// No scalar parameters, branch selectors, proof or multiplicity decisions.
const fallbackTools=new Set(['Line','Segment','Ray','Plane','Triangle','Tetrahedron','Midpoint',
  'CircleThreePoints','SphereCenterPoint','SphereFourPoints','Foot','PlaneFoot','ParallelLine','ParallelPlane']);
const rationalCoefficient=(v:GeometryValue)=>/^[-+]?\d+(?:\/\d+)?$/.test(scalarOf(v).exact??'');
export function polynomialParameters(expressions:readonly string[],refs:readonly GeometryValue[]){
  return substituteCoefficients(expressions,i=>{
    const v=refs[i];
    if(!rationalCoefficient(v))throw new Error('多项式系数需要精确有理实数');
    return scalarOf(v).exact!;
  });
}
export function resolveParameters(kernel:KernelPort,name:string,raw:readonly string[],objects:readonly GeometryValue[],refs:readonly GeometryValue[]){
  const slots=raw.some(hasFrameSlots);
  if(!slots&&!baryCoefficients(name,raw))return {expressions:raw,refs};
  const bound=slots?resolveFrameSlots(kernel,name,raw,objects,refs):{expressions:raw,refs};
  return polynomialTools.includes(name)
    ?foldCoefficients(name,bound.expressions,quantities(kernel,bound.refs).evalNode):bound;
}
export function dynamicSignature(name:string,slots=descriptor(name)?.scalars??0){
  const acceptsPreview=/^(?:BaryPoint(?:Points)?|HomogeneousPoint)$/.test(name)||numericConstructions.has(name)||previewTools.includes(name)||name==='Curve'||name==='Surface'||homogeneousMap(name)||name.includes('Implicit');
  const acceptsNumeric=acceptsPreview||numericOnly.has(name)||projectiveCoordinates(name)||!!numericGeometry(name)||numericParameterGeometry(name);
  if(!acceptsNumeric&&!expressionTools.includes(name))return;
  function validate(d:ConstructionDefinition){
    const expressions=d.parameters.expressions;
    if(!expressions){
      if(complexCommands.includes(name)||name==='Slider'||name==='Scalar'||name==='Substitute')throw new Error('缺少表达式');
      return [];
    }
    if(!expressionTools.includes(name))throw new Error('此工具不支持动态参数');
    return expressionKinds(d,name==='Slider'&&expressions.length===2?2:slots);
  }
  return {expressionInputs:validate,acceptsPreview,acceptsNumeric};
}
// A scalar replay or frozen constant can supply low words even in an
// ordinary drawing. Do not lose them at the very next construction. This
// only chooses a first attempt. Each solver still validates its own source
// representation and may report a lower achieved mode, or reject it.
export function retainPrecision(tool:ToolSpecification):ToolSpecification{
  if(!tool.acceptsNumeric)return tool;
  return {...tool,evaluate(d,values,kernel){
    if(!d.parameters.precisionMode&&values.some(v=>v.precision?.mode==='dd'&&v.precision.tier==='certified-numeric')&&
      values.every(v=>represented(v)||v.precision?.mode==='dd'&&v.precision.tier==='certified-numeric'&&
        validPrecision(v)&&!!(v.numericComponents||v.scalar?.numericPair))){
      d={...d,parameters:{...d.parameters,precisionMode:'dd'}};
    }
    return tool.evaluate(d,values,kernel);
  }};
}
export function dynamic(tool:ToolSpecification,slots=descriptor(tool.reference.name)?.scalars??0):ToolSpecification{
  const name=tool.reference.name,count=tool.inputs.length;
  const signature=dynamicSignature(name,slots);
  if(!signature)return retainPrecision(tool);
  const lie=lieIds.has(name);
  const algebra=['Simplify','Expand','Factor'].includes(name);
  const acceptsSymbolic=complexCommands.includes(name)||algebra||name==='Scalar'||name==='Substitute';
  return retainPrecision({...tool,acceptsSymbolic,guarantee:'dynamic-expression',...signature,
    acceptsNumeric:tool.acceptsNumeric||signature.acceptsNumeric,
    retryNumeric:name==='Distance'?(_,values,kernel)=>{
      const q=quantities(kernel,values,true);
      const scalar=q.distance(0,1);
      return {status:'valid',value:{kind:'scalar',points:[],scalar,approximate:true,
        precision:quantityPrecision([{op:'distance',a:0,b:1}],q,values)},display:[]};
    }:name==='TriangleCenter'?(d,values,kernel)=>{
      if(!d.parameters.finiteReal)return {status:'unsupported',reason:'此作图未指定实仿射域'};
      return numericGeometry(name)!(d,values,kernel);
    }:fallbackTools.has(name)?(d,values,kernel)=>
      (name==='Line'||name==='Plane')&&values.some(isIdealPoint)
        ?joinPoints(values,kernel):preview(d,values,[],kernel):undefined,
    evaluate(d,inputs,kernel){
      try{
        const numericFrame=inputs.slice(0,count).some(v=>v.approximate);
        const raw=d.parameters.expressions??(name==='SpherePoint'||rotationTools.includes(name)||
          numericFrame&&(projectiveCoordinates(name)||numericParameterGeometry(name)||name==='TrianglePointFrame')?d.parameters.scalars:undefined);
        if(name==='Distance'){
          const q=quantities(kernel,inputs);
          const {scalar,precision}=evaluateDynamicScalar({op:'distance',a:0,b:1},q,inputs,d.parameters.precisionMode);
          return {status:'valid',value:{kind:'scalar',points:[],scalar,approximate:scalar.exact===undefined,precision},display:[]};
        }
        const construct=(definition:ConstructionDefinition,values:readonly GeometryValue[],args:ScalarValue[]=[])=>{
          const exact=tool.evaluate(definition,values,kernel);
          // Individually certified surface points need not fit together
          // in one supported field. Retry only representational failures.
          if(values.some(v=>v.previewCarrierId)&&numericConstructions.has(name)&&(
            exact.status==='unsupported'&&exact.precisionLimit||
            exact.status==='valid'&&exact.display===null&&exact.displayReason==='scalar-size')){
            try{return preview(definition,values,args,kernel);}catch{return exact;}
          }
          return exact;
        };
        const section=/^(?:Bary)?ImplicitCurve(?:Points|Budget)?$/.test(name);
        const inline=section&&!raw&&d.parameters.scalars?.some(s=>complexFormula(s)&&
          (!complexPairLiteral(s)||complexFormula(s.slice(s.indexOf('(')+1))));
        if(!raw&&!inline&&(lie||!inputs.some(v=>v.approximate)))return construct(d,inputs);
        const objects=inputs.slice(0,count);
        const geometry=numericFrame&&numericGeometry(name);
        if(geometry)return geometry(d,objects,kernel);
        if(name==='Scalar'&&inputs.length===1&&inputs[0].kind==='tetrahedron'&&inputs[0].approximate&&raw?.length===1){
          const key=/^@0\.([a-zA-Z_0-9]+)$/.exec(raw[0])?.[1];
          if(key)return numericalFeature(inputs,kernel,key);
        }
        if(numericFrame&&name.startsWith('Bary')&&!projectiveCoordinates(name)&&!numericParameterGeometry(name))throw new Error('标架需要精确顶点');
        if(numericFrame&&(name==='Line'||name==='Plane')&&objects.some(isIdealPoint))
          return joinPoints(objects,kernel);
        const parameters=inputs.slice(count);
        if(section&&(inline||raw&&(raw.some(complexFormula)||parameters.some(complexInput)))){
          const scalars=complexEquationParameters(name,raw??d.parameters.scalars!,objects,parameters,kernel);
          return tool.evaluate({...d,parameters:{scalars}},objects,kernel);
        }
        // Dynamic definitions (including older drawings) may encode a constant
        // radical as an expression even though the exact equation grammar
        // supports it. Keep the original slots and try the same evaluator as
        // for a homogeneous literal before considering a display-only map.
        if(raw&&/^(?:Bary)?Implicit(?:Surface|Curve)(?:Points|Budget)?$/.test(name)&&!raw.some(hasFrameSlots)&&
          (raw.some(s=>/\bsqrt\s*\(/i.test(s))||parameters.some(v=>v.scalar?.exact&&/(?:sqrt|alg)\(/.test(v.scalar.exact)))){
          const scalars=algebraicEquationParameters(name,raw,parameters,quantities(kernel,parameters).evalNode);
          if(scalars){
            const exact=tool.evaluate({...d,parameters:{scalars}},objects,kernel);
            if(exact.status!=='unsupported')return exact;
          }
        }
        const resolved=raw?resolveParameters(kernel,name,raw,objects,parameters):{expressions:undefined,refs:parameters};
        const {expressions}=resolved;
        const refs=resolved.refs.some(v=>v.kind==='segment')?resolved.refs.map((v,i)=>{
          if(v.kind!=='segment')return v;
          const scalar=quantities(kernel,resolved.refs).segmentLength(i);
          return {kind:'scalar' as const,points:[],scalar,approximate:scalar.exact===undefined,precision:v.precision};
        }):resolved.refs;
        // A polynomial coordinate may have a non-rational coefficient at
        // this tick. Real previews never replace an exact homogeneous map.
        if(expressions&&affineImplicit(name,expressions)&&(realMap(name,expressions)||!refs.every(rationalCoefficient))){
          const q=quantities(kernel,refs);
          return analyticSource(sampleImplicit(compile(name,expressions,true).trees[0],q.evalNode,surfaceResolution(d,36),d.appearance?.bounds,d.parameters.precisionMode),refs);
        }
        if(expressions&&(name==='Curve'||name==='Surface'||homogeneousMap(name))&&
          (realMap(name,expressions)||!refs.every(rationalCoefficient))){
          const q=quantities(kernel,refs);
          const surface=d.kind==='surface';
          const frame=name.startsWith('Bary')?displayVertices(checkedFrame(objects,kernel),kernel):undefined;
          return analyticSource(sampleRealMap(surface,compile(name,expressions,true).trees,q.evalNode,surface?surfaceResolution(d,48):undefined,homogeneousMap(name),frame,d.parameters.precisionMode,kernel?.surfaceFocus?.unitsPerPixel,kernel?.surfaceFocus),refs);
        }
        if(expressions&&name.includes('Implicit')&&!refs.every(rationalCoefficient)){
          if(d.kind!=='curve'&&d.kind!=='surface'||name.endsWith('ImplicitTwistedCubic'))
            return {status:'unsupported',reason:'此方程需要精确有理系数'};
          const frame=objects.length?checkedFrame(objects,kernel):undefined;
          const values=displayParameters(expressions,refs);
          const specified=name.endsWith('Budget');
          return previewPolynomial(d.kind==='curve'?'curve':'surface',specified?values.slice(0,-1):values,frame,
            surfaceResolution(d,36),d.appearance?.bounds,kernel,specified?values.at(-1)!:12);
        }
        if(expressions&&polynomialTools.includes(name)){
          const scalars=polynomialParameters(expressions,refs);
          return tool.evaluate({...d,parameters:{scalars}},objects,kernel);
        }
        const q=quantities(kernel,refs);
        const trees=expressions?compile(name,expressions).trees:[];
        if(name==='MatrixScale'&&trees[0]?.op==='input'){
          const measure=refs[trees[0].index].measure;
          if(measure&&measure.value[1]!=='0'){
            if(measure.dimension!==0)throw new DomainError('矩阵数乘要求无量纲系数');
            return tool.evaluate({...d,parameters:{scalars:['Complex('+measure.value.join(',')+')']}},objects,kernel);
          }
        }
        const nested=expressions?.some(complexFormula);
        if(acceptsSymbolic){
          if(complexCommands.includes(name)||inputs.some(complexInput)||nested)
            return complexResult(d,inputs,objects,refs,trees,q);
          const frame=scalarFrame(d,inputs);
          if(name==='Scalar'&&!objects.length&&!refs.some(v=>v.symbolic)){
            const {scalar,precision}=evaluateDynamicScalar(trees[0],q,refs,d.parameters.precisionMode);
            return {status:'valid',value:{kind:'scalar',points:[],scalar,approximate:scalar.exact===undefined,
              scalarFrame:frame,precision},display:[]};
          }
          const result=objects.length||refs.some(v=>v.symbolic)?symbolicValue(q,refs,trees[0],objects,d.inputs[1]):q.evalNode(trees[0]);
          const form=algebra&&'tree' in result?quantityForm(result.tree,result.ids,name as AlgebraMode):undefined;
          const value:GeometryValue='tree' in result?{kind:'scalar',points:[],symbolic:result,algebra:form,symbolicDimension:form?unit(result.tree):undefined,scalarFrame:frame}:
            {kind:'scalar',points:[],scalar:result,approximate:result.exact===undefined,scalarFrame:frame};
          return {status:'valid',value,display:[]};
        }
        const homogeneous=projectiveWeights.includes(name)||baryWeights(name);
        const vector=name==='VectorComponents';
        if((name==='Point'||homogeneous||vector||name.startsWith('BaryVector')||name==='CubicPoint'||name==='CubicPointPair')&&(nested||refs.some(complexInput))){
          if(numericFrame&&projectiveCoordinates(name))throw new Error('复射影坐标需要精确标架');
          const units=new Set<number>();
          const coordinates:ExactComplexInput[]=trees.map(tree=>{
            const result=complexResult(d,inputs,objects,refs,[tree],q);
            if(result.status!=='valid')throw new Error('需要精确复数坐标');
            const {measure,scalar}=result.value;
            const coordinate=measure?.value??scalar?.exact;
            if(!coordinate)throw new Error('需要精确复数坐标');
            const dimension=(measure??scalar)!.dimension;
            if((name==='Point'||vector)&&dimension!==0&&dimension!==1)throw new DomainError('直角坐标接受长度或纯数');
            if((name==='CubicPoint'||name==='CubicPointPair'||name.startsWith('BaryVector'))&&dimension)
              throw new DomainError('参数须为无量纲数值');
            if(coordinate!=='0')units.add(dimension);
            return coordinate;
          });
          if(homogeneous&&units.size>1)throw new DomainError('同一组非零齐次分量必须同量纲');
          if(name==='Point')return tool.evaluate({...d,parameters:{
            coordinates:[coordinates[0],coordinates[1],coordinates[2],'1']}},objects,kernel);
          const scalars=coordinates.map(z=>typeof z==='string'?z:'Complex('+z.join(',')+')');
          return tool.evaluate({...d,parameters:{scalars}},objects,kernel);
        }
        // Check each expression even in ordinary mode. A well-conditioned
        // geometric result cannot certify a badly resolved coordinate.
        const extended=lie||['Point','VectorComponents','Scale','Combine','SphereRadius','SpherePoint',
          'PointOnLine','PointOnPlane','TrianglePoint','TrianglePointFrame'].includes(name)
          ?trees.map(tree=>evaluateDynamicScalar(tree,q,refs,d.parameters.precisionMode,true)):undefined;
        const args=extended?extended.map(x=>x.scalar):trees.map(q.evalNode);
        const measured=extended?.filter(x=>x.scalar.exact===undefined);
        const local=measured?.length?numericCertificate(
          measured.every(x=>x.precision?.mode==='dd')?'dd':'f64',
          Math.max(...measured.map(x=>x.precision?.residual??0)),
          measured.reduce((s,x)=>s+(x.precision?.errorBound??
            (x.scalar.piFactor||x.scalar.angleCosine?.exact?8*Number.EPSILON:Infinity)),0)):undefined;
        if(lie){
          if(args.some((v,i)=>v.dimension!==0&&!(v.dimension===1&&(name==='OrientedSphere'||name==='SliceSphere'||
            name==='FixedRadiusComplex'||name==='ContactSphere'&&i===2))))
            throw new DomainError('坐标和半径接受长度或纯数, 球族参数和角度需要纯数');
          if(local&&!local.certified)throw new Error('球几何参数的数值精度不足');
          return lieParameters(name,objects,kernel,args.map(numberOf),new NumericCheck(inputs,local));
        }
        if(numericParameterGeometry(name)&&(numericFrame||args.some(v=>v.exact===undefined)))
          return numericalParameterized(d,objects,args,refs,kernel,quantityPrecision(trees,q,refs));
        // A symbolic pi reference has no upstream numeric error. Its
        // conversion is included in the parameter, or an exact trig
        // identity has eliminated it entirely.
        // Keep all graph dependencies and every measured source.
        const materialized=local?local.mode==='dd'&&local.certified:d.parameters.precisionMode==='dd';
        const measuredRefs=extended&&materialized
          ?refs.filter(v=>v.precision||!v.scalar?.piFactor):refs;
        if(name==='SpherePoint')return spherePoint(d,objects[0],args,q,kernel,measuredRefs,local);
        if(rotationTools.includes(name)){
          if(args.length!==1)throw new DomainError('请输入旋转角');
          return rotationResult(args[0],q,scalars=>tool.evaluate({...d,parameters:{scalars}},objects,kernel),objects,refs,kernel);
        }
        if(name==='Slider'){
          const {scalar,slider}=q.slider(args,d.parameters.tick??0);
          return scalarResult(scalar,slider);
        }
        if(projectiveCoordinates(name)&&(numericFrame||args.some(v=>v.exact===undefined))){
          if(new Set(args.filter(v=>v.exact!=='0').map(v=>v.dimension)).size>1)
            throw new DomainError('同一组非零齐次分量必须同量纲');
          return coordinateResult(d,objects,args,refs,kernel,quantityPrecision(trees,q,refs),inputs.slice(count),trees);
        }
        if(baryWeights(name)||projectiveWeights.includes(name)){
          if(new Set(args.filter(v=>v.exact!=='0').map(v=>v.dimension)).size>1)
            throw new DomainError('同一组非零齐次分量必须同量纲');
          if(args.some(v=>!v.exact))throw new Error('此齐次构造需要精确系数, 可用角的余弦');
          return tool.evaluate({...d,parameters:{scalars:args.map(v=>v.exact!)}},objects,kernel);
        }
        if(name==='MatrixScale'||name==='MatrixEntry'){
          if(args.some(v=>v.exact===undefined))throw new Error('矩阵运算需要精确参数');
          if(args.some(v=>v.dimension!==0))throw new DomainError('数乘系数和矩阵下标要求纯数');
          return tool.evaluate({...d,parameters:{scalars:args.map(v=>v.exact!)}},objects,kernel);
        }
        if(['VectorComponents','Scale','Combine','BaryVector','BaryVectorPoints'].includes(name)){
          if((objects.some(v=>v.approximate)||args.some(v=>v.exact===undefined))&&numericOnly.has(name)){
            if(args.some(a=>a.dimension!==0&&!(name==='VectorComponents'&&a.dimension===1)))throw new DomainError('向量坐标接受长度或纯数, 数乘系数须为纯数');
            return preview(d,objects,args,kernel,measuredRefs,local);
          }
          if(args.some(v=>v.exact===undefined))throw new Error('向量运算需要精确参数');
          if(args.some(v=>v.dimension!==0&&!(name==='VectorComponents'&&v.dimension===1)))
            throw new DomainError('向量坐标接受长度或纯数, 线性组合和重心分量要求纯数');
          return tool.evaluate({...d,parameters:{scalars:args.map(v=>v.exact!)}},objects,kernel);
        }
        if(name.startsWith('PedalVolumeCubic')||name.startsWith('DesmicQuartic')||name.startsWith('ReyeComplex')){
          if(args.length!==1||args[0].dimension!==0&&!(name.startsWith('PedalVolumeCubic')&&args[0].dimension===3))
            throw new DomainError(name.startsWith('Pedal')?'请输入体积或纯数':'λ 需要纯数');
          if(!args[0].exact)return {status:'unsupported',reason:'需要精确实数参数'};
          return construct({...d,parameters:{scalars:[args[0].exact]}},objects);
        }
        if(args.some(v=>v.dimension!==0&&(!(name==='Point'||name==='SphereRadius')||v.dimension!==1)))
          throw new DomainError('坐标和半径接受长度或纯数, 路径参数需要纯数');
        if(objects.some(v=>v.approximate)||args.some(v=>!v.exact)){
          if(!expressions&&name==='SphereRadius'){
            const [s]=d.parameters.scalars??[];
            args.push(q.evalNode(compile('Scalar',[s]).trees[0]));
          }
          return preview(d,objects,args,kernel,measuredRefs,local);
        }
        const scalars=args.map(v=>v.exact!);
        return construct({...d,parameters:name==='Point'?{coordinates:[scalars[0],scalars[1],scalars[2],'1']}:
          {scalars,realChart:d.parameters.realChart,pathDomain:d.parameters.pathDomain}},objects,args);
      }catch(e){
        if(name==='Distance'&&e instanceof FieldLimit)return {status:'unsupported',reason:e.message,precisionLimit:true};
        return {status:e instanceof DomainError?'invalid':'unsupported',reason:e instanceof Error?e.message:String(e)};
      }
    }
  });
}
