export {tetraDirections} from './projective/infinity-tetra.ts';
export {infinityDirections} from './projective/infinity-sections.ts';
export type {Report as AlgebraicReport} from './algebraic-diagnostics.ts';
export {inspectAlgebraic} from './algebraic-diagnostics.ts';
export {isolatedCubicConfiguration} from './fano-isolated.ts';
export {isolatedCubicMember,verifyIsolatedCubicMember} from './fano-member.ts';
export {cuspidalCubicConfiguration,nodalCubicConfiguration} from './fano-node.ts';
export {svdSmall} from './numeric-fit.ts';
import {evaluateCompletePentahedron,evaluatePentahedronPart} from './pentahedron-tools.ts';
import {registerPolygonTools} from './polygon.ts';
import {registerPolytopePoints} from './polytopePoints.ts';
import {uniqueParts} from '@projective3d/contracts';
import {registerGeometryMembers} from './geometry-members.ts';
import {registerPlaneLocal} from './plane-local.ts';
export {inspectPlaneLocal} from './plane-local.ts';
import {registerFaceRegions} from './faceRegions.ts';
export {pentahedronCells,sameRing} from './faceRegions.ts';
import {evaluateApex,numericApex} from './special-apex-tool.ts';
import {quadraticApex,specialKinds,type SpecialKind} from './special-apex.ts';
import {automaticName} from './commands.ts';
export {specialKind,checkedApex} from './special-apex-tool.ts';
export {specialLocus,specialKinds,type SpecialKind} from './special-apex.ts';
import {memberDefinition} from './tetrahedron/members.ts';
export {memberKeys,memberDefinition,normalizeMemberKey,resolveMember,bindMembers} from './tetrahedron/members.ts';
import {polygonInputs} from './metadata.ts';
import {numericalPolygon} from './numeric-centers.ts';
export {createMetadataRegistry} from './metadata.ts';
import {registerModules,modules} from './builtins.ts';
import {RegionRegistry} from './section-region.ts';
import {tools as coreTools,toolCandidates as coreCandidates,resolveTool as resolve, type ToolDescriptor} from './catalog.ts';
import {matrixAware,linearBranch} from './symbolic-matrices.ts';
import {attachedPoint} from './attached.ts';
export {curveSeed} from './curve-attachment.ts';
import {angleTools,axisCircle,bisectorTools} from './metric-tools.ts';
export {locusDrivers} from './locus-drivers.ts';
import {differentialCommands,differentialInputs} from './differential-tools.ts';
export {differentialCommands} from './differential-tools.ts';
import {registerDifferential} from './differential.ts';
import {registerLocus} from './locus.ts';
import {matrixTool} from './matrices.ts';
export {matrixCells} from './matrices.ts';
export {relationKind,rangeEndpoint} from './projective/relation-kind.ts';
import {registerIndependentTools} from './independent.ts';
export {detachLabel,detachRestriction,independentDefinition} from './independent.ts';
import type { ConstructionDefinition, GeometryValue, IntersectionEvaluation, HomogeneousInput, KernelPort, KernelRequest, ObjectKind, ToolReference, ToolSpecification } from '@projective3d/contracts';
import { curveImage,equationOf,implicitPreview,parameterPreview,surfaceResolution, ConstructionRegistry, registerGeometryTools, guarded, compute, output,tetrahedronFaces } from '@projective3d/library';
import {dynamic} from './dynamic.ts';
export {dynamic as dynamicTool,expressionTools} from './dynamic.ts';
export {readableExpressions} from './expressions.ts';
import {registerLinear} from './linear-expression.ts';
import { algebraTools, vectorTools, matrixOperations, linearBranches, BASIC_IMPORT, symmetries } from './catalog.ts';
export {symmetryAction} from './symmetry.ts';
import {spherical} from './catalog.ts';
export {sphericalAliases,previewSphereCircle} from './spherical.ts';
import {parsePolynomial} from './polynomial.ts';
export { orderedInputs, objectColors, BASIC_IMPORT,kindNames,toolSignature,unifiedTools } from './catalog.ts';
export type { ToolDescriptor,ToolGroup } from './catalog.ts';
export { parseCommand, buildDefinition, automaticName } from './commands.ts';
export {correspondenceNames,correspondenceVertices,type CorrespondenceNaming} from './construction-names.ts';

