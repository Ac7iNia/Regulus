import type {ConstructionDefinition,DisplayRegion,DisplayVector3 as Vec,HomogeneousInput,PlaneMembers} from '@projective3d/contracts';
import {dragCoordinate,type SessionState} from '@projective3d/document';
import {coefficient,fraction,plus,times,univariate as q} from '@projective3d/library';
import {basisParameters} from '@projective3d/interaction';
import {movedAttachment} from './workspaceConstruction.ts';

export type XY=[number,number];
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const scale=(a:Vec,k:number):Vec=>[k*a[0],k*a[1],k*a[2]];
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
// Intrinsic orthonormal coordinates. Moving one defining point within the
// plane must not rotate the axes or translate the origin under the cursor.
export function planeFrame(basis:readonly Vec[]){
  if(basis.length<3)return;
  const [a,b,c]=basis,edge=sub(b,a);
  let normal=cross(edge,sub(c,a));
  // A polygon's ring may start at a very shallow corner. Use the most
  // stable displayed triangle on the first edge and check the entire ring.
  for(let i=3;i<basis.length;i++){
    const candidate=cross(edge,sub(basis[i],a));
    if(dot(candidate,candidate)>dot(normal,normal))normal=candidate;
  }
  const pivot=normal.reduce((best,t,i)=>Math.abs(t)>Math.abs(normal[best])?i:best,0);
  if(!normal[pivot]||!normal.every(Number.isFinite))return;
  const n=scale(normal,Math.sign(normal[pivot])/Math.hypot(...normal));
  const ref:Vec=Math.abs(n[0])>.98?[0,1,0]:[1,0,0];
  const up=cross(n,ref),v=scale(up,1/Math.hypot(...up)),u=cross(v,n),h=dot(a,n);
  const project=(p:Vec):XY=>[dot(p,u),dot(p,v)];
  const world=([x,y]:XY):Vec=>[0,1,2].map(i=>h*n[i]+x*u[i]+y*v[i]) as [number,number,number];
  if(basis.some(p=>!(Math.hypot(...sub(world(project(p)),p))<=1e-9*Math.max(1,Math.hypot(...p)))))return;
  return {pivot,normal:n,offset:h,u,v,project,world,
    near:(p:Vec)=>Math.abs(dot(p,n)-h)<=1e-7*Math.max(1,Math.abs(h),Math.hypot(...p))};
}
export type Frame=NonNullable<ReturnType<typeof planeFrame>>;

export function canOpenPlane(kind:ConstructionDefinition['kind'],basis?:readonly Vec[]|null){
  if(!basis||!['plane','triangle','polygon'].includes(kind))return false;
  if(kind!=='polygon'&&basis.length!==3)return false;
  return !!planeFrame(basis);
}

