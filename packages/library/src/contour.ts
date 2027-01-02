import {regularPreview} from './regular-cover.ts';
import {previewField,previewWorldEquation,squaredQuadric,type PreviewField} from './preview-pullback.ts';
import type {DisplayVector3,Equation,SampledMap,SurfaceFocus} from '@projective3d/contracts';
import {surfaceSupport} from './surface-support.ts';
import {productCentre,surfaceProduct} from './surface-product.ts';
import {localWell} from './surface-local-chart.ts';
import {powerContacts} from './surface-power-contacts.ts';
import {flatWell} from './surface-flat-well.ts';
import {peekFormFactors} from './form-factors.ts';
import {field,previewEquation,isAlgebraicEquation} from './equations.ts';
import {pinchChart} from './surface-pinch.ts';
import {nodalCubic} from './nodal-cubic.ts';
import {hiddenSurface,balancedSurface} from './surface-octree.ts';
import {recoverIslands} from './surface-islands.ts';
import {refineTips} from './surface-tip.ts';
import {refineSurface} from './surface-refinement.ts';
import {surfaceLattice} from './surface-lattice.ts';
import {surfaceSheets,separatedSheets} from './surface-sheets.ts';
import {surfaceWindow,type SurfaceSource} from './surface-window.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {projectedCurve} from './projected-curve.ts';
import {topologyCurve} from './topology-curve.ts';
import {planeSection,splitEquations,worldEquation} from './common-surface.ts';
import {implicitPieces,isolatedFilter} from './implicit-pieces.ts';
import {boxRadius,displayPosition,planeTrace} from './affine-trace.ts';
import {compare,negate} from './roots.ts';
import {adaptiveGrid,type GridPoint as GridSample,type GridStats,type KnownSingularities} from './adaptive-grid.ts';
import {centralQuadric,ellipsoidChart} from './quadric-chart.ts';
import {thinEllipsoid} from './ellipsoid-preview.ts';
import {ruledQuadricPreview} from './cone-preview.ts';
import {levelMeshes} from './quadric-levels.ts';
import {previewPair} from './preview-pair.ts';
import {auditTubes,chordTube} from './chord-tube.ts';
import {refineRegularChords} from './regular-chords.ts';
import {parabolicSection} from './parabolic-section.ts';
import {liftedSheets} from './lifted-sheets.ts';
import {liftedEvents} from './lifted-events.ts';
import type {Meter} from './section-elimination.ts';
import {liftedFolds} from './lifted-folds.ts';
import {liftedCurve} from './lifted-curve.ts';
import {profilePreview} from './profile-preview.ts';

type V=[number,number,number];
type Mesh={vertices:number[];indices:number[];normals:number[];parts?:{start:number;count:number}[];isolated?:DisplayVector3[];coverage?:SampledMap['coverage']};
type Sample={p:V;f:number;g:number};
const cubes=[[0,1,3,7],[0,3,2,7],[0,2,6,7],[0,6,4,7],[0,4,5,7],[0,5,1,7]];

