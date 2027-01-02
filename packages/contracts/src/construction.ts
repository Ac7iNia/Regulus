import type { ExactComplexInput, HomogeneousInput, KernelRequest, KernelResponse } from './kernel';
import type { DisplayVector3 } from './index';

export type ObjectKind = 'metric' | 'tensor' | 'movingFrame' | 'list' | 'matrix' | 'projectiveMap' | 'isoconjugation' | 'vector' | 'point' | 'line' | 'segment' | 'plane' | 'sphere' | 'quadric' | 'circle' | 'curve' | 'surface' | 'triangle' | 'polygon' | 'tetrahedron' | 'pentahedron' | 'pointSet' | 'scalar' | 'lineFamily' | 'kleinQuadric' | 'lieSphere' | 'sphereFamily' | 'quadricSystem';

export interface SphereSettings {
  readonly mode?:'point'|'contact'|'radius';
  readonly base?:string;
  readonly pole?:number;
  readonly radius?:number;
  readonly hidden?:readonly string[];
}
/** Intersection of the real Lie quadric with the span of basis. Inertia is
 * ordered positive, negative, radical. Solutions are homogeneous Lie rows. */
export interface SphereFamilyData {
  readonly type:'pencil'|'series'|'congruence'|'complex'|'finite'|'empty'|'all';
  readonly basis:readonly (readonly number[])[];
  readonly signature:readonly [number,number,number];
  readonly solutions?:readonly (readonly number[])[];
  readonly residual:number;
  readonly condition:number;
  readonly unions?:true;
  /** Sparse representatives for the drawing only. Not a basis or roots. */
  readonly sampleRows?:readonly (readonly number[])[];
}
export type LineExtent = 'line'|'segment'|'ray';
export type Shading='diffuse'|'flat'|'normal'|'bands'|'height';
export type PointShape='disk'|'hollow'|'octahedron';
export type CutPlane={readonly axis:0|1|2;readonly offset:number;readonly side:-1|1};
export type LineStyle='solid'|'dotted'|'dashed'|'dash-dot';
export interface StrokeStyle {
  readonly lineStyle?:LineStyle;
}
export interface WireStyle {
  readonly wireframe?:boolean;
  readonly wireStyle?:LineStyle;
  /** Number of grid intervals per world unit. */
  readonly wireDensity?:number;
}
/** Original v1 chains remain readable. New edits use MaterialSettings. */
export interface MaterialEffect {
  readonly type:'color'|'palette'|'finish'|'opacity';
  readonly enabled?:boolean;
  readonly color?:string;
  readonly palette?:'pearl'|'mint'|'sunset'|'ocean';
  readonly finish?:'diffuse'|'pearl'|'mirror'|'satin';
  readonly strength?:number;
}
export interface MaterialSettings {
  readonly coloring:'inherit'|'gradient'|'independent';
  /** Hue deviation in degrees and relative lightness spread around the style color. */
  readonly hue:number;
  readonly spread:number;
  readonly colors?:readonly [string,string,string];
  readonly finish:NonNullable<MaterialEffect['finish']>;
  readonly roughness:number;
  readonly gloss:number;
  readonly reflection:number;
}
export type SurfaceMaterial={readonly visible3d?:boolean}&(
  | {readonly settings:MaterialSettings;readonly effects?:never}
  | {readonly effects:readonly MaterialEffect[];readonly settings?:never}
);
export type FrameDirection='T'|'N'|'B';
/** A screen-space override owned by one plane or triangle, outside the construction DAG. */
export interface PlaneLabelOffset {
  readonly id:string;
  readonly direction?:FrameDirection;
  readonly offset:readonly [number,number];
}
export type PrecisionTier='exact'|'certified-numeric'|'preview-only';
export type NumericMode='f64'|'dd';
export type OdeSolverMode='auto'|'dopri5'|'dop853'|'taylor-ad';
export interface NumericCertificate {
  readonly tier:PrecisionTier;
  readonly mode:NumericMode;
  readonly residual:number;
  /** A comparison of numerical runs is an estimate, not an enclosure. */
  readonly errorKind?:'estimate';
  readonly errorBound:number;
  readonly certified:boolean;
}
export interface PlaneStyle {
  readonly planeFade?:boolean;
  readonly planeBorder?:boolean;
  readonly planeGrid?:boolean;
}
export interface Appearance extends StrokeStyle,WireStyle,PlaneStyle {
  readonly pointShape?:PointShape;
  readonly labelFontSize?:number;
  readonly material?:SurfaceMaterial;
  /** Explicit unlimited overrides the type's default box. Legacy bounds is an origin box. */
  readonly localRange?:'unlimited'|import('./displayClip').DisplayClip;
  /** Display references only. Construction inputs and sampling are independent. */
  readonly regionClips?:readonly import('./displayClip').RegionClip[];
  readonly occlude?:boolean;
  readonly projectiveDomain?:boolean;
  readonly biprojectiveDomain?:boolean;
  readonly cut?:CutPlane;
  readonly intersectionView?:'common'|'residual';
  readonly sampling?:'coarse'|'fine';
  readonly previewPart?:number;
  readonly labelVisible?:boolean;
  readonly labelOffset?:readonly [number,number];
  readonly planeLabels?:readonly PlaneLabelOffset[];
  readonly frameLabels?:Partial<Record<FrameDirection,{visible:boolean;offset?:readonly [number,number]}>>;
  /** Per-axis fraction of the free canvas travel, independent of window size. */
  readonly sliderPosition?:readonly [number,number];
  readonly visible?:boolean;
  readonly color?:string;
  readonly size?:number;
  readonly planeRegion?:'patch'|'full'|'half';
  readonly opacity?:number;
  readonly shading?:Shading;
  readonly bounds?:number;
}
export type DefaultStyles = Partial<Record<ObjectKind,Appearance>>;
export type ObjectNotes = Readonly<Record<string,string>>;
export interface LibraryImport {readonly package:string;readonly version:string;readonly alias:string}
export type DragMode = 'horizontal' | 'vertical';
export interface ToolReference { readonly package: string; readonly version: string; readonly name: string }
/** Frozen affine data is always in world coordinates. The optional frame ID
 * records provenance only and is never followed as a live dependency. */
