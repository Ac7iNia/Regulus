import {nativePartKey,sharedTopology,structuralVertices,type Appearance,type ConstructionDefinition as Definition} from '@projective3d/contracts';

/** Keep the same whitelist in the property panel and the file decoder. */
export const compositePartFields={
  vertices:['color','size','pointShape'],
  edges:['color','size','lineStyle'],
  faces:['color','opacity','shading','occlude','wireframe','wireStyle','wireDensity']
} as const;
export type CompositeRole=keyof typeof compositePartFields;
export type CompositePart={role:CompositeRole;kind:'point'|'segment'|'plane';ids:readonly string[]};

const triangleEdges=['a23','a13','a12'],tetraEdges=['a12','a13','a14','a23','a24','a34'];
const keys=(prefix:string,n:number)=>Array.from({length:n},(_,i)=>prefix+(i+1));
const pentaVertices=keys('v',10);

export function tetrahedronRole(d:Definition){
  if(d.partMode==='copy')return;
  if(d.tool.package!=='projective3d.basic'||d.inputs.length!==1)return;
  if(d.kind==='segment'&&d.tool.name==='TetrahedronEdge')return 'edges';
  if(d.kind==='plane'&&d.tool.name==='TetrahedronFace')return 'faces';
}

export function compositeRole(d:Definition){
  if(d.partMode==='copy')return;
  if(d.tool.package==='projective3d.basic'&&d.inputs.length===1){
    if((d.tool.name==='TriangleEdge'||d.tool.name==='PolygonEdge')&&d.kind==='segment')return 'edges';
    if(d.tool.name==='PolygonVertex'&&d.kind==='point')return 'vertices';
    if(d.tool.name==='PentahedronVertex'&&d.kind==='point')return 'vertices';
    if(d.tool.name==='PentahedronEdge'&&d.kind==='segment')return 'edges';
    if(d.tool.name==='PentahedronFace'&&d.kind==='plane')return 'faces';
  }
  return tetrahedronRole(d);
}

// AB, AC, AD, BC, BD, CD for edges. Faces are indexed by the omitted
// vertex, independently of winding, construction order and display names.
function partIndex(d:Definition){
  const indices=d.parameters.indices;
  if(d.tool.name.startsWith('Pentahedron')||d.tool.name.startsWith('Polygon'))return indices?.[0]??Infinity;
  if(!indices||indices.length!==(d.kind==='segment'?2:3))return Infinity;
  if(d.tool.name==='TriangleEdge')return 3-indices[0]-indices[1];
  if(d.kind==='segment')return 4*Math.min(...indices)+Math.max(...indices);
  return 6-indices[0]-indices[1]-indices[2];
}

/** Resolve only existing members. Old triangles and four-point frames may
 * have no named parts. A deleted or detached edge must stay out of the group. */
export function compositeParts(owner:Definition,definitions:readonly Definition[]):CompositePart[]{
  if(!['tetrahedron','triangle','polygon','pentahedron'].includes(owner.kind))return [];
  const native=new Map<string,Definition>();
  const children:Definition[]=[];
  const byId=new Map(definitions.map(d=>[d.id,d]));
  for(const d of definitions){
    if(d.internal||d.inputs[0]!==owner.id||!compositeRole(d))continue;
    children.push(d);
    const key=nativePartKey(d);
    if(key)native.set(key,d);
  }
  // Reopen old drawings with native children as-is. Only fill missing
  // slots from objects which already existed at construction time.
  const at=definitions.findIndex(d=>d.id===owner.id);
  let prior:ReturnType<typeof sharedTopology>|undefined;
  const shared=(key:string)=>{
    if(at<1||owner.tool.name==='Frame')return;
    prior??=sharedTopology(definitions.slice(0,at));
    return prior.part(owner,key);
  };
  const vertices=structuralVertices(owner,byId);
  const penta=owner.kind==='pentahedron',tetra=owner.kind==='tetrahedron';
  const groups:CompositePart[]=[];
  function collect(role:CompositeRole,kind:CompositePart['kind'],slots:string[]){
    const ids=new Set<string>();
    slots.forEach((key,i)=>{
      const d=native.get(key)??(role==='vertices'&&!penta?byId.get(vertices[i]):shared(key));
      if(d&&!d.internal&&d.kind===kind)ids.add(d.id);
    });
    // Historical records can lack a structural key. Preserve those children.
    for(const d of children.filter(d=>compositeRole(d)===role).sort((a,b)=>partIndex(a)-partIndex(b)))ids.add(d.id);
    if(ids.size)groups.push({role,kind,ids:[...ids]});
  }
  collect('vertices','point',penta?pentaVertices:keys('v',vertices.length));
  collect('edges','segment',tetra?tetraEdges:owner.kind==='triangle'?triangleEdges:keys('e',penta?10:vertices.length));
  if(tetra||penta)collect('faces','plane',keys('f',tetra?4:5));
  return groups;
}

