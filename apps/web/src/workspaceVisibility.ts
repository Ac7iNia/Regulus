import type {ConstructionDefinition,DisplaySnapshot} from '@projective3d/contracts';
import {compositeRole,displaySnapshot,type DocumentSession} from '@projective3d/document';
import type {IdealMarker} from '@projective3d/render';

export type LocalHidden=readonly {id:string;hidden:readonly string[]}[];
export type HiddenViews=ReadonlyMap<string,ReadonlySet<string>>;
const none:LocalHidden=[];

// Called on pointer down only when the camera cannot see the carrier.
// This snapshot is private to the gesture. No object becomes selectable.
export function hiddenCarrierSnapshot(session:DocumentSession,id:string,revision:number){
  const {document,state}=session;
  if(document.revision!==revision||state.snapshot.revision!==revision||state.pending||state.error)return;
  const carrier=state.definitions.find(d=>d.id===id);
  if(!carrier||!['surface','quadric','sphere','curve','circle'].includes(carrier.kind))return;
  if(carrier.appearance?.visible!==false)return state.snapshot;
  // The single-object snapshot borrows the result's vertex/index arrays.
  const local={...carrier,appearance:{...carrier.appearance,visible:true}};
  return displaySnapshot(revision,[local],state.results,state.defaultStyles,state.frameId);
}

// Keep ID based settings while an object can be recovered by undo. A saved
// drawing only refers to its current objects. Closed cameras may reuse IDs.
export function savedHidden(views:HiddenViews,definitions:readonly {id:string}[]):LocalHidden{
  if(!views.size)return none;
  const live=new Set(definitions.map(d=>d.id));
  return Array.from(views).flatMap(([id,ids])=>{
    const hidden=[...ids].filter(key=>live.has(key));
    return hidden.length?[{id,hidden}]:[];
  });
}

export function openHidden(views:HiddenViews,cameras:readonly {id:string}[],planes:readonly string[]):HiddenViews{
  if(!views.size)return views;
  const open=new Set(['view',...cameras.map(c=>c.id),...planes.map(id=>'plane-'+id)]);
  if([...views.keys()].every(id=>open.has(id)))return views;
  return new Map([...views].filter(([id])=>open.has(id)));
}

export function changeHidden(views:HiddenViews,id:string,ids:readonly string[],hide:boolean):HiddenViews{
  const hidden=new Set(views.get(id));
  for(const key of ids)if(hide)hidden.add(key);else hidden.delete(key);
  if(hidden.size===(views.get(id)?.size??0))return views;
  const next=new Map(views);
  if(hidden.size)next.set(id,hidden);else next.delete(id);
  return next;
}

export function localStatus(d:ConstructionDefinition,hidden?:ReadonlySet<string>){
  if(!hidden?.size)return;
  if(hidden.has(d.id))return '当前视图已隐藏';
  if(compositeRole(d)&&hidden.has(d.inputs[0]))
    return d.tool.name==='TriangleEdge'?'随三角形在当前视图隐藏':d.tool.name.startsWith('Pentahedron')?'随完全五面体在当前视图隐藏':'随四面体在当前视图隐藏';
}

export function toggleLocks(current:ReadonlySet<string>,ids:readonly string[]){
  const next=new Set(current),unlock=ids.every(id=>current.has(id));
  for(const id of ids)if(unlock)next.delete(id);else next.add(id);
  return next;
}

// Hide whole objects, including the pieces of a composite display, without
// changing appearances, dependencies, equation data or the worker revision.
type Piece={id:string;ownerId?:string;compositeId?:string};
function filterSnapshot(s:DisplaySnapshot,shown:(piece:Piece)=>boolean):DisplaySnapshot{
  // Tetrahedron edges and faces are also named objects. Their labels have
  // a plain ID and must follow the same owner rule as the actual geometry.
  const parents=new Map<string,string>();
  if(s.labels?.length)for(const group of [s.segments,s.faces])
    for(const piece of group)if(piece.ownerId)parents.set(piece.id,piece.ownerId);
  if(s.labels?.length)for(const m of s.maps??[])if(m.compositeId)parents.set(m.id,m.compositeId);
  const member=(o:Piece)=>o.compositeId?shown({id:o.id,ownerId:o.compositeId}):shown(o);
  return {...s,...s.complexGuides&&{complexGuides:s.complexGuides.filter(shown)},
    ...s.samplerHints&&{samplerHints:s.samplerHints.filter(member)},
    points:s.points.filter(member),segments:s.segments.filter(shown),faces:s.faces.filter(shown),
    maps:s.maps?.filter(member),spheres:s.spheres?.filter(shown),circles:s.circles?.filter(shown),
    surfaces:s.surfaces?.filter(shown),labels:s.labels?.filter(({id})=>shown({id,ownerId:parents.get(id)}))};
}
export function isolateSnapshot(s:DisplaySnapshot,ids:ReadonlySet<string>|null,
  definitions:readonly Pick<ConstructionDefinition,'id'>[]=[]):DisplaySnapshot{
  if(!ids)return s;
  // A named edge or face has its own definition as well as an owner. The
  // other pieces (cut outlines, root markers, etc.) belong solely to theirs.
  const named=new Set(definitions.filter(d=>ids.has(d.id)).map(d=>d.id));
  return filterSnapshot(s,o=>ids.has(o.ownerId??o.id)||named.has(o.id));
}
function excluded(o:Piece,hidden:ReadonlySet<string>){
  return hidden.has(o.id)||o.ownerId!==undefined&&hidden.has(o.ownerId);
}
// The input has already been filtered by the document and isolation. Local
// visibility can only remove more objects. Children have their own labels.
export function localSnapshot(s:DisplaySnapshot,hidden?:ReadonlySet<string>):DisplaySnapshot{
  return hidden?.size?filterSnapshot(s,o=>!excluded(o,hidden)):s;
}
export function localMarkers(markers:readonly IdealMarker[],hidden?:ReadonlySet<string>){
  return hidden?.size?markers.filter(m=>!excluded(m.edge,hidden)&&(!m.pointId||!hidden.has(m.pointId))):markers;
}
export function labelSnapshot(s:DisplaySnapshot,names:ReadonlyMap<string,string>,
  bary?:ReadonlyMap<string,NonNullable<DisplaySnapshot['points'][number]['bary']>>):DisplaySnapshot{
  if(!names.size&&!bary?.size)return s;
  return {...s,
    labels:s.labels?.map(l=>!l.direction&&names.has(l.id)?{...l,text:names.get(l.id)!}:l),
    points:s.points.map(p=>{
      const data=bary?.get(p.id),label=names.get(p.id)??p.label;
      return data?{...p,label,bary:data,draggable:true}:label!==p.label?{...p,label}:p;
    })};
}
export function lockedSnapshot(s:DisplaySnapshot,locks:ReadonlySet<string>):DisplaySnapshot{
  if(!locks.size)return s;
  return {...s,points:s.points.map(p=>p.draggable&&locks.has(p.ownerId??p.id)?{...p,draggable:false}:p)};
}
