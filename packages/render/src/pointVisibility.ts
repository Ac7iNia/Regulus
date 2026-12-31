import {Box3,OrthographicCamera,Ray,Vector3,type PerspectiveCamera} from 'three/webgpu';
import type {DisplayFace,DisplayMap,DisplaySnapshot,DisplaySphere,DisplaySurface,DisplayVector3} from '@projective3d/contracts';
import {quadricRayHit,sphereRayHit,type RayFilter} from './quadric.ts';
import {insideClips,type DisplayRegion} from '@projective3d/contracts';
import {depthSlack,pickThrough} from './pickLayers.ts';
import {polynomialRayHit} from './polynomial-ray.ts';
import {planeExtent} from './planePatch.ts';
import {publicationFaces} from './publicationFaces.ts';
import {publicationQuadrics} from './publicationQuadrics.ts';
import {publicationPolynomials} from './publicationQuarticFactors.ts';
import {compareDepth} from './publicationPlanes.ts';
import {facetDepth,sampleDepth} from './publicationMapDepth.ts';
import type {Depth} from './publicationDepth.ts';

type Camera=PerspectiveCamera|OrthographicCamera;
const within=(p:Vector3,r:number,clip?:readonly DisplayRegion[])=>Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=r+1e-5&&
  // A fixed radial margin can close a near-tangent exterior aperture.
  (!clip||insideClips(p.toArray(),clip,clip.some(c=>c.shape==='plane'||c.outside!==undefined)?
    depthSlack(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))):1e-5));

// Keep the display mesh's index order. Neighbouring cells in a sampled
// surface already share a patch, so splitting index ranges is inexpensive.
// Cache by snapshot buffers, not the definition ID (a cut can change topology).
interface Tile {box:Box3;begin:number;end:number;left?:Tile;right?:Tile}
const tiles=new WeakMap<DisplayMap['vertices'],WeakMap<DisplayMap['indices'],Tile>>();
function indexSurface({vertices,indices}:DisplayMap){
  let patches=tiles.get(vertices);
  if(!patches)tiles.set(vertices,patches=new WeakMap());
  const cached=patches.get(indices);
  if(cached)return cached;
  const vertex=new Vector3();
  function index(begin:number,end:number):Tile{
    const box=new Box3();
    if(end-begin<=384){
      for(let i=begin;i<end;i++)box.expandByPoint(vertex.fromArray(vertices,3*indices[i]));
      return {box,begin,end};
    }
    const mid=3*Math.floor((begin+end)/6);
    const left=index(begin,mid),right=index(mid,end);
    return {box:box.union(left.box).union(right.box),begin,end,left,right};
  }
  const root=index(0,indices.length);
  patches.set(indices,root);
  return root;
}

// Picking, dragging and visibility use the same index. The GPU mesh is in
// world coordinates already. Do not rebuild or reorder it for ray queries.
export class MeshQuery {
  private readonly hit=new Vector3();
  private readonly a=new Vector3();
  private readonly b=new Vector3();
  private readonly c=new Vector3();
  private readonly normal=new Vector3();