export const tools:readonly ToolDescriptor[]=[...coreTools,...modules];
const byId=new Map(tools.map(t=>[t.id,t]));
export const descriptor=(id:string)=>byId.get(id);
export function resolveTool(command:string,inputs:readonly ConstructionDefinition[],scalarCount:number,available=tools){
  return resolve(command,inputs,scalarCount,available);
}
function candidates(id:string){
  if(id==='OrientedSphere')return modules.filter(t=>t.command===id&&t.id!=='PointSphere');
  if(id==='SphereMember')return [descriptor(id)!];
  if(differentialCommands.has(id))return tools.filter(t=>t.command===id&&differentialInputs(t));
  if(id==='Line')return [...coreCandidates(id),descriptor('LineDirection')!];
  const matches=modules.filter(t=>t.command===id);
  if(id==='EllipticQuartic')return [...coreCandidates(id),...matches];
  if(matches.length)return matches;
  const core=coreCandidates(id);
  return core.length?core:modules.filter(t=>t.id===id);
}
// The built-in catalog is fixed. Never retain arbitrary identifiers from
// user input. Return a copy so callers can reorder candidates locally.
const candidateLists=new Map<string,readonly ToolDescriptor[]>();
export function toolCandidates(id:string){
  const known=candidateLists.get(id);
  if(known)return known.slice();
  const choices=candidates(id);
  if(choices.length)candidateLists.set(id,choices.slice());
  return choices;
}
export const basicReference = (name: string): ToolReference => ({ package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name });
function finiteRealEndpoints(kernel: KernelPort, points: readonly HomogeneousInput[]) {
  for (const point of points) {
    const information = compute(kernel, { protocolVersion: 1, op: 'point', point }) as { reality: string; location: string };
    if (information.reality !== 'real' || information.location !== 'finite') throw { status: 'unsupported', reason: 'Segment requires finite real endpoints' };
  }
}