export interface FrozenNumeric {
  readonly world:readonly number[];
  /** Retained DD low words, excluding the display anchor of a free vector. */
  readonly low?:readonly number[];
  readonly dimension:number;
  readonly precision:NumericCertificate;
  readonly source:string;
  readonly sourceId:string;
  readonly frameId?:string;
  readonly extent?:LineExtent;
}
export interface ConstructionDefinition {
  /** Explicit live projection from a paired algebra workbook. Slots are zero based. */
  readonly worksheet?:{readonly row:string;readonly slot:number;readonly total:number;readonly unavailable?:true};
  /** Private, invisible input. Reclaimed with its last consumer. */
  readonly internal?:true;
  /** A private construction with live inputs, distinct from a frozen constant. */
  readonly programLocal?:true;
  readonly id: string;
  readonly name: string;
  /** Explicit renames take precedence over automatic frame captions. */
  readonly preferName?:true;
  /** Indexed component of inputs[0]. Absent in legacy documents and on unrelated objects. */
  readonly partMode?:'auto'|'named'|'copy';
  readonly kind: ObjectKind;
  readonly tool: ToolReference;
  readonly inputs: readonly string[];
  readonly parameters: {
    readonly frozen?:FrozenNumeric;
    /** One entry per input. null denotes a direct reference, never a name lookup. */
    readonly inputMembers?:readonly (string|null)[];
    readonly precisionMode?:NumericMode;
    readonly metricDimension?:2|3;
    readonly metricSignature?:MetricValue['signature'];
    readonly metricChartName?:string;
    readonly periodicLattice?:readonly [string,string,string,string];
    readonly tensorRank?:readonly [number,number];
    readonly tensorKind?:TensorValue['tensorKind'];
    readonly odeSolver?:OdeSolverMode;
    readonly geodesicParam?:'time'|'arcLength';
    /** Store the picked parameter domain independently of later display changes. */
    readonly pathDomain?:'projective'|'product';
    /** Derived affine geometry is undefined outside the finite real locus. */
    readonly finiteReal?:true;
    readonly realChart?:true; readonly shape?:readonly [number,number]; readonly literal?:readonly ExactComplexInput[]; readonly expressions?:readonly string[];readonly tick?:number;readonly coordinates?: HomogeneousInput; readonly indices?: readonly number[]; readonly scalars?: readonly string[]; readonly extent?: LineExtent };
  readonly appearance?: Appearance;
  /** Display inheritance is independent of the geometric dependency graph. */
  readonly partStyles?:Partial<Record<'vertices'|'edges'|'faces',Appearance>>;
  /** Resolve overlapping vertex groups independently for each property. */
  readonly vertexStyleOrder?:Partial<Record<'color'|'size'|'pointShape',number>>;
}
export type DetachSlotTask={readonly detachSlot:string;readonly slot:number;readonly revision:number;readonly anchorId:string};
export type DetachSlotReply=DetachSlotTask&({readonly anchor:ConstructionDefinition}|{readonly error:string});
export type DetachTask={readonly detach:string;readonly revision:number};
export type DetachReply=DetachTask&({readonly definition:ConstructionDefinition}|{readonly error:string});
export type PointChart='affine'|'homogeneous'|'barycentric'|'normalized'|'original';
export type PointEditTask={readonly editPoint:string;readonly revision:number;readonly frameId?:string;readonly chart:PointChart;readonly values:readonly string[]};
export type PointEditReply=PointEditTask&({readonly definition:ConstructionDefinition}|{readonly error:string});
export type PointEditBuilder=(source:ConstructionDefinition,parents:readonly GeometryValue[],task:PointEditTask,frame:GeometryValue|undefined,kernel:KernelPort)=>{definition:ConstructionDefinition;point:GeometryValue};
export type BindPointTask={readonly bind:string;readonly frameId:string;readonly revision:number};
export type BindPointReply=BindPointTask&({readonly definition:ConstructionDefinition}|{readonly error:string});
export type FrameBindingBuilder=(source:ConstructionDefinition,point:GeometryValue,frame:ConstructionDefinition,anchor:GeometryValue,kernel:KernelPort)=>ConstructionDefinition;
export type IndependentBuilder=(definition:ConstructionDefinition,value:GeometryValue,inputs:readonly GeometryValue[],kernel:KernelPort)=>ConstructionDefinition;
export interface Equation {
  readonly degree:number;
  readonly terms:readonly {powers:readonly number[];coefficient:string}[];
  readonly frame?:readonly HomogeneousInput[];
  // Exact world terms can be much shorter than a barycentric lift. Keep
  // the original affine polynomial separately for editing and detachment.
  readonly sourceChart?:{
    readonly frame:readonly HomogeneousInput[];
    readonly affine:readonly {readonly powers:readonly number[];readonly coefficient:string}[];
  };
}
// Set-theoretic decomposition in world homogeneous coordinates. Quotients
// retain their multiplicities, even when a zero set lies in the common part.
export interface PlaneFactors {
  readonly planes:readonly {equation:Equation;multiplicity:number}[];
  readonly remainder:Equation;
  readonly warning?:string;
}
export type EquationSplit =
  | {readonly status:'coprime'}
  | {readonly status:'unknown';readonly reason:string}
  | {readonly status:'shared';readonly common:Equation;readonly planeFactors:PlaneFactors;readonly quotients:readonly [Equation,Equation];
     readonly line?:{readonly points:readonly [HomogeneousInput,HomogeneousInput];readonly ideal:boolean;readonly contained:boolean}};
