export {parameterAtlas,projectiveSeam} from './parameter-atlas.ts';
import {builtinReference,builtinImports} from './builtin.ts';
import {acceptsValue,checkedConstruction} from './numeric/certificate.ts';
export {basicLibrary,builtinReference,builtinImports,builtinDefinitions,doubleSixColors,objectColors,imageSourceId} from './builtin.ts';
import type { ConstructionDefinition, GeometryValue, KernelPort, LibraryImport, ObjectKind, ToolReference, ToolSpecification } from '@projective3d/contracts';

const key = (r: ToolReference) => `${builtinReference(r).package}@${r.version}:${r.name}`;
export class ConstructionRegistry {
  memberDefinition?:(host:Pick<ConstructionDefinition,'id'|'kind'>,key:string)=>ConstructionDefinition|undefined;
  projectMember(host:GeometryValue,key:string,kernel:KernelPort,projectPrefix?:(key:string)=>GeometryValue):GeometryValue{
    const recipe=this.memberDefinition?.({id:'host',kind:host.kind},key);
    const tool=recipe&&this.resolve(recipe.tool);
    if(!tool||!recipe)throw new Error('无法解析特征成员 '+key);
    const prefix=recipe.parameters.inputMembers?.[0];
    if(prefix){
      if(!recipe.name.startsWith(prefix+'.'))throw new Error('无效特征成员路径 '+key);
      host=projectPrefix?projectPrefix(prefix):this.projectMember(host,prefix,kernel);
    }
    if(!acceptsValue({acceptsNumeric:tool.acceptsNumeric},host))throw new Error('特征对象需要精确或通过误差检查的输入');
    const query=host.precision?.mode==='dd'?{...recipe,parameters:{...recipe.parameters,precisionMode:'dd' as const}}:recipe;
    const result=checkedConstruction(tool.evaluate(query,[host],kernel),[host]);
    if(result.status!=='valid')throw new Error(result.reason);
    return result.value;
  }
  private readonly tools = new Map<string, ToolSpecification>();
  private readonly packages = new Map<string, {package:string;version:string}>();
  private readonly literals:ToolSpecification[]=[];
  private imports: readonly LibraryImport[] | null = null;
  get size(){return this.tools.size;}
  register(specification: ToolSpecification) {
    const id = key(specification.reference);
    if (this.tools.has(id)) throw new Error('工具限定名重复');
    this.tools.set(id, specification);
    const {package:pkg,version}=specification.reference;
    const library=pkg+'@'+version;
    if(!this.packages.has(library))this.packages.set(library,{package:pkg,version});
    if(specification.literalFrom&&!specification.inputs.length)this.literals.push(specification);
  }
  setImports(imports:readonly LibraryImport[]|null) {this.imports=imports&&builtinImports(imports);}
  // Keep installation order and return independent records, even when a
  // drawing currently imports only a subset of the registered packages.
  installed():readonly {package:string;version:string}[]{return Array.from(this.packages.values(),entry=>({...entry}));}
  // Package composition resolves an installed dependency without exposing
  // that dependency's commands in the current drawing.
  installedTool(reference:ToolReference){return this.tools.get(key(reference));}
  literalDefinition(source:ConstructionDefinition,value:GeometryValue):ConstructionDefinition|undefined{
    let match:ConstructionDefinition|undefined;
    for(const spec of this.literals){
      if(spec.output!==source.kind||!spec.literalFrom||!this.resolve(spec.reference))continue;
      const parameters=spec.literalFrom(value);
      if(parameters){
        if(match)throw new Error('多个库声明了此对象的独立表示');
        match={...source,inputs:[],parameters,tool:spec.reference};
      }
    }
    return match;
  }
  resolve(reference: ToolReference): ToolSpecification | undefined {
    reference=builtinReference(reference);
    if(this.imports && !this.imports.some(i=>i.package===reference.package && i.version===reference.version))return undefined;
    return this.tools.get(key(reference));
  }
  validate(definitions: readonly ConstructionDefinition[],byId:Pick<ReadonlyMap<string,ConstructionDefinition>,'get'>=new Map(definitions.map(d=>[d.id,d]))) {
    for (const definition of definitions) {
      const members=definition.parameters.inputMembers;
      if(members&&members.length!==definition.inputs.length)throw new Error('特征成员与构造输入不匹配');
      const tool = this.tools.get(key(definition.tool));
      // Missing versions remain as unsupported records; never substitute another version.
      if (!tool) continue;
      if(definition.parameters.expressions&&!tool.expressionInputs)throw new Error('此工具不支持动态表达式');
      const extra=tool.expressionInputs?.(definition)??[];
      const paired=tool.reference.package==='projective3d.basic'&&projectivePairing(tool.reference.name);
      if (tool.output !== definition.kind || (!paired&&tool.inputs.length+extra.length !== definition.inputs.length)) throw new Error('构造类型或参数数量不匹配');
      const kinds:ObjectKind[]=[];
      definition.inputs.forEach((id, index) => {
        const member=members?.[index],parent=byId.get(id);
        const input=member&&parent?this.memberDefinition?.(parent,member):parent;
        if(member&&!input)throw new Error('未知的特征成员 '+member+', 请检查所属对象或升级工具库');
        if(paired){
          if(!input)throw new Error(paired.error);
          kinds.push(input.kind);
          return;
        }
        const isExpr=index>=tool.inputs.length;
        const expected=isExpr?extra[index-tool.inputs.length]:tool.inputs[index];
        if (!compatibleInput(input,expected,tool.reference.name)&&!(isExpr&&expected==='scalar'&&input?.kind==='segment')) throw new Error('构造输入类型不兼容');
      });
      if(paired&&!paired.accepts(kinds))throw new Error(paired.error);
    }
  }
}
// Paired correspondences store two ordered blocks after any explicit carriers.
// Pure plane frames keep their established point or line tool identifiers.
function pairs(plane:boolean,dual:boolean,offset=0){
  const min=plane||dual?4:1,max=plane?4:dual?6:32;
  const opposite=plane?'line':'plane';
  const error=plane?(dual?'四对相关元素须为点到直线或直线到点':'四对对应元素须为同类点或直线'):
    dual?'每一对相关元素须为点到平面, 平面到点或直线到直线':'每一对对应元素须为同类点, 线或平面';
  function accepts(kinds:readonly ObjectKind[],partial=false){
    const n=(kinds.length-offset)/2;
    if(n>max||!partial&&(!Number.isInteger(n)||n<min))return false;
    if(kinds.slice(0,offset).some(k=>k!=='plane'))return false;
    const elements=kinds.slice(offset).map(k=>k==='segment'?'line':k);
    if(elements.some(k=>k!=='point'&&k!=='line'&&(plane||k!=='plane')))return false;
    if(partial)return true;
    if(plane&&!elements.slice(0,n).includes('line'))return false;
    if(plane&&!dual&&!elements.slice(0,n).includes('point'))return false;
    return elements.slice(0,n).every((k,i)=>elements[n+i]===(!dual?k:k==='point'?opposite:k===opposite?'point':'line'));
  }
  return {accepts,error};
}
const collineationPairs=pairs(false,false),correlationPairs=pairs(false,true);
const planeDirect=pairs(true,false),planeDual=pairs(true,true);
const onPlanesDirect=pairs(true,false,2),onPlanesDual=pairs(true,true,2);
export function projectivePairing(id:string){
  switch(id){
    case 'SpatialCorrespondence':case 'CorrespondenceBasis':return collineationPairs;
    case 'SpatialCorrelation':case 'CorrelationBasis':return correlationPairs;
    case 'PlaneCorrespondenceMixed':return planeDirect;
    case 'PlaneCorrespondenceMixedOnPlanes':return onPlanesDirect;
    case 'PlaneCorrelationMixed':return planeDual;
    case 'PlaneCorrelationMixedOnPlanes':return onPlanesDual;
  }
}
export function compatibleKind(actual:ObjectKind|undefined,expected:ObjectKind):boolean{
  return actual===expected||actual==='segment'&&expected==='line'||
    expected==='lieSphere'&&(actual==='sphere'||actual==='plane'||actual==='point');
}
type GeometryInput=Pick<ConstructionDefinition,'kind'>&Partial<Pick<ConstructionDefinition,'tool'>>;
export function equationQuadric(input:GeometryInput|undefined){
  return input?.tool?.package==='projective3d.basic'&&
    (input.kind==='quadric'&&/^(Bary)?ImplicitQuadric$/.test(input.tool.name)||input.kind==='sphere'&&input.tool.name==='ImplicitSphere');
}
// The existing intersection snap receives a native world quadratic form
// for recognized equations. Do not relax unrelated surface-only tools.
export function compatibleInput(input:GeometryInput|undefined,expected:ObjectKind,tool:string){
  return compatibleKind(input?.kind,expected)||tool==='IntersectLineSurface'&&expected==='surface'&&equationQuadric(input);
}
export {PlaneFilter} from './plane-members.ts';
export * from './numeric/frozen.ts';
export { compute, output, guarded, precisionLimit } from './geometry.ts';
export * from './extension.ts';
export {parsePolynomial,samplePolynomialMap,constructionLimits,sparseConstructionLimits,type PolynomialTerm} from './polynomial.ts';
export {mapTool,parameterPreview} from './homogeneous-map.ts';
export {curveImage} from './curve-image.ts';
export {implicitTools,sectionTools,locus,implicitQuadric,implicitPreview,systemPreview,previewPolynomial} from './algebra.ts';
export {perturbationCover,verifyPerturbationCover} from './perturbation-cover.ts';
export {conicEquationLabel,inferredEquation,inferredEquationNames,inferredEquationTools} from './equation-type.ts';
export {conicProfile} from './conic-profile.ts';
export {surfaceCell,surfaceTriangle} from './parameter-refinement.ts';
export {refineSurfaceStrips} from './surface-strips.ts';
export {localParameterMesh} from './parameter-local.ts';
export {rationalPatch} from './parameter-patch.ts';
export {sumTerms} from './polynomial.ts';
export {surfaceResolution} from './sampling.ts';
export {sampleField} from './contour.ts';
export * from './frame-symbols.ts';
export {affineWeight,checkedFrame,displayVertices,displayEquation,displayFraction} from './coordinate-frame.ts';
export {selectionRelations,type SelectionRelation} from './selection-relations.ts';
export {numeric} from './polynomial.ts';
export {previewField} from './preview-pullback.ts';
export {worldEquation,splitEquations,cachedPreviewSupport,previewSupport} from './common-surface.ts';
export {sampler,projectiveSample,biprojectiveSample} from './homogeneous-map.ts';
export {closestCubic,cubicPreview} from './cubic-preview.ts';
export {imageEvaluator} from './locus-image.ts';
export {conicResult,conicPreview,numericConicResult,type NumericConicChart} from './conic-preview.ts';
export {quadricCoefficients,rememberQuadricTangent} from './conic-components.ts';
export {sampleProjectiveCubic} from './rational-cubic.ts';
export {numericPaths} from './numeric-path.ts';
export {numericParameter} from './numeric-parameter.ts';
export {rationalForm,type AlgebraMode} from './rational-form.ts';
export {fraction,plus,times,parseTerms,coefficient,type Rational} from './polynomial.ts';
export {divide,difference,encode,zero} from './roots.ts';
export * as univariate from './roots.ts';
export {study,type StudyMode,type StudyRequest,type StudyReport} from './research.ts';
export {equationsOf,affinePolynomial} from './solutions.ts';
export {Ring,withRingBudget} from './ideal.ts';
export {isolatedNonRealDisks,certifiedNonRealDisks,refineNonRealDisk,type RootDisk} from './isolated-disks.ts';
export {IsolatedComplexField,type IsolatedParameter,type IsolatedExpression} from './isolated-complex-field.ts';
export {rationalOrbits} from './selected-factor.ts';
export {quadraticPairs} from './complex-quadratic.ts';
export type {Polynomial} from './polynomial.ts';
export {certifiedBasis,certifiedNormalForm,verifyBasis,discriminant,type BasisCertificate} from './ag-basis.ts';
export {changeVariables,reframeIdeal} from './ag-change.ts';
export {inverseFrame,frameMatrix,hasFrameShape} from './coordinate-frame.ts';
export {affineChart,eliminateIdeal,homogeneousIdeal,intersectIdeals,projectiveClosure,saturateIdeal,type EliminationStep} from './ag-closure.ts';
export {projectiveInvariants,bezout,localLength,reducedHypersurface,standardBoxes} from './ag-invariants.ts';
export {supportParameter} from './trace-quotient.ts';
export {localAt,tangentCone,singularIdeal} from './ag-local.ts';
export {finiteRationalPoints} from './ag-rational-points.ts';
export {idealGenerator} from './ag-input.ts';
export {formalExpression,formalChain,printFormalChain} from './formal-expression.ts';
export {linearFactors} from './linear-factors.ts';
export {quadricProducts} from './quadric-products.ts';
export {numericQuadricPairPreview} from './quadric-pair-preview.ts';
export {complexSectionPoint,complexCoordinates} from './complex-roots.ts';
export {factorForm,divideForm,type FormFactors} from './form-factors.ts';
export {absoluteFactors} from './form-factors-absolute.ts';
export {SelectedComplexField} from './selected-complex.ts';
export {CoefficientField,selectedField,path,equationOf,parseEquation,restrictPath} from './equations.ts';
export {joinProductWitness,joinSelectedWitness} from './selected-join.ts';
export {sectionResult,exactCrossings,exactSectionPoint} from './algebra.ts';
export {surfaceSection} from './surface-section.ts';
export {intersectEquations,solveIdeal} from './solutions.ts';
export {primaryDecomposition,type Decomposition} from './primary-ideal.ts';
export {intersectionScheme,parameterIntersectionScheme,type IntersectionScheme} from './intersection-scheme.ts';
export {triangularDecomposition,type TriangularDecomposition} from './triangular-ideal.ts';
export {verifyPointIsolation,isolatedComplexPoint} from './complex-isolation.ts';
export {verifyProductIsolation,isolatedProductPoint} from './complex-product.ts';
export {rankRootZero,rankStrata,sparseRankStrata} from './rank-strata.ts';
export {sparseElimination} from './sparse-elimination.ts';
export {MatrixSnapshot,scalarStorage,matrixSlotBytes} from './matrix-snapshot.ts';
export {denseSymbolic} from './dense-symbolic.ts';
export {multiRankProfile} from './multi-rank.ts';
export {polynomialMatrix} from './polynomial-matrix.ts';
export {locateAttachment} from './numeric-attachment.ts';
export {radialAttachment} from './numeric-projection.ts';
export type {FlowChart,FlowResult,FlowSample} from './riemannian/flow-types.ts';
export {flowValue,worldPoint,worldVector,flowNorm,tangentInput,polarNet} from './riemannian/expmap.ts';
export {checkRationalIncidence,implicitResidual} from './riemannian/implicit-incidence.ts';
export {solveTransport} from './riemannian/transport.ts';
export {FlowTape} from './riemannian/flows-tape.ts';
export {numericCut} from './riemannian/cut-locus.ts';
export {conjugatePoints,geodesicRay} from './riemannian/conjugate.ts';
export {solveJacobi} from './riemannian/jacobi.ts';
export {solveGeodesic} from './riemannian/geodesic.ts';
export {OdeSolver,DensePath,type OdeOptions,type OdeProblem,type OdeResult,type DenseStep} from './numeric/ode.ts';
export {ScalarPool} from './numeric/dd.ts';
export {ball,ballBinary,ballPower,ballSum,ballUnary,ballAtan2,ballHypot,decimalBall,scalarReplay,type NumericBall} from './numeric/ball.ts';
export {JetProgram,type JetInstruction,type JetOrder} from './numeric/jet-program.ts';
export {dd,ddAdd,ddSub,ddMul,ddDiv,ddSqrt,ddAtan2,ddUnary,type DD} from './numeric/dd.ts';
export {numericCertificate,propagateCertificate,validPrecision,acceptsValue,checkedValue,checkedConstruction,represented} from './numeric/certificate.ts';
export {brent,brentDD} from './numeric/brent.ts';
export {assertSameTangentSpace,tensorProduct,contractTensor,raiseIndex,lowerIndex,metricLength,metricAngle,transformChart} from './riemannian/tensor.ts';
export {type MetricEvaluation,validatedInverse,inverseDiagnostics} from './riemannian/metric.ts';
export {sectionalCurvature,curvatureFromMetric} from './riemannian/curvature.ts';
export {type ChartTransition,chartTransitionAt,stereographicAtlas,validateLattice,deckTransform,reduceLattice,shouldSwitchChart} from './riemannian/atlas.ts';
export {solveDD,symmetricEigen3DD,qrDD} from './numeric/linear-dd.ts';
export {symmetric as tetraPermutations,alternating as tetraEvenPermutations,permute as permuteTetra,
  even as evenTetra,compose as composeTetra} from './permutations.ts';
export {screenSurfaceSheets} from './surface-sheets.ts';
export {planeComponents} from './plane-components.ts';

export {packWeightLift,unpackWeightLift} from './homogenize.ts';
export {liftedPerturbationCandidate} from './power-perturbation.ts';
