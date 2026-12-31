import type {ParameterTerm} from './construction';

/** A chart of the map (u,v) -> span(a(u,v),b(u,v)) in world homogeneous
 * coordinates. A chart does not imply linear Klein constraints. */
export interface CongruenceData {
  readonly a:readonly (readonly ParameterTerm[])[];
  readonly b:readonly (readonly ParameterTerm[])[];
  readonly bounds:readonly string[];
  /** Parameterized member. Incidence is rechecked before computing its foci. */
  readonly member?:readonly [string,string];
  /** Local quadratic formula branch, or 0 for the union of the two sheets. */
  readonly sheet?:0|1|2;
  /** A real normal chart is defined only where a is finite. */
  readonly normal?:true;
  /** Secant parameters (u,v) are evaluated in the unordered chart (u+v,uv). */
  readonly secant?:true;
  /** Real approximations of non-rational coefficients for drawing only. */
  readonly display?:Readonly<Record<string,number>>;
}
