/** Exact Q(i) with a bounded quadratic tower or a single isolated real generator. Decimals are exact. */
export type ExactComplexInput = string | readonly [re: string, im: string];
export type HomogeneousInput = readonly [ExactComplexInput, ExactComplexInput, ExactComplexInput, ExactComplexInput];
export type LineInput = readonly [HomogeneousInput, HomogeneousInput];
export type KernelRequest = { readonly protocolVersion: 1 } & (
  | { readonly op: 'construct';
      readonly symmetrySource?:Pick<import('./construction').GeometryValue,'kind'|'points'|'coordinates'|'coefficients'|'plane'|'center'|'radiusSquared'|'vector'|'extent'>;
      readonly indices?:readonly number[]; readonly matrixMode?:'extended'; readonly matrixBytes?:16777216; readonly matrices?:readonly import('./construction').MatrixValue[]; readonly vectors?:readonly import('./construction').VectorValue[]; readonly tool: string;readonly includeSolutions?:boolean; readonly points?: readonly HomogeneousInput[]; readonly lines?: readonly LineInput[]; readonly planes?: readonly HomogeneousInput[]; readonly scalars?: readonly ExactComplexInput[]; readonly extent?: 'line'|'ray'|'segment';readonly secondExtent?: 'line'|'ray'|'segment';readonly coefficients?:readonly ExactComplexInput[];readonly spheres?:readonly {center:HomogeneousInput;radiusSquared:ExactComplexInput}[];readonly circles?:readonly {center:HomogeneousInput;radiusSquared:ExactComplexInput;plane:HomogeneousInput}[] }
  | { readonly op: 'display-sphere'; readonly center: HomogeneousInput; readonly radiusSquared: ExactComplexInput }
  | { readonly op: 'display-quadric'; readonly coefficients: readonly ExactComplexInput[] }
  | { readonly op: 'context' }
  | { readonly op:'real';readonly source:string }
  /** Exact rational endpoints of an absolute enclosure of width at most 2^-bits. */
  | { readonly op:'real-interval';readonly source:string;readonly bits:number }
  | { readonly op:'affine-real';readonly point:HomogeneousInput }
  | { readonly op: 'point' | 'display-point' | 'absolute-contains'; readonly point: HomogeneousInput }
  | { readonly op: 'equivalent'; readonly a: HomogeneousInput; readonly b: HomogeneousInput }
  | { readonly op: 'midpoint'; readonly a: HomogeneousInput; readonly b: HomogeneousInput }
  | { readonly op: 'tetrahedron'; readonly points: readonly [HomogeneousInput, HomogeneousInput, HomogeneousInput, HomogeneousInput] }
  | { readonly op: 'incident'; readonly point: HomogeneousInput; readonly plane: HomogeneousInput }
  | { readonly op: 'line'; readonly line: LineInput; readonly normalize?:boolean }
  | { readonly op: 'plane-through'; readonly points: readonly [HomogeneousInput, HomogeneousInput, HomogeneousInput] }
  | { readonly op: 'meet-planes'; readonly planes: readonly [HomogeneousInput, HomogeneousInput, HomogeneousInput] }
  | { readonly op: 'intersect-lines'; readonly a: LineInput; readonly b: LineInput }
  | { readonly op: 'intersect-line-plane'; readonly line: LineInput; readonly plane: HomogeneousInput }
);
export type KernelResponse = { readonly protocolVersion: 1 } & (
  | { readonly status: 'exact' | 'approximate'; readonly value: unknown }
  | { readonly status: 'undefined' | 'non-unique' | 'unsupported' | 'not-visible'; readonly reason: string;
      readonly limit?: 'number-field' | 'scalar-size' }
);