type VertexOrder=NonNullable<Definition['vertexStyleOrder']>;
export function isVertexField(key:string):key is keyof VertexOrder{
  return compositePartFields.vertices.some(field=>field===key);
}
type VertexDefaults={style:Appearance;order:VertexOrder};
type Definitions=readonly Definition[]|ReadonlyMap<string,Definition>;
// Vertex dependencies run in the opposite direction from edge dependencies.
// Index each immutable revision once for the snapshot and the object browser.
const vertexDefaults=new WeakMap<Definitions,Map<string,VertexDefaults>>();
export function vertexDefaultsFor(id:string,definitions:Definitions){
  let index=vertexDefaults.get(definitions);
  if(!index){
    index=new Map();
    let topology:ReturnType<typeof sharedTopology>|undefined;
    let byId:ReadonlyMap<string,Definition>|undefined='get' in definitions?definitions:undefined;
    for(const owner of definitions.values()){
      const style=owner.partStyles?.vertices;
      if(!style)continue;
      byId??=new Map([...definitions.values()].map(d=>[d.id,d]));
      let vertices=structuralVertices(owner,byId);
      if(owner.tool.name==='CompletePentahedron'){
        topology??=sharedTopology([...definitions.values()]);
        const t=topology;
        vertices=pentaVertices.flatMap(slot=>t.part(owner,slot)?.id??[]);
      }
      for(const key of vertices){
        const entry=index.get(key)??{style:{},order:{}};
        for(const field of compositePartFields.vertices){
          const order=owner.vertexStyleOrder?.[field]??0;
          if(style[field]!==undefined&&order>=(entry.order[field]??0)){
            entry.style={...entry.style,[field]:style[field]};
            entry.order[field]=order;
          }
        }
        index.set(key,entry);
      }
    }
    vertexDefaults.set(definitions,index);
  }
  return index.get(id)?.style;
}

// An imported drawing may already use the largest safe integer. Compact
// just that field's ranks before assigning a new one, preserving all ties.
function compactOrder(definitions:readonly Definition[],key:keyof VertexOrder){
  const ranks=[...new Set(definitions.map(d=>d.vertexStyleOrder?.[key]??0))].sort((a,b)=>a-b);
  const dense=new Map(ranks.map((x,i)=>[x,i+1]));
  return definitions.map(d=>{
    const order=d.vertexStyleOrder?.[key];
    return order?{...d,vertexStyleOrder:{...d.vertexStyleOrder,[key]:dense.get(order)}}:d;
  });
}

/** Pass the returned array to document.replace once per gesture. Undefined
 * removes the corresponding group default. Individual overrides on other
 * fields are never touched. The eye switch always addresses actual members. */
export function applyPartStyle(definitions:readonly Definition[],ownerId:string,role:CompositeRole,
  patch:Partial<Appearance>,keepOverrides=false):readonly Definition[]{
  const owner=definitions.find(d=>d.id===ownerId);
  const group=owner&&compositeParts(owner,definitions).find(g=>g.role===role);
  if(!owner||!group)throw new Error('所选部件已不存在');
  const ids=new Set(group.ids);
  const fields=compositePartFields[role].filter(k=>Object.hasOwn(patch,k));
  const groupStyle={...owner.partStyles?.[role]};
  const order={...owner.vertexStyleOrder};
  let edited=false;
  for(const field of fields){
    const value=patch[field];
    if(groupStyle[field]!==value){
      if(value===undefined)delete groupStyle[field];
      else Object.assign(groupStyle,{[field]:value});
      edited=true;
    }
    if(role!=='vertices'||!isVertexField(field))continue;
    if(value===undefined){delete order[field];continue;}
    let max=0;
    for(const d of definitions)if(d.id!==ownerId)max=Math.max(max,d.vertexStyleOrder?.[field]??0);
    if((order[field]??0)>max)continue;
    if(max===Number.MAX_SAFE_INTEGER)return applyPartStyle(compactOrder(definitions,field),ownerId,role,patch,keepOverrides);
    order[field]=max+1;
    edited=true;
  }
  const parts={...owner.partStyles};
  if(Object.keys(groupStyle).length)parts[role]=groupStyle;
  else delete parts[role];
  const visibility=Object.hasOwn(patch,'visible');
  return definitions.map(d=>{
    if(d===owner&&edited)return {...d,partStyles:Object.keys(parts).length?parts:undefined,
      vertexStyleOrder:Object.keys(order).length?order:undefined};
    if(!ids.has(d.id))return d;
    // Shared edges and planes retain the original parent. Only their
    // own appearance can override that parent's defaults. Ordinary input
    // points instead use the ordered, per-field vertex defaults above.
    const shared=role==='vertices'?compositeRole(d)==='vertices'&&d.inputs[0]!==ownerId:
      d.inputs[0]!==ownerId||compositeRole(d)!==role;
    const appearance={...d.appearance};
    let changed=false;
    for(const key of fields){
      if(keepOverrides&&appearance[key]!==undefined)continue;
      const value=shared?patch[key]:undefined;
      if(appearance[key]===value)continue;
      if(value===undefined)delete appearance[key];
      else Object.assign(appearance,{[key]:value});
      changed=true;
    }
    if(visibility&&appearance.visible!==patch.visible){appearance.visible=patch.visible;changed=true;}
    if(!changed)return d;
    return {...d,appearance:Object.keys(appearance).length?appearance:undefined};
  });
}