export interface PlaneSection {
  // Optional exact double plane in the pencil of the equations (or quotients).
  readonly weights?:readonly [string,string];
  readonly plane:Equation;
  readonly restriction:Equation;
  readonly support:Equation;
}
/** Local equation H(p - center) = level for the displayed layers only. */
export interface DisplayRayLayers {
  readonly center:DisplayVector3;
  readonly terms:readonly {powers:readonly number[];c:number}[];
  readonly levels:readonly {value:number;orientation:number}[];
}
export interface SampledMap {
  readonly preserveVertexPrecision?:true;
  /** Local evidence for this preview window, never a claim about the global locus. */
  readonly coverage?:{status:'partial'|'verified'|'unverified';unresolved:number;reason?:string};
  /** Local parameter samples and interleaved world XYZW coefficients for a single preview chart. */
  readonly curveParameters?:{readonly t:Float64Array;readonly power:Float64Array};
  readonly rayLayers?:DisplayRayLayers;
  /** Display-only isolated fibers. Never interpreted as construction points. */
  readonly isolated?:readonly DisplayVector3[];
  /** Finite working cube for implicit ray picking, independent of local clipping. */
  readonly samplingRadius?:number;
  readonly parts?:readonly {start:number;count:number}[];
  readonly vertices:readonly number[]|Float32Array|Float64Array;
  readonly normals:readonly number[]|Float32Array;
  readonly indices:readonly number[]|Uint32Array;
}
export interface LinearRanks {
  readonly rank:number;
  readonly augmented?:number;
}
export interface RealRankProfile {
  readonly symbol:string;
  readonly columns:number;
  readonly generic:LinearRanks;
  // Except at the real roots below, both ranks are constant. The square-free
  // polynomial is monic, in ascending order. A hole has no ranks.
  readonly polynomial:readonly string[];
  readonly roots:readonly {interval:readonly [string,string];ranks?:LinearRanks}[];
}
// On the source domain, each real parameter tuple satisfies exactly one
// row. A group in "nonzero" is an OR, all groups and equations are ANDed.
// A row without a certificate still gives an exact implication.
export interface MultiRankProfile {
  readonly ids:readonly string[];
  readonly columns:number;
  readonly rightSides:number;
  readonly complex:boolean;
  readonly domain:readonly string[];
  readonly generic:LinearRanks;
  readonly strata:readonly {
    readonly ranks:LinearRanks;
    readonly zero:readonly string[];
    readonly nonzero:readonly (readonly string[])[];
    readonly feasibility:'nonempty'|'undetermined';
    /** One certified exact tuple in ids order. Never applied to source objects. */
    readonly witness?:readonly string[];
  }[];
}
export interface RootCertificate {
  interval:readonly [string,string];multiplicity:number;ideal:boolean;admissible:boolean;
  coordinates?:HomogeneousInput;
}
export interface Section {
  readonly complexMap?:readonly (readonly string[])[];
  readonly realPathOnly?:boolean;
  domain:'line'|'parameter';coefficients:string[];infinityMultiplicity:number;
  factors:{coefficients:string[];multiplicity:number;nonReal:number}[];
  roots:RootCertificate[];excludedBaseDegree:number;contained:boolean;
}
export interface ParameterTerm {readonly powers:readonly [number,number];readonly coefficient:string}
export interface SurfaceSection {
  // Polynomial restriction on C², minus the common zeros of the four world components.
  readonly world:readonly (readonly ParameterTerm[])[];
  readonly polynomial:readonly ParameterTerm[];
  readonly realPlotRanges:readonly string[];
  readonly contained:boolean;
  readonly realParameters:'unknown'|'empty'|'isolated'|'excluded-base';
  readonly isolated?:{readonly uv:readonly [string,string];readonly coordinates:readonly string[]};
}
// A computed expression, never serialized in place of its construction.
export type SymbolicTerm =
  | {op:'symbol';id:string}
  | {op:'number';value:ScalarValue}
  | {op:'binary';operator:string;a:SymbolicTerm;b:SymbolicTerm}
  | {op:'unary';operator:string;a:SymbolicTerm}
  | {op:'power';a:SymbolicTerm;exponent:number};

export interface ScalarValue {
  readonly dimension:number;
  readonly approximation:number|null;
  readonly exact?:string;
  readonly piFactor?:string;
  /** Exact cosine of a measured angle in [0, pi], including after structured cloning. */
  readonly angleCosine?:ScalarValue;
  readonly numericPair?:NumericPair;
}
export interface VectorValue {
  readonly components: readonly ExactComplexInput[];
  readonly dimension:number;
}
export interface SparseEntries {
  readonly rows:number;
  readonly columns:number;
  readonly entries:readonly (readonly [number,number,ExactComplexInput])[];
}
export interface MatrixValue {
  readonly sparse?:SparseEntries;
  readonly quadricRole?:'singular'|'contact'|'dual';
  readonly radical?:MatrixValue;
  readonly emptyColumns?:boolean;
  readonly linear?:{kind:'solution'|'kernel';free:readonly number[]};
  readonly basis?:MatrixValue;
  readonly entries:readonly (readonly ExactComplexInput[])[];
  readonly dimension:number;
}
export interface TwistedCubicValue {
  // Row-major matrix on [s³,s²t,st²,t³], defined up to one common scale.
  readonly entries:readonly ExactComplexInput[];
  readonly affineType:'hyperbola'|'ellipse'|'hyperbolic-parabola'|'parabola'|null;
}
/** A world Plücker point, in 12,13,14,23,24,34 order. Preview is display-only. */
export interface FamilyMember {
  readonly sourcePlane?:HomogeneousInput;
  readonly plucker:readonly ExactComplexInput[];
  readonly real:boolean;
  readonly multiplicity:number;
  readonly preview?:readonly number[];
}
/** The rank and degeneracy of a linear section refer to its restricted
 * Klein form. They have no such meaning for a second quadratic equation. */
export type LineFamilyData=({
  readonly type:'klein'|'complex'|'special'|'congruence'|'star'|'field'|'pencil'|'regulus'|'series'|'finite'|'empty';
  readonly rank:number;
  readonly degenerate:boolean;
  readonly quadratic?:never;
}|{
  readonly type:'quadratic';
  /** World Plücker form p^t Q p = 0 in addition to the Klein relation. */
  readonly quadratic:readonly (readonly ExactComplexInput[])[];
  readonly rank?:never;
  readonly degenerate?:never;
})&{
  readonly enumerated?:true;
  /** Double-six members are a1..a6,b1..b6. The input at this zero-based position is b6. */
  readonly schlafliHub?:number;
  readonly discriminants?:readonly ExactComplexInput[];
  readonly dimension:number;
  readonly constraints:readonly (readonly ExactComplexInput[])[];
  /** Reduced exact equations of the opposite ruling of a nonsingular regulus. */
  readonly oppositeConstraints?:readonly (readonly ExactComplexInput[])[];
  readonly basis:readonly (readonly ExactComplexInput[])[];
  /** Span of actual points of a doubled linear section. */
  readonly supportBasis?:readonly (readonly ExactComplexInput[])[];
  readonly real:boolean;
  readonly inertia?:readonly [positive:number,negative:number,zero:number];
  readonly axesUnsupported?:boolean;
  readonly membersUnsupported?:boolean;
  readonly members:readonly FamilyMember[];
  readonly axes:readonly FamilyMember[];
  readonly preview?:{
    readonly quadratic?:readonly (readonly number[])[];
    readonly basis:readonly (readonly number[])[];
    readonly constraints:readonly (readonly number[])[];
  };
}
/** Euclidean differential data at a finite real point. Numeric only, in
 * world coordinates, even for a barycentric or homogeneous carrier. */