  private visit(tile:Tile,m:DisplayMap,ray:Ray,limit:number,dist:number,attachment:number,accept?:(p:DisplayVector3,side:number,n:DisplayVector3,span:number,triangle:number)=>boolean):boolean{
    const {a,b,c,hit}=this;
    if(!tile.box.containsPoint(ray.origin)&&(!ray.intersectBox(tile.box,hit)||hit.distanceToSquared(ray.origin)>dist*dist))return false;
    // A moving mesh often gets only a handful of rays. Subdivide a coarse
    // leaf on its first hit, preserving the full triangle test at every LOD.
    // Static buffers retain these branches across snapshots and drag frames.
    if(!tile.left&&tile.end-tile.begin>48){
      const mid=3*Math.floor((tile.begin+tile.end)/6);
      const branch=(begin:number,end:number)=>{
        const box=new Box3();
        for(let i=begin;i<end;i++)box.expandByPoint(a.fromArray(m.vertices,3*m.indices[i]));
        return {begin,end,box};
      };
      tile.left=branch(tile.begin,mid);
      tile.right=branch(mid,tile.end);
    }
    if(tile.left&&tile.right)return this.visit(tile.left,m,ray,limit,dist,attachment,accept)||this.visit(tile.right,m,ray,limit,dist,attachment,accept);
    const {vertices,indices}=m;
    for(let i=tile.begin;i<tile.end;i+=3){
      a.fromArray(vertices,3*indices[i]);b.fromArray(vertices,3*indices[i+1]);c.fromArray(vertices,3*indices[i+2]);
      if(!ray.intersectTriangle(a,b,c,false,hit)||!within(hit,limit,m.clip))continue;
      if(m.cut&&(hit.getComponent(m.cut.axis)-m.cut.offset)*m.cut.side<0)continue;
      if(accept){
        const normal=this.normal.crossVectors(b.sub(a),c.sub(a));
        const span=Math.max(b.lengthSq(),c.lengthSq(),b.distanceToSquared(c));
        if(accept(hit.toArray(),Math.sign(normal.dot(ray.direction)),normal.toArray(),span,i/3))return true;
        continue;
      }
      const gap=dist-hit.distanceTo(ray.origin);
      if(gap<=0)continue;
      if(attachment){
        // A point on the original surface can lie slightly behind its
        // polygonal approximation. Measure the gap along the facet normal.
        const normal=this.normal.crossVectors(b.sub(a),c.sub(a)).normalize();
        if(gap*Math.max(.1,Math.abs(normal.dot(ray.direction)))<=attachment)continue;
      }
      return true;
    }
    return false;
  }

  // Fresh pointer queries require a retained triangle. A hidden sheet of
  // the same equation must not win merely because its root is nearer.
  // A tracked drag deliberately uses the equation independently.
  pick(m:DisplayMap,ray:Ray,limit:number,accept?:RayFilter,missing?:(p:DisplayVector3,depth:number)=>void){
    if(!m.polynomial)return this.cast(m,ray,limit,accept);
    const radius=Math.min(limit,m.bounds??Infinity,m.samplingRadius??m.bounds??4);
    if(!m.indices.length&&!missing||!(radius>0))return;
    const {origin,direction}=ray;
    const seeds:{depth:number;reach:number}[]=[];
    const distance=(p:DisplayVector3)=>Math.hypot(p[0]-origin.x,p[1]-origin.y,p[2]-origin.z);
    if(m.indices.length)this.visit(indexSurface(m),m,ray,radius,Infinity,0,(p,_,__,span)=>{
      const depth=distance(p),slack=depthSlack(depth);
      if(insideClips(p,m.clip,slack)&&p.every(x=>Math.abs(x)<=radius+slack))
        seeds.push({depth,reach:Math.sqrt(span)/2});
      return false;
    });
    if(!seeds.length&&!missing)return;
    const roots:{p:DisplayVector3;depth:number;side:number;normal:DisplayVector3;gap?:number}[]=[];
    // Keep rejected roots during matching. Otherwise a clipped front
    // sheet could seed an unrelated back sheet through an arbitrarily
    // small gap. Apply the same cut again to the refined hit.
    const query={polynomial:m.polynomial,rayLayers:m.rayLayers};
    polynomialRayHit(query,origin.toArray(),direction.toArray(),radius,(p,side,normal,gap)=>{
      roots.push({p,depth:distance(p),side,normal,gap});
      return false;
    },undefined,true);
    if(!roots.length)return;
    // Match each facet to its local root, once per root even on a shared
    // mesh edge. A cap on travel prevents a miss on a silhouette from
    // tunnelling to an unrelated sheet well outside the hit triangle.
    const matched=new Set<number>();
    seeds.sort((a,b)=>a.depth-b.depth);
    const distinct=seeds.filter(({depth},i)=>!i||depth-seeds[i-1].depth>depthSlack(depth));
    // Close parallel sheets can have a common interpolation error larger
    // than their spacing. Prefer the order-preserving bijection only when
    // every candidate has a local partner on this particular ray.
    if(distinct.length===roots.length&&distinct.every(({depth,reach},i)=>
      Math.abs(depth-roots[i].depth)<=reach+depthSlack(depth))){
      for(let i=0;i<roots.length;i++)matched.add(i);
    }else for(const {depth,reach} of distinct){
      let best=-1,delta=Infinity,second=Infinity;
      for(let j=0;j<roots.length;j++){
        const gap=Math.abs(roots[j].depth-depth);
        if(gap<delta){second=delta;best=j;delta=gap;}
        else second=Math.min(second,gap);
      }
      if(delta<=reach+depthSlack(depth)&&second-delta>depthSlack(depth))matched.add(best);
    }
    for(const [j,{p,side,normal,gap,depth}] of roots.entries()){
      if(!insideClips(p,m.clip,depthSlack(depth)))continue;
      if(m.cut&&(p[m.cut.axis]-m.cut.offset)*m.cut.side<0)continue;
      // Missing roots are hints for a display sampler only. They never
      // take part in the current hit test or occlude any other object.
      if(!matched.has(j)){missing?.(p,depth);continue;}
      if(!accept||accept(p,side,normal,gap))return p;
    }
  }