// Clip the actual drawing coordinates so the plane SVG and pointer hit areas
// agree. The intersection of the sheet with a sphere is an inscribed polygon.
export function clipSheetPolygon(frame:Frame,points:Vec[],regions?:readonly DisplayRegion[]){
  return clipSheetPolygons(frame,points,regions)[0]??[];
}
export function clipSheetPolygons(frame:Frame,points:Vec[],regions?:readonly DisplayRegion[]){
  if(points.length<3)return [];
  let pieces=[points];
  if(regions)for(const region of regions){
    pieces=pieces.flatMap(p=>applySheetClip(frame,p,region));
    if(!pieces.length)break;
  }
  return pieces;
}
function applySheetClip(frame:Frame,points:Vec[],region:DisplayRegion):Vec[][]{
  const exterior:Vec[][]=[];
  function cut(n:Vec,offset:number,split=false){
    const polygon:Vec[]=[];
    const rest:Vec[]=[];
    let p=points.at(-1)!,x=dot(p,n)-offset;
    for(const q of points){
      const y=dot(q,n)-offset;
      if((x>0)!==(y>0)){
        const t=x/(x-y);
        const hit:Vec=[p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1]),p[2]+t*(q[2]-p[2])];
        polygon.push(hit);
        if(split)rest.push(hit);
      }
      if(y<=0)polygon.push(q);
      else if(split)rest.push(q);
      p=q;x=y;
    }
    if(rest.length>=3)exterior.push(rest);
    points=polygon;
  }
  if(region.shape==='plane'){
    cut(scale(region.normal,-1),-region.offset);
  }else{
    const {shape,center,radius,outside}=region;
    if(shape==='box'){
      for(const axis of [[1,0,0],[0,1,0],[0,0,1]] as const){
        const h=dot(center,axis);
        cut(axis,radius+h);
        if(points.length<3)return [];
        cut(scale(axis,-1),radius-h);
        if(points.length<3)return [];
      }
    }else{
      const depth=dot(sub(center,frame.world([0,0])),frame.normal);
      if(Math.abs(depth)>=radius)return outside?[points]:[];
      if(points.every(p=>dot(sub(p,center),sub(p,center))<=radius*radius))return outside?[]:[points];
      const steps=192,r=Math.sqrt(radius*radius-depth*depth)*Math.cos(Math.PI/steps);
      for(let i=0;i<steps;i++){
        const t=2*Math.PI*i/steps;
        const n=sub(scale(frame.u,Math.cos(t)),scale(frame.v,Math.sin(t)));
        // Split off each rejected convex piece once. All pieces keep the
        // original winding for nonzero SVG fill and actual pointer hit tests.
        cut(n,r+dot(n,center),outside);
        if(points.length<3)return exterior;
      }
      if(outside)return exterior;
    }
  }
  return points.length>=3?[points]:[];
}
function pathInSheet(frame:Frame,vertices:ArrayLike<number>){
  for(let i=0;i<vertices.length;i+=3)if(!frame.near([vertices[i],vertices[i+1],vertices[i+2]]))return false;
  return !!vertices.length;
}
function selectPlanarObjects(frame:Frame,group:PlaneMembers,snapshot:SessionState['snapshot'],cache?:WeakMap<object,boolean>){
  const members=new Set(group.members),preview=new Set(group.preview);
  // Exact incidence and eligibility come from the current worker reply.
  // Only the display predicate can be reused, including negative decisions.
  const visible=(id:string,geometry:object,test:()=>boolean)=>{
    if(members.has(id))return true;
    if(!preview.has(id))return false;
    const saved=cache?.get(geometry);
    if(saved!==undefined)return saved;
    const valid=test();
    cache?.set(geometry,valid);
    return valid;
  };
  const points=snapshot.points.filter(p=>visible(p.ownerId??p.id,p.position,()=>frame.near(p.position)));
  const segments=snapshot.segments.filter(s=>visible(s.id,s.endpoints,()=>s.endpoints.every(frame.near)));
  const circles=snapshot.circles?.filter(c=>visible(c.id,c,()=>
    frame.near(c.center)&&Math.hypot(...cross(frame.normal,c.normal))<1e-7))??[];
  const faces=snapshot.faces.filter(s=>s.region!=='full'&&visible(s.id,s.vertices,()=>s.vertices.every(frame.near)));
  const maps=snapshot.maps?.filter(m=>m.vertices.length&&visible(m.ownerId??m.id,m.vertices,()=>pathInSheet(frame,m.vertices)))??[];
  const ids=new Set<string>();
  for(const layer of [points,segments,circles,faces,maps])for(const o of layer){
    ids.add(o.id);
    if('ownerId' in o&&o.ownerId!==undefined)ids.add(o.ownerId);
  }
  return {points,segments,circles,faces,maps,labels:snapshot.labels?.filter(l=>ids.has(l.id))??[]};
}
export function planarObjects(frame:Frame,group:PlaneMembers,snapshot:SessionState['snapshot']){
  return selectPlanarObjects(frame,group,snapshot);
}

