import type {ExactComplexInput,HomogeneousInput} from './kernel';
import type {MatrixValue} from './construction';

/** Ordered affine anchors and reciprocal weights in this frame, up to one
 * common factor. The triangle map is defined only in its carrier plane. */
export interface CremonaData {
  readonly frame:readonly HomogeneousInput[];
  readonly weights:readonly ExactComplexInput[];
}

export interface ComposedCremonaData {
  readonly steps:readonly (CremonaData|MatrixValue|{
    readonly frame:readonly HomogeneousInput[];
    readonly forward:MatrixValue;
    readonly reverse:MatrixValue;
  })[];
}
