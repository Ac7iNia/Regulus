import {DependencyGraph} from '@projective3d/graph';
import {tetrahedronFaces} from '@projective3d/library';
import {rangePoint,remapRangePoint} from './bounds.ts';
import {remapPlaneLabels} from './planeLabels.ts';
import {reservedPartKey,nativePartKey,sharedTopology,structuralVertices,type ConstructionDefinition as Definition} from '@projective3d/contracts';
import {retainCanvasWidgets,type CanvasWidget} from './canvasWidgets.ts';
import {compositeRole} from './compositeParts.ts';
import {retainSharedParts,sharedSlots,transferPart} from './retainedParts.ts';
import type {ConstructionDocument} from './store.ts';

export type DrawingClip=ReturnType<typeof copyObjects>;
export type PasteBinding={target:string}|{anchor:Definition};
type Selection={ids:readonly string[];textId?:string;collectionId?:string;all?:boolean};

// Shared parts aren't dependencies of the borrowing host. Carry a recipe
// separately: adding their original IDs to members would cut the lender's
// edges and pull the entire lender into the clipboard's dependency graph.
function borrowedParts(definitions:readonly Definition[],records:readonly Definition[],members:ReadonlySet<string>){
  const owners=records.filter(d=>members.has(d.id)&&['triangle','polygon','tetrahedron'].includes(d.kind));
  if(!owners.length)return [];
  const topology=sharedTopology(definitions),occupied=new Map<string,Set<string>>();
  const included=new Set(records.map(d=>d.id));
  for(const d of records){
    const key=nativePartKey(d);
    if(!key)continue;
    const id=d.inputs[0];
    if(!occupied.has(id))occupied.set(id,new Set());
    occupied.get(id)!.add(key);
  }
  const recipes:Definition[]=[];
  for(const owner of owners)for(const {key,part} of sharedSlots(owner,topology)){
    if(occupied.get(owner.id)?.has(key))continue;
    const local=transferPart(part,owner,key,topology);
    if(!local)continue;
    // An isolated face has the new tetrahedron's own local frame. A
    // downstream reference to the old face instead includes its original
    // definition in records, so paste will reuse that ordered face.
    const parameters=local.kind==='plane'&&!included.has(part.id)?
      {indices:tetrahedronFaces[Number(key.slice(1))-1]}:local.parameters;
    recipes.push({...local,parameters,partMode:'auto'});
  }
  return recipes;
}

// Store immutable definitions. Including the upstream closure allows a paste
// even after a file change, without serializing sampled or approximate values.
export function copyObjects(doc:ConstructionDocument,selection:Selection,cut=false){
  const byId=new Map(doc.definitions.map(d=>[d.id,d]));
  const picked=new Set((selection.all?[...byId.keys()]:selection.ids).filter(id=>byId.has(id)&&!byId.get(id)?.internal));
  const texts=doc.pageTexts.filter(t=>selection.all||selection.textId===t.id);
  const groups=doc.collections.filter(g=>selection.all||selection.collectionId===g.id);
  // A collection can be the sole selection. Its IDs must never fall
  // through to unrelated objects in a different drawing.
  if(!selection.all)for(const group of groups)for(const id of group.ids)picked.add(id);
  if(!picked.size&&!texts.length&&!groups.length)throw new Error('请先选择要复制的对象');
  let members=new Set(picked);
  if(cut){
    // Match deleteMany's closure. Shared parts can move to another live
    // owner, and their unselected downstream objects then stay in place.
    const affected=new DependencyGraph(doc.definitions).affected(picked);
    const retained=retainSharedParts(doc.definitions,[...picked],affected);
    members=retained===doc.definitions?affected:new DependencyGraph(retained).affected(picked);
  }else for(const d of doc.definitions)if(members.has(d.inputs[0])&&compositeRole(d))members.add(d.id);
  const needed=new Set(members);
  for(const t of texts)for(const ref of t.references??[])if(byId.has(ref.id))needed.add(ref.id);
  for(const id of needed)for(const key of byId.get(id)!.inputs)needed.add(key);
  const records=doc.definitions.filter(d=>needed.has(d.id));
  const imports=doc.imports.filter(i=>records.some(d=>d.tool.package===i.package&&d.tool.version===i.version));
  const frameId=doc.frameId&&members.has(doc.frameId)?doc.frameId:undefined;
  const memberships=cut?doc.collections.filter(g=>!groups.includes(g)&&g.ids.some(id=>members.has(id))):[];
  const groupIds=new Set(groups.map(g=>g.id));
  const widgets=doc.canvasWidgets.filter(w=>w.kind==='toggle'?members.has(w.target)||groupIds.has(w.target):
    members.has(w.x)||members.has(w.y));
  const notes=Object.entries(doc.objectNotes).filter(([id])=>members.has(id));
  const borrowed=borrowedParts(doc.definitions,records,members);
  return {source:doc.workspace,records,members,picked,texts,groups,imports,cut,frameId,memberships,widgets,notes,borrowed};
}

