import {intrinsic,intrinsicTools} from './riemannian/catalog.ts';
import {intrinsicSpec} from './riemannian/evaluate.ts';
import {featureLoci,fixedFrameSurface} from './tetrahedron/feature-loci.ts';
import {pivotSectionTools} from './tetrahedron/pivot-section.ts';
import {schlafliTools} from './schlafli-tools.ts';
import {classicSurfaces} from './classic-surfaces.ts';
import {basicLibrary} from '@projective3d/library';
import {tetFamilies,fixedTetFamilies} from './tetrahedron/tet-families.ts';
import {surfaceTools} from './polar-surface.ts';
import {regionTools} from './section-region.ts';
import {metadataOnly} from './descriptor-mode.ts';
import {registerGeometryTools,type ConstructionRegistry} from '@projective3d/library';
import {expressionTools,dynamic,retainPrecision} from './dynamic.ts';
import {differentialSpec} from './differential.ts';
import {differentialCommands} from './differential-tools.ts';
import {numericConstructions,numericOnly} from './numeric-construction.ts';
import {numericGeometry} from './numeric-geometry.ts';
import {numericFeatureResampling} from './numeric-feature-surfaces.ts';
import {lineGeometryTools,fixedLineFamily,fixedQuadraticFamily} from './line-geometry/index.ts';
import {lieTools} from './lie/tools.ts';
import {fixedSystem} from './projective/quadric-systems.ts';
import {projectiveTools,legacyProjectiveTools,fixedProjectiveMap} from './projective/index.ts';
import {triangleTools,fixedTriangleCubic} from './triangle/index.ts';
import {cubicTools,fixedCubic,legacyCubicTools} from './twisted-cubic/index.ts';
import {tetrahedronTools,legacyMeasures,legacyTetrahedronTools,fixedInvolutions,fixedPlaneImage,fixedLineImage} from './tetrahedron/index.ts';

export const modules=[...intrinsicTools,...projectiveTools,...tetrahedronTools,...cubicTools,...triangleTools,...lineGeometryTools,...lieTools,...regionTools(metadataOnly),
  ...tetFamilies(basicLibrary),...featureLoci(basicLibrary),...surfaceTools(metadataOnly),...classicSurfaces,...schlafliTools,...pivotSectionTools(basicLibrary)];
export const commandModules=[...modules,...legacyMeasures];

export function registerModules(registry:ConstructionRegistry){
  registry.register(fixedLineFamily);
  registry.register(fixedCubic);
  registry.register(fixedTriangleCubic);
  for(const t of [...fixedInvolutions,...fixedTetFamilies(basicLibrary)])registry.register(t);
  registry.register(fixedFrameSurface(basicLibrary,'SteinerInversePedal'));
  registry.register(fixedFrameSurface(basicLibrary,'SimsonEnvelope'));
  registry.register(fixedQuadraticFamily);
  registry.register(fixedPlaneImage);
  registry.register(fixedLineImage);
  registry.register(fixedProjectiveMap);
  registry.register(fixedSystem(basicLibrary));
  for(const tool of [...commandModules,...legacyTetrahedronTools,...legacyProjectiveTools,...legacyCubicTools]){
    const geometry=intrinsic(tool.id);
    if(geometry){registry.register(intrinsicSpec(geometry));continue;}
    if(differentialCommands.has(tool.command)){
      registerGeometryTools(registry,[tool],original=>differentialSpec(tool,original));
      continue;
    }
    const decorate=expressionTools.includes(tool.id)||numericConstructions.has(tool.id)||numericOnly.has(tool.id)||numericGeometry(tool.id)
      ?((spec:Parameters<typeof dynamic>[0])=>numericFeatureResampling(dynamic(spec,tool.scalars))):undefined;
    registerGeometryTools(registry,[tool],decorate??retainPrecision);
  }
}