// The six tetrahedra use componentwise ordered corners. Classify each of
// their sign patterns once. Record when two triangles share an internal
// diagonal so the static mesh can choose it after correcting the edges.
function planCell(mask:number,missing=0){
  const edges:[number,number][]=[],index=new Map<number,number>();
  const triangles:[number,number,number,number,number,boolean?][]=[];
  function crossing(i:number,j:number){
    const key=i*8+j;
    let k=index.get(key);
    if(k===undefined){k=edges.length;index.set(key,k);edges.push([i,j]);}
    return k;
  }
  for(const corners of cubes){
    if(corners.some(i=>missing&(1<<i)))continue;
    const neg=corners.filter(i=>mask&(1<<i)),pos=corners.filter(i=>!(mask&(1<<i)));
    if(!neg.length||!pos.length)continue;
    const i=neg[0],j=pos[0],a=crossing(i,j);
    if(neg.length===2){
      const c=crossing(neg[1],pos[1]);
      triangles.push([a,crossing(i,pos[1]),c,i,j,true],[a,c,crossing(neg[1],j),i,j]);
    }else if(neg.length===1)triangles.push([a,crossing(i,pos[1]),crossing(i,pos[2]),i,j]);
    else triangles.push([a,crossing(neg[1],j),crossing(neg[2],j),i,j]);
  }
  return {edges,triangles};
}
const surfaceCuts=/* @__PURE__ */ Array.from({length:256},(_,mask)=>planCell(mask));
function mix(a:Sample,b:Sample,second=false):Sample{
  const t=second?a.g/(a.g-b.g):a.f/(a.f-b.f);
  return {p:[a.p[0]+t*(b.p[0]-a.p[0]),a.p[1]+t*(b.p[1]-a.p[1]),a.p[2]+t*(b.p[2]-a.p[2])],f:0,g:a.g+t*(b.g-a.g)};
}
function crosses(samples:Sample[],key:'f'|'g'){
  return samples.some(x=>x[key]<0)&&samples.some(x=>x[key]>=0);
}
// Connectivity of the clipped preview only. It is never used for
// algebraic component tests or as a persistent branch identifier.
export function groupSegments(indices:number[],size:number){
  const parent=Array.from({length:size},(_,i)=>i);
  function find(i:number){
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  const segments=new Map<string,[number,number]>();
  for(let i=0;i<indices.length;i+=2){
    const a=indices[i],b=indices[i+1];
    if(a===b)continue;
    segments.set(Math.min(a,b)+':'+Math.max(a,b),[a,b]);
    parent[find(a)]=find(b);
  }
  const groups=new Map<number,number[]>();
  for(const [a,b] of segments.values()){
    const id=find(a);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id)!.push(a,b);
  }
  indices.length=0;
  return Array.from(groups.values(),group=>{
    const start=indices.length;
    for(const i of group)indices.push(i);
    return {start,count:group.length};
  });
}
// Display only. Curves still intersect the two independent linear
// interpolants in each tetrahedron, without the single-surface refinements.
export function contour(equations:readonly Equation[],radius=4,n=36,stats?:GridStats,knownSingularities:KnownSingularities|undefined=stats?.knownSingularities,focus?:SurfaceFocus){
  const audit=stats??{cells:0,depth:0,limited:false};
  const mesh=sampleContour(equations,radius,n,audit,knownSingularities,focus);
  if(audit.limited){
    // Optional post-mesh chord audits never change the sampled result.
    const count=(audit.unresolved?.filter(b=>!b.reason.startsWith('tube-')).length??0)+(audit.omittedRegions??0);
    const previous='coverage' in mesh?mesh.coverage:undefined;
    const coverage:SampledMap['coverage']={status:'partial',unresolved:Math.max(1,count)+(previous?.unresolved??0),
      reason:previous?.reason??'部分区域达到细分或数值精度上限, 仍可能存在未显示的分量'};
    return {...mesh,coverage};
  }
  // A graph of the rounded pair can have different event multiplicities
  // from the algebraic input. Retain its preview without that certificate.
  if(equations.length===2&&'coverage' in mesh&&mesh.coverage?.status==='verified'&&equations.some(isAlgebraicEquation))
    return {...mesh,coverage:{status:'unverified' as const,unresolved:0}};
  return mesh;
}
function sampleContour(equations:readonly Equation[],radius:number,n:number,stats:GridStats,knownSingularities?:KnownSingularities,focus?:SurfaceFocus){
  let world:Equation[];
  try{world=equations.map(e=>previewEquation(previewWorldEquation(e)));}
  catch{
    // An expensive frame expansion must not discard an existing preview.
    return sampleField(field(equations[0]),radius,n,equations[1]?field(equations[1]):undefined);
  }
  if(world.length===2){
    if(!equations.some(isAlgebraicEquation)){
      let contacts;
      try{contacts=powerContacts(world,radius);}catch{/* Retain the bounded grid fallback. */}
      if(contacts){
        if(!contacts.points.length)throw new Error(contacts.contacts?'孤立实点位于显示范围外':'当前仿射片内没有实点');
        return {vertices:[],indices:[],normals:[],parts:[],isolated:contacts.points,
          coverage:{status:'verified' as const,unresolved:0}};
      }
      // Keep the experiment's own cancellable elimination and cell meters.
      const topology=!('elimination' in stats)&&topologyCurve(world,radius,n);
      if(topology){
        if(stats.tubeBudget!==undefined)auditTubes(world,topology.vertices,topology.indices,n,stats);
        return topology;
      }
    }
    const pair=previewPair(world);
    if(!pair)throw new OutsidePreview();
    world=pair;
  }
  if(world.length===1&&knownSingularities?.length){
    return extract(radius,false,emit=>adaptiveGrid(world,radius,n,emit,stats,undefined,knownSingularities),surfaceGradient(world[0]),true);
  }
  if(world.length===1){
    const pinch=pinchChart(world[0],radius,n,stats);
    if(pinch)return pinch;
    const cubic=nodalCubic(equations[0],world[0],radius,n);
    if(cubic)return cubic;
    const sheets=surfaceSheets(world[0],radius,n,focus);
    if(sheets)return sheets;
    if(!isAlgebraicEquation(equations[0])){
      const separated=separatedSheets(world[0],radius,n,focus);
      if(separated)return separated;
    }
  }
  // Independent adaptive grids keep close sheets from competing for a
  // single edge crossing. Plane sections use the same split as surfaces.
  const support=world.length===1&&!isAlgebraicEquation(equations[0])?surfaceSupport(world[0],radius,n):undefined;
  const pieces=support?support.pieces.map(e=>[e]):implicitPieces(world);
  // Independent factor grids cannot give crossing branches a common
  // vertex. Use a joint projection only if it actually found such an
  // event and there is no shared surface or uncertain decomposition.
  // Plane factors already carry explicit, independent trace identities.
  // Their crossings must never fuse two lines or two conic sections.
  if(pieces&&pieces.length>1&&pieces.every(pair=>pair.every(e=>e.degree>1))&&world.length===2&&
    world.every(e=>e.degree>=2&&e.degree<=12&&e.terms.length<=(e.degree>6?16:40))&&
    splitEquations(world[0],world[1]).status==='coprime'){
    const joint=projectedCurve(world,radius,n,stats);
    if(joint){
      const size=joint.vertices.length/3,degree=new Uint32Array(size);
      const parts=groupSegments(joint.indices,size);
      if(joint.indices.some(i=>++degree[i]>=4))return {...joint,parts};
    }
  }
  const layers=support?.meshes??(pieces?undefined:levelMeshes(world,radius,n));
  if(pieces||layers){
    const meshes:Mesh[]=layers??[];
    const isolated=isolatedFilter(pieces??[]);
    let missing=0,charted=!layers;
    for(const piece of pieces??[]){
      try{
        if(piece.length===2&&piece.every(e=>e.degree===1)){
          const line=planeTrace(piece,radius);
          if(line)meshes.push(line);
          else charted=false;
          continue;
        }
        const local=pieceChart(piece,radius,n,isolated);
        if(local){meshes.push(...local);continue;}
        charted=false;
        meshes.push(gridMesh(piece,radius,n,stats,focus));
      }catch(error){
        if(!(error instanceof OutsidePreview))throw error;
        missing++;
      }
    }
    const combined=combinePieces(meshes,charted&&!equations.some(isAlgebraicEquation),missing);
    return support?.rayLayers?{...combined,rayLayers:support.rayLayers}:combined;
  }
  const well=world.length===1&&!isAlgebraicEquation(equations[0])?wellChart(world[0],radius,n):undefined;
  if(well?.complete)return {...well.mesh,coverage:{status:'verified' as const,unresolved:0}};
  try{
    const mesh=gridMesh(world,radius,n,stats,focus);
    return well?addWell(mesh,well):mesh;
  }
  catch(error){
    // A closed component may fit entirely between lattice planes.
    if(error instanceof OutsidePreview&&world.length===1&&world[0].degree>=3){
      const gradient=surfaceGradient(world[0]);
      const recovery=extract(radius,false,emit=>hiddenSurface(world[0],radius,n,gradient,emit,stats),gradient,false,true,true);
      if(recovery.indices.length)return well?addWell(recovery,well):recovery;
      if(well)return addWell(undefined,well);
    }
    // A verified double plane in a quadric pencil gives exact seed support.
    if(error instanceof OutsidePreview&&world.length===2&&world.every(e=>e.degree===2)){
      const section=planeSection(world);
      if(section)return gridMesh([section.plane,section.support],radius,n,stats);
    }
    throw error;
  }
}
class OutsidePreview extends Error{
  constructor(){super('当前区域未采到曲面片, 请调整显示范围或提高精度');}
}
// A split factor deserves the same local chart as a standalone component.
// A definite plane restriction with zero constant is one real point even
// though the two conjugate lines of its complex locus remain in the input.
function pieceChart(piece:Equation[],radius:number,n:number,isolated:ReturnType<typeof isolatedFilter>):Mesh[]|undefined{
  if(piece.length===1&&piece[0].degree>=4){
    const well=localWell(piece[0],radius,n);
    if(well)return [well.mesh];
    const fallback=flatWell(piece[0],radius,n,isolated);
    return fallback?.map(m=>({...m,coverage:{status:'unverified',unresolved:0}}));
  }
  if(!piece.some(e=>e.degree===2))return;
  const chart=centralQuadric(piece);
  if(!chart||chart.free.length||!chart.axes.length||chart.axes.some(a=>a.weight[0]*chart.axes[0].weight[0]<0n))return;
  if(!chart.constant[0]){
    const r=boxRadius(radius);
    if(chart.center.some(x=>compare(x,r)>0n||compare(x,negate(r))<0n))return [];
    if(!isolated(chart.center))return [];
    return [{vertices:[],indices:[],normals:[],isolated:[displayPosition(chart.center)],parts:piece.length===2?[]:undefined}];
  }
  if(chart.constant[0]*chart.axes[0].weight[0]>0n)return [];
  const local=ellipsoidChart(chart);
  const mesh=local&&thinEllipsoid(local,radius,n,true);
  if(mesh)return [mesh];
}
function combinePieces(meshes:Mesh[],charted:boolean,missing:number){
  if(!meshes.length)throw new OutsidePreview();
  const combined=meshes[0];
  for(let i=1;i<meshes.length;i++){
    const part=meshes[i],start=combined.indices.length,offset=combined.vertices.length/3;
    if(part.isolated)(combined.isolated??=[]).push(...part.isolated);
    for(const x of part.vertices)combined.vertices.push(x);
    for(const x of part.normals)combined.normals.push(x);
    for(const k of part.indices)combined.indices.push(k+offset);
    for(const span of part.parts??[])(combined.parts??=[]).push({start:start+span.start,count:span.count});
  }
  if(missing)combined.coverage={status:'partial',unresolved:missing,reason:'部分因子未采到, 尚未排除显示范围内的实分量'};
  else if(charted||meshes.length>1)combined.coverage={
    status:charted&&!meshes.some(m=>m.coverage?.status==='unverified')?'verified':'unverified',unresolved:0};
  return combined;
}

