import type {ExactComplexInput} from './kernel';

/** Rows in increasing powers of the affine parameter u=s/t. Each generator
 * column has its own degree on the reciprocal chart. The original Plücker
 * row, including base factors, decides whether a fibre is actually defined. */
export interface RuledData {
  readonly plucker:readonly (readonly ExactComplexInput[])[];
  readonly columns:readonly [
    readonly (readonly ExactComplexInput[])[],
    readonly (readonly ExactComplexInput[])[]
  ];
}