function spec(name: string, kind: ObjectKind, inputs: ObjectKind[], evaluate: ToolSpecification['evaluate'], domain: string, degeneracy: string): ToolSpecification {
  return dynamic({ reference: basicReference(name), output: kind, inputs, evaluate, domain, degeneracy, guarantee: 'exact-supported-field' });
}
export function createBasicRegistry(): ConstructionRegistry {
  const registry = new RegionRegistry();
  registry.memberDefinition=memberDefinition;
  registry.register({reference:basicReference('SpecialApex'),output:'point',inputs:['point','point','point'],
    evaluate:evaluateApex,retryNumeric:numericApex,acceptsNumeric:true,guarantee:'dynamic-expression',
    domain:'Finite Euclidean base triangle',degeneracy:'Unresolved base or coplanar apex'});
  registerIndependentTools(registry);
  registerPolygonTools(registry);
  registerPolytopePoints(registry);
  registerFaceRegions(registry);
  registerGeometryMembers(registry);
  registerPlaneLocal(registry);
  registry.register(spec('CompletePentahedron','pentahedron',Array(7).fill('point'),evaluateCompletePentahedron,
    'Four independent vertices and three distinct edge points','Coincident or dependent planes'));
  registerLocus(registry);
  registerDifferential(registry);
  registry.register(matrixTool);
  for(const t of linearBranches)registry.register({...spec(t.id,t.kind,[...t.inputs],linearBranch,
    'Ordered real critical parameters of a one-variable linear problem','Undefined at poles or absent slots'),acceptsSymbolic:true});
  for(const name of ['MatrixRealPart','MatrixImaginaryPart','RealBlock','RealBlockBudget'])
    registry.register(matrixAware(spec(name,'matrix',['matrix'],()=>{throw new Error('需要矩阵');},
      'Real and imaginary parts in the standard real structure','Same shape, doubled for the real block form')));
  registerLinear(registry);
  registry.register(matrixAware(spec('MatrixSubstitute','matrix',['matrix','scalar'],()=>({status:'invalid',reason:'请指定含自由符号的矩阵'}),'Symbolic matrix substitution','Existing symbol required')));
  for(const name of ['PointOnSphere','PointOnSphereChart','PointOnCircle','PointOnQuadric','PointOnCurve','PointOnSurface']){
    registry.register({reference:basicReference(name),inputs:[...descriptor(name)!.inputs],output:'point',domain:'Regular real locus',
      degeneracy:'Numerical projection unavailable',guarantee:'dynamic-expression',acceptsPreview:true,acceptsNumeric:true,evaluate:attachedPoint});
  }
  registry.register({...spec('PolygonArea','scalar',['point','point','point'],guarded((_d,inputs,kernel)=>
    inputs.some(v=>v.approximate)?numericalPolygon(inputs,kernel):
    output(kernel,compute(kernel,{protocolVersion:1,op:'construct',tool:'PolygonArea',points:inputs.map(p=>p.coordinates!)}) as GeometryValue)
  ),'Ordered finite real coplanar polygon','Absolute algebraic area'),
  acceptsNumeric:true,expressionInputs:polygonInputs});
  // Give each overload its own kernel operation, keeping Vector(...) as the public command.
  registerGeometryTools(registry,[...vectorTools,...matrixOperations].map(t=>({...t,library:BASIC_IMPORT,command:t.id,description:t.description??t.label})),t=>matrixAware(dynamic(t)));
  registerGeometryTools(registry,algebraTools,dynamic);
  registerGeometryTools(registry,[...angleTools,...bisectorTools,axisCircle].map(t=>({
    ...t,command:t.id,library:BASIC_IMPORT,description:t.description??t.label
  })),dynamic);
  registerGeometryTools(registry,symmetries,dynamic);
  registerGeometryTools(registry,spherical,dynamic);
  registry.register(spec('Symbol','scalar',[],d=>({
    status:'valid',value:{kind:'scalar',points:[],symbolic:{tree:{op:'symbol',id:d.id},ids:[d.id]}},display:[]
  }),'Free real scalar','No numeric value until substitution'));
  for(const name of ['Complex','Re','Im','Conjugate','AbsSquared','Scalar','Substitute','Slider','Distance','Simplify','Expand','Factor']){
    registry.register(matrixAware(spec(name,'scalar',[...descriptor(name)!.inputs],()=>{throw new Error('缺少数值参数');},'Real scalar expressions and finite real point coordinates','Respect domains and dimension checks')));
  }
  for(const [name,kind]of [['Curve','curve'],['Surface','surface']] as const){registry.register({...spec(name,kind,[],(definition,_,kernel)=>{
    const parameters=definition.parameters.scalars??[];try{const polynomials=parameters.slice(0,3).map(e=>parsePolynomial(e,kind==='curve'?['t']:['u','v']));if(polynomials.length!==3)throw new Error('需要三个坐标多项式');
      const value:GeometryValue={kind,points:[],...(kind==='curve'&&curveImage(polynomials)),parameterMap:{field:'C',variables:kind==='curve'?['t']:['u','v'],polynomials,realPlotRanges:parameters.slice(3)}};
      return parameterPreview(definition,value,kernel);
    }catch(error){return{status:'unsupported',reason:error instanceof Error?error.message:String(error)};}
  },'Exact rational polynomial map over C; finite real plotting interval','Display sampling does not certify image topology'),guarantee:'dynamic-expression'});}
  registry.register(spec('Point', 'point', [], guarded((definition, _, kernel) => {
    if (!definition.parameters.coordinates) return { status: 'unsupported', reason: '缺少齐次坐标' };
    const result = compute(kernel, { protocolVersion: 1, op: 'point', point: definition.parameters.coordinates }) as { coordinates: HomogeneousInput };
    return output(kernel, { kind: 'point', coordinates: result.coordinates, points: [result.coordinates] });
  }), 'Supported complex quadratic towers, nonzero homogeneous vector', 'All-zero: undefined'));
  registry.register(spec('Midpoint', 'point', ['point','point'], guarded((_, inputs, kernel) => {
    const result = compute(kernel, { protocolVersion: 1, op: 'midpoint', a: inputs[0].coordinates!, b: inputs[1].coordinates! }) as { coordinates: HomogeneousInput };
    return output(kernel, { kind: 'point', coordinates: result.coordinates, points: [result.coordinates] });
  }), 'Supported complex quadratic towers, affine chart W!=0', 'Infinity input: undefined'));
  for(const name of ['CircleCenter','SphereCenter']){
    registry.register(spec(name,'point',[...descriptor(name)!.inputs],guarded((_,[carrier],kernel)=>{
      const center=carrier.center;
      if(!center)return {status:'unsupported',reason:'载体缺少精确中心'};
      return output(kernel,{kind:'point',coordinates:center,points:[center]});
    }),'Exact center in the world affine chart','Requires an exact center'));
  }
  registry.register(spec('Segment', 'segment', ['point','point'], guarded((_, inputs, kernel) => {
    const points = [inputs[0].coordinates!, inputs[1].coordinates!] as const;
    finiteRealEndpoints(kernel, points);
    compute(kernel, { protocolVersion: 1, op: 'line', line: points, normalize:false });
    return output(kernel, { kind: 'segment', points,extent:_.parameters.extent??'segment' });
  }), 'Two distinct finite real points in W!=0', 'Coincident points: non-unique; nonreal/infinite endpoints: unsupported'));
  registry.register(spec('Plane', 'plane', ['point','point','point'], guarded((_, inputs, kernel) => {
    const points = inputs.map(input => input.coordinates!) as [HomogeneousInput, HomogeneousInput, HomogeneousInput];
    const result = compute(kernel, { protocolVersion: 1, op: 'plane-through', points }) as { coordinates: HomogeneousInput };
    return output(kernel, { kind: 'plane', coordinates: result.coordinates, points });
  }), 'Three noncollinear supported exact points; finite triangle is a view patch only', 'Collinear points: non-unique'));
  for(const name of ['Line','Ray'] as const)registry.register(spec(name,'line',['point','point'],guarded((definition,inputs,kernel)=>{
    const points=[inputs[0].coordinates!,inputs[1].coordinates!] as const;compute(kernel,{protocolVersion:1,op:'line',line:points,normalize:false});
    if(name==='Ray')finiteRealEndpoints(kernel,points);
    return output(kernel,{kind:'line',points,extent:definition.parameters.extent??(name==='Ray'?'ray':'line')});
  }),'Two distinct projective points; ray requires finite real points','Coincident: non-unique'));
  const elliptic=descriptor('EllipticQuartic')!;
  registry.register(spec(elliptic.id,'curve',[...elliptic.inputs],guarded((d,inputs,kernel)=>{
    const pair=compute(kernel,{protocolVersion:1,op:'construct',tool:elliptic.id,
      points:inputs.map(p=>p.coordinates!)}) as NonNullable<GeometryValue['coefficients']>[];
    if(pair.some(row=>row.some(z=>typeof z!=='string'&&z[1]!=='0')))
      return {status:'unsupported',reason:'当前仅支持可用实系数表示的二次曲面束'};
    const equations=pair.map(coefficients=>equationOf({kind:'quadric',points:[],coefficients},true));
    // A smooth complete intersection certifies coprimality independently of the preview.
    return implicitPreview({kind:'curve',points:[],equations,ellipticQuartic:true,split:{status:'coprime'}},
      surfaceResolution(d,36),d.appearance?.bounds,kernel);
  }),'Eight independent point constraints, real pencil','Reject rank loss and singular intersections'));
  const additions=['SpherePower','CommonPerpendicular','CommonPerpendicularFoot','RadicalPlane','RadicalAxis','RadicalCenter','HomothetyCenter','PointOnLine','PointOnPlane','PlanePointLine','PlaneLines','SphereCenterPoint','SphereFourPoints','SphereRadius','SphereCircles','CircleThreePoints','CircleCenterPointPlane','IntersectSpherePlane','IntersectSpheres','IntersectLines','IntersectLinePlane','IntersectPlanes','IntersectLineSphere','IntersectLineCircle','IntersectCirclePlane','IntersectLineQuadric','QuadricPoints','QuadricLines','Foot','PerpendicularLinePlane','PerpendicularLineLine','ParallelLine','PerpendicularPlanePointLine','PerpendicularPlaneLinePlane','ParallelPlane'];
  for(const name of [...additions,'CircleCenterPointTriangle']){const meta=descriptor(name)!;registry.register(spec(name,meta.kind,[...meta.inputs],guarded((definition,inputs,kernel)=>{
    const points:HomogeneousInput[]=[],lines:[HomogeneousInput,HomogeneousInput][]=[],planes:HomogeneousInput[]=[];
    for(const input of inputs){if(input.kind==='point')points.push(input.coordinates!);else if(input.kind==='line'||input.kind==='segment')lines.push(input.points as [HomogeneousInput,HomogeneousInput]);else if(input.kind==='plane'||input.kind==='triangle')planes.push(input.coordinates!);}
    const scalars=definition.parameters.scalars??[];
    const spheres=inputs.filter(i=>i.kind==='sphere').map(i=>({center:i.center!,radiusSquared:i.radiusSquared!}));
    const circles=inputs.filter(i=>i.kind==='circle').map(i=>({center:i.center!,radiusSquared:i.radiusSquared!,plane:i.plane!}));
    const quadric=inputs.find(i=>i.kind==='sphere'||i.kind==='quadric');
    const paths=inputs.filter(i=>i.kind==='line'||i.kind==='segment');
    const request:KernelRequest={protocolVersion:1,op:'construct',tool:name==='CircleCenterPointTriangle'?'CircleCenterPointPlane':name,points,lines,planes,scalars,circles,spheres,coefficients:quadric?.coefficients,extent:paths[0]?.extent,secondExtent:paths[1]?.extent};
    if(['IntersectLineSphere','IntersectLineCircle','IntersectCirclePlane','IntersectLineQuadric'].includes(name)){
      const intersection=compute(kernel,{...request,includeSolutions:true}) as IntersectionEvaluation;
      if(intersection.selectionState!=='selected')return{status:'invalid',reason:intersection.selectionState==='merged'?'两个分支已合并, 使用分支 1, 重数为 2':intersection.selectionState==='outside-domain'?'交点在线段或射线的范围外':'没有此分支的交点',intersection};
      return {...output(kernel,intersection.selected!),intersection};
    }
    let value:GeometryValue;
    if(name==='PointOnPlane'||name==='PointOnLine'){
      const parent=inputs[0];
      const basis=definition.parameters.realChart?parent.realPatch??parent.points:parent.points;
      if(definition.parameters.realChart&&!parent.realPatch&&basis.some(p=>p.some(z=>typeof z!=='string'&&z[1]!=='0')))
        return {status:'invalid',reason:'载体没有可用的实仿射坐标'};
      value=compute(kernel,name==='PointOnPlane'
        ?{...request,tool:'PointOnPatch',points:basis,planes:[]}
        :{...request,lines:[[basis[0],basis[1]]],extent:parent.extent??'line'}) as GeometryValue;
    }
    else value=compute(kernel,request) as GeometryValue;
    if(name==='PlanePointLine')value={...value,points:[inputs[1].points[0],inputs[1].points[1],inputs[0].coordinates!]};
    if(value.kind==='line')value={...value,extent:definition.parameters.extent??'line'};
    return output(kernel,value);
  }),'Supported complex quadratic towers, explicit standard affine/Euclidean context; see tool documentation','Exact rank/domain checks; reject nonunique or unsupported input'));}
  // Depend on the ordered tetrahedron itself. A frame, a detached solid and
  // a tetrahedron whose individual face objects were deleted all work alike.
  registry.register(spec('PerpendicularLineTetrahedron','line',['point','tetrahedron'],guarded((d,[point,tetra],kernel)=>{
    const args=d.parameters.scalars;
    if(args?.length!==1||!/^[1-4]$/.test(args[0]))return {status:'invalid',reason:'所对顶点的序号须为 1 至 4'};
    const points=tetrahedronFaces[Number(args[0])-1].map(i=>tetra.points[i]) as [HomogeneousInput,HomogeneousInput,HomogeneousInput];
    const face=compute(kernel,{protocolVersion:1,op:'plane-through',points}) as {coordinates:HomogeneousInput};
    const value=compute(kernel,{protocolVersion:1,op:'construct',tool:'PerpendicularLinePlane',
      points:[point.coordinates!],planes:[face.coordinates]}) as GeometryValue;
    return output(kernel,{...value,extent:'line'});
  }),'Point and the plane opposite a numbered vertex','Requires a finite point and a well-defined plane normal'));
  registry.register(spec('Tetrahedron', 'tetrahedron', ['point','point','point','point'], guarded((_, inputs, kernel) => {
    const points = inputs.map(input => input.coordinates!) as [HomogeneousInput, HomogeneousInput, HomogeneousInput, HomogeneousInput];
    compute(kernel, { protocolVersion: 1, op: 'tetrahedron', points });
    return output(kernel, { kind: 'tetrahedron', points });
  }), 'Four independent supported exact projective points', 'Coplanar vertices: undefined'));
  for (const [name, kind, count, owner] of [['TetrahedronEdge','segment',2,'tetrahedron'], ['TetrahedronFace','plane',3,'tetrahedron'], ['TriangleEdge','segment',2,'triangle']] as const) {
    registry.register(spec(name, kind, [owner], guarded((definition, inputs, kernel) => {
      const indices = definition.parameters.indices;
      if (!indices || indices.length !== count || indices.some(i => !Number.isInteger(i) || i < 0 || i >= inputs[0].points.length) || new Set(indices).size !== count)
        return { status: 'unsupported', reason: owner==='triangle'?'三角形边的顶点序号无效':'四面体元素索引无效' };
      const points = indices.map(i => inputs[0].points[i]);
      if (kind === 'segment') { finiteRealEndpoints(kernel, points); compute(kernel, { protocolVersion: 1, op: 'line', line: points as [HomogeneousInput,HomogeneousInput], normalize:false }); }
      const value: GeometryValue = kind === 'plane'
        ? { kind, points, coordinates: (compute(kernel, { protocolVersion: 1, op: 'plane-through', points: points as [HomogeneousInput,HomogeneousInput,HomogeneousInput] }) as { coordinates: HomogeneousInput }).coordinates }
        // Files predating explicit edge domains may have points on the
        // extension. Only newly bounded edges opt into interval checks.
        : { kind, points,extent:owner==='triangle'?'segment':definition.parameters.extent };
      return output(kernel, value);
    }), 'Indexed element of a valid '+owner, 'Invalid upstream: blocked'));
  }
  for(const [name,cosine] of [['TriangleAngle',false],['TriangleAngleCosine',true]] as const){
    registry.register(spec(name,'scalar',['triangle'],guarded((definition,[tri],kernel)=>{
      const i=Number(definition.parameters.scalars?.[0])-1;
      if(!Number.isInteger(i)||i<0||i>2||tri.points.length!==3)
        return {status:'invalid',reason:'三角形内角的顶点序号应为 1 至 3'};
      const [a,b,c]=tri.points;
      const order=[[b,a,c],[a,b,c],[a,c,b]][i] as [HomogeneousInput,HomogeneousInput,HomogeneousInput];
      const value=compute(kernel,{protocolVersion:1,op:'construct',tool:'Angle',points:order}) as GeometryValue;
      if(!cosine)return output(kernel,value);
      const exact=value.scalar?.angleCosine;
      if(!exact)return {status:'unsupported',reason:'无法提取该内角的精确余弦'};
      return output(kernel,{kind:'scalar',points:[],scalar:exact,approximate:exact.exact===undefined});
    }),'Interior angle of a valid triangle','Invalid upstream: blocked'));
  }
  registry.register(spec('TrianglePlane','plane',['triangle'],guarded((_,[tri],kernel)=>{
    if(tri.points.length!==3||!tri.coordinates)return {status:'invalid',reason:'三角形所在平面无效'};
    return output(kernel,{kind:'plane',points:tri.points,coordinates:tri.coordinates});
  }),'Supporting plane of a valid triangle','Invalid upstream: blocked'));
  for(const [part,kind] of [['Vertex','point'],['Edge','segment'],['Face','plane']] as const)
    registry.register(spec('Pentahedron'+part,kind,['pentahedron'],evaluatePentahedronPart,
      'Indexed element of a complete pentahedron','Invalid index or unsupported joint field'));
  registerModules(registry);
  return registry;
}

