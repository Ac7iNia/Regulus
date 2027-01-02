import {DependencyGraph,type DependencyNode} from '@projective3d/graph';

// Resolve once at pointer-down, before a drag can overwrite the current selection.
export function keepGeneratedSelection(nodes:readonly DependencyNode[],selected:string|null,id:string){
  return !!selected&&selected!==id&&new DependencyGraph(nodes).affected([id]).has(selected);
}
