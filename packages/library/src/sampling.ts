import type {ConstructionDefinition} from '@projective3d/contracts';

// Keep the grid bounded, including when the drawing comes from a file.
export function surfaceResolution(d:ConstructionDefinition, standard:number){
  if(d.kind!=='surface'&&d.kind!=='curve')return standard;
  switch(d.appearance?.sampling){
    case 'coarse':return Math.round(standard*2/3);
    case 'fine':return Math.round(standard*3/2);
    default:return standard;
  }
}
