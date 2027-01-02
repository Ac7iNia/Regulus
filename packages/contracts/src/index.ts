import type {Shading,StrokeStyle,WireStyle,PlaneStyle,NumericMode,OdeSolverMode} from './construction';
import type {DisplayClipping} from './displayClip.ts';
export * from './displayClip.ts';
export {matrixInteger,matrixQuotients} from './matrixInteger.ts';
export {displayRational,displayRayLimits,needsRaySource} from './displayRational.ts';
export {supportsSphereSpace} from './sphereVisibility.ts';
export * from './planeLocalFrame.ts';
export * from './planeTypography.ts';
export {validMemberPath,partKey,nativePartKey,reservedPartKey,oldOrdinal} from './memberIdentity.ts';
export {sharedPart,structuralVertices,sharedTopology,uniqueParts} from './sharedParts.ts';
export type * from './publication.ts';

// Input length, mathematical work budgets and identifiers are independent.
// The scalar grammar and ABI limits mirror crates/math-kernel/src/lib.rs.
export const mathLimits={
  matrixAxis:64,compactMatrixAxis:8,
  matrixDenseAxisLimit:256,matrixSparseAxisLimit:1024,matrixSparseEntriesLimit:65536,
  matrixExtendedWorkLimit:64000000,matrixExtendedBytes:16777216,
  matrixCoefficientBits:8192,worksheetScalarBits:4096,
  extendedIsolatedDegreeLimit:256,extendedJoinedDegreeLimit:256,extendedMixedTowerDegreeLimit:256,
  scalar:131072,requestBytes:2*1024*1024,
  // Allow expansion of implicit products, bindings and an equation's two sides.
  expanded:4*131072,nesting:96,
  researchSource:32*24000,researchTarget:32*1100
} as const;
// Matrix definitions store sparse positions as 0-based row-major offsets.
// The external commands and the numeric ABI both use 1-based coordinates.
export function matrixCellCount(rows:number,cols:number,offsets?:readonly number[]){
  const max=offsets===undefined?mathLimits.matrixDenseAxisLimit:mathLimits.matrixSparseAxisLimit;
  if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||cols<0||rows>max||cols>max)
    throw new Error('矩阵行列数超出范围');
  if(offsets===undefined)return rows*cols;
  if(!Array.isArray(offsets)||offsets.length>mathLimits.matrixSparseEntriesLimit||
    offsets.some(i=>!Number.isInteger(i)||i<0||i>=rows*cols)||new Set(offsets).size!==offsets.length)
    throw new Error('稀疏矩阵索引重复, 越界或数量超限');
  return offsets.length;
}
/** Display-space data only. Never use these approximations as mathematical truth. */
export type DisplayVector3 = readonly [number, number, number];
/** XYZ endpoint pairs, grouped by original axis. Transient viewport guides only. */
export type DisplaySpaceGrid = readonly [readonly number[],readonly number[],readonly number[]];
export type * from './kernel';
export type * from './construction';
/** Centerline lengths and gaps in CSS pixels. SVG uses round caps. */
export function strokeDashArray(style?:import('./construction').LineStyle,size=1) {
  const scale=Math.max(1,Math.sqrt(size));
  const lengths=style==='dotted'?[0,7]:style==='dashed'?[9,7]:style==='dash-dot'?[9,7,0,7]:undefined;
  return lengths?.map(x=>x*scale).join(' ');
}

export interface DisplayLabel {
  readonly labelFontSize?:number;
  readonly id:string;readonly text:string;readonly position:DisplayVector3;readonly color:string;
  readonly direction?:import('./construction').FrameDirection;
  readonly offset?:readonly [number,number];readonly facesOnly?:boolean;
}
export interface BaryDrag {
  readonly index:number;
  readonly weights:readonly string[];
  readonly vertices:readonly DisplayVector3[];
  readonly labels:readonly string[];
}
export interface DisplayPoint {
  readonly pointShape?:import('./construction').PointShape;
  /** Known multiplicity of the source root. Never inferred from coincident pixels. */
  readonly multiplicity?:number;
  /** Linked visibility only. The vertex remains independently pickable. */
  readonly compositeId?:string;
  readonly labelFontSize?:number;
  readonly bary?:BaryDrag;
  readonly ownerId?:string;
  readonly labelVisible?:boolean;
  readonly labelOffset?:readonly [number,number];
  readonly id: string;
  readonly label: string;
  readonly position: DisplayVector3;
  readonly color: string;
  readonly draggable?: boolean;
  readonly size?: number;
  readonly attached?:boolean;
  /** Display-only ID for following the projected carrier during a drag. */
  readonly curveId?:string;
  /** The host supplies a parameterized apex locus for this gesture. */
  readonly specialApex?:boolean;
  /** Display-only ID for a point located on a sampled surface. */
  readonly surfaceId?:string;
  readonly constraint?: {readonly kind:'line'|'plane';readonly basis:readonly DisplayVector3[];readonly extent?:'line'|'segment'|'ray'};
}