  blocked(m:DisplayMap,ray:Ray,limit:number,dist:number,attachment=0){
    if(m.polynomial&&!attachment){
      const p=this.pick(m,ray,limit);
      return !!p&&this.hit.fromArray(p).distanceTo(ray.origin)<dist;
    }
    return this.visit(indexSurface(m),m,ray,Math.min(limit,m.bounds??Infinity),dist,attachment);
  }

  publication(m:DisplayMap,ray:Ray,limit:number,dist:number,accept:(p:DisplayVector3,side:number,n:DisplayVector3,triangle:number)=>void){
    this.visit(indexSurface(m),m,ray,Math.min(limit,m.bounds??Infinity),dist,0,(p,side,n,_,triangle)=>{
      accept(p,side,n,triangle);
      return false;
    });
  }

  cast(m:DisplayMap,ray:Ray,limit:number,accept?:RayFilter){
    let nearest:DisplayVector3|undefined,best=Infinity;
    const {x,y,z}=ray.origin;
    this.visit(indexSurface(m),m,ray,Math.min(limit,m.bounds??Infinity),Infinity,0,(p,side,normal)=>{
      if(accept){
        if(!accept(p,side,normal))return false;
        nearest=p;
        return true;
      }
      const d=(p[0]-x)**2+(p[1]-y)**2+(p[2]-z)**2;
      if(d<best){nearest=p;best=d;}
      return false;
    });
    return nearest;
  }
}

export type Sheet=DisplayFace|DisplaySphere|DisplaySurface|DisplayMap;
export interface SheetHit {surface:Sheet;distance:number;opacity:number;crossings?:number}
export interface PublicationHit extends SheetHit {
  sourceId:string;chart:string;primitive:number;t:number;position:DisplayVector3;
  normal:DisplayVector3;side:number;occlude:boolean;valid:boolean;
}

// Most publication rays see a pair of roots and one or two plane patches.
// Preserve display order on exact ties and keep n log n sorting for large stacks.
function orderHits(hits:PublicationHit[],compare:(a:PublicationHit,b:PublicationHit)=>number){
  if(hits.length>6)return hits.sort(compare);
  for(let i=1;i<hits.length;i++){
    const current=hits[i];
    let j=i;
    while(j&&compare(current,hits[j-1])<0){hits[j]=hits[j-1];j--;}
    hits[j]=current;
  }
  return hits;
}