function atomic(doc:ConstructionDocument,operation:()=>void){
  doc.begin();
  try{operation();doc.end();}
  catch(error){doc.end(true);throw error;}
}

export function cutObjects(doc:ConstructionDocument,clip:DrawingClip){
  if(!clip.cut||clip.source!==doc.workspace)throw new Error('剪切对象已变化');
  atomic(doc,()=>{
    if(clip.picked.size)doc.deleteMany([...clip.picked]);
    if(clip.texts.length)doc.setPageTexts(doc.pageTexts.filter(t=>!clip.texts.includes(t)));
    if(clip.groups.length)doc.setCollections(doc.collections.filter(g=>!clip.groups.some(item=>item.id===g.id)));
  });
}

function unique(existing:readonly string[],limit:number){
  const used=new Set(existing),next=new Map<string,number>();
  return (base:string,conflicts?:(name:string)=>boolean,length=limit)=>{
    // A command identifier can have primes only at its end.
    const prime=conflicts?/^[\p{L}_][\p{L}\p{N}_]*('+)$/u.exec(base)?.[1]??'':'';
    const stem=base.slice(0,base.length-prime.length);
    let name=base,index=next.get(base)??1;
    while(used.has(name)||conflicts?.(name)){
      const suffix='_'+index++;
      const tail=prime.slice(0,length-suffix.length-1);
      name=stem.slice(0,length-suffix.length-tail.length)+suffix+tail;
    }
    next.set(base,index);used.add(name);
    return name;
  };
}

// Resolve every copied host first, including hosts stored after their
// children. A manually named part still owns its structural path.
export function nameRecords(existing:readonly Definition[],records:Definition[]){
  const blocked=new Map<Definition['kind'],Set<string>>([
    ['tetrahedron',new Set()],['triangle',new Set()],['polygon',new Set()],['pentahedron',new Set()]
  ]);
  const hosts=new Map<string,string>(),byName=new Map<string,Definition>();
  const slots=new Map<string,Map<string,string>>();
  function remember(d:Definition,name:string){
    if(blocked.has(d.kind)){
      hosts.set(d.id,name);
      if(name)byName.set(name,d);
    }
    const dot=name.lastIndexOf('.');
    if(dot>0)for(const [kind,names] of blocked){
      if(reservedPartKey(kind,name.slice(dot+1)))names.add(name.slice(0,dot));
    }
  }
  for(const d of existing)remember(d,d.name);
  for(const group of [existing,records])for(const d of group){
    const key=nativePartKey(d);
    if(!key)continue;
    const owner=d.inputs[0];
    if(!slots.has(owner))slots.set(owner,new Map());
    slots.get(owner)!.set(key,d.id);
  }
  const claim=unique(existing.map(d=>d.name),4096);
  function assign(d:Definition){
    if(!d.name)return '';
    let length=4096;
    for(const key of slots.get(d.id)?.keys()??[])length=Math.min(length,4095-key.length);
    return claim(d.name,name=>{
      if(blocked.get(d.kind)?.has(name))return true;
      const dot=name.lastIndexOf('.');
      const owner=dot>0&&byName.get(name.slice(0,dot));
      if(!owner)return false;
      const key=reservedPartKey(owner.kind,name.slice(dot+1));
      const id=key&&slots.get(owner.id)?.get(key);
      return !!key&&id!==d.id;
    },length);
  }
  for(const d of records)if(blocked.has(d.kind))remember(d,assign(d));
  return records.map((d):Definition=>{
    const key=d.partMode==='auto'&&nativePartKey(d);
    if(!key)return {...d,name:hosts.get(d.id)??assign(d)};
    const owner=hosts.get(d.inputs[0]);
    const {preferName:_,...part}=d;
    return owner?{...part,name:owner+'.'+key}:{...part,name:'',preferName:true};
  });
}

// Script locals can depend on more locals in any storage order. Traverse
// only private inputs, stopping at public objects and input-free anchors.
function includePrivateInputs(ids:Set<string>,byId:ReadonlyMap<string,Definition>){
  for(const id of ids)for(const input of byId.get(id)?.inputs??[]){
    if(byId.get(input)?.internal)ids.add(input);
  }
}

// Keep intermediate nodes between picked objects in the copy. An external
// native face or edge is a slot on its owner, even after a manual rename.
export function pasteRoots(clip:DrawingClip):readonly Definition[]{
  const byId=new Map(clip.records.map(d=>[d.id,d]));
  const chain=new DependencyGraph(clip.records).affected(clip.members);
  includePrivateInputs(chain,byId);
  const roots=new Set<string>();
  for(const d of clip.records)if(chain.has(d.id))for(const id of d.inputs){
    const input=byId.get(id)!;
    if(chain.has(id)||input.internal)continue;
    const root=nativePartKey(input)?byId.get(input.inputs[0])!:input;
    if(!root.internal&&!chain.has(root.id))roots.add(root.id);
  }
  return clip.records.filter(d=>roots.has(d.id));
}

function bindRoots(doc:ConstructionDocument,clip:DrawingClip,bindings:ReadonlyMap<string,PasteBinding>){
  const roots=new Map(pasteRoots(clip).map(d=>[d.id,d]));
  const {byId:live,part}=sharedTopology(doc.definitions);
  const redirects=new Map<string,string>(),literals=new Map<string,Definition>();
  for(const [id,binding] of bindings){
    const root=roots.get(id);
    if(!root)throw new Error('只能替换选区外的根输入');
    if('target' in binding){
      const target=live.get(binding.target);
      if(!target||target.internal)throw new Error('目标输入不存在');
      if(target.kind!==root.kind)throw new Error('根输入类型不匹配');
      redirects.set(id,target.id);
    }else{
      const fixed=binding.anchor;
      if(!fixed.internal||fixed.kind!==root.kind||fixed.inputs.length||fixed.appearance?.visible!==false||
        fixed.parameters.frozen||fixed.tool.name.startsWith('FrozenNumeric'))throw new Error('需要精确冻结的独立常量');
      literals.set(id,{...fixed,id});
    }
  }
  const parts=new Map<string,Map<string,string>>();
  for(const d of doc.definitions){
    const key=nativePartKey(d);
    if(!key)continue;
    const owner=d.inputs[0];
    if(!parts.has(owner))parts.set(owner,new Map());
    parts.get(owner)!.set(key,d.id);
  }
  const explicit=new Set([...clip.members,...clip.texts.flatMap(t=>t.references?.map(r=>r.id)??[]),
    ...clip.groups.flatMap(g=>g.ids)]);
  const slots=new Map<string,string>();
  for(const d of clip.records){
    const owner=d.inputs[0],key=nativePartKey(d);
    if(!key||!bindings.has(owner)||explicit.has(d.id))continue;
    const target=redirects.get(owner);
    // A native slot in an older file takes priority. A new solid can
    // borrow it from another owner. A coordinate frame has no such body.
    const host=target?live.get(target):undefined;
    const actual=host&&(parts.get(host.id)?.get(key)??(host.tool.name!=='Frame'?part(host,key)?.id:undefined));
    if(actual)redirects.set(d.id,actual);
    else if(roots.get(owner)?.kind!=='pentahedron')slots.set(d.id,key);
  }
  // Old frames may have no materialized edges. Use an implicit projection
  // on the new host instead of manufacturing a new native member.
  const byId=new Map(clip.records.map(d=>[d.id,d]));
  const needed=new Set(explicit);
  const records=new Map<string,Definition>();
  for(const id of needed){
    if(redirects.has(id))continue;
    let d=literals.get(id)??byId.get(id);
    if(!d)continue;
    if(d.inputs.some(input=>slots.has(input))){
      const previous=d.parameters.inputMembers;
      const inputMembers=d.inputs.map((input,i)=>slots.get(input)??previous?.[i]??null);
      const inputs=d.inputs.map(input=>slots.has(input)?byId.get(input)!.inputs[0]:input);
      d={...d,inputs,parameters:{...d.parameters,inputMembers}};
    }
    if(bindings.has(d.inputs[0])&&nativePartKey(d))d={...d,partMode:'copy'};
    records.set(id,d);
    for(const input of d.inputs)needed.add(input);
  }
  const sources=clip.records.flatMap(d=>records.get(d.id)??[]);
  const key=({package:pkg,version}:Definition['tool']|DrawingClip['imports'][number])=>pkg+'@'+version;
  const required=new Set(sources.map(d=>key(d.tool)));
  const imports=clip.imports.filter(i=>required.has(key(i)));
  const available=new Map([...imports,...doc.imports].map(lib=>[key(lib),lib]));
  for(const name of required){
    const lib=available.get(name);
    if(!lib||!doc.hasInstalledLibrary(lib))throw new Error('需要工具库 '+name);
  }
  return {sources,redirects,imports};
}

export function pasteObjects(doc:ConstructionDocument,clip:DrawingClip,bindings?:ReadonlyMap<string,PasteBinding>){
  const bound=bindings?.size?bindRoots(doc,clip,bindings):undefined;
  const sources=bound?.sources??clip.records;
  const same=clip.source===doc.workspace;
  const move=!bound&&same&&clip.cut&&!doc.definitions.some(d=>clip.members.has(d.id))&&
    !doc.pageTexts.some(t=>clip.texts.some(c=>t.id===c.id))&&!doc.collections.some(g=>clip.groups.some(c=>g.id===c.id));
  const live=new Map(doc.definitions.map(d=>[d.id,d]));
  const remap=new Map(bound?.redirects);
  // Within a sheet keep unselected inputs shared, except for intermediate
  // nodes between two copied objects. Remap those paths all the way through.
  const clone=new Set(clip.members);
  if(same){
    const affected=new DependencyGraph(clip.records).affected([...clip.members,...(bindings?.keys()??[])]);
    for(const id of affected)if(!move||!live.has(id))clone.add(id);
  }
  const privateIds=new Set(sources.filter(d=>d.internal).map(d=>d.id));
  if(same&&privateIds.size){
    for(const d of sources)if(!live.has(d.id))clone.add(d.id);
    includePrivateInputs(clone,new Map(sources.map(d=>[d.id,d])));
  }
  for(const {id} of sources){
    if(same&&!clone.has(id)&&live.has(id))continue;
    remap.set(id,move&&!live.has(id)?id:crypto.randomUUID());
  }
  const map=(id:string)=>remap.get(id)??id;
  function remapRegions(d:Definition){
    // A different drawing does not own the originating worksheet. Copy the
    // current construction only, even when the destination has matching IDs.
    if(!same&&d.worksheet){
      if(d.worksheet.unavailable)throw new Error('工作表来源已失效, 无法跨工程复制');
      const {worksheet,...snapshot}=d;
      d=snapshot;
    }
    const point=rangePoint(d);
    if(point)d=remapRangePoint(d,!privateIds.has(point)&&(remap.has(point)||same&&live.get(point)?.kind==='point')?map(point):undefined);
    if(d.appearance?.planeLabels)d=remapPlaneLabels(d,id=>
      !privateIds.has(id)&&(remap.has(id)||same&&live.has(id))?map(id):undefined);
    const rules=d.appearance?.regionClips;
    if(!rules)return d;
    // A display region is not a construction dependency. Never attach to
    // an unrelated object with a reused ID in another drawing.
    const kept=rules.flatMap(r=>!privateIds.has(r.id)&&(remap.has(r.id)||same&&live.has(r.id))
      ?[{...r,id:map(r.id)}]:[]);
    return {...d,appearance:{...d.appearance,regionClips:kept.length?kept:undefined}};
  }
  // A single cloned edge on a shared, live host is a separate object.
  // A cut, or a clone with its own host, keeps the original slot instead.
  const created:Definition[]=sources.filter(d=>remap.has(d.id)).map(d=>({
    ...remapRegions(d),id:map(d.id),inputs:d.inputs.map(map),
    ...!move&&!remap.has(d.inputs[0])&&nativePartKey(d)&&{partMode:'copy' as const}
  }));
  if(clip.borrowed.length){
    // Check after rebinding: a target might already supply this slot, or
    // two copied hosts might now share a single edge or face.
    const topology=sharedTopology([...doc.definitions,...created]),added=new Set<string>();
    for(const recipe of clip.borrowed){
      const id=remap.get(recipe.inputs[0]),owner=id&&topology.byId.get(id),key=nativePartKey(recipe);
      if(!owner||!key||topology.part(owner,key))continue;
      const vertices=structuralVertices(owner,topology.byId);
      const identity=vertices.length?JSON.stringify(recipe.parameters.indices!.map(i=>vertices[i]).sort()):
        JSON.stringify({owner:owner.id,key});
      if(added.has(identity))continue;
      added.add(identity);
      created.push({...remapRegions(recipe),id:crypto.randomUUID(),inputs:[owner.id]});
    }
  }
  const records=nameRecords(doc.definitions,created);
  const groupName=unique(doc.collections.map(g=>g.name),128);
  const groups=clip.groups.map(g=>({...g,id:move?g.id:crypto.randomUUID(),name:groupName(g.name),ids:g.ids.map(map)}));
  const groupIds=new Map(clip.groups.map((g,i)=>[g.id,groups[i].id]));
  // A pad may have just one selected axis. Only reuse the other axis in
  // the source drawing, or through an explicit input binding.
  const axis=(id:string)=>remap.get(id)??(same&&live.has(id)?id:undefined);
  const widgets:CanvasWidget[]=[];
  for(const w of clip.widgets){
    const position=same&&!move?undefined:w.position;
    if(w.kind==='toggle'){
      const target=groupIds.get(w.target)??remap.get(w.target);
      if(target)widgets.push({kind:w.kind,target,position});
    }else{
      const x=axis(w.x),y=axis(w.y);
      if(x&&y)widgets.push({kind:w.kind,x,y,position});
    }
  }
  const memberships=new Map(clip.memberships.map(g=>[g.id,g]));
  const restored=move&&memberships.size?doc.collections.map(g=>{
    const old=memberships.get(g.id);
    if(!old)return g;
    const kept=old.ids.filter(id=>!clip.members.has(id));
    // Do not overwrite user edits made between cut and paste.
    return kept.length===g.ids.length&&kept.every((id,i)=>g.ids[i]===id)?{...g,ids:old.ids}:g;
  }):doc.collections;
  const textName=unique(doc.pageTexts.map(t=>t.name??''),128);
  const texts=clip.texts.map(t=>({...t,id:move?t.id:crypto.randomUUID(),name:t.name&&textName(t.name),
    y:same&&!move?Math.min(.98,t.y+.035):t.y,
    references:t.references?.map(r=>({...r,id:!same&&!remap.has(r.id)?crypto.randomUUID():map(r.id)}))
  }));
  const alias=unique(doc.imports.map(i=>i.alias),128);
  const imports=(bound?.imports??clip.imports).filter(i=>!doc.imports.some(j=>i.package===j.package&&i.version===j.version))
    .map(i=>({...i,alias:alias(i.alias)}));
  atomic(doc,()=>{
    if(imports.length)doc.setImports([...doc.imports,...imports]);
    if(records.length)doc.add(records);
    if(groups.length||restored!==doc.collections)doc.setCollections([...restored,...groups]);
    if(widgets.length)doc.setCanvasWidgets([...doc.canvasWidgets,...retainCanvasWidgets(widgets,doc.definitions,doc.collections)]);
    if(clip.notes.length)doc.setObjectNotes({...doc.objectNotes,...Object.fromEntries(clip.notes.map(([id,note])=>[map(id),note]))});
    if(texts.length)doc.setPageTexts([...doc.pageTexts,...texts]);
    if(move&&clip.frameId&&!doc.frameId)doc.setFrame(map(clip.frameId));
  });
  return {ids:Array.from(clip.picked,map),textId:texts.length===1?texts[0].id:undefined,collectionId:groups.length===1?groups[0].id:undefined};
}
