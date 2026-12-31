import type {ObjectKind} from './construction.ts';

// Keep the tree controls, saved view filters and chart in agreement.
const sphereKinds:ReadonlySet<ObjectKind>=new Set([
  'point','sphere','plane','line','segment','circle','lieSphere','sphereFamily'
]);

export function supportsSphereSpace(kind:ObjectKind,tool?:string){
  return sphereKinds.has(kind)||kind==='surface'&&(tool==='DupinCyclide'||tool==='DupinFamily');
}