// One selector per view. Snapshot batches share immutable geometry even
// when styles or unrelated points change. Weak keys never retain meshes.
// Compare exactly the normal and offset used by near(), not the camera
// axes or the moving basis points used to construct the same plane.
export function makePlanarObjects():typeof planarObjects{
  let previous:{id:string;normal:Vec;offset:number;revision:number;cache:WeakMap<object,boolean>}|undefined;
  return (frame,group,snapshot)=>{
    const last=previous,{normal,offset}=frame,{id}=group,{revision}=snapshot;
    const cache=last&&last.id===id&&revision>=last.revision&&offset===last.offset&&
      normal.every((x,i)=>x===last.normal[i])?last.cache:new WeakMap<object,boolean>();
    previous=group.members.length||group.preview.length?{id,normal,offset,revision,cache}:undefined;
    return selectPlanarObjects(frame,group,snapshot,cache);
  };
}
export function triangleWeights(p:Vec,basis:readonly Vec[]){
  const [b,c]=basisParameters(p,basis,'plane').map(x=>Math.round(Number(dragCoordinate(x))*1e6));
  return [1e6-b-c,b,c].map(x=>q.encode(fraction(BigInt(x),1000000n)));
}
function rationalCoordinates(plane:HomogeneousInput){
  const h=plane.map(z=>typeof z==='string'?z:z[1]==='0'?z[0]:'');
  if(!h.every(x=>/^-?\d+(?:\/\d+)?$/.test(x)))return;
  return h.map(coefficient);
}
// Seed the ordinary, editable equation fields with a curve in this sheet.
// Use the exact supporting plane, never the display basis. For a tetrahedral
// chart pull the covector back to the four vertices, then eliminate λ4.
export function sheetCurveDefaults(id:string,plane:HomogeneousInput,frame?:readonly HomogeneousInput[]){
  const world=rationalCoordinates(plane);
  if(!world)return;
  const bary=id.startsWith('Bary'),form=[...world];
  if(bary){
    if(frame?.length!==4)return;
    for(let i=0;i<4;i++){
      const p=rationalCoordinates(frame[i]);
      if(!p?.[3][0])return;
      form[i]=q.divide(world.reduce((sum,a,j)=>plus(sum,times(a,p[j])),q.zero),p[3]);
    }
  }
  const linear=(coeff:typeof world,variables:string[])=>coeff.map((v,i)=>{
    if(!v[0])return '';
    const value=q.encode(v);
    return variables[i]&&value==='1'?variables[i]:variables[i]&&value==='-1'?'-'+variables[i]:
      value+(variables[i]?'*'+variables[i]:'');
  }).filter(Boolean).join('+').replaceAll('+-','-')||'0';
  const c=form.slice(0,3).map(a=>bary?q.difference(a,form[3]):a);
  const pivot=c.reduce((k,v,i)=>q.compare(times(v,v),times(c[k],c[k]))>0n?i:k,0);
  if(!c[pivot][0])return;
  const [i,j]=[0,1,2].filter(k=>k!==pivot);
  const variables=['x','y','z','w'];
  if(id.endsWith('ImplicitCurve'))return [variables[i]+'^2+'+variables[j]+'^2-1',linear(form,variables)];
  const xyz=['','',''];
  xyz[i]='t';xyz[j]='t^2';
  const solved=[c[i],c[j],form[3]].map(a=>q.divide(q.negate(a),c[pivot]));
  const terms=['t','t^2',''];
  xyz[pivot]=linear(solved,terms);
  if(bary)xyz.push(linear(solved.map((v,k)=>q.difference(k===2?q.one:q.negate(q.one),v)),terms));
  else if(id==='HomogeneousCurve')xyz.push('1');
  return [...xyz,'-2','2'];
}
// For an independent point, round just two coordinates and solve the plane
// equation exactly. Rounding all three would lose incidence on oblique planes.
function solvePlane(plane:HomogeneousInput,pivot:number){
  const coeff=rationalCoordinates(plane);
  if(!coeff?.[pivot][0])return;
  return (p:Vec)=>{
    const xyz=p.map(t=>fraction(BigInt(dragCoordinate(t).replace('.','')),1000000n));
    const rest=xyz.reduce((s,x,i)=>i===pivot?s:plus(s,times(x,coeff[i])),coeff[3]);
    xyz[pivot]=q.divide(q.negate(rest),coeff[pivot]);
    return xyz.map(q.encode) as [string,string,string];
  };
}
export function planeDrag(state:SessionState,group:PlaneMembers,frame:Frame,id:string){
  const def=state.definitions.find(d=>d.id===id),source=state.results.get(group.id);
  if(!def||def.kind!=='point'||def.parameters.expressions||source?.status!=='valid')return;
  const point=state.snapshot.points.find(p=>p.id===id);
  const scalars=(values:string[]):ConstructionDefinition=>({...def,parameters:{...def.parameters,scalars:values}});
  const parent=state.results.get(def.inputs[0]);
  const chart=parent?.status==='valid'?parent.value.previewConic:undefined;
  // A numerical conic has no certified plane membership. Permit moving a
  // visible point in its matching sheet, using the analytic carrier frame.
  const inSheet=chart&&group.preview.includes(def.inputs[0])&&frame.near(chart.origin)&&
    Math.abs(dot(frame.normal,chart.x))<1e-7&&Math.abs(dot(frame.normal,chart.y))<1e-7;
  // Trigonometric curves and traces have no certified plane equation.
  // They can still be edited in a sheet in which they are actually drawn.
  const drawn=point?.curveId&&group.preview.includes(point.curveId)&&parent?.status==='valid'&&(
    parent.sampledMap&&pathInSheet(frame,parent.sampledMap.vertices)||
    parent.circle&&frame.near(parent.circle.center)&&Math.hypot(...cross(frame.normal,parent.circle.normal))<1e-7);
  if(point?.attached&&(group.members.includes(def.inputs[0])||inSheet||drawn)){
    if(def.tool.name==='PointOnSphereChart'&&(parent?.status!=='valid'||!parent.sphere))return;
    const carrier=state.definitions.find(o=>o.id===def.inputs[0]);
    return (p:Vec)=>movedAttachment(def,p,parent,carrier)??def;
  }
  if(!group.members.includes(id)&&!(point?.constraint&&group.preview.includes(id)&&def.inputs[0]===group.id))return;
  if(point?.constraint&&group.members.includes(def.inputs[0])){
    if((def.tool.name==='PolygonPoint'||def.tool.name==='EdgePoint')&&
      !def.inputs.every(key=>group.members.includes(key)))return;
    const {kind,basis,extent}=point.constraint;
    return (p:Vec)=>{
      const t=basisParameters(p,basis,kind);
      if(extent==='segment'||extent==='ray')t[0]=Math.max(0,extent==='segment'?Math.min(1,t[0]):t[0]);
      return scalars(t.map(dragCoordinate));
    };
  }
  if(/^TrianglePoint(Frame)?$/.test(def.tool.name)&&def.inputs.every(i=>group.members.includes(i))){
    const basis=def.inputs.flatMap(i=>{const r=state.results.get(i);return r?.status==='valid'&&r.display?r.display:[];});
    if(basis.length===3)return (p:Vec)=>scalars(triangleWeights(p,basis));
  }
  if(!point?.draggable||def.inputs.length||!source.value.coordinates)return;
  const solve=solvePlane(source.value.coordinates,frame.pivot);
  if(solve)return (p:Vec):ConstructionDefinition=>def.tool.name==='HomogeneousPoint'?scalars([...solve(p),'1']):
    {...def,parameters:{coordinates:[...solve(p),'1']}};
}
