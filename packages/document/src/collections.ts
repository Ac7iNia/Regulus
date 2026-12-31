import type {ConstructionDefinition} from '@projective3d/contracts';

/** Ordered references to existing objects. A collection is never a construction input. */
export interface ObjectCollection {
  readonly id:string;
  readonly name:string;
  readonly ids:readonly string[];
}

export const collectionNameLimit=128;
type Reference=Pick<ConstructionDefinition,'id'>;
const singleLine=(v:unknown):v is string=>typeof v==='string'&&!/[\u0000-\u001f\u007f]/.test(v);

export function readCollections(value:unknown,definitions:readonly Reference[]):readonly ObjectCollection[]{
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>10000)throw new Error('对象集合列表无效');
  if(!value.length)return [];
  const live=new Set(definitions.map(d=>d.id));
  const used=new Set<string>(),names=new Set<string>();
  const result:ObjectCollection[]=[];
  for(const item of value){
    if(!item||typeof item!=='object'||Array.isArray(item))throw new Error('对象集合无效');
    const {id,name,ids}=item;
    if(!singleLine(id)||!id.trim()||id.length>128||used.has(id)||live.has(id))
      throw new Error('集合 ID 无效或重复');
    if(!singleLine(name)||!name.trim()||name.trim().length>collectionNameLimit)
      throw new Error('集合名称应为 1 至 128 个字符');
    const label=name.trim();
    if(names.has(label))throw new Error('集合名称已使用');
    if(!Array.isArray(ids)||ids.length>10000)throw new Error('集合成员列表无效');
    const members=new Set<string>();
    for(const member of ids){
      if(typeof member!=='string'||!live.has(member))throw new Error('集合成员不存在');
      if(members.has(member))throw new Error('集合成员重复');
      members.add(member);
    }
    used.add(id);names.add(label);
    result.push({id,name:label,ids:[...members]});
  }
  return result;
}

// Deletion (including cascading deletion) changes membership in the same
// history entry. Keep empty collections, and never infer members by name.
export function retainMembers(collections:readonly ObjectCollection[],next:readonly Reference[]){
  const live=new Set(next.map(d=>d.id));
  let changed=false;
  const kept=collections.map(group=>{
    if(live.has(group.id))throw new Error('对象 ID 与集合 ID 重复');
    if(group.ids.every(id=>live.has(id)))return group;
    changed=true;
    return {...group,ids:group.ids.filter(id=>live.has(id))};
  });
  return changed?kept:collections;
}
