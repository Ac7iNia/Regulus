import {nativePartKey,sharedTopology,structuralVertices,type ConstructionDefinition as Def} from '@projective3d/contracts';
import {partStyleFor} from './styles.ts';

type Topology=ReturnType<typeof sharedTopology>;
const edges=['a12','a13','a14','a23','a24','a34'];
const tetrahedron=[...edges,'f1','f2','f3','f4'];
const triangle=['a23','a13','a12'];

// Look up the original slots before removing any owners. A coordinate
// frame is a basis only, and cannot acquire visible children by deletion.
export function sharedSlots(owner:Def,topology:Topology):{key:string;part:Def}[]{
  if(owner.internal||owner.tool.name==='Frame')return [];
  const keys=owner.kind==='tetrahedron'?tetrahedron:owner.kind==='triangle'?triangle:
    owner.kind==='polygon'?structuralVertices(owner,topology.byId).map((_,i)=>'e'+(i+1)):[];
  const result:{key:string;part:Def}[]=[];
  for(const key of keys){
    const part=topology.part(owner,key);
    if(part)result.push({key,part});
  }
  return result;
}

// Preserve the ordered endpoints as well as the support. A child such as
// Point(edge,1/4) is sensitive to the direction of a shared edge.
export function transferPart(part:Def,owner:Def,key:string,topology:Topology):Def|undefined{
  const source=part.tool.name==='Segment'?undefined:topology.byId.get(part.inputs[0]);
  const vertices=structuralVertices(owner,topology.byId);
  if(!vertices.length||part.internal||part.partMode==='copy')return;
  const face=part.kind==='plane';
  const polygon=owner.kind==='polygon',start=Number(key.slice(1))-1,end=(start+1)%vertices.length;
  const index=(id:string)=>!polygon?vertices.indexOf(id):vertices[start]===id?start:vertices[end]===id?end:-1;
  let indices:number[];
  if(source){
    const v=structuralVertices(source,topology.byId);
    const old=[...part.parameters.indices??[]];
    if(part.tool.name==='PolygonEdge'){
      if(old.length===1)old.push((old[0]+1)%v.length);
      if(part.parameters.scalars?.[0]==='-1')old.reverse();
    }
    indices=old.map(i=>index(v[i]));
  }else if(part.tool.name==='Segment')indices=part.inputs.map(index);
  else return;
  if(indices.length!==(face?3:2)||indices.some(i=>i<0)||new Set(indices).size!==indices.length)return;
  const tool=face?'TetrahedronFace':polygon?'PolygonEdge':owner.kind==='triangle'?'TriangleEdge':'TetrahedronEdge';
  const reverse=polygon&&indices[0]!==start;
  if(reverse)indices.reverse();
  if(polygon&&indices[1]!==((indices[0]+1)%vertices.length))return;
  const named=part.partMode==='named';
  const name=named?part.name:owner.name?owner.name+'.'+key:'';
  const style=source?partStyleFor(undefined,source,face?'faces':'edges'):{};
  const appearance={...style,...part.appearance};
  const {preferName:_,...rest}=part;
  const result:Def={...rest,name,inputs:[owner.id],tool:{...part.tool,name:tool},
    parameters:{indices,...!face&&{extent:'segment' as const},...reverse&&{scalars:['-1']}},
    partMode:named?'named':'auto',...(!name||named&&part.preferName)&&{preferName:true},
    ...Object.keys(appearance).length&&{appearance}};
  return nativePartKey(result)===key?result:undefined;
}

export function retainSharedParts(definitions:readonly Def[],explicitIds:readonly string[],removed:ReadonlySet<string>):readonly Def[]{
  if(!removed.size||removed.size===explicitIds.length)return definitions;
  const explicit=new Set(explicitIds),pending=new Set<string>(),occupied=new Set<string>();
  for(const d of definitions){
    const key=nativePartKey(d);
    if(!key)continue;
    occupied.add(d.inputs[0]+'.'+key);
    if(removed.has(d.id)&&removed.has(d.inputs[0])&&!explicit.has(d.id)&&
      (d.kind==='segment'||d.tool.name==='TetrahedronFace'))pending.add(d.id);
  }
  if(!pending.size)return definitions;
  const topology=sharedTopology(definitions),changed=new Map<string,Def>();
  const names=new Set(definitions.map(d=>d.name));
  // Initially only vertices outside the deletion closure can host a
  // replacement. As a part survives, release descendants only after ALL
  // of their lost inputs survive. This prevents circular rescue while
  // allowing a second solid depending on the first retained edge to host
  // another edge. Explicit deletions never enter the queue.
  const queue:Def[]=[],waiting=new Map<string,number>(),children=new Map<string,Def[]>();
  for(const d of definitions){
    if(!removed.has(d.id)){queue.push(d);continue;}
    if(explicit.has(d.id))continue;
    const lost=new Set(d.inputs.filter(id=>removed.has(id)));
    waiting.set(d.id,lost.size);
    for(const id of lost){
      let list=children.get(id);
      if(!list)children.set(id,list=[]);
      list.push(d);
    }
  }
  function recover(d:Def){
    if(!waiting.delete(d.id))return;
    pending.delete(d.id);
    queue.push(d);
  }
  for(const owner of queue){
    for(const child of children.get(owner.id)??[]){
      const n=waiting.get(child.id);
      if(n===1)recover(child);
      else if(n)waiting.set(child.id,n-1);
    }
    for(const {key,part} of sharedSlots(owner,topology)){
      if(!pending.has(part.id)||occupied.has(owner.id+'.'+key))continue;
      let next=transferPart(part,owner,key,topology);
      if(!next)continue;
      if(next.name!==part.name&&next.name&&(names.has(next.name)||next.name.length>4096))
        next={...next,name:part.name,partMode:'named',...!part.name&&{preferName:true}};
      names.add(next.name);
      changed.set(part.id,next);
      recover(next);
    }
    if(!pending.size)break;
  }
  return changed.size?definitions.map(d=>changed.get(d.id)??d):definitions;
}
