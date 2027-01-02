import {intrinsic,intrinsicInputs} from './riemannian/catalog.ts';
import {memberDefinition} from './tetrahedron/members.ts';
import type {ConstructionDefinition,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {ConstructionRegistry,type ToolDescriptor} from '@projective3d/library';
import {basicReference,tools} from './index.ts';
import {differentialCommands} from './differential-tools.ts';
import {dynamicSignature} from './dynamic.ts';
import {expressionKinds} from './expressions.ts';
import {linearInputs,linearOutputs,linearTools} from './linear-expression.ts';
import {matrixInputs} from './matrices.ts';
import {legacyMeasures,legacyTetrahedronTools} from './tetrahedron/index.ts';
import {legacyProjectiveTools} from './projective/index.ts';
import {relationLiterals} from './projective/relation-kind.ts';
import {legacyCubicTools} from './twisted-cubic/index.ts';

export function polygonInputs(d:ConstructionDefinition){
  if(d.parameters.expressions||d.inputs.length<3)throw new Error('至少需要三个顶点');
  return d.inputs.slice(3).map(()=>'point' as const);
}

// Literal and element definitions have no palette entry. The parity test checks
// these and every overload against the complete Worker registry.
const fixed:Record<string,ObjectKind>={
  QuadricSystem:'quadricSystem',System:'pointSet',DeepSystem:'pointSet',ExtendedSystem:'pointSet',LineSection:'pointSet',CurveSection:'pointSet',CubicSection:'pointSet',
  SurfaceSection:'curve',ImplicitPair:'curve',ComplexSection:'curve',HomogeneousCurve:'curve',HomogeneousSurface:'surface',
  BaryCurve:'curve',BarySurface:'surface',BaryImplicitCurve:'curve',BaryImplicitSurface:'surface',
  MatrixSolution:'matrix',Conic:'curve',Vector:'vector',Line:'line',Segment:'segment',Plane:'plane',
  Triangle:'triangle',Tetrahedron:'tetrahedron',Sphere:'sphere',Circle:'circle',Quadric:'quadric',
  Scalar:'scalar',LineFamily:'lineFamily',TwistedCubic:'curve',TriangleCubic:'curve',
  Isoconjugation:'isoconjugation',ComplexQuartic:'surface',SymmetricQuartic:'surface',InterpolatedQuartic:'surface',PivotSeptic:'curve',
  QuadraticComplex:'lineFamily',SimsonEnvelope:'surface',SteinerInversePedal:'surface',IsogonalPlane:'surface',IsogonalLine:'curve',ProjectiveMap:'projectiveMap'
};

function parameters(t:ToolDescriptor):ToolSpecification['expressionInputs']{
  // FaceTriangle uses a fixed face index and its own numeric evaluator.
  if(t.id==='FaceTriangle')return;
  if(intrinsic(t.id))return intrinsicInputs;
  if(t.id==='PolygonArea'||t.id==='Polygon')return polygonInputs;
  if(t.id==='Matrix')return matrixInputs;
  if(differentialCommands.has(t.command))return d=>expressionKinds(d,t.scalars??0);
  return dynamicSignature(t.id,t.scalars)?.expressionInputs;
}
function workerOnly():never{throw new Error('请在数学线程中求值');}

// The host only validates documents, rewiring and personal tool compositions.
// Never retain a descriptor or evaluation closure in its registry.
import {frozenName,frozenKinds} from '@projective3d/library';
import {geometryMemberTools} from './tetrahedron/members.ts';
import {planeLocalSignatures} from './plane-local.ts';
export function createMetadataRegistry(){
  const registry=new ConstructionRegistry();
  registry.memberDefinition=memberDefinition;
  function add(id:string,output:ObjectKind,inputs:readonly ObjectKind[]=[],expressionInputs?:ToolSpecification['expressionInputs']){
    registry.register({reference:basicReference(id),inputs,output,expressionInputs,evaluate:workerOnly,
      guarantee:'dynamic-expression',domain:'Signature',degeneracy:'Worker only'});
  }
  for(const t of [...tools,...legacyMeasures,...legacyTetrahedronTools,...legacyProjectiveTools,...legacyCubicTools])
    add(t.id,t.kind,t.inputs,parameters(t));
  for(const [name,kind] of Object.entries(fixed))add('Fixed'+name,kind);
  for(const name of relationLiterals)add(name,'matrix');
  for(const kind of frozenKinds)add(frozenName(kind),kind);
  linearTools.forEach((name,i)=>add(name,linearOutputs[i],[],linearInputs));
  for(const [id,input,output] of geometryMemberTools)add(id,output,[input]);
  for(const {name,inputs} of planeLocalSignatures)add(name,'point',inputs);
  add('PolygonVertex','point',['polygon']);
  add('PolygonEdge','segment',['polygon']);
  add('SpecialApex','point',['point','point','point']);
  add('PentahedronVertex','point',['pentahedron']);
  add('PentahedronEdge','segment',['pentahedron']);
  add('PentahedronFace','plane',['pentahedron']);
  add('TetrahedronFace','plane',['tetrahedron'],dynamicSignature('TetrahedronFace')?.expressionInputs);
  add('TetrahedronEdge','segment',['tetrahedron'],dynamicSignature('TetrahedronEdge')?.expressionInputs);
  add('TriangleEdge','segment',['triangle'],dynamicSignature('TriangleEdge')?.expressionInputs);
  add('TriangleAngle','scalar',['triangle'],dynamicSignature('TriangleAngle')?.expressionInputs);
  add('TriangleAngleCosine','scalar',['triangle'],dynamicSignature('TriangleAngleCosine')?.expressionInputs);
  add('TrianglePlane','plane',['triangle'],dynamicSignature('TrianglePlane')?.expressionInputs);
  return registry;
}