// Coincident depths alone cannot identify a duplicate. Require an actual
// shared vertex/edge of this indexed patch and incidence on that support.
function sharedBoundary(m:DisplayMap,a:PublicationHit,b:PublicationHit){
  const common:number[]=[];
  for(let i=0;i<3;i++){
    const id=m.indices[3*a.primitive+i];
    for(let j=0;j<3;j++)if(m.indices[3*b.primitive+j]===id){common.push(id);break;}
  }
  if(!common.length)return false;
  if(common.length===3)return true;
  const start=new Vector3().fromArray(m.vertices,3*common[0]);
  const delta=new Vector3().fromArray(a.position).sub(start);
  const tolerance=128*Number.EPSILON*Math.max(1,a.t,start.length());
  if(common.length===2){
    const edge=new Vector3().fromArray(m.vertices,3*common[1]).sub(start).normalize();
    delta.addScaledVector(edge,-delta.dot(edge));
  }
  return delta.length()<=tolerance;
}

// A point marker denotes one projected position. Testing each fragment of
// its billboard instead cuts it in half at every oblique carrier. Compute
// one transmission per marker centre using the visible layers in front.
// Only display geometry is consulted, never the mathematical construction.
export class PointVisibility {
  private readonly mesh=new MeshQuery();
  private readonly ray=new Ray();
  private readonly hit=new Vector3();
  private readonly a=new Vector3();
  private readonly b=new Vector3();
  private readonly c=new Vector3();
  private readonly normal=new Vector3();
  private readonly faces:DisplayFace[];
  private readonly spheres:DisplaySphere[];
  private readonly maps:DisplayMap[];
  private readonly quadrics:DisplaySurface[];
  private faceBatch?:ReturnType<typeof publicationFaces>|null;
  private quadricBatch?:ReturnType<typeof publicationQuadrics>|null;
  readonly active:boolean;
  readonly faintOccluders:boolean;
  private readonly fadePlanes:boolean;
  // A fully opaque plane can still transmit its backdrop in the feathered
  // margin. Only the vector light pass has a screen-space opacity mask.
  publicationOpaque(surface:Sheet,opacity:number){
    return opacity>=1&&!(this.fadePlanes&&'planeFade' in surface&&surface.planeFade);
  }
  constructor(snapshot:DisplaySnapshot,includeWire=false,fadePlanes=false){
    this.fadePlanes=fadePlanes;
    const filled=(s:{opacity?:number;wireframe?:boolean;occlude?:boolean})=>(includeWire||!s.wireframe)&&(s.opacity!==0||!!s.occlude);
    this.faces=snapshot.faces.filter(filled);
    this.spheres=snapshot.spheres?.filter(filled)??[];
    this.quadrics=snapshot.surfaces?.filter(filled)??[];
    this.maps=snapshot.maps?.filter(m=>m.kind==='surface'&&filled(m))??[];
    this.faintOccluders=[this.maps,this.spheres,this.faces,this.quadrics].some(list=>list.some(m=>m.occlude&&pickThrough(m)));
    this.active=!!(this.faces.length||this.spheres.length||this.quadrics.length||this.maps.length);
  }

  private face(ray:Ray,f:DisplayFace,dist:number,limit:number){
    const {a,b,c,hit,normal}=this;
    a.fromArray(f.vertices[0]);b.fromArray(f.vertices[1]);c.fromArray(f.vertices[2]);
    if(!f.region||f.region==='patch'){
      return ray.intersectTriangle(a,b,c,false,hit)&&hit.distanceTo(ray.origin)<dist&&within(hit,limit,f.clip);
    }
    b.sub(a).normalize();c.sub(a);
    normal.crossVectors(b,c).normalize();
    const d=ray.direction.dot(normal);
    if(!d)return false;
    const t=(normal.dot(a)-normal.dot(ray.origin))/d;
    if(t<0||t>=dist||!within(ray.at(t,hit),limit,f.clip))return false;
    c.crossVectors(normal,b);
    const extent=planeExtent(f);
    return Math.abs(hit.dot(b))<=extent&&Math.abs(hit.dot(c))<=extent&&(f.region!=='half'||hit.dot(c)>=a.dot(c));
  }

  publicationPlanes(){
    return (this.faceBatch??=publicationFaces(this.faces)).planes;
  }

