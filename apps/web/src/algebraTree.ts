import {memberTypes,type AlgebraValue} from '@projective3d/basic/algebra';
import type {AlgebraObject} from './algebraScope.ts';

const structures=new Set<string>([...memberTypes.map(type=>type.owner),'set','homSpace']);
export const memberTool=new Map<string,string>(memberTypes.map(type=>[type.type,type.id]));
type Objects=ReadonlyMap<string,AlgebraObject>;
function homKey(value:AlgebraValue){
  const a=(value.source as AlgebraValue)?.objectId,b=(value.target as AlgebraValue)?.objectId;
  return a&&b?JSON.stringify([a,b]):undefined;
}
function homIndex(objects:Objects){
  const index=new Map<string,string>();
  for(const o of objects.values()){
    if(o.value.kind!=='homSpace')continue;
    const key=homKey(o.value);
    if(key&&!index.has(key))index.set(key,o.id);
  }
  return index;
}
export function ownerId(object?:AlgebraObject,objects?:Objects,spaces?:ReadonlyMap<string,string>){
  const owner=object?.value.kind==='element'?object.value.owner:object?.value.homSpace;
  if(owner&&typeof owner==='object'&&'objectId' in owner&&typeof owner.objectId==='string'){
    const id=owner.objectId;
    if(!objects||objects.has(id))return id;
    const alias=[...objects.values()].find(o=>o.row?.link?.id===id);
    if(alias)return alias.id;
  }
  // Display membership does not create a dependency back to a later Hom(f).
  const v=object?.value;
  if(objects&&v?.kind==='map'&&(v.homomorphism||v.rule==='identity')){
    const key=homKey(v);
    if(key)return (spaces??homIndex(objects)).get(key);
  }
}

export type AlgebraBranch={object:AlgebraObject;children?:AlgebraObject[]};
export function algebraTree(objects:ReadonlyMap<string,AlgebraObject>,pins:ReadonlySet<string>,
  labels:Record<string,string>,query:string,ordered:boolean){
  const search=query.trim().toLowerCase();
  const matches=(object:AlgebraObject)=>!search||
    [object.value.homomorphism?labels.homomorphism:'',labels[object.type],labels[object.value.kind],object.name,object.value.display].join(' ').toLowerCase().includes(search);
  const spaces=homIndex(objects);
  const members=new Map<string,AlgebraObject[]>();
  for(const object of objects.values()){
    const parent=ownerId(object,objects,spaces);
    if(!parent||!objects.has(parent))continue;
    const list=members.get(parent)??[];
    list.push(object);
    members.set(parent,list);
  }
  const groups=new Map<string,AlgebraBranch[]>();
  const pinned:AlgebraBranch[]=[];
  for(const object of objects.values()){
    const kind=object.value.homomorphism?'homomorphism':object.value.kind;
    const parent=ownerId(object,objects,spaces);
    if(parent&&members.has(parent))continue;
    const hit=matches(object);
    let children:AlgebraObject[]|undefined;
    if(structures.has(kind)){
      const all=members.get(object.id)??[];
      children=hit?all:all.filter(matches);
      children.sort((a,b)=>Number(pins.has(b.id))-Number(pins.has(a.id)));
    }
    if(!hit&&!children?.length)continue;
    // Pinning a member promotes its branch without duplicating either row.
    const branch={object,children};
    if(pins.has(object.id)||children?.some(child=>pins.has(child.id))){
      pinned.push(branch);
      continue;
    }
    const label=ordered?'':labels[kind]??kind;
    const list=groups.get(label)??[];
    list.push(branch);
    groups.set(label,list);
  }
  const entries=[...groups];
  if(pinned.length)entries.unshift(['置顶',pinned]);
  return entries;
}
