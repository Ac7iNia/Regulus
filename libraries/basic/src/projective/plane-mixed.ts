import {matrix,type Linear,type V} from './dynamics-linear.ts';
import {carrierChart,planeExtension} from './planar-dual.ts';
import {constraintBasis,uniqueMatrix} from './spatial-constraints.ts';

// Each pair contributes two linear constraints on a 3x3 matrix. A valid
// 2+2 configuration has a stabilizer, so counting equations is insufficient.
export function mixedPlane(o:Linear,v:readonly V[],correlation:boolean):V{
  const x=v.slice(-8,-4),y=v.slice(-4);
  const source=carrierChart(o,x,v.length===10?v[0].coordinates:undefined);
  const target=carrierChart(o,y,v.length===10?v[1].coordinates:undefined);
  const a=uniqueMatrix(o,constraintBasis(o,3,x.map(source.span),y.map(target.span),correlation));
  return correlation?{...matrix(a),plane:source.p,targetPlane:target.p}:planeExtension(o,source,target,a);
}
