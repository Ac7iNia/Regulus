import type { ConstructionDefinition } from '@projective3d/contracts';
import { pointDefinition, tetrahedronDefinitions } from '@projective3d/basic';

/** Exact literal inputs and versioned calls, never mathematical output or mesh data. */
export const referenceTetrahedron: readonly ConstructionDefinition[] = [
  pointDefinition('vertex-a', 'A', ['-0.3','0.1','2.8','1']),
  pointDefinition('vertex-b', 'B', ['-1.5','-1','0.25','1']),
  pointDefinition('vertex-c', 'C', ['1.6','-0.85','0.25','1']),
  pointDefinition('vertex-d', 'D', ['0.3','1.65','0.25','1']),
  ...tetrahedronDefinitions('tetrahedron-abcd', 'ABCD', ['vertex-a','vertex-b','vertex-c','vertex-d']),
];

/** Additive creation keeps previous drawings, names and references intact. */
export function newReference(existing:readonly ConstructionDefinition[]){
  const names=new Set(existing.map(d=>d.name));
  const definitions=referenceTetrahedron.slice(0,4).map(d=>{
    let name=d.name,n=1;
    while(names.has(name))name=d.name+(++n);
    return {...d,id:crypto.randomUUID(),name};
  });
  const id=crypto.randomUUID(),vertices=definitions.map(d=>d.id);
  let name='ABCD',n=1;
  while([...names].some(x=>x===name||x.startsWith(name+'.')))name='T'+n++;
  return {id,definitions:[...definitions,...tetrahedronDefinitions(id,name,vertices)]};
}