  // Publication has a separate query so pointer motion never pays for
  // provenance, normals, all equation roots or shared-edge bookkeeping.
  // Rays have unit direction and start at the near plane. Collect both
  // sides before matching the single nearest attachment on each carrier.
  // Depth-only calls may return polynomial hits without a valid normal.
  publicationHits(ray:Ray,far:number,limit:number,anchor=Infinity,carriers?:readonly string[],unitsPerPixel=0,
    tie?:(a:PublicationHit,b:PublicationHit)=>void,depthOnly=false,recheck=false):PublicationHit[]{
    if(this.faceBatch===undefined)this.faceBatch=this.faces.length?publicationFaces(this.faces):null;
    const batch=this.faceBatch;
    const hits:PublicationHit[]=batch?.cast(ray,far,limit,recheck)??[];
    if(batch&&!this.maps.length&&!this.quadrics.length&&!this.spheres.length){
      if(!hits.length||hits.length===1&&anchor===Infinity)return hits;
      const order=(a:PublicationHit,b:PublicationHit)=>batch.compare(ray,a,b);
      return this.visibleHits(orderHits(hits,order),ray.direction,anchor,carriers,unitsPerPixel,tie,order);
    }
    const {origin,direction}=ray,o=origin.toArray(),d=direction.toArray();
    const positions=depthOnly&&!carriers?.length&&!recheck;
    // Keep depth witnesses outside the returned, cloneable display hits.
    // Two slots cover both sides of a sphere without allocating a Map.
    let p0:DisplayVector3|undefined,p1:DisplayVector3|undefined,d0:Depth|undefined,d1:Depth|undefined;
    let roots:Map<DisplayVector3,Depth>|undefined;
    const add=(surface:Sheet,p:DisplayVector3,side:number,n?:DisplayVector3,primitive=0,depth?:Depth)=>{
      if('kind' in surface){
        depth=surface.polynomial?.length?sampleDepth(p,o,d):
          facetDepth(surface,primitive,n!,o,d,this.hit.fromArray(p).distanceTo(origin),recheck);
        if(!depth||!Number.isFinite(depth.t)||Number.isFinite(far)&&compareDepth(ray,depth,undefined,far)>=0)return;
      }
      const t=depth?.t??this.hit.fromArray(p).distanceTo(origin);
      if(!depth&&!(t<far))return;
      if(depth){
        if(!p0||p0===p){p0=p;d0=depth;}
        else if(!p1||p1===p){p1=p;d1=depth;}
        else (roots??=new Map()).set(p,depth);
      }
      const length=n?this.normal.fromArray(n).length():0;
      const valid=length>0&&Number.isFinite(length);
      hits.push({surface,t,distance:t,position:p,side,primitive,chart:surface.id,
        sourceId:'ownerId' in surface?surface.ownerId??surface.id:surface.id,
        opacity:surface.opacity??('vertices' in surface&&!('kind' in surface) ? .28 : 1),
        occlude:!!surface.occlude,normal:valid?this.normal.divideScalar(length).toArray():[0,0,0],valid});
    };
    const record=(surface:Sheet):RayFilter=>(p,side,n)=>{add(surface,p,side,n);return false;};
    if(this.quadricBatch===undefined)this.quadricBatch=publicationQuadrics(this.spheres,this.quadrics)??null;
    this.quadricBatch?.(o,d,far,limit,(s,p,side,n,depth)=>add(s,p,side,n,0,depth),recheck);
    for(const m of this.maps){
      if(m.polynomial?.length){
        const start=hits.length;
        const radius=Math.min(limit,m.bounds??Infinity,m.samplingRadius??m.bounds??4);
        for(const part of publicationPolynomials(m)){
          if(positions)polynomialRayHit(part,o,d,radius,undefined,p=>add(m,p,0));
          else polynomialRayHit(part,o,d,radius,record(m));
        }
        // Count before clipping at opaque hits or a stroke anchor. Creation
        // of another root pair can replace even the nearest visible branch.
        for(let i=start;i<hits.length;i++)hits[i].crossings=hits.length-start;
      }else if(m.indices.length)this.mesh.publication(m,ray,limit,far,(p,side,n,i)=>add(m,p,side,n,i));
    }
    if(!hits.length||hits.length===1&&anchor===Infinity)return hits;
    const depth=(h:PublicationHit)=>h.position===p0?d0:h.position===p1?d1:
      roots?.get(h.position)??batch?.byFace.get(h.surface as DisplayFace);
    const order=(a:PublicationHit,b:PublicationHit)=>{
      const first=depth(a),second=depth(b);
      return first?compareDepth(ray,first,second,b.t):second?-compareDepth(ray,second,undefined,a.t):a.t-b.t;
    };
    // Stable order of the display lists breaks ties, first entry in front.
    // Never bucket distinct roots by a display tolerance.
    orderHits(hits,order);
    let count=0;
    for(const h of hits){
      const m=h.surface;
      // Report ties only from the complete query, before any callbacks
      // have fired. A polynomial normal can be singular at this depth.
      if(positions&&tie&&count&&m!==hits[count-1].surface&&order(h,hits[count-1])===0&&
        (h.crossings!==undefined||hits[count-1].crossings!==undefined))
        return this.publicationHits(ray,far,limit,anchor,carriers,unitsPerPixel,tie);
      if('kind' in m&&!m.polynomial?.length){
        let duplicate=false;
        for(let i=count-1;i>=0&&h.t-hits[i].t<=128*Number.EPSILON*Math.max(1,h.t);i--){
          if(hits[i].surface===m&&sharedBoundary(m,hits[i],h)){duplicate=true;break;}
        }
        if(duplicate)continue;
      }
      hits[count++]=h;
    }
    hits.length=count;
    return this.visibleHits(hits,direction,anchor,carriers,unitsPerPixel,tie,order);
  }

