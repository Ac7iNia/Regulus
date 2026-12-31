import {correspondenceTools,numericalCorrespondence} from './numeric-correspondence.ts';
import {numericMembers,numericalMember} from './numeric-members.ts';
import {numericalSphereFamily,sphereFamily} from './numeric-sphere-family.ts';
import {numericalPolarity,polarTools} from './numeric-polarity.ts';
import {mapTool,numericalMap} from './numeric-map-action.ts';
import {lineParameters,lineTools,numericalFamily} from './numeric-line-family.ts';
import {centerTools,numericalCenter} from './numeric-centers.ts';
import {numericalSurface} from './numeric-feature-surfaces.ts';
import {numericalEllipsoid,tetrahedralFields} from './numeric-feature-tetrahedron.ts';
import {reciprocalFields,reciprocalPencils} from './numeric-feature-reciprocal.ts';
import type {ConstructionDefinition,GeometryValue,KernelPort,NumericCertificate,ScalarValue} from '@projective3d/contracts';
import {checkedConstruction,represented} from '@projective3d/library';
import {NumericCheck,trusted,uncertain} from './numeric-vector.ts';
import {DomainError,numberOf} from './quantities.ts';

export function numericGeometry(name:string){
  if(correspondenceTools.has(name))return numericalCorrespondence;
  if(numericMembers.has(name))return numericalMember;
  if(sphereFamily.has(name))return numericalSphereFamily;
  if(polarTools.has(name))return numericalPolarity;
  if(mapTool(name))return numericalMap;
  if(lineTools.has(name))return numericalFamily;
  if(centerTools.has(name))return numericalCenter;
  if(name==='SteinerInellipsoid'||name==='SteinerCircumellipsoid')return numericalEllipsoid;
  if(name==='SimsonWallace'||name==='SimsonWallacePoints'||name==='WeddleQuartic'||
    tetrahedralFields.test(name)||reciprocalFields.test(name))return numericalSurface;
}

export const numericParameterGeometry=(name:string)=>lineParameters.has(name)||reciprocalPencils.has(name)||
  /^(?:PedalVolumeCubic|DesmicQuartic)(?:Points)?$/.test(name);
export function numericalParameterized(d:ConstructionDefinition,objects:readonly GeometryValue[],args:ScalarValue[],
  refs:readonly GeometryValue[],kernel:KernelPort,local:NumericCertificate|undefined){
  if(!local||!refs.every(v=>trusted(v)||represented(v)))return uncertain();
  if(lineParameters.has(d.tool.name))return numericalFamily(d,objects,kernel,args,refs,local);
  if(!args.length&&d.parameters.scalars?.length===1){
    const literal=kernel.evaluate({protocolVersion:1,op:'real',source:d.parameters.scalars[0]});
    if(literal.status!=='exact')return uncertain();
    args=[literal.value as ScalarValue];
  }
  if(args.length!==1||args[0].dimension!==0&&!(d.tool.name.startsWith('PedalVolumeCubic')&&args[0].dimension===3))
    throw new DomainError('参数量纲不符');
  const aux:GeometryValue={kind:'scalar',points:[],approximate:true,precision:local};
  const check=new NumericCheck([...objects,...refs,aux]);
  return checkedConstruction(numericalSurface(d,objects,kernel,numberOf(args[0]),check),[aux]);
}
