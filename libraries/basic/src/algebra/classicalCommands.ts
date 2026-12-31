// Keep overloaded legacy commands synchronous unless a classical input is present.
export const classicalCommands=new Set([
  'GroebnerBasis','NormalForm','IdealContains','IdealIntersection','SameIdeal','Eliminate','HasPreimage',
  'Saturate','ProjectiveClosure','ProjectiveSet','AffineSet','AffineChart','CoordinateRing','DefiningIdeal',
  'ChangeRing','Reframe','Degree','ArithmeticGenus','Resultant','Discriminant','SingularLocus',
  'TangentCone','Multiplicity','IntersectionMultiplicity','Bezout'
]);
const operation=new RegExp('\\b(?:'+[...classicalCommands].join('|')+')\\s*\\(');
export function isClassicalInput(input:string){
  return operation.test(input)||/\bPolynomialRing\s*\([^,]*,\s*\[/.test(input);
}