export interface DisplayOverlay extends StrokeStyle,DisplayClipping {
  readonly overlay?:boolean;
  /** Direct carriers. Keep the stroke at contact, but test nearer sheets. */
  readonly carriers?:readonly string[];
}

export interface DisplaySegment extends DisplayOverlay {
  /** A window-owned guide cannot be selected as a document object. */
  readonly guide?:boolean;
  readonly bounds?:number;
  readonly arrow?:boolean;
  readonly id: string;
  readonly ownerId?:string;
  readonly endpoints: readonly [DisplayVector3, DisplayVector3];
  readonly extent?:'line'|'segment'|'ray';
  readonly color?:string;
  readonly size?:number;
}

export interface DisplaySurfaceStyle extends WireStyle,DisplayClipping {
  readonly material?:import('./construction').SurfaceMaterial;
  readonly occlude?:boolean;
  readonly opacity?:number;
  /** Source opacity during a transient inspection fade. Used only for picking. */
  readonly pickOpacity?:number;
  readonly shading?:Shading;
}
export interface DisplayFace extends DisplaySurfaceStyle,PlaneStyle {
  readonly bounds?:number;
  readonly id: string;
  readonly ownerId?:string;
  /** Directly shared construction plane, for publication depth only. */
  readonly supportPlaneId?:string;
  readonly vertices: readonly [DisplayVector3, DisplayVector3, DisplayVector3];
  readonly region?:'patch'|'full'|'half';
  readonly color?:string;
  readonly wireframe?:boolean;
}
export interface DisplaySphere extends DisplaySurfaceStyle {readonly bounds?:number;readonly id:string;readonly center:DisplayVector3;readonly radius:number;readonly color:string;readonly wireframe?:boolean}
export interface DisplaySurface extends DisplaySurfaceStyle {readonly id:string;readonly coefficients:readonly number[];readonly bounds:number;readonly color:string;readonly cut?:import('./construction').CutPlane}
export interface DisplayCircle extends DisplayOverlay {readonly bounds?:number;readonly id:string;readonly center:DisplayVector3;readonly normal:DisplayVector3;readonly radius:number;readonly color:string;readonly size?:number}
export interface DisplayMap extends DisplayOverlay,DisplaySurfaceStyle {
  /** A triangulated planar part uses the same pick policy as DisplayFace. */
  readonly plane?:boolean;readonly patch?:boolean;
  readonly compositeId?:string;
  /** Local parameter samples and interleaved world XYZW coefficients for a single display chart. */
  readonly curveParameters?:import('./construction').SampledMap['curveParameters'];
  /** Verified reduced pair used only to condition the local stroke solve. */
  readonly curveSupport?:DisplayMap['curveFields'];
  /** World-space residuals for local stroke picking only, never construction input. */
  readonly curveFields?:readonly [NonNullable<DisplayMap['polynomial']>,NonNullable<DisplayMap['polynomial']>];
  readonly rayLayers?:import('./construction').DisplayRayLayers;
  readonly samplingRadius?:number;readonly occlude?:boolean;readonly polynomial?:readonly {powers:readonly number[];c:number;
    /** Preview only. All rows of a conditioned field travel together. */
    readonly rational?:{readonly value:string;readonly powers:readonly number[];readonly source?:string;
      /** First row only. Absolute coefficient error <= 2^-errorBits for a selected real embedding. */
      readonly errorBits?:number}
  }[]; readonly cut?:import('./construction').CutPlane;readonly size?:number;readonly bounds?:number;readonly id:string;readonly ownerId?:string;readonly kind:'curve'|'surface';readonly vertices:readonly number[]|Float32Array|Float64Array;readonly normals:readonly number[]|Float32Array;readonly indices:readonly number[]|Uint32Array;readonly color:string;readonly wireframe?:boolean}