function wellChart(e:Equation,radius:number,n:number){
  if(e.degree<4||e.degree%2)return;
  const hint=productCentre(e),chart=localWell(e,radius,n,hint);
  if(chart)return {...chart,complete:!hint};
}

// The boundary of this box has a strict sign. Replace any coarse seeds
// inside it with a single closed chart. A triangle spanning both sides
// cannot be part of either patch and must not bridge the gap.
function addWell(mesh:Mesh|undefined,chart:NonNullable<ReturnType<typeof wellChart>>){
  if(!mesh?.indices.length)return {...chart.mesh,coverage:{status:'partial' as const,unresolved:1,reason:'仅核验了局部闭合面'}};
  const {vertices:v,normals:g,indices:I}=mesh,{center,width}=chart;
  const map=new Int32Array(v.length/3);
  let size=0;
  for(let i=0;i<v.length;i+=3){
    if(center.every((c,j)=>Math.abs(v[i+j]-c)<=width[j])){map[i/3]=-1;continue;}
    map[i/3]=size/3;
    for(let j=0;j<3;j++){v[size]=v[i+j];g[size++]=g[i+j];}
  }
  let missing=0;
  if(size<v.length){
    v.length=g.length=size;
    let count=0;
    for(let i=0;i<I.length;i+=3){
      const a=map[I[i]],b=map[I[i+1]],c=map[I[i+2]];
      if(a<0||b<0||c<0){if(a>=0||b>=0||c>=0)missing++;continue;}
      I[count++]=a;I[count++]=b;I[count++]=c;
    }
    I.length=count;
  }
  return combinePieces([mesh,chart.mesh],false,missing);
}