export function pointDefinition(id: string, name: string, coordinates: HomogeneousInput): ConstructionDefinition {
  return { id, name, kind: 'point', tool: basicReference('Point'), inputs: [], parameters: { coordinates } };
}
export function specialDefinitions(kind:SpecialKind,base:readonly ConstructionDefinition[],existing:readonly ConstructionDefinition[],frameId?:string){
  if(!specialKinds.includes(kind)||base.length!==3||new Set(base.map(d=>d.id)).size!==3||base.some(d=>d.kind!=='point'))
    throw Error('请选择三个不同的底面顶点');
  const t=kind==='equifacial'||kind==='trirectangular'?'1':'0.5';
  const apex:ConstructionDefinition={id:crypto.randomUUID(),name:automaticName('point',existing,frameId),kind:'point',
    tool:basicReference('SpecialApex'),inputs:base.map(p=>p.id),parameters:{scalars:quadraticApex(kind)?[kind,t,'2']:[kind,t]}};
  const tetra=tetrahedronDefinitions(crypto.randomUUID(),automaticName('tetrahedron',existing),[...apex.inputs,apex.id]);
  return uniqueParts(existing,[apex,...tetra]);
}
export function tetrahedronDefinitions(id: string, name: string, vertices: readonly string[]): ConstructionDefinition[] {
  if (vertices.length !== 4) throw new Error('需要四个顶点');
  return [
    { id, name, kind: 'tetrahedron', tool: basicReference('Tetrahedron'), inputs: vertices, parameters: {} },
    ...tetrahedronParts(id,name)
  ];
}
export function tetrahedronParts(id:string,name:string):ConstructionDefinition[]{
  return [
    ...[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]].map((indices, i): ConstructionDefinition => ({ partMode:'auto',id: `${id}-edge-${i}`, name: `${name}.a${indices[0]+1}${indices[1]+1}`, kind: 'segment', tool: basicReference('TetrahedronEdge'), inputs: [id], parameters: { indices, extent:'segment' } })),
    ...tetrahedronFaces.map((indices, i): ConstructionDefinition => ({ partMode:'auto',id: `${id}-face-${i}`, name: `${name}.f${i+1}`, kind: 'plane', tool: basicReference('TetrahedronFace'), inputs: [id], parameters: { indices } })),
  ];
}

export function triangleEdges(id:string,name:string):ConstructionDefinition[]{
  // The side opposite vertex i is also the side measured by TriangleSide(T,i).
  return [[1,2],[2,0],[0,1]].map((indices,i)=>({
    partMode:'auto',id:`${id}-edge-${i}`,name:`${name}.a${Math.min(indices[0],indices[1])+1}${Math.max(indices[0],indices[1])+1}`,kind:'segment',tool:basicReference('TriangleEdge'),
    inputs:[id],parameters:{indices,extent:'segment'}
  }));
}

export {formulaText,splitArguments} from './formula.ts';
export {constructionFormula,derivable,expandable,expandConstruction,termText} from './derive.ts';
