import type {ConstructionDefinition,ObjectNotes} from '@projective3d/contracts';

export type {ObjectNotes};
export const objectNoteLimit=4096;
export const emptyObjectNotes:ObjectNotes=Object.freeze({});

type Reference=Pick<ConstructionDefinition,'id'|'internal'>;

export function hasObjectNotes(notes:ObjectNotes|undefined):boolean{
  if(!notes)return false;
  for(const _ in notes)if(Object.hasOwn(notes,_))return true;
  return false;
}

export function normalizeObjectNote(text:unknown):string{
  if(typeof text!=='string')throw new Error('对象笔记内容无效');
  const unified=text.replace(/\r\n?/g,'\n');
  if(unified.length>objectNoteLimit)throw new Error('对象笔记最多 '+objectNoteLimit+' 个字符');
  return unified.trim();
}

export function readObjectNotes(value:unknown,definitions:readonly Reference[]):ObjectNotes{
  if(value===undefined)return emptyObjectNotes;
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('对象笔记格式无效');
  const entries=Object.entries(value);
  if(entries.length>10000)throw new Error('对象笔记数量过多');
  if(!entries.length)return emptyObjectNotes;
  const live=new Set(definitions.filter(d=>!d.internal).map(d=>d.id));
  const result:Record<string,string>=Object.create(null);
  let count=0;
  for(const [id,raw] of entries){
    if(typeof id!=='string'||!id||id.length>4096)throw new Error('对象笔记标识无效');
    const text=normalizeObjectNote(raw);
    if(!live.has(id)||!text)continue;
    result[id]=text;
    count++;
  }
  return count?Object.fromEntries(Object.entries(result)):emptyObjectNotes;
}

// Deletion (including cascading deletion) prunes notes for removed objects
// in the same undo step, while renames keep stable IDs untouched.
export function retainNotes(notes:ObjectNotes,next:readonly Reference[]):ObjectNotes{
  if(!hasObjectNotes(notes))return notes;
  const live=new Set(next.filter(d=>!d.internal).map(d=>d.id));
  let changed=false;
  const kept:[string,string][]=[];
  for(const [id,text] of Object.entries(notes)){
    if(live.has(id))kept.push([id,text]);
    else changed=true;
  }
  if(!changed)return notes;
  return kept.length?Object.fromEntries(kept):emptyObjectNotes;
}
