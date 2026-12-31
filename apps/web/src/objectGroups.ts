import type {ConstructionDefinition} from '@projective3d/contracts';
import type {ObjectCollection} from '@projective3d/document';
export type ObjectGroup=ObjectCollection;
export const groupKey='projective3d.object-groups.v1';

export function readGroups(raw:string|null):ObjectGroup[]{
  if(!raw)return [];
  try{
    const groups=JSON.parse(raw);
    if(!Array.isArray(groups))return [];
    const seen=new Set<string>(),out:ObjectGroup[]=[];
    for(const g of groups){
      if(!g||typeof g.id!=='string'||!g.id||seen.has(g.id)||typeof g.name!=='string'||!g.name.trim()||
        !Array.isArray(g.ids)||g.ids.length>10000||g.ids.some((id:unknown)=>typeof id!=='string'||!id))continue;
      const ids=Array.from(new Set<string>(g.ids));
      if(ids.length<2)continue;
      seen.add(g.id);out.push({id:g.id,name:g.name.trim(),ids});
    }
    return out;
  }catch{return [];}
}

// Missing members can return on undo. Only an explicit group edit may
// discard them. Names and object types are never used for identity.
export function visibleGroups(groups:readonly ObjectGroup[],definitions:readonly Pick<ConstructionDefinition,'id'>[]){
  const live=new Set(definitions.map(d=>d.id));
  return groups.map(g=>({...g,ids:g.ids.filter(id=>live.has(id))})).filter(g=>g.ids.length);
}
export function nextGroupName(groups:readonly ObjectGroup[],base="组"){
  const taken=new Set(groups.map(g=>g.name));
  let n=1;
  while(taken.has(base+' '+n))n++;
  return base+' '+n;
}
export function sameMembers(a:readonly string[],b:readonly string[]){
  const set=new Set(a);
  return a.length===b.length&&b.every(id=>set.has(id));
}

export function collectionTitle(groups:readonly ObjectGroup[],suggestion?:string){
  const base=suggestion?.trim().slice(0,120);
  if(base&&!groups.some(g=>g.name===base))return base;
  return nextGroupName(groups,base||'集合');
}

export function addMembers(members:readonly string[],ids:readonly string[]){
  return [...new Set([...members,...ids])];
}

// Old browser groups are read-only suggestions until explicitly copied.
// Never link another drawing by a name, or let a local edit replace a saved set.
export function importableGroups(local:readonly ObjectGroup[],saved:readonly ObjectGroup[],definitions:readonly Pick<ConstructionDefinition,'id'>[]){
  const ids=new Set(saved.map(g=>g.id));
  return visibleGroups(local,definitions).filter(g=>!ids.has(g.id));
}