  private visibleHits(hits:PublicationHit[],direction:Vector3,anchor:number,carriers:readonly string[]|undefined,
    unitsPerPixel:number,tie:((a:PublicationHit,b:PublicationHit)=>void)|undefined,
    order:(a:PublicationHit,b:PublicationHit)=>number){
    let attachments:Map<string,PublicationHit>|undefined;
    if(carriers?.length&&unitsPerPixel>0&&Number.isFinite(anchor)){
      attachments=new Map();
      for(const h of hits){
        const id=carriers.includes(h.sourceId)?h.sourceId:h.chart;
        if(!carriers.includes(id))continue;
        const delta=Math.abs(h.t-anchor);
        const cosine=Math.abs(this.normal.fromArray(h.normal).dot(direction));
        if(delta*Math.max(.1,cosine)>unitsPerPixel)continue;
        const prev=attachments.get(id);
        if(!prev||delta<Math.abs(prev.t-anchor))attachments.set(id,h);
      }
    }
    const contact=64*Number.EPSILON*Math.max(1,anchor);
    // A stroke's projection is rounded. If it has an identified carrier
    // at that depth, compare against the actual supporting hit so a thin
    // independent foreground sheet is not swallowed by attachment slack.
    let aligned:PublicationHit|undefined;
    if(attachments)for(const h of attachments.values()){
      const gap=Math.abs(h.t-anchor);
      if(gap<=contact&&(!aligned||gap<Math.abs(aligned.t-anchor)))aligned=h;
    }
    let count=0;
    for(const h of hits){
      if(Number.isFinite(anchor)&&(aligned?order(h,aligned)>=0:h.t>=anchor-contact))break;
      const m=h.surface;
      if(attachments&&(attachments.get(h.sourceId)===h||attachments.get(h.chart)===h))continue;
      const prev=hits[count-1];
      if(tie&&prev&&prev.surface!==m&&order(prev,h)===0)tie(prev,h);
      if(prev&&!prev.surface.wireframe&&(this.publicationOpaque(prev.surface,prev.opacity)||prev.occlude))break;
      hits[count++]=h;
    }
    hits.length=count;
    return hits;
  }