// Only use bounded, independently charted components while dragging.
// General factorization and a separate grid per factor are static work.
export function interactivePieces(e:Equation,radius:number,n:number,focus?:SurfaceFocus){
  if(e.degree<4||e.degree>14||e.terms.length>192||isAlgebraicEquation(e))return;
  try{
    const world=worldEquation(e),known=peekFormFactors(world);
    const factors=surfaceProduct(world)??known?.factors.map(f=>f.equation);
    if(!factors||factors.length<2){
      if(!productCentre(world))return;
      const well=wellChart(world,radius,n);
      if(!well)return;
      let outer;
      try{outer=interactiveMesh(previewField(world),radius,n,focus);}
      catch(error){if(!(error instanceof OutsidePreview))throw error;}
      return addWell(outer,well);
    }
    if(factors.length>8)return;
    const meshes:Mesh[]=[],isolated=isolatedFilter(factors.map(f=>[f]));
    for(const factor of factors){
      const chart=pieceChart([factor],radius,n,isolated);
      if(!chart)return;
      meshes.push(...chart);
    }
    if(meshes.length)return combinePieces(meshes,true,0);
  }catch{/* A failed local chart retains the interactive lattice. */}
}

// The drag path shares the lattice, edge correction and gradient routines
// without invoking exact decomposition, root isolation or the mesh cache.
export function interactiveMesh(field:PreviewField,radius:number,n:number,focus?:SurfaceFocus){
  const surface=squaredQuadric(field)??field;
  // A perfect square follows the lower-degree adaptive grid, without
  // the separate interactive window. Reserve one refinement for release.
  if(surface!==field)n=Math.max(24,2*Math.round(n/3));
  const gradient=surfaceGradient(surface);
  if(radius>=4&&surface.degree>=3&&n>=16&&n<=64&&n%2===0){
    const sampled=windowMesh({preview:surface},gradient,radius,n,undefined,focus);
    if(sampled)return sampled;
  }
  return extract(radius,false,emit=>adaptiveGrid([surface],radius,n,emit),gradient);
}

