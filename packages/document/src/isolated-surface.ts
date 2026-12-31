import type {ConstructionDefinition} from '@projective3d/contracts';

// Only these built-ins can separate the display equation from the
// mathematical result without a second registry or WASM instance.
export function isolatedSurface(d:ConstructionDefinition){
  if(d.kind!=='surface'||d.tool.package!=='projective3d.basic')return false;
  const name=d.tool.name;
  if(/^(?:BaryImplicitSurface|ImplicitSurface|HessianSurface)Budget$/.test(name))return true;
  return /^(?:BaryImplicitSurface|ImplicitSurface|PivotQuartic|ComplexQuartic(?:Cubic)?)(?:Points|Map)?$/.test(name)||
    /^(?:FixedComplexQuartic|ClebschCubic|CayleyCubic|KummerQuartic|Tetrahedroid)$/.test(name);
}