/** A disposable view snapshot, separate from definitions, kernel values and DAG. */
/** Auxiliary projections retain the identity of their mathematical source. */
export type DisplayComplexGuide={id:string;label:string;color:string;center:DisplayVector3} & (
  {kind:'ideal'}|{kind:'sphere';radius:number}|{kind:'point';imaginary:DisplayVector3}|
  {kind:'line';u:DisplayVector3;v:DisplayVector3;imaginary?:DisplayVector3});
export interface DisplaySnapshot {
  /** Zero-facet implicit surfaces. Re-sampling only, never drawn, picked or exported as geometry. */
  readonly samplerHints?:readonly DisplayMap[];
  readonly frameCenter?:DisplayVector3;
  readonly complexGuides?:readonly DisplayComplexGuide[];
  readonly revision: number;
  readonly points: readonly DisplayPoint[];
  readonly labels?:readonly DisplayLabel[];
  readonly segments: readonly DisplaySegment[];
  readonly faces: readonly DisplayFace[];
  readonly spheres?:readonly DisplaySphere[];
  readonly surfaces?:readonly DisplaySurface[];
  readonly circles?:readonly DisplayCircle[];
  readonly maps?:readonly DisplayMap[];
}

export const materialEffectLimit=16;
export const materialPalettes={
  pearl:['#93f1db','#b3d3fb','#fee4f5'],mint:['#0b675f','#51cea9','#d4ffdf'],
  sunset:['#672681','#fc685b','#ffcd75'],ocean:['#0b2562','#007ca5','#6be9ed']
} as const;
export type CameraPreview='geometry'|'material'|'art';
export interface CameraEnvironment {
  /** Old drawings without this field use their original material preview. */
  readonly preview?:CameraPreview;
  readonly sky?:'studio'|'night'|'sunset'|'daylight';
  readonly light?:'camera'|'world'|'off';
  readonly rotation?:number;
  readonly intensity?:number;
}
export interface ViewOptions {
  readonly complexGuides?:boolean;
  readonly surfaceTexture?:boolean;
  readonly multiplicityMarkers?:boolean;
  readonly protectContrast?:boolean;
  readonly fadeCenter?:'focus'|'frame';
  readonly surfaceRim?:boolean;
  readonly twoSidedColor?:boolean;
  readonly requireDD?:boolean;
  readonly allowNumericFallback?:boolean;
  readonly precisionMode?:NumericMode;
  readonly odeSolver?:OdeSolverMode;
  readonly labelFontSize?:number;
  readonly environment?:CameraEnvironment;
  readonly frameNotation?:'letters'|'numbers';
  readonly axes: boolean;
  readonly plane: boolean;
  readonly faces: boolean;
  readonly labels: boolean;
  readonly idealMarkers?: boolean;
  readonly hiddenLines?: boolean;
  readonly lineGaps?: boolean;
  readonly projection?: 'perspective'|'orthographic';
  readonly region?: 'bounded'|'unlimited';
  readonly precision?:number;
  readonly regionSize?: number;
}
/** Shared by the point tool preview and the drawing's point style. */
export const defaultPointColor='#34445f';

/** Initial preferences only. Loaded views keep their saved flags and bounds. */
export const initialViewOptions:ViewOptions=Object.freeze({
  environment:Object.freeze({preview:'geometry' as const}),
  surfaceRim:true,precisionMode:'dd',allowNumericFallback:true,
  axes:false,plane:true,faces:true,labels:true,projection:'perspective',region:'unlimited',regionSize:10
});
// Keep legacy files sparse. Only the live view borrows this default,
// while publication uses its own explicit choice.
export function surfaceRimEnabled(view:Pick<ViewOptions,'surfaceRim'>){
  return view.surfaceRim??(initialViewOptions.surfaceRim===true);
}
/** Common limits for interactive navigation, bookmarks and file decoding. */
export const cameraLimits=Object.freeze({min:1e-6,max:1e6,coordinate:1e9});
export const sheetLimits=Object.freeze({min:1e-8,max:1e10,coordinate:1e12});
export interface CameraState {
  readonly position:DisplayVector3;
  readonly target:DisplayVector3;
  /** Zoom relative to the home frustum, independent of the canvas aspect. */
  readonly zoom:number;
}
export interface DrawingView {
  readonly options:ViewOptions;
  readonly grouped:boolean;
  readonly camera?:CameraState;
}
export type PowerPreference='auto'|'low-power'|'high-performance';

export type ViewportStatus =
  | { readonly state: 'initializing' }
  | { readonly state: 'ready'; readonly backend: 'WebGPU';readonly adapter?:string }
  | { readonly state: 'error'; readonly message: string };