function windowMesh(source:SurfaceSource,gradient:ReturnType<typeof surfaceGradient>,radius:number,n:number,stats?:GridStats,focus?:SurfaceFocus){
  const quick='preview' in source,e=quick?source.preview:source.equation;
  const check=quick?undefined:surfaceLattice(source.equation,radius,n);
  const wide=new Uint8Array(n**3);
  const unseeded:V[]=[];
  const mesh=extract(radius,false,emit=>adaptiveGrid([e],radius,n,emit,stats,undefined,undefined,check,wide,quick?undefined:unseeded),
    gradient,false,!quick,true);
  if(!quick&&(e.degree>=5||n>=54))refineSurface(mesh,gradient,radius,n);
  else if(!quick&&e.degree>=3)refineTips(mesh,gradient,radius,256);
  function append(window:Pick<Mesh,'vertices'|'normals'|'indices'>){
    const offset=mesh.vertices.length/3;
    for(const x of window.vertices)mesh.vertices.push(x);
    for(const x of window.normals)mesh.normals.push(x);
    for(const i of window.indices)mesh.indices.push(i+offset);
  }
  let unpaired=false;
  if(wide.includes(1)){
    const window=surfaceWindow(source,gradient,radius,n,wide,stats,focus);
    if(window?.indices.length){
      if(!mesh.indices.length&&!unseeded.length)return window;
      append(window);
    }else if(window?.unpaired){
      // An unresolved shared face must not be bridged by the fallback
      // tetrahedra. Independent enclosed components can still be sampled.
      unpaired=true;
    }else return;
  }
  if(!mesh.indices.length&&!unpaired)throw new OutsidePreview();
  if('equation' in source&&unseeded.length){
    const extra=extract(radius,false,emit=>hiddenSurface(source.equation,radius,n,gradient,emit,stats,unseeded),gradient,false,true,true);
    if(extra.indices.length)append(extra);
  }
  return mesh;
}
function gridMesh(world:Equation[],radius:number,n:number,stats?:GridStats&{elimination?:Meter},focus?:SurfaceFocus):Mesh{
  const profile:Mesh|undefined=liftedCurve(world,radius,n)??profilePreview(world,radius,n)??liftedSheets(world,radius,n)??liftedFolds(world,radius,n)??liftedEvents(world,radius,n,stats?.elimination);
  if(profile){
    if(!profile.indices.length&&!profile.isolated?.length)throw new OutsidePreview();
    const parts=world.length===2?groupSegments(profile.indices,profile.vertices.length/3):undefined;
    // A complete branch chart does not bound deviation from each chord.
    if(world.length===2&&stats?.tubeBudget!==undefined)auditTubes(world,profile.vertices,profile.indices,n,stats);
    return {...profile,parts};
  }
  if(world.length===1&&world[0].degree>=3){
    const adaptive=balancedSurface(world[0],radius,n,stats,undefined,focus);
    if(adaptive)return adaptive;
  }
  let quadric;
  try{quadric=centralQuadric(world);}catch{/* Keep the grid fallback. */}
  if(!quadric&&world.length===2){
    try{
      const arc=parabolicSection(world,radius,n);
      if(arc)return {...arc,parts:groupSegments(arc.indices,arc.vertices.length/3)};
    }catch{/* Ill-conditioned projection: retain the grid fallback. */}
  }
  const chart=quadric&&ellipsoidChart(quadric);
  const local=chart?thinEllipsoid(chart,radius,n):quadric&&ruledQuadricPreview(world,quadric,radius,n);
  if(local)return local;
  if(world.length===2){
    const regular:Mesh|undefined=regularPreview(world,radius,n,stats);
    if(regular){
      if(!regular.indices.length&&!regular.isolated?.length)throw new OutsidePreview();
      return {...regular,parts:groupSegments(regular.indices,regular.vertices.length/3)};
    }
  }
  const gradient=world.length===1?surfaceGradient(world[0]):undefined;
  if(gradient&&world[0].degree>=3&&radius>=4&&n>=20&&n<=64&&n%2===0){
    const sampled=windowMesh({equation:world[0]},gradient,radius,n,stats,focus);
    if(sampled){
      recoverIslands(world[0],radius,n,sampled,stats);
      // Only the completed chart owns both sides of every patch seam.
      // Do not spend this extra correction budget in interactiveMesh.
      if(focus&&n>=36)refineSurface(sampled,gradient,radius,n,focus);
      return sampled;
    }
  }
  const check=gradient&&world[0].degree>=3?surfaceLattice(world[0],radius,n):undefined;
  const firstBox=stats?.unresolved?.length??0,omitted=stats?.omittedRegions??0;
  const mesh=extract(radius,world.length===2,emit=>adaptiveGrid(world,radius,n,emit,stats,chart?.bounds,undefined,check),
    gradient,false,!!gradient&&world[0].degree>2);
  if(gradient&&(world[0].degree>=5||world[0].degree>=3&&n>=54))refineSurface(mesh,gradient,radius,n);
  else if(gradient&&world[0].degree>=3)refineTips(mesh,gradient,radius,256);
  if(gradient&&world[0].degree>=3)recoverIslands(world[0],radius,n,mesh,stats);
  if(world.length===2){
    const [f,g]=world.map(surfaceGradient);
    refineCurve(mesh,world,radius,n,f,g);
    const chords=refineRegularChords(mesh.vertices,mesh.indices,f,g,radius,n,world,stats);
    if(chords.limited&&stats)stats.limited=true;
    if(stats?.limited)guardChords(mesh.vertices,chords.indices,world,n,stats,firstBox,omitted);
    if(!chords.indices.length)throw new OutsidePreview();
    if(chords.indices.length!==mesh.indices.length||stats?.limited){
      mesh.indices=chords.indices;
      mesh.parts=groupSegments(mesh.indices,mesh.vertices.length/3);
    }
    if(stats?.tubeBudget!==undefined)auditTubes(world,mesh.vertices,mesh.indices,n,stats);
  }
  return mesh;
}
// A budget stop may leave a coarse grid chord spanning two different
// sheets. Use a transverse Krawczyk tube on every suspect segment before
// emitting it. If some boxes no longer fit in the diagnostic list, the
// whole current factor pair must be checked. Never reconnect over a gap.
function guardChords(v:number[],indices:number[],world:Equation[],n:number,stats:GridStats,firstBox:number,omitted:number){
  const boxes=stats.unresolved?.slice(firstBox).filter(b=>!b.reason.startsWith('tube-'))??[];
  const all=(stats.omittedRegions??0)>omitted;
  if(!all&&!boxes.length)return;
  const check=chordTube(world),tolerance=.045/(n*n);
  const cost=world.reduce((s,e)=>s+e.terms.length*e.degree,0);
  let remaining=Math.min(4096,Math.floor(2_000_000/cost)),count=0;
  for(let k=0;k<indices.length;k+=2){
    const a=3*indices[k],b=3*indices[k+1];
    if(all||boxes.some(({low,high})=>low.every((x,j)=>
      Math.min(v[a+j],v[b+j])<=high[j]&&Math.max(v[a+j],v[b+j])>=x))){
      if(remaining--<=0||!check(v.slice(a,a+3),v.slice(b,b+3),tolerance))continue;
    }
    indices[count++]=a/3;indices[count++]=b/3;
  }
  indices.length=count;
}
// Correct the two linear interpolants normal to their common tangent.
// Bound travel from each seed and keep the indexed connectivity.
function refineCurve(mesh:ReturnType<typeof extract>,world:Equation[],radius:number,n:number,
  f:ReturnType<typeof surfaceGradient>,g:ReturnType<typeof surfaceGradient>){
  const {vertices,indices}=mesh;
  // After removing the common normal, K=G/|dG|-dot*F/|dF| has a small
  // linear term. Intersect its second-order tangent cone with several
  // lines in the tangent plane. Keep only local, residual-decreasing
  // steps, so a near crossing cannot jump to a distant sheet.
  function tangent(p:V,origin:V,travel:number,face:number,a:number[],b:number[],sa:number,sb:number,h:number,j:number):V{
    const inner=(x:number[],y:number[])=>x[0]*y[0]+x[1]*y[1]+x[2]*y[2];
    const dot=inner(a,b);
    const A=f.hessian(...p),B=g.hessian(...p);
    const H=B.map((x,k)=>x/sb-dot*A[k]/sa);
    const quad=(x:number[],y:number[])=>x.reduce((s,q,i)=>s+q*(H[3*i]*y[0]+H[3*i+1]*y[1]+H[3*i+2]*y[2]),0);
    const normal=a.map(x=>-h*x);
    const slope=b.map((x,i)=>x-dot*a[i]);
    const norm=Math.hypot(...slope),scale=Math.max(norm,Math.hypot(...H)*travel,1e-14);
    const k=j-dot*h;
    const error=h*h+(k/scale)**2;
    if(!(error>0&&Number.isFinite(error)))return p;
    let best=p,score=error;
    function attempt(t:number,d:number[]){
      if(!Number.isFinite(t))return;
      const delta=normal.map((x,i)=>x+t*d[i]);
      let step=Math.min(1,travel/Math.hypot(...delta));
      for(let retry=0;retry<7;retry++,step/=2){
        const q=p.map((x,i)=>x+step*delta[i]) as V;
        // Restore the first surface after tangential transport. Using
        // the previous normal keeps the clipped face coordinate fixed.
        const shift=f.evaluate(...q)/sa;
        for(let i=0;i<3;i++)q[i]-=shift*a[i];
        if(!q.every(x=>Math.abs(x)<=radius)||Math.hypot(q[0]-origin[0],q[1]-origin[1],q[2]-origin[2])>travel)continue;
        const u=f.evaluate(...q)/sa,v=g.evaluate(...q)/sb;
        const next=u*u+((v-dot*u)/scale)**2;
        if(next<score){score=next;best=q;}
        if(next<error)break;
      }
    }
    attempt(0,a);
    function ray(direction:number[]){
      const component=inner(a,direction);
      const d=direction.map((x,i)=>i===face?0:x-component*a[i]);
      const length=Math.hypot(...d);
      if(!(length>1e-14))return;
      for(let i=0;i<3;i++)d[i]/=length;
      const u=quad(d,d)/2,v=inner(slope,d)+quad(normal,d),w=k+quad(normal,normal)/2;
      const discriminant=v*v-4*u*w;
      if(discriminant>=0){
        const q=-(v+(v<0?-1:1)*Math.sqrt(discriminant))/2;
        if(q)attempt(w/q,d);
        if(u)attempt(q/u,d);
      }else if(v)attempt(-w/v,d);
    }
    if(norm>1e-14)ray(slope.map(x=>x/norm));
    if(norm<1e-10||best===p)for(let i=0;i<3;i++)if(i!==face){
      const d=[0,0,0];d[i]=1;ray(d);
      if((i+1)%3!==face){d[(i+1)%3]=1;ray(d);}
    }
    return best;
  }
  // Normalize the two rows independently. At a rank drop take the
  // common normal correction instead of dividing by a tiny determinant.
  const cubic=world.every(e=>e.degree===3);
  const a:number[]=[],b:number[]=[];
  function project(x:number,y:number,z:number):V{
    let p:V=[x,y,z];
    const scale=Math.max(1,Math.abs(x),Math.abs(y),Math.abs(z));
    const travel=Math.min((cubic?2:1)*radius/n,8*scale/n);
    const edge=radius*(1-8*Number.EPSILON);
    const face=Math.abs(x)>=edge?0:Math.abs(y)>=edge?1:Math.abs(z)>=edge?2:-1;
    if(face!==-1)p[face]=Math.sign(p[face])*radius;
    for(let k=0;k<16;k++){
      const u=f.evaluate(...p,a,true),v=g.evaluate(...p,b,true);
      // A clipped endpoint has only two free coordinates. Correct it
      // along the face instead of stopping on an outward Newton step.
      if(face>=0)a[face]=b[face]=0;
      const sa=Math.hypot(a[0],a[1],a[2]),sb=Math.hypot(b[0],b[1],b[2]);
      if(!(sa>0&&sb>0&&Number.isFinite(sa+sb)))break;
      const h=u/sa,j=v/sb,error=h*h+j*j;
      for(let d=0;d<3;d++){a[d]/=sa;b[d]/=sb;}
      const dot=a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
      // Orthogonalize first. The Gram determinant 1-dot² loses the
      // small independent direction near a tangency.
      const bx=b[0]-dot*a[0],by=b[1]-dot*a[1],bz=b[2]-dot*a[2];
      const det=bx*bx+by*by+bz*bz;
      if(!(error>0&&Number.isFinite(error)))break;
      if(det<=1e-12){
        const q=tangent(p,[x,y,z],travel,face,a,b,sa,sb,h,j);
        if(q===p)break;
        p=q;continue;
      }
      // Leave room for anisotropic coordinates in thin sections.
      if(error<=1e-28*scale*scale)break;
      const m=(j-h*dot)/det;
      const dx=h*a[0]+m*bx,dy=h*a[1]+m*by,dz=h*a[2]+m*bz;
      let step=Math.min(1,travel/Math.hypot(dx,dy,dz));
      const before=p;
      // Backtrack with the same weights on both sides. A bad full
      // step must not trap the preview at the linear interpolant.
      for(let retry=0;retry<8;retry++,step*=.5){
        const q:V=[p[0]-step*dx,p[1]-step*dy,p[2]-step*dz];
        if(!(Math.max(Math.abs(q[0]),Math.abs(q[1]),Math.abs(q[2]))<=radius&&
            Math.hypot(q[0]-x,q[1]-y,q[2]-z)<=travel))continue;
        if((f.evaluate(...q)/sa)**2+(g.evaluate(...q)/sb)**2<error){p=q;break;}
      }
      if(p===before)break;
    }
    return p;
  }
  for(let i=0;i<vertices.length;i+=3)
    [vertices[i],vertices[i+1],vertices[i+2]]=project(vertices[i],vertices[i+1],vertices[i+2]);
  if(!cubic)return;
  // Subdivide only long chords, preserving the original endpoint IDs.
  // Limit both recursion and total work independently of the view radius.
  const refined:number[]=[],limit=Math.max(16,radius/16)/n;
  let budget=n*n*4;
  function segment(i:number,j:number,depth:number){
    const x=vertices[3*i],y=vertices[3*i+1],z=vertices[3*i+2];
    const dx=vertices[3*j]-x,dy=vertices[3*j+1]-y,dz=vertices[3*j+2]-z;
    if(depth<6&&budget>0&&Math.hypot(dx,dy,dz)>limit){
      budget--;
      const k=vertices.length/3;
      vertices.push(...project(x+dx/2,y+dy/2,z+dz/2));
      segment(i,k,depth+1);segment(k,j,depth+1);
    }else refined.push(i,j);
  }
  for(let i=0;i<indices.length;i+=2)segment(indices[i],indices[i+1],0);
  if(refined.length!==indices.length){
    mesh.indices=refined;
    mesh.parts=groupSegments(refined,vertices.length/3);
  }
}