export type LocalFrame={
  readonly point:DisplayVector3;
  readonly reason?:string;
}&({
  readonly type:'curve';
  readonly tangent:DisplayVector3;
  readonly normal?:DisplayVector3;
  readonly binormal?:DisplayVector3;
  readonly curvature?:number;
  readonly torsion?:number;
  readonly parameter?:number;
}|{
  readonly type:'surface';
  readonly normal:DisplayVector3;
  readonly parameters?:readonly [number,number];
  readonly du?:DisplayVector3;
  readonly dv?:DisplayVector3;
  readonly directions?:readonly [DisplayVector3,DisplayVector3];
  readonly principal:readonly [number,number];
  readonly gaussian:number;
  readonly mean:number;
});
export type NumericPair={readonly hi:number;readonly lo:number};
export interface MetricValue {
  readonly dimension:2|3;
  readonly source:'custom'|'induced';
  readonly signature:'riemannian'|'nondegenerate';
  readonly mode:NumericMode;
  readonly chartId:string;
  readonly carrierId?:string;
  readonly carrier?:GeometryValue;
  readonly expressions?:readonly string[];
  readonly bounds?:readonly number[];
  readonly lattice?:readonly NumericPair[];
  readonly exactLattice?:readonly string[];
  /** Canonical radius of a generated spherical atlas. Its provenance is
   * checked again before using the global antipode construction. */
  readonly exactSphereRadius?:string;
  readonly charts?:readonly string[];
  readonly transitions?:readonly {from:string;to:string;fromKey?:string;toKey?:string;forward:readonly string[];inverse:readonly string[];quality?:string;bounds?:readonly number[]}[];
  readonly baseId?:string;
}
export interface TensorValue {
  readonly metricId:string;
  /** Display labels can coincide for independent chart transitions. */
  readonly chartKey?:string;
  readonly chartOrigin?:readonly NumericPair[];
  readonly periodic?:boolean;
  readonly dimension:2|3;
  readonly chartId:string;
  readonly tensorKind:'tensor'|'connection';
  /** Contravariant slots precede covariant slots. Last index varies fastest. */
  readonly rank:readonly [number,number];
  readonly components:readonly NumericPair[];
  readonly point:readonly NumericPair[];
  readonly mode:NumericMode;
}
/** Finite real domain. The exact clauses are conjunctive and evaluated in
 * world affine coordinates. The rounded preview never participates in tests. */
