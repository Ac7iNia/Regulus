import type {ConstructionDefinition as Def} from './construction';
import {nativePartKey} from './memberIdentity.ts';

// Structural identity uses point IDs, never coordinates or display names.
// No common edge is inferred from a coincidence in the current drawing.
const basic=(d:Def)=>d.tool.package==='projective3d.basic'&&!d.parameters.inputMembers?.some(Boolean);
const pair=(a:string,b:string)=>JSON.stringify(a<b?[a,b]:[b,a]);
const faceKey=(vertices:readonly string[])=>JSON.stringify([...vertices].sort());
const faces=[[1,2,3],[0,3,2],[0,1,3],[0,2,1]];
const cutSlots=[[0,1,10],[0,2,9],[0,3,8],[1,2,6],[1,3,5],[2,3,3]];
const original=[7,4,2,1];

export function structuralVertices(d:Def,byId:ReadonlyMap<string,Def>):readonly string[]{
  if(d.parameters.inputMembers?.some(Boolean))return [];
  if((basic(d)||d.tool.package==='projective3d.triangle')&&d.tool.name==='Triangle'&&d.inputs.length===3)return d.inputs;
  if((basic(d)||d.tool.package==='projective3d.tetrahedron')&&['Tetrahedron','Frame'].includes(d.tool.name)&&d.inputs.length===4)return d.inputs;
  if(!basic(d))return [];
  if(d.tool.name==='Polygon')return d.inputs;
  if(d.tool.name==='FaceTriangle'||d.tool.name==='FacePolygon'){
    const parent=byId.get(d.inputs[0]),order=faces[Number(d.parameters.scalars?.[0])-1];
    if(parent?.kind==='tetrahedron'&&order&&['Tetrahedron','Frame'].includes(parent.tool.name)&&!parent.parameters.inputMembers?.some(Boolean))
      return order.map(i=>parent.inputs[i]);
  }
  return [];
}

function endpoints(d:Def,byId:ReadonlyMap<string,Def>){
  if(d.kind!=='segment'||d.internal||!basic(d)||d.partMode==='copy')return;
  if(d.tool.name==='Segment'&&d.inputs.length===2)return d.inputs;
  if(!['TriangleEdge','TetrahedronEdge','PolygonEdge'].includes(d.tool.name))return;
  const parent=byId.get(d.inputs[0]);
  if(!parent)return;
  const v=structuralVertices(parent,byId);
  const [a,b=(a+1)%v.length]=d.parameters.indices??[];
  if(v[a]&&v[b])return [v[a],v[b]];
}

function pentaSlots(d:Def,byId:ReadonlyMap<string,Def>){
  const slots=new Map<string,string>();
  if(!basic(d)||d.tool.name!=='CompletePentahedron')return slots;
  original.forEach((k,i)=>slots.set('v'+k,d.inputs[i]));
  for(const id of d.inputs.slice(4)){
    const p=byId.get(id);
    if(!p||!basic(p))continue;
    const line=p.tool.name==='PointOnLine'?byId.get(p.inputs[0]):undefined;
    const ids=p.tool.name==='EdgePoint'?p.inputs:line&&endpoints(line,byId);
    if(!ids)continue;
    const slot=cutSlots.find(([i,j])=>pair(d.inputs[i],d.inputs[j])===pair(ids[0],ids[1]));
    if(slot)slots.set('v'+slot[2],id);
  }
  return slots;
}

export function sharedTopology(definitions:readonly Def[]){
  const byId=new Map(definitions.map(d=>[d.id,d]));
  const lines=new Map<string,Def>(),planes=new Map<string,Def>(),triangles=new Map<string,Def>(),polygons=new Map<string,Def>();
  for(const d of definitions){
    if(d.internal||d.partMode==='copy')continue;
    const edge=endpoints(d,byId);
    if(edge){
      const key=pair(edge[0],edge[1]);
      if(!lines.has(key))lines.set(key,d);
    }else if(d.kind==='triangle'||d.kind==='polygon'){
      const v=structuralVertices(d,byId);
      if(v.length===3)(d.kind==='triangle'?triangles:polygons).set(faceKey(v),d);
    }else if(d.tool.name==='TetrahedronFace'&&nativePartKey(d)){
      const owner=byId.get(d.inputs[0]),v=owner&&structuralVertices(owner,byId);
      if(v?.length===4)planes.set(faceKey(d.parameters.indices!.map(i=>v[i])),d);
    }
  }
  function part(owner:Def,key:string):Def|undefined{
    if(owner.kind==='pentahedron'){
      const id=pentaSlots(owner,byId).get(key);
      return id?byId.get(id):undefined;
    }
    const v=structuralVertices(owner,byId);
    if(!v.length)return;
    if(owner.kind==='polygon'){
      const i=Number(key.slice(1))-1;
      if(!v[i])return;
      if(key[0]==='v')return byId.get(v[i]);
      if(key[0]==='e')return lines.get(pair(v[i],v[(i+1)%v.length]));
    }
    if(key[0]==='a'&&key.length===3){
      const a=v[Number(key[1])-1],b=v[Number(key[2])-1];
      if(a&&b)return lines.get(pair(a,b));
    }
    if(owner.kind==='tetrahedron'&&/^f[1-4](?:\.(?:triangle|polygon))?$/.test(key)){
      const order=faces[Number(key[1])-1];
      if(!order)return;
      const k=faceKey(order.map(i=>v[i]));
      return (key.endsWith('.triangle')?triangles:key.endsWith('.polygon')?polygons:planes).get(k);
    }
  }
  return {part,byId};
}

export function sharedPart(owner:Def,key:string,definitions:readonly Def[]){
  return sharedTopology(definitions).part(owner,key);
}

/** Apply only to fresh constructor output. Pasting an explicit copy or
 * reopening an older drawing must not silently rewire existing consumers. */
export function uniqueParts(existing:readonly Def[],created:Def[]):Def[]{
  const index=sharedTopology(existing);
  const owners=new Map(created.map(d=>[d.id,d]));
  return created.filter(d=>{
    const key=d.partMode==='auto'&&nativePartKey(d);
    const owner=key&&owners.get(d.inputs[0]);
    return !key||!owner||!index.part(owner,key);
  });
}
