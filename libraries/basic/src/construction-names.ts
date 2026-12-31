import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import {tetraCenterSymbols} from '@projective3d/library';

export type CorrespondenceNaming='letters'|'numbers'|'primes';

// A prime is stored after the whole identifier. This also works for images
// of indexed points, e.g. P_A' and P_1_A'. Names never replace input IDs.
function indexed(name:string,suffix:string){
  return name.replace(/'*$/,primes=>'_'+suffix+primes);
}
function available(name:string,existing:readonly Definition[]){
  if(!existing.some(d=>d.name===name))return name;
  const used=new Set(existing.map(d=>d.name));
  for(let n=2;;n++){
    const next=indexed(name,String(n));
    if(!used.has(next))return next;
  }
}
const identifier=/^[\p{L}_][\p{L}\p{N}_]*'*$/u;

// Ordered input points are authoritative. A frozen or transformed solid
// can retain its four coordinates without exposing four vertex objects.
export function correspondenceVertices(inputs:readonly Definition[],existing:readonly Definition[]){
  const tetra=inputs.find(d=>d.kind==='tetrahedron');
  const ids=tetra?tetra.inputs:inputs.slice(0,4).map(d=>d.id);
  return [...'ABCD'].map((fallback,i)=>{
    const vertex=ids.length===4&&existing.find(d=>d.id===ids[i]);
    return vertex&&vertex.kind==='point'&&/^[\p{L}\p{N}_]+$/u.test(vertex.name)?vertex.name:fallback;
  });
}
export function correspondenceNames(command:string,inputs:readonly Definition[],existing:readonly Definition[],format:CorrespondenceNaming='letters'){
  const far=command==='FarPoint';
  const [a,b,c,d]=correspondenceVertices(inputs,existing);
  const origin=inputs.some(d=>d.kind==='tetrahedron')?inputs.find(d=>d.kind==='point'):inputs[4];
  const source=origin&&identifier.test(origin.name)?origin.name:'P';
  return (far?[a+b,a+c,a+d]:[a,b,c,d]).map((letters,i)=>{
    const name=far&&format==='primes'?source+"'".repeat(i+1):indexed(source,far&&format==='numbers'?String(i+1):letters);
    return available(name,existing);
  });
}

export function derivedName(command:string,origin:Definition|undefined,inputs:readonly Definition[],
    scalars:readonly string[],existing:readonly Definition[],format:CorrespondenceNaming){
  const symbol=tetraCenterSymbols.get(command);
  if(symbol)return available(symbol,existing);
  if(!origin)return;
  if(command==='NearPoint'||command==='FarPoint')
    return correspondenceNames(command,inputs,existing,format)[Number(scalars[0])-1];
  if(identifier.test(origin.name))return available(origin.name+"'",existing);
}