  // Read all retained intersections, not just the nearest hit per object.
  // Used by vector output, markers, stroke visibility and pointer tests.
  layers(ray:Ray,dist:number,limit:number,carrier?:string|readonly string[],unitsPerPixel=0,picking=false){
    const {hit}=this,{origin,direction}=ray;
    const layers:SheetHit[]=[];
    const attached=(id:string)=>typeof carrier==='string'?carrier===id:carrier?.includes(id);
    for(const f of this.faces){
      if(picking&&pickThrough(f))continue;
      if(this.face(ray,f,dist,Math.min(limit,f.bounds??Infinity)))
        layers.push({surface:f,distance:hit.distanceTo(origin),opacity:f.opacity??.28});
    }
    if(this.spheres.length||this.quadrics.length||this.maps.length){
      const o=origin.toArray(),d=direction.toArray();
      const record=(surface:Sheet):RayFilter=>(p,_,normal)=>{
        const distance=hit.fromArray(p).distanceTo(origin);
        if(distance>=dist)return false;
        if(unitsPerPixel&&attached('ownerId' in surface?surface.ownerId??surface.id:surface.id)){
          const cosine=Math.abs(this.normal.fromArray(normal).normalize().dot(direction));
          if((dist-distance)*Math.max(.1,cosine)<=unitsPerPixel)return false;
        }
        layers.push({surface,distance,opacity:surface.opacity??1});
        return false;
      };
      for(const s of this.spheres)if(!picking||!pickThrough(s))sphereRayHit(s,o,d,limit,record(s));
      for(const q of this.quadrics)if(!picking||!pickThrough(q))
        quadricRayHit(q.coefficients,o,d,Math.min(limit,q.bounds),q.clip,record(q),q.cut);
      for(const m of this.maps){
        if(!picking)this.mesh.cast(m,ray,limit,record(m));
        else if(!pickThrough(m))this.mesh.pick(m,ray,limit,record(m));
      }
    }
    layers.sort((a,b)=>a.distance-b.distance);
    let n=0;
    for(const entry of layers){
      // Shared triangle edges produce several hits at the same position.
      const prev=layers[n-1];
      if(prev?.surface===entry.surface&&Math.abs(prev.distance-entry.distance)<depthSlack(entry.distance))continue;
      layers[n++]=entry;
      if(!entry.surface.wireframe&&(entry.opacity>=1||entry.surface.occlude))break;
    }
    layers.length=n;
    return layers;
  }

  inFront(camera:Camera,position:Vector3,limit:number,carrier?:string|readonly string[],unitsPerPixel=0,picking=false){
    const {ray,hit}=this;
    const {origin,direction}=ray;
    direction.setFromMatrixColumn(camera.matrixWorld,2).negate();
    const depth=hit.copy(position).sub(camera.position).dot(direction);
    if(depth<camera.near||depth>camera.far)return;
    if(camera instanceof OrthographicCamera){
      origin.copy(position).addScaledVector(direction,camera.near-depth);
    }else{
      direction.copy(hit).normalize();
      origin.copy(camera.position).addScaledVector(hit,camera.near/depth);
    }
    // Float display tolerance for a hit at the marker itself. It cannot
    // move an object or be used as a geometric incidence predicate.
    const distance=origin.distanceTo(position);
    const dist=distance-(picking?depthSlack(distance):1e-7*Math.max(1,distance));
    return this.layers(ray,dist,limit,carrier,unitsPerPixel,picking);
  }

  opacity(camera:Camera,position:Vector3,limit:number,carrier?:string|readonly string[],unitsPerPixel=0,picking=false){
    const hits=this.inFront(camera,position,limit,carrier,unitsPerPixel,picking);
    if(!hits)return 0;
    let opacity=1;
    for(const layer of hits){
      if(layer.surface.wireframe)continue;
      if(layer.surface.occlude)return 0;
      opacity*=1-layer.opacity;
    }
    return opacity;
  }
}
