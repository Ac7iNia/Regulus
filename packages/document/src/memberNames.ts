import {nativePartKey,partKey,reservedPartKey,oldOrdinal,type ConstructionDefinition as Definition} from '@projective3d/contracts';
import {frameAliases} from '@projective3d/library';

// The address comes from the construction. name is only a materialized default
// (for consumers of legacy files) or the user's independent, editable alias.
function path(owner:string,key:string){
  const name=owner?owner+'.'+key:'';
  if(name.length>4096)throw new Error('成员路径超过 4096 个字符');
  return name;
}

// A slot is addressed by owner ID and canonical index. A changed parameter
// can move a part even when no object was renamed and its inputs are identical.
export function changedPartIdentity(before:Definition|undefined,after:Definition){
  if(before===after||!before?.parameters.indices&&!after.parameters.indices)return false;
  const key=nativePartKey(after);
  return key!==(before&&nativePartKey(before))||!!key&&after.inputs[0]!==before?.inputs[0];
}

function setName(d:Definition,name:string,mode:Definition['partMode'],prefer:boolean):Definition{
  if(d.name===name&&d.partMode===mode&&!!d.preferName===prefer)return d;
  const {partMode:_,preferName:__,...rest}=d;
  return {...rest,name,...(mode&&{partMode:mode}),...(prefer&&{preferName:true})};
}

function legacyMode(d:Definition,owner:Definition,key:string):Definition['partMode']{
  // Old native constructors used a deterministic suffix. A bare assignment
  // used a fresh ID even when it happened to name the same geometric segment.
  const ordinal=oldOrdinal(d,key);
  const slot=ordinal?'edge-'+(Number(ordinal.slice(1))-1):
    owner.kind==='polygon'&&key.startsWith('e')?'edge-'+(Number(key.slice(1))-1):
    owner.kind==='pentahedron'?key[0]+(Number(key.slice(1))-1):'face-'+(Number(key.slice(1))-1);
  const defaultId=d.id===owner.id+'-'+slot;
  const suffix=d.name.slice(d.name.lastIndexOf('.')+1);
  const sameSuffix=suffix===key||suffix===ordinal;
  const spelled=d.name.includes('.')&&sameSuffix;
  if(!d.preferName&&spelled&&(defaultId||d.name===owner.name+'.'+suffix))return 'auto';
  // preferName only describes how to draw a label. A renamed assignment
  // can have it too. Without a constructor ID never promote it to a slot.
  if(defaultId)return 'named';
  return 'copy';
}

// Only migrate live document revisions. Personal tool bodies must keep the
// original bytes and optional fields used to verify their package digest.
export function restorePartNames(records:readonly Definition[]):readonly Definition[]{
  const byId=new Map(records.map(d=>[d.id,d])),occupied=new Set<string>();
  const resolved=new Map<string,Definition>();
  for(const d of records){
    const key=partKey(d);
    if(!key){if(d.partMode)throw new Error('成员身份与构造不符');continue;}
    const owner=byId.get(d.inputs[0]);
    if(!owner||owner.internal){
      resolved.set(d.id,setName(d,d.name,'copy',!!d.preferName));continue;
    }
    const mode=d.partMode??legacyMode(d,owner,key);
    // Keep an existing ordinal spelling in the old file, but do not move a
    // stale owner prefix forward. New solids always generate endpoint keys.
    const ordinal=oldOrdinal(d,key);
    const legacy=ordinal&&d.name===owner.name+'.'+ordinal;
    const name=mode==='auto'&&!legacy?path(owner.name,key):d.name;
    const updated=setName(d,name,mode,mode==='auto'?!name:!!d.preferName);
    if(mode!=='copy'){
      const identity=owner.id+'.'+key;
      if(occupied.has(identity))throw new Error('重复的原生成员 '+key);
      occupied.add(identity);
    }
    resolved.set(d.id,updated);
  }
  return resolved.size?records.map(d=>resolved.get(d.id)??d):records;
}

