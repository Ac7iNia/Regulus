import {defaultPointColor} from '@projective3d/contracts';
import type {ConstructionDefinition,LibraryImport,ToolReference,ObjectKind} from '@projective3d/contracts';

export const basicLibrary = {package:'projective3d.basic',version:'0.1.0',alias:'basic'} as const;
export const doubleSixColors=['#2874b6','#d24b38'] as const;
export const objectColors:Record<ObjectKind,string>={metric:'#228d91',tensor:'#7559ae',movingFrame:'#288a88',kleinQuadric:'#357b98',lieSphere:'#b46344',quadricSystem:'#7267ac',sphereFamily:'#117d83',lineFamily:'#187f94',projectiveMap:'#a066b3',isoconjugation:'#a066b3',list:'#6054d8',matrix:'#6054d8',vector:'#d57434',point:defaultPointColor,line:'#4b638e',segment:'#4b638e',plane:'#7797c7',sphere:'#b38b58',quadric:'#9676aa',circle:'#4b638e',curve:'#4b638e',surface:'#9676aa',scalar:'#49775d',pointSet:'#b35348',triangle:'#4285be',polygon:'#4285be',tetrahedron:'#6b9077',pentahedron:'#267c70'};

// Look up the original by the stored argument order, not the picking order.
// A rotation may have a scalar dependency after the geometric arguments.
export function imageSourceId(tool:string,inputs:readonly string[]):string|undefined{
  if(/^(?:Mirror|CentralSymmetry|Rotate|Invert|Translate$|HarmonicSkew$|BiformFiber(?:Point|Line|Plane)At$)/.test(tool))return inputs[0];
  if(/^(?:NearPoint|FarPoint|Isogonal(?:Line|Plane)?(?:Points)?$|Isoconjugate|TriangleIsogonal|Harmonic$|(?:Bary)?Transform(?:Point|Line|Plane|Sphere|Circle|Quadric|Curve|Surface|Family))/.test(tool))
    return inputs.at(-1);
  // These actions all store the source last, even when a plane or the
  // direction is explicit. A point can have a line or a plane as its image.
  if(/^(?:MapStrict|Map|Plane|KleinKlein|Biform|Cremona|Birational|RulingMap)(?:Image|Preimage)/.test(tool)||
    tool.startsWith('QuarticRulingInvolution')||
    /^(?:Planar)?Correlate(?:Inverse)?(?:point|line|plane)$/.test(tool)||
    /^Range(?:Preimage)?(?:Point|Line|Plane)(?:Point|Line|Plane)$/.test(tool))
    return inputs.at(-1);
}
const previous=new Set(['projective','tetrahedron','triangle','twistedcubic','line-geometry'].map(id=>'projective3d.'+id));
const merged=(ref:Pick<ToolReference,'package'|'version'>)=>ref.version===basicLibrary.version&&previous.has(ref.package);

// Keep unknown versions and user tools intact, including immutable nested package contents.
export function builtinReference(ref:ToolReference):ToolReference{
  return merged(ref)?{...ref,package:basicLibrary.package}:ref;
}
export function builtinDefinitions(defs:readonly ConstructionDefinition[]){
  return defs.map(d=>merged(d.tool)?{...d,tool:builtinReference(d.tool)}:d);
}
export function builtinImports(imports:readonly LibraryImport[],ensureBasic=false):readonly LibraryImport[]{
  if(!imports.some(merged)){
    // An explicit reference to a different basic version must remain missing.
    if(!ensureBasic||imports.some(i=>i.package===basicLibrary.package))return imports;
  }
  const rest=imports.filter(i=>!merged(i));
  if(rest.some(i=>i.package===basicLibrary.package&&i.version===basicLibrary.version))return rest;
  let alias:string=basicLibrary.alias;
  for(let suffix=1;rest.some(i=>i.alias===alias);suffix++)alias='basic_'+suffix;
  return [{...basicLibrary,alias},...rest];
}
