/** A single vector page. Top left origin, y down, 72 units per inch.
 * Resources use page-local zero-based indices. Never part of a saved construction. */
export type PublicationCommand=['M'|'L',number,number]|['C',number,number,number,number,number,number]|['Z'];
export type PublicationAffine=[number,number,number,number,number,number];
export type PublicationRule='nonzero'|'evenodd';
export type PublicationOrigin={objectId?:string;part?:string;layer?:number};
export type PublicationStyle={
  linearRGB:[number,number,number];opacity:number;
  stroke?:{width:number;dash:number[];phase:number;cap:'round'|'butt'|'square';join:'round'|'miter'|'bevel';miter:number};
};
export type PublicationGeometry={
  commands:PublicationCommand[];rule:PublicationRule;
  sourceCircle?:{cx:number;cy:number;radius:number};
};
export type PublicationClip={pathId:number;transform:PublicationAffine};
type Base={origin:PublicationOrigin;boundsPt:[number,number,number,number];clipIds:number[]};
export type PublicationGroup=Base&{
  kind:'group';items:PublicationItem[];
};
/** Row-major lattice, or PDF boundary order with four linear RGB corners per patch. */
export type PublicationPatchSet={type:5|6|7;xy:Float64Array;rgb:Float32Array;columns?:number};
/** Absolute coordinates in page points, linear sRGB triples, CCW or CW
 * triangles. One mesh represents one visible compositing layer only.
 * When present, alpha is the absolute opacity per vertex, replacing
 * the constant style opacity. Its topology is always the triangle mesh. */
export type PublicationMesh={xy:Float64Array;rgb:Float32Array;indices:Uint32Array;alpha?:Float32Array;patches?:PublicationPatchSet};
export type PublicationGradient={type:'linear'|'radial';coords:[number,number,number,number];stops:[number,string][]};
export type PublicationShape=Base&{
  kind:'path'|'surface';pathId:number;styleId:number;
  mesh?:PublicationMesh;
  gradient?:PublicationGradient;
  grid?:{spacing:number;x:number;y:number};
};
export type PublicationGlyph=Base&{
  kind:'glyph';pathId:number;styleId:number;sizePt:number;
  /** Maps font units to page points, including the baseline translation. */
  transform:PublicationAffine;
};
export type PublicationItem=PublicationGroup|PublicationShape|PublicationGlyph;
export type PublicationPage={
  version:1;sizePt:[number,number];outputColorSpace:'sRGB';dpi?:number;
  resources:{paths:PublicationGeometry[];styles:PublicationStyle[];clips:PublicationClip[]};
  root:PublicationGroup;
  diagnostics:{origin:PublicationOrigin;reason:string;boundsPt?:[number,number,number,number]}[];
};