// Retain existing *literal* dotted names in old drawings. Do not let a new
// rename or addition hijack a live slot, even when the slot has its own alias.
export function checkPartNames(records:readonly Definition[],previous:readonly Definition[]){
  const owners=new Map(records.filter(d=>d.name&&['tetrahedron','triangle','pentahedron','polygon'].includes(d.kind)).map(d=>[d.name,d]));
  if(!owners.size)return;
  const reserved=new Map<string,string>();
  const byId=new Map(records.map(d=>[d.id,d]));
  for(const d of records){
    const key=nativePartKey(d);
    if(!key)continue;
    const owner=byId.get(d.inputs[0]);
    if(!owner||!owner.name||owner.internal)continue;
    const address=path(owner.name,key);
    if(reserved.has(address))throw new Error('重复的原生成员 '+address);
    reserved.set(address,d.id);
  }
  const before=new Map(previous.map(d=>[d.id,d]));
  for(const d of records){
    const dot=d.name.lastIndexOf('.');
    if(dot<1)continue;
    const owner=owners.get(d.name.slice(0,dot));
    if(!owner)continue;
    const old=before.get(d.id);
    if(old?.name===d.name&&before.get(owner.id)?.name===owner.name)continue;
    const slot=reservedPartKey(owner.kind,d.name.slice(dot+1),owner.tool.name==='Polygon'?owner.inputs.length:undefined);
    if(!slot)continue;
    const target=reserved.get(owner.name+'.'+slot);
    if(target&&target!==d.id)throw new Error('成员路径已使用 '+d.name);
    // A user can keep a detached literal T.f1. Reusing T as a different
    // host must not silently turn that literal into the new host's face.
    if(!target&&(before.has(d.id)||before.has(owner.id)))
      throw new Error('成员路径与已有对象重名, 请先重命名 '+d.name);
  }
}

export function renamedDefinitions(records:readonly Definition[],changes:ReadonlyMap<string,string>,frameId?:string,
  conflict:'release'|'reject'='reject'):readonly Definition[]{
  const byId=new Map(records.map(d=>[d.id,d])),targets=new Map<string,string>();
  for(const [id,raw] of changes){
    const d=byId.get(id),name=raw.trim();
    if(!d||d.internal)throw new Error('对象不存在');
    if(!name&&!nativePartKey(d))throw new Error('名称不能为空');
    if(name.length>4096)throw new Error('对象名称最多 4096 个字符');
    if(d.kind==='scalar'&&name==='e')throw new Error('e 是自然常数, 请使用其他名称');
    if(d.kind==='scalar'&&name==='pi')throw new Error('pi 是圆周率, 请使用其他名称');
    targets.set(id,name);
  }
  const release=new Set<string>();
  if(conflict==='release'){
    const claimed=new Set([...targets.values()].filter(Boolean));
    for(const d of records)if(!d.internal&&!targets.has(d.id)&&claimed.has(d.name)){
      if(d.partMode==='auto')throw new Error('成员路径已使用 '+d.name);
      release.add(d.id);
    }
  }
  const frame=frameId?byId.get(frameId):undefined;
  const aliases=frame&&frameAliases(records,frame);
  const taken=new Set<string>();
  const next=records.map(d=>{
    const key=nativePartKey(d),target=targets.get(d.id);
    let mode=d.partMode,name=d.name,prefer=!!d.preferName;
    if(release.has(d.id)){
      name='';prefer=true;
    }else if(key){
      const owner=d.inputs[0];
      const parent=byId.get(owner);
      const prefix=release.has(owner)?'':targets.get(owner)??parent?.name??'';
      const defaultName=path(prefix,key);
      if(target!==undefined){
        const ownSlot=parent&&prefix&&target.startsWith(prefix+'.')&&
          reservedPartKey(parent.kind,target.slice(prefix.length+1),parent.tool.name==='Polygon'?parent.inputs.length:undefined)===key;
        mode=!target||ownSlot?'auto':'named';
        name=mode==='auto'?defaultName:target;
        prefer=mode==='auto'?!name:aliases?.get(name)?.id!==d.id;
      }else if(mode==='auto'&&(release.has(owner)||targets.has(owner))){
        name=defaultName;prefer=!name;
      }
    }else if(target!==undefined){
      name=target;prefer=d.kind==='point'&&aliases?.get(name)?.id!==d.id;
    }
    if(name&&taken.has(name))throw new Error('对象名称已使用');
    if(name)taken.add(name);
    return setName(d,name,mode,prefer);
  });
  checkPartNames(next,records);
  return next;
}