type Field=(x:number,y:number,z:number)=>number;
export function sampleField(f:Field,radius:number,n:number,g?:Field,continuous?:(low:V,high:V)=>boolean){
  const step=2*radius/n;
  let gridId=0;
  const sample=(p:V):GridSample=>({p,f:f(...p),g:g?g(...p):0,id:gridId++});
  return extract(radius,!!g,emit=>{
    function layer(z:number){
      const out:GridSample[]=[];
      for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)out.push(sample([i*step-radius,j*step-radius,z]));
      return out;
    }
    let bottom=layer(-radius);
    for(let k=1;k<=n;k++){
      const top=layer(k*step-radius);
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const a=j*(n+1)+i,b=a+n+1;
        const v=[bottom[a],bottom[a+1],bottom[b],bottom[b+1],top[a],top[a+1],top[b],top[b+1]];
        if(!crosses(v,'f')||g&&!crosses(v,'g'))continue;
        if(continuous&&(!v.every(r=>Number.isFinite(r.f))||!continuous(v[0].p,v[7].p)))continue;
        emit(v);
      }
      bottom=top;
    }
  });
}
function extract(radius:number,g:boolean,visit:(emit:(v:GridSample[],joinScale?:number)=>void)=>void,gradient?:Pick<ReturnType<typeof surfaceGradient>,'onEdge'>,anchored=false,chooseDiagonal=false,allowEmpty=false){
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
  const vertexIndices=new Map<string,number>();
  function push({p}:Sample,joinScale:number){
    if(!p.every(Number.isFinite))throw new Error('隐式显示超出范围');
    const key=(joinScale===radius?'':joinScale+'|')+p.map(x=>Math.round(x/joinScale*1e10)).join(',');
    let k=vertexIndices.get(key);
    if(k===undefined){k=vertices.length/3;vertices.push(...p);vertexIndices.set(key,k);}
    indices.push(k);
  }
  // Each edge runs from its componentwise lower endpoint along one
  // of seven positive grid directions. Use slot zero for roots that
  // coincide exactly with a grid node, shared by all incident edges.
  // IDs are contiguous for visited grid nodes. Each lazily allocated page
  // holds the eight possible slots per node. sampleField can instead use
  // the full sparse lattice numbering, so keep a sparse map in that case.
  const pages:Int32Array[]=[],sparse=gradient?undefined:new Map<number,number>();
  function edge(cell:GridSample[],i:number,j:number){
    const a=cell[i],b=cell[j];
    const key=b.f===0?8*b.id:8*cell[Math.min(i,j)].id+Math.abs(i-j);
    const page=sparse?undefined:(pages[Math.floor(key/4096)]??=new Int32Array(4096));
    const known=page?page[key&4095]-1:sparse!.get(key)??-1;
    if(known>=0)return known;
    const p=gradient?gradient.onEdge(a.p,b.p,a.f,b.f,normals):b.f===0?b.p:mix(a,b).p;
    if(!Number.isFinite(p[0])||!Number.isFinite(p[1])||!Number.isFinite(p[2]))throw new Error('隐式显示超出范围');
    const index=vertices.length;
    vertices.push(p[0],p[1],p[2]);
    if(page)page[key&4095]=index+1;
    else sparse!.set(key,index);
    return index;
  }
  function triangle(a:number,b:number,c:number,neg:V,pos:V){
    if(a===b||b===c||a===c)return;
    const x=vertices[b]-vertices[a],y=vertices[b+1]-vertices[a+1],z=vertices[b+2]-vertices[a+2];
    const u=vertices[c]-vertices[a],v=vertices[c+1]-vertices[a+1],w=vertices[c+2]-vertices[a+2];
    const sense=(y*w-z*v)*(pos[0]-neg[0])+(z*u-x*w)*(pos[1]-neg[1])+(x*v-y*u)*(pos[2]-neg[2]);
    if(sense>0)indices.push(a/3,b/3,c/3);
    if(sense<0)indices.push(a/3,c/3,b/3);
  }
  // Adjacent tetrahedra share crossings. Resolve each edge only once
  // per cube, in first-use order, then emit the oriented triangles.
  const local=new Int32Array(19); // twelve edges, six face and one body diagonal
  // Each octant of a node star is a cone on its three outside faces.
  // Trace the boundary with the ordinary face diagonals and shared edge
  // cache, then connect each hit pair to the node. The limiting normal
  // H(node)*direction belongs to this cone sheet, not its opposite one.
  function coneCell(cell:GridSample[],apex:number){
    const {p,cone}=cell[apex];
    function face(indices:number[]){
      const neg=indices.filter(i=>cell[i].f<0),pos=indices.filter(i=>cell[i].f>=0);
      if(!neg.length||!pos.length||neg.length+pos.length!==3)return;
      const a=edge(cell,neg[0],pos[0]),b=edge(cell,neg.at(-1)!,pos.at(-1)!);
      if(a===b)return;
      const d=p.map((q,i)=>(vertices[a+i]+vertices[b+i])/2-q);
      const normal=p.map((_,i)=>cone![3*i]*d[0]+cone![3*i+1]*d[1]+cone![3*i+2]*d[2]);
      const length=Math.hypot(...normal);
      if(!length||!Number.isFinite(length))return;
      const index=vertices.length;
      vertices.push(...p);
      normals.push(...normal.map(x=>x/length));
      triangle(index,a,b,cell[neg[0]].p,cell[pos[0]].p);
    }
    for(const axis of [1,2,4]){
      const a=(~apex)&axis,b=7^axis;
      for(const j of [1,2,4])if(j&b)face([a,a|j,a|b]);
    }
  }
  // The difference of the endpoint normals dotted with the chord
  // approximates eight times its sagitta. No additional field evaluations
  // or vertices. Retain the original triangulation near rank drops.
  function bending(a:number,b:number){
    const ax=normals[a],ay=normals[a+1],az=normals[a+2];
    const bx=normals[b],by=normals[b+1],bz=normals[b+2];
    if(ax*bx+ay*by+az*bz<.7)return NaN;
    return Math.abs((ax-bx)*(vertices[a]-vertices[b])+(ay-by)*(vertices[a+1]-vertices[b+1])+
      (az-bz)*(vertices[a+2]-vertices[b+2]));
  }
  function surface(cell:GridSample[]){
    if(anchored){
      const apex=cell.findIndex(sample=>sample.cone);
      if(apex>=0)return coneCell(cell,apex);
    }
    let mask=0,missing=0;
    for(let i=0;i<8;i++){
      if(cell[i].f<0)mask|=1<<i;
      else if(Number.isNaN(cell[i].f))missing|=1<<i;
    }
    const plan=missing?planCell(mask,missing):surfaceCuts[mask];
    for(let k=0;k<plan.edges.length;k++){
      const e=plan.edges[k];
      local[k]=edge(cell,e[0],e[1]);
    }
    for(let i=0;i<plan.triangles.length;i++){
      const t=plan.triangles[i],a=local[t[0]],b=local[t[1]],c=local[t[2]];
      const neg=cell[t[3]].p,pos=cell[t[4]].p;
      if(chooseDiagonal&&t[5]){
        const d=local[plan.triangles[i+1][2]];
        if(a!==b&&b!==c&&c!==d&&d!==a&&b!==d&&bending(b,d)<.95*bending(a,c)){
          triangle(a,b,d,neg,pos);
          triangle(b,c,d,neg,pos);
          i++;
          continue;
        }
      }
      triangle(a,b,c,neg,pos);
    }
  }
  const neg:GridSample[]=[],pos:GridSample[]=[];
  function cut(cell:GridSample[],tet:readonly number[],joinScale:number){
    neg.length=pos.length=0;
    for(const i of tet){
      const point=cell[i];
      if(point.f<0)neg.push(point);
      else if(point.f>=0)pos.push(point);
    }
    if(!neg.length||!pos.length||neg.length+pos.length!==4)return;
    const polygon=neg.length===2?
      [mix(neg[0],pos[0]),mix(neg[0],pos[1]),mix(neg[1],pos[1]),mix(neg[1],pos[0])]:
      neg.flatMap(x=>pos.map(y=>mix(x,y)));
    if(!crosses(polygon,'g'))return;
    const hits:Sample[]=[];
    polygon.forEach((a,i)=>{
      const b=polygon[(i+1)%polygon.length];
      if((a.g<0)!==(b.g<0))hits.push(mix(a,b,true));
    });
    if(hits.length===2){push(hits[0],joinScale);push(hits[1],joinScale);}
  }
  visit(g?((v,scale=radius)=>{for(const cube of cubes)cut(v,cube,scale);}):surface);
  const parts=g?groupSegments(indices,vertices.length/3):undefined;
  if(!allowEmpty&&!indices.length)throw new OutsidePreview();
  return {vertices,indices,normals,parts};
}
export {extract as extractGrid};