export interface SurfaceRegion {
  readonly closed:boolean;
  /** Exact carrier equations excluded on an open boundary. */
  readonly excluded?:readonly Equation[];
  readonly planes?:readonly {coefficients:readonly string[];side:1|-1}[];
  readonly sphere?:{center:readonly string[];radiusSquared:string;outside:boolean};
  readonly preview:readonly import('./displayClip').DisplayRegion[];
}
export interface GeometryValue {
  /** Candidate defining equation. Re-certify against all line coordinates before reusing it. */
  readonly fanoSource?:Equation;
  /** Algebraic support of all complex lines, including members not
   * individually encodable. The monic square-free polynomial and six
   * world Plücker coordinate maps have ascending rational coefficients.
   * Real members are ordered by these isolating intervals. */
  readonly fanoSupport?:{
    readonly polynomial:readonly string[];
    readonly pluckerMap:readonly (readonly string[])[];
    readonly realIntervals:readonly (readonly [string,string])[];
    readonly nonReal:number;
    /** Disjoint certified open disks. Each integer tuple x,y,r,d encodes
     * center (x+iy)/d and radius r/d, with the negative half-plane first
     * in each conjugate pair. The maps still define the exact coordinates. */
    readonly nonRealDisks?:readonly (readonly [string,string,string,string])[];
  };
  readonly regionDomain?:readonly SurfaceRegion[];
  readonly regionEmpty?:true;
  readonly conjugate?:{
    readonly events:readonly {time:NumericPair;multiplicity:number;width:number;endpoint?:boolean}[];
    readonly width:number;readonly index:number;readonly carrierId?:string;
  };
  readonly conjugateLocus?:{readonly carrierId?:string;readonly radius:number;readonly truncated:boolean};
  readonly cutLocus?:{
    readonly locusKind:'analytic-prototype'|'numeric-candidate';readonly carrierId?:string;
    readonly prototype?:'sphere'|'cylinder'|'flat-torus'|'developed-plane'|'hadamard-plane';readonly exactVertices?:readonly HomogeneousInput[];readonly line?:boolean;
    readonly radius?:number;readonly truncated?:boolean;readonly residual?:number;
  };
  readonly jacobi?:{readonly method:OdeSolverMode;readonly switches:number;readonly end:NumericPair;readonly carrierId?:string};
  readonly geodesic?:{
    readonly metricId:string;readonly carrierId?:string;readonly start:number;readonly end:number;
    readonly method:OdeSolverMode;readonly steps:number;readonly switches:number;readonly termination?:string;
    // Absolute endpoint bounds for the compiled IVP with represented
    // initial data. World errors include the final embedding. The check
    // excludes interpolation and upstream geometry/input uncertainties.
    readonly intervalCheck?:{
      readonly steps:number;readonly endpointErrors:readonly number[];
      readonly worldEndpointErrors?:readonly number[];readonly verifiedSwitches?:number;
    };
  };
  readonly vectorField?:{
    readonly origins:readonly DisplayVector3[];readonly vectors:readonly DisplayVector3[];readonly carrierId?:string;
  };
  /** Double-double numerical coordinates retained in the mathematical graph. */
  readonly flowPoint?:readonly NumericPair[];
  readonly flowVector?:readonly NumericPair[];
  readonly metric?:MetricValue;
  readonly tensor?:TensorValue;
  readonly precision?:NumericCertificate;
  /** ID of the first representational limit handled by explicit opt-in. */
  readonly numericFallbackId?:string;
  readonly localFrame?:LocalFrame;
  readonly arcScale?:{readonly length:number;readonly divisions:number};
  readonly previewVector?:DisplayVector3;
  /** Length exponent, matching vector.dimension. Guided displacements default to 1. */
  readonly previewVectorDimension?:number;
  /** Exact circle/line or sphere/plane, retaining the same parent kind across a pole crossing. */
  readonly inversionCarrier?:GeometryValue;
  readonly lineFamily?:LineFamilyData;
  /** Exact world Plücker conditions in addition to Klein. Keep implicit
   * intersections separate from linear sections and parametrized families. */
  readonly algebraicCongruence?:{
    readonly linear:readonly (readonly ExactComplexInput[])[];
    readonly quadratics:readonly (readonly (readonly ExactComplexInput[])[])[];
    readonly dimension:2|3|'unknown';
    readonly components:'proper'|'repeated'|'shared'|'unknown';
  };
  readonly congruence?:import('./focal').CongruenceData;
  readonly ruled?:import('./ruled').RuledData;
  readonly cremona?:import('./cremona').CremonaData;
  readonly birational?:import('./cremona').ComposedCremonaData;
  /** (x,y,z,w,q,r), with x²+y²+z²-wq-r²=0. Infinity is a single point. */
  readonly lieSphere?:readonly number[];
  /** Ordered independent world forms, in QuadricForm coefficient order. */
  readonly quadricSystem?:{readonly basis:readonly (readonly ExactComplexInput[])[];readonly projectiveDimension:number};
  readonly sphereFamily?:SphereFamilyData;
  /** A conjugate correlation sends a point X to the plane matrix * bar(X). */
  readonly conjugateCorrelation?:true;
  /** Active collineation. Each representative has first nonzero entry one.
   * The inverse represents the inverse action in world coordinates. If the
   * action is A * bar(X), this stores bar(A^-1), not A^-1. */
  readonly projectiveMap?:{
    readonly conjugate?:true;
    readonly chart:'world'|'tetrahedron';
    readonly matrix:MatrixValue;
    readonly world:MatrixValue;
    readonly inverse:MatrixValue;
  };
  /** Distinguished absolute conic or a certified point on it, in the standard Euclidean structure. */
  readonly absolute?:'conic'|'point';
  // Exact affine basis of a real carrier whose given anchors are nonreal.
  readonly realPatch?:readonly HomogeneousInput[];
  readonly nonrealRoot?:{parameter:ExactComplexInput;weight:number;source:'section'|'system'};
  readonly list?:{readonly element:'point'|'line'|'plane'|'vector'|'matrix'|'scalar';readonly items:readonly GeometryValue[]};
  readonly quadratic?:{inertia:readonly [number,number,number];infinity:readonly [number,number,number]}|null;
  readonly cubic?:TwistedCubicValue;
  /** The image is the projective closure. The source map is undefined at
   * the listed parameter pairs, even though the reduced forms extend there.
   * Chart indices are one-based barycentric coordinates [s:t]. */
  readonly isogonalCurve?:{
    readonly degree:1|2|3;
    readonly chart:readonly [number,number];
    readonly excluded:readonly {parameter:readonly [ExactComplexInput,ExactComplexInput];multiplicity:number}[];
    /** Lower degrees only. Cubics keep the same ordered entries in cubic. */
    readonly entries?:readonly ExactComplexInput[];
    readonly source?:readonly HomogeneousInput[];
  };
  // The free coordinates of the carrier plane, followed by the optional
  // symmetric 3x3 form of the envelope in the corresponding dual basis.
  readonly conic?:{axes:readonly [number,number,number];rank:number;affineRank?:number;dualRank?:number;dual?:readonly ExactComplexInput[]};
  /** A nonlinear involution, always in the original ordered frame. */
  readonly isoconjugation?:{frame:readonly HomogeneousInput[];fixedPoint:HomogeneousInput;pole:HomogeneousInput};
  readonly simsonEnvelope?:{readonly frame:readonly HomogeneousInput[];
    /** Filters pedal sources before mapping. No extra boundary envelopes. */
    readonly sourceDomain?:readonly SurfaceRegion[];
    readonly sources?:readonly (readonly ParameterTerm[])[];
  };
  readonly steinerInversePedal?:{readonly frame:readonly HomogeneousInput[]};
  readonly interpolatedQuartic?:{
    frame:readonly HomogeneousInput[];
    terms:readonly {powers:readonly number[];coefficient:ExactComplexInput}[];
  };
  readonly symmetricQuartic?:{
    frame:readonly HomogeneousInput[];fixedPoint:HomogeneousInput;matrix:readonly ExactComplexInput[];
    terms:readonly {powers:readonly number[];coefficient:ExactComplexInput}[];
    k:ExactComplexInput;family:'symmetric'|'sphere'|'hessian'|'product';plane?:HomogeneousInput;t?:ExactComplexInput;
  };
  readonly classicSurface?:'clebsch'|'cayley'|'kummer';
  readonly classicMap?:MatrixValue;
  readonly tropeSeed?:HomogeneousInput;
  /** Exact triple intersections are stored in points. Preview vertices are never construction inputs. */
  readonly faceRing?:readonly number[];
  readonly pentahedron?:{readonly finite?:readonly boolean[];readonly sourceIndices?:readonly number[];readonly edges:readonly (readonly number[])[];readonly previewVertices:readonly (DisplayVector3|null)[];readonly patches:readonly (readonly (readonly number[])[])[]};
  readonly planeFamily?:readonly HomogeneousInput[];
  readonly singularCandidates?:readonly HomogeneousInput[];
  readonly singularity?:{
    rank:number;kind:'node'|'degenerate'|'higher';inertia?:readonly [number,number,number];
    subtype?:'crossing'|'isolated-real'|'cusp'|'tacnode'|'tangent-branches'|'multiple'|'space';
    localReason?:string;
    branches?:number;realBranches?:number;contactOrder?:number;milnor?:number;tjurina?:number;jacobianRank?:number;
    /** Plane curve pair counts by local intersection number. */
    contacts?:readonly {order:number;pairs:number}[];
    /** One branch per root of the square-free parameter polynomial. Coefficients ascend.
     * Each step maps (u,v) to (u,u*(v+slope)), swapping the outputs when vertical. */
    branchTraces?:readonly {polynomial:readonly string[];real:number;
      steps:readonly {vertical:boolean;slope:readonly string[];multiplicity:number}[]}[];
    /** Local parameter s is the dot product with axis. jets[k-1][j] is the
     * s^k coefficient of coordinate j in ascending powers of the selected root. */
    spaceBranchTrace?:{polynomial:readonly string[];real:number;axis:readonly number[];
      jets:readonly (readonly (readonly string[])[])[]};
    /** s=t^e. Jets are indexed by powers of t and branches by root-of-unity
     * orbits. The contact orders and Milnor number here are for the projection. */
    ramifiedTrace?:{polynomial:readonly string[];real:number;axis:readonly number[];
      jets:readonly (readonly (readonly string[])[])[];ramification:number;
      /** Unordered sheet pairs first differing at t^power. The roots of
       * polynomial label prefix orbits. Evaluate parameter at the full sheet
       * root to identify its orbit, including conjugate nonreal branches. */
      levels?:readonly {power:number;sheetPairs:number;polynomial:readonly string[];parameter:readonly string[]}[];
      /** For a selected algebraic center the polynomial ranges over all
       * conjugate sheets. Select parameter(T) in interval and, if present,
       * imaginary(T)=i. Counts and contacts refer to this embedding only. */
      embedding?:{polynomial:readonly string[];interval:readonly string[];parameter:readonly string[];imaginary?:readonly string[]};
      projectedContacts:readonly {order:number;pairs:number}[];projectedMilnor:number};
  };
  readonly quartic?:{frame:readonly HomogeneousInput[];fixedPoint:HomogeneousInput;constraint:readonly ExactComplexInput[];
    terms:readonly {powers:readonly number[];coefficient:ExactComplexInput}[]};
  /** Exact projection model x_i(x_i+v u_i)=q p_i, including the seven-line degeneration. */
  readonly septic?:{frame:readonly HomogeneousInput[];pole:HomogeneousInput;pivot:HomogeneousInput;fixed:boolean;
    fixedPoint:HomogeneousInput;pivotPoint:HomogeneousInput};
  readonly triangleWeights?:readonly ExactComplexInput[];
  readonly sideSquares?:readonly string[];
  readonly triangleCubic?:{index:number;polynomial:readonly Equation[];vertices?:readonly HomogeneousInput[]};
  /** The ordered frame and source plane determine the exact image even
   * when the restricted coefficients lie outside the rational solver. */
  readonly isogonalSurface?:{
    readonly frame:readonly HomogeneousInput[];
    readonly plane:HomogeneousInput;
    readonly fixedPoint?:HomogeneousInput;
    readonly infinity:boolean;
    readonly terms:readonly {powers:readonly number[];coefficient:ExactComplexInput}[];
  };
  readonly matrix?:MatrixValue;
  readonly complexSection?:{plane:Equation;real:Equation;imaginary:Equation};
  /** Intrinsic 2D projectivity. The ambient representative serves legacy Transform only. */
  readonly planeMap?:{
    readonly target:HomogeneousInput;
    readonly basis:MatrixValue['entries'];
    readonly imageBasis:MatrixValue['entries'];
    readonly action:MatrixValue['entries'];
  };
  /** Target carrier of a planar correlation, expressed in world coordinates. */
  readonly targetPlane?:HomogeneousInput;
  /** Parameter frames of a biform bound to geometric carriers. */
  readonly biformRange?:MatrixValue;
  readonly vector?:VectorValue;
  readonly affinePosition?:readonly [string,string,string];
  readonly affineWeights?:readonly string[];
  readonly scalar?:ScalarValue;
  readonly algebra?:{text:string;warning?:string;conditions:readonly string[];ids:readonly string[]};
  readonly symbolicDimension?:number;
  readonly symbolicComplex?:{
    readonly real:SymbolicTerm;readonly imaginary:SymbolicTerm;
    readonly forms:readonly [NonNullable<GeometryValue['algebra']>,NonNullable<GeometryValue['algebra']>];
  };
  readonly matrixForms?:readonly (readonly NonNullable<GeometryValue['algebra']>[])[];
  readonly symbolicMatrix?:readonly (readonly SymbolicTerm[])[];
  /** Present only together with symbolicMatrix, which then holds the real entries. */
  readonly imaginaryMatrix?:readonly (readonly SymbolicTerm[])[];
  readonly imaginaryForms?:GeometryValue['matrixForms'];
  readonly linearProblem?:{
    readonly operation:'MatrixSolve'|'MatrixRref'|'MatrixKernel'|'MatrixRank'|'MatrixNullity';
    readonly sources:readonly (readonly (readonly SymbolicTerm[])[])[];
    readonly condition?:NonNullable<GeometryValue['algebra']>;
    readonly ranks?:RealRankProfile;
    readonly multiRanks?:MultiRankProfile;
    readonly rankLimit?:string;
    readonly free?:readonly number[];
    readonly inconsistent?:boolean;
    readonly basis?:GeometryValue['matrixForms'];
    readonly imaginaryBasis?:GeometryValue['matrixForms'];
    /** Sources store interleaved 2 by 2 real blocks for complex elimination. */
    readonly paired?:true;
    /** Retain explicit large block limits through partial substitutions. */
    readonly large?:true;
  };
  readonly symbolic?:{tree:SymbolicTerm;ids:readonly string[]};
  readonly scalarFrame?:string;
  readonly slider?:{readonly ticks:number;readonly lower:string;readonly upper:string};
  // No fabricated exact coordinates for numerical preview geometry.
  readonly approximate?:boolean;
  /** DD source words for a point XYZ, vector XYZ, ordered basis XYZ triples,
   * sphere/circle center XYZ, radius, and optional normal XYZ, the ten
   * previewQuadric terms, or previewConic origin/x/y/scale/a/c/e/f. Display
   * coordinates alone are rounded f64 and cannot regenerate these words. */
  readonly numericComponents?:readonly NumericPair[];
  readonly previewPoint?:DisplayVector3;
  /** Normalized real representatives in the world frame. Never exact input. */
  readonly previewHomogeneous?:readonly [number,number,number,number];
  /** Exterior coordinates ordered 12, 13, 14, 23, 24, 34. */
  readonly previewPlucker?:readonly [number,number,number,number,number,number];
  /** Real normalized exterior coordinates in the world frame. */
  readonly previewLineFamily?:{
    /** The entire supplied linear subspace lies on Klein by construction. */
    readonly linearSpan?:true;
    readonly constraints:readonly (readonly number[])[];
    readonly basis?:readonly (readonly number[])[];
    readonly quadratic?:readonly (readonly number[])[];
    readonly members?:readonly (readonly number[])[];
    readonly axes?:readonly (readonly number[])[];
  };
  /** The source chart and its normalization scale before the world transform. */
  readonly previewFrame?:{
    readonly kind:'world'|'tetrahedron';
    readonly ids:readonly string[];
    readonly components:readonly number[];
    readonly scale:number;
    readonly toWorld?:readonly (readonly number[])[];
  };
  /** Shaped numerical form, kept separate from exact matrix operations. */
  readonly previewMatrix?:{
    readonly rows:number;
    readonly columns:number;
    readonly dimension:number;
    readonly entries:readonly (readonly number[])[];
  };
  /** Numerical construction data, never a substitute for exact points or coefficients. */
  readonly previewBasis?:readonly DisplayVector3[];
  /** Approximate principal chart p=o+s(u*x+v*y), a*u²+c*v²+2*e*v+f=0. */
  readonly previewConic?:{
    readonly origin:DisplayVector3;readonly x:DisplayVector3;readonly y:DisplayVector3;readonly scale:number;
    readonly a:number;readonly c:number;readonly e:number;readonly f:number;
  };
  readonly previewQuadric?:readonly number[];
  readonly previewBall?:{readonly center:DisplayVector3;readonly radius:number;readonly normal?:DisplayVector3};
  /** Numerical image of a single varying construction input. The defining
   * objects are identified by the curve's ordered inputs, never by samples. */
  readonly tracedCurve?:{readonly parameter:'slider'|'segment'|'ray'|'line'|'circle'|'curve'};
  /** Direct attachment provenance for drawing and branch hints only. */
  readonly previewCarrierId?:string;
  /** World affine line p + t (u + i v) for a numerical non-real ruling only. */
  readonly previewGenerator?:{readonly p:DisplayVector3;readonly u:DisplayVector3;readonly v:DisplayVector3};
  readonly surfaceSection?:SurfaceSection;
  readonly split?:EquationSplit;
  readonly planeSection?:PlaneSection;
  readonly spaceComponents?:{
    readonly equations:readonly [Equation,Equation];
    readonly items:readonly {
      readonly equations?:readonly [Equation,Equation];readonly complexSection?:GeometryValue['complexSection'];
      readonly degree:number;readonly multiplicity:number;readonly real:boolean;readonly line?:GeometryValue;
    }[];
    readonly complete:true;
  };
  readonly planeComponents?:{
    plane:Equation;restriction:Equation;imaginaryRestriction?:Equation;complete:boolean;warning?:string;
    items:readonly {degree:number;multiplicity:number;field:'rational'|'real-algebraic'|'complex';
      real:boolean;conjugate?:number;equation?:Equation;line?:GeometryValue;unresolved?:boolean;
      complexEquation?:{real:Equation;imaginary:Equation}}[];
  };
  readonly equations?:readonly Equation[];
  readonly section?:Section;
  readonly system?:{common?:Equation;commonCurve?:readonly [Equation,Equation];commonCurveGenerators?:readonly Equation[];commonCurves?:readonly (readonly [Equation,Equation])[];planeFactors?:PlaneFactors;residual?:Equation[];factorWarning?:string;charts:IdealSolution[];points:{coordinates?:HomogeneousInput;ideal:boolean;multiplicity:number}[]};
  readonly measure?:{value:readonly [string,string];dimension:number;approximation:number|null};
  readonly kind: ObjectKind;
  readonly coordinates?: HomogeneousInput;
  readonly points: readonly HomogeneousInput[];
  /** Canonical world Plücker coordinates supplied by the kernel for a projective line. */
  readonly plucker?: readonly ExactComplexInput[];
  readonly coefficients?: readonly ExactComplexInput[];
  readonly center?: HomogeneousInput;
  readonly radiusSquared?: ExactComplexInput;
  readonly rank?: number;
  readonly extent?: LineExtent;
  readonly plane?:HomogeneousInput;readonly multiplicity?:number;readonly branch?:{readonly index:number;readonly rule:'quadratic-formula'|'oriented-tangent'};
  /** Multiplicity after imposing the equations of an infinity stratum, not a local intersection number. */
  readonly multiplicityScope?:'infinity-slice';
  readonly ellipticQuartic?:true;
  /** A complex pencil need not admit real implicit equations. */
  readonly discriminantNet?:readonly (readonly ExactComplexInput[])[];
  readonly reducedQuarticLocus?:true;
  readonly quarticBasis?:readonly (readonly ExactComplexInput[])[];
  readonly curveImage?:{readonly degree:number;readonly planar:boolean};
  readonly parameterMap?:{readonly homogeneous?:'world'|'tetrahedron';readonly frame?:readonly HomogeneousInput[];readonly field:'C';readonly variables:readonly string[];readonly polynomials:readonly (readonly ParameterTerm[])[];readonly realPlotRanges:readonly string[]};
}
export interface IntersectionEvaluation {
  readonly selected:GeometryValue|null;
  readonly selectedBranch:number;
  readonly selectionState:'selected'|'merged'|'outside-domain'|'absent';
  readonly solutionSet:{readonly domain:'complex-projective-carrier';readonly continuity:'not-tracked';readonly entries:readonly {readonly coordinates:HomogeneousInput;readonly multiplicity:number;readonly branches:readonly number[];readonly admissible:boolean;readonly reality:'real'|'non-real';readonly location:'finite'|'at-infinity'}[]};
}
export type ConstructionResult = (
  | { /** Exact point coincidence within a single dynamic orbit. Display only. */
      readonly orbitImage?:{readonly key:string;readonly index:number};
      readonly conicLines?:readonly {index:1|2;basis:readonly [DisplayVector3,DisplayVector3]}[];
      readonly status: 'valid'; readonly value: GeometryValue; readonly display: readonly DisplayVector3[] | null; readonly displayReason?: string; readonly fullPlaneOnly?: true; readonly quadricSupport?:'point'|'line'|'plane'; readonly tracking?:{labels:number[];state:'start'|'multiple'|'lost'|'local'}; readonly sectionDisplay?:readonly (DisplayVector3|null)[]; readonly sphere?: {readonly center:DisplayVector3;readonly radius:number}; readonly circle?:{readonly center:DisplayVector3;readonly radius:number;readonly normal:DisplayVector3};readonly surface?: {readonly coefficients:readonly number[];readonly bounds:number};readonly cubicDisplay?:readonly number[];readonly sampledMap?:SampledMap;readonly commonMap?:SampledMap;readonly commonReason?:string;readonly residualReason?:string;readonly residualLine?:readonly [DisplayVector3,DisplayVector3] }
  | { readonly status: 'invalid' | 'blocked' | 'unsupported'; readonly reason: string; readonly precisionLimit?:true }) & {readonly intersection?:IntersectionEvaluation};
/** Transient preview coordinates at the camera target, in world units per CSS pixel. */
export interface SurfaceFocus {
  readonly additional?:readonly SurfaceFocus[];
  readonly clip?:readonly number[];
  readonly viewport?:readonly [number,number];
  readonly center:DisplayVector3;
  readonly unitsPerPixel:number;
}
export interface KernelPort {
  readonly interactive?:boolean;
  evaluate(request: KernelRequest): KernelResponse;
  /** Display only, never serialized into kernel requests or definitions. */
  readonly surfacePreview?:'interactive'|'reduced';
  readonly surfaceFocus?:SurfaceFocus;
  /** An isolated display pass may take ownership of this sample. */
  readonly deferImplicitSurface?:(equation:Equation,resolution:number,radius:number,focus?:SurfaceFocus)=>boolean;
}
export interface ConstructionContext {
  readonly definitions:ReadonlyMap<string,ConstructionDefinition>;
  readonly order:readonly string[];
  result(id:string):ConstructionResult|undefined;
}
export interface ToolSpecification {
  /** A read-only sweep may be defined even when the current parameter is
   * a pole of its target. The tool must check its fixed inputs separately. */
  readonly evaluateGraph?:(definition:ConstructionDefinition,context:ConstructionContext,kernel:KernelPort)=>ConstructionResult;
  /** Redraw from the same exact value after a change in display extent. */
  readonly resample?:(definition:ConstructionDefinition,value:GeometryValue,kernel:KernelPort)=>ConstructionResult;
  readonly reference: ToolReference;
  readonly output: ObjectKind;
  readonly inputs: readonly ObjectKind[];
  readonly domain: string;
  readonly degeneracy: string;
  // Independent tools supplied by a domain library may preserve a
  // specialized representation (e.g. an ordered projective parametrization).
  readonly literalFrom?:(value:GeometryValue)=>ConstructionDefinition['parameters']|undefined;
  readonly expressionInputs?:(definition:ConstructionDefinition)=>readonly ObjectKind[];
  readonly acceptsSymbolic?:boolean;
  readonly acceptsPreview?:boolean;
  readonly acceptsNumeric?:boolean;
  readonly retryNumeric?:(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort)=>ConstructionResult;
  readonly guarantee: 'dynamic-expression'|'exact-Q(i)'|'exact-multiquadratic'|'exact-quadratic-tower'|'exact-supported-field'|'symbolic-polynomial';
  evaluate(definition: ConstructionDefinition, inputs: readonly GeometryValue[], kernel: KernelPort): ConstructionResult;
}
export interface PlaneMembers {readonly id:string;readonly members:readonly string[];readonly preview:readonly string[]}
export interface EvaluationTask {
  readonly requireDD?:boolean;
  readonly allowNumericFallback?:boolean;
  readonly odeSolver?:OdeSolverMode;
  readonly precisionMode?:NumericMode;
  readonly reduceSurfacePreview?:boolean;
  /** Transient display hint. Never persisted in an object's sampling style. */
  readonly magnified?:boolean;
  readonly surfaceFocus?:SurfaceFocus;
  readonly samplingRadius?:number;
  readonly planeIds?:readonly string[];
  readonly frameId?:string;
  readonly defaultStyles?:DefaultStyles;
  readonly interactive?:boolean;
  readonly revision:number;
  readonly definitions:readonly ConstructionDefinition[];
  readonly imports?:readonly LibraryImport[];
  readonly baseRevision?:number;
}
/** Worker elapsed time for one object, never part of its mathematical value. */
export interface EvaluationTiming {
  readonly revision:number;
  readonly evaluationMs:number;
  readonly resampleMs?:number;
}
export interface EvaluationReply {
  readonly planeViews?:readonly PlaneMembers[];
  readonly needsRefinement?:boolean;
  readonly revision: number;
  readonly results: readonly (readonly [string, ConstructionResult])[];
  /** In results order, including any replayed results the receiver missed. */
  readonly timings?:readonly EvaluationTiming[];
  readonly computed: readonly string[];
  readonly error?: string;
  readonly removed?: readonly string[];
}
export type IdealSolution={
  projectiveLength?:number;
  /** Distinct nonreal supports, with per-point slice and local lengths.
   * A separating map uses the free coordinates of this chart only.
   * These layers certify lengths and never authorize point extraction. */
  nonRealLengthLayers?:{
    count:number;
    multiplicity:number;
    localMultiplicity:number;
    proof:'separator'|'conjugate-pair'|'uniform-ratio';
    coefficients?:string[];
    map?:string[][];
  }[];
  supportDegree?:number;
  radicalBasis?:string[];
  complexRoots?:{coordinates:ExactComplexInput[];multiplicity:number;localMultiplicity?:number}[];
  complex?:{factors:Section['factors'];map:string[][]};
  /** Disjoint conjugate disks in the parameter plane of each square-free
   * layer, not ordinary constructible points. Recheck the coordinate
   * maps and the source equations before using an isolated root. */
  nonRealIsolation?:{
    coefficients:string[];multiplicity:number;map:string[][];disks:(readonly [string,string,string,string])[];
    /** Select the conjugate by the exact sign of Re(map(T)), after
     * checking map(T)^2 = square > 0 on this layer. */
    selection?:{map:string[];square:string;sign:1|-1};
    /** P(T) equals the selected real algebraic value in this interval.
     * Reconstruct the coefficient representation before using the disks. */
    embedding?:{map:string[];relation:string[];coordinate:string[];interval:readonly [string,string]};
  }[];
  /** Independent square-free factors of a finite tensor product.
   * The axes are zero-based in the original chart. Rebuild the
   * partition and verify the full source before extracting a tuple. */
  nonRealProduct?:{
    axes:number[];map:string[];
    factors:{
      coefficients:string[];multiplicity:number;
      intervals:(readonly [string,string])[];
      disks:(readonly [string,string,string,string])[];
    }[][];
  };
  /** Explicit field budget for later extraction, including lazy maps. */
  complexExtended?:true;
  status:'empty'|'finite'|'component'|'unresolved';
  basis:string[];
  reason?:string;
  polynomial?:string;
  coordinates?:string[];
  degree?:number;
  nonReal?:number;
  /** The real solutions are complete but the nonreal solutions are not certified for this embedding. */
  nonRealReason?:string;
  roots:{interval:[string,string];multiplicity:number;localMultiplicity?:number;exact?:string[];approximation:number[]|null}[];
};
