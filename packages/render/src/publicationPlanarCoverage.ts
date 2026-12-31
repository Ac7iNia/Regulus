import {WebGLCoordinateSystem,type OrthographicCamera,type PerspectiveCamera} from 'three/webgpu';
import type {DisplayFace} from '@projective3d/contracts';
import {planeExtent,planePatch} from './planePatch.ts';
import {cross,dot3,integers,primitive,quotient,type PlaneInstance} from './publicationPlanes.ts';
import type {Crop} from './publication';

type Camera=OrthographicCamera|PerspectiveCamera;
type XY=[number,number];
type Point=bigint[]; // homogeneous (x,y,w), w>0, crop normalized to [0,1]^2
type Line=bigint[];
type Depth={num:Line,den:bigint};
type Domain={instance:PlaneInstance,depth:Depth,sides:Line[],polygon:Point[]};
export type PlaneCoverage={planes:PlaneInstance[],keys:(ordered:PlaneInstance[])=>number[]};

// Under either camera, a world half-space on the screen has the form
// a*x + b*y + c*w + d*z >= 0. Eliminating clip depth z against a face
// gives one straight line. Use the same integer transform for every
// face, so shared vertices and incident lines remain exactly incident.
function projection(camera:Camera,width:number,height:number,crop:Crop){
  const world=integers(camera.matrixWorld.elements);
  const inverse=integers(camera.projectionMatrixInverse.elements);
  const [sx,sy,tx,ty,w]=integers([2*crop.width/width,-2*crop.height/height,2*crop.left/width-1,1-2*crop.top/height,1]);
  function apply(a:bigint[],m:bigint[]){
    return [0,4,8,12].map(i=>a[0]*m[i]+a[1]*m[i+1]+a[2]*m[i+2]+a[3]*m[i+3]);
  }
  return (form:bigint[])=>{
    const [a,b,c,d]=apply(apply(form,world),inverse);
    return primitive([a*sx,b*sy,a*tx+b*ty+d*w,c*w]);
  };
}
function boundaries(f:DisplayFace,limit:number){
  const result:bigint[][]=[];
  if(f.region==='full'||f.region==='half'){
    const {u,v}=planePatch(f),extent=planeExtent(f);
    if(Number.isFinite(extent))for(const dir of [u,v])for(const sign of [-1,1])
      result.push(integers([dir.x*sign,dir.y*sign,dir.z*sign,extent]));
    if(f.region==='half'){
      const [x,y,z]=f.vertices[0];
      result.push(integers([v.x,v.y,v.z,-(x*v.x+y*v.y+z*v.z)]));
    }
  }else{
    const p=integers([...f.vertices.flat(),1]);
    const delta=(a:number,b:number)=>[p[b]-p[a],p[b+1]-p[a+1],p[b+2]-p[a+2]];
    const n=cross(delta(0,3),delta(0,6));
    for(const i of [0,3,6]){
      const inward=cross(n,delta(i,(i+3)%9));
      result.push([...inward.map(x=>x*p[9]),-dot3(inward,p.slice(i))]);
    }
  }
  const radius=Math.min(limit,f.bounds??Infinity);
  const clips=[...f.clip??[]];
  if(Number.isFinite(radius))clips.push({shape:'box',center:[0,0,0],radius});
  for(const c of clips){
    if(c.shape==='plane')result.push(integers([...c.normal,-c.offset]));
    else for(let i=0;i<3;i++)for(const s of [-1,1]){
      const form=[0,0,0,c.radius-s*c.center[i]];
      form[i]=s;
      result.push(integers(form));
    }
  }
  return result;
}

function split(polygon:Point[],line:Line){
  const positive:Point[]=[],negative:Point[]=[];
  let p=polygon.at(-1)!,a=dot3(line,p);
  for(const q of polygon){
    const b=dot3(line,q);
    if(a>0n&&b<0n||a<0n&&b>0n){
      const r=primitive(q.map((v,i)=>a>0n?a*v-b*p[i]:b*p[i]-a*v));
      positive.push(r);negative.push(r);
    }
    if(b>=0n)positive.push(q);
    if(b<=0n)negative.push(q);
    p=q;a=b;
  }
  return {positive,negative};
}
function difference(a:Depth,b:Depth){
  return a.num.map((v,i)=>v*b.den-b.num[i]*a.den);
}
const page:Point[]=[[0n,0n,1n],[1n,0n,1n],[1n,1n,1n],[0n,1n,1n]];

// Exact projected polygon partition for bounded arrangements. Work on
// curved cuts and larger arrangements stays in the shared adaptive tracer.
// Lines extend through neighbouring cells, then opposite half-edges cancel
// within each layer. This preserves holes, T-junctions and vertex contacts.
export function planarCoverage({planes,keys}:PlaneCoverage,camera:Camera,width:number,height:number,crop:Crop,limit:number){
  if(planes.length>32||planes.some(({surface})=>surface.clip?.some(c=>c.shape==='sphere')))return;
  const project=projection(camera,width,height,crop);
  const near=camera.coordinateSystem===WebGLCoordinateSystem?-1n:0n;
  const lines=new Map<string,Line>(),domains:Domain[]=[];
  function remember(line:Line){
    const normal=primitive(line);
    if(normal[0]<0n||!normal[0]&&normal[1]<0n)for(let i=0;i<3;i++)normal[i]=-normal[i];
    if(page.some(p=>dot3(normal,p)<0n)&&page.some(p=>dot3(normal,p)>0n))lines.set(normal.join(','),normal);
  }
  for(const instance of planes){
    const [a,b,c,d]=project(instance.support.form);
    if(!d)continue; // edge-on through the eye
    const den=d<0n?-d:d,num=d<0n?[a,b,c]:[-a,-b,-c];
    const depth={num,den};
    const sides=[[num[0],num[1],num[2]-near*den],[-num[0],-num[1],den-num[2]]];
    for(const form of boundaries(instance.surface,limit)){
      const f=project(form);
      sides.push(primitive(num.map((x,i)=>x*f[3]+f[i]*den)));
    }
    let polygon=page;
    for(const side of sides){
      if(polygon.length<3)break;
      polygon=split(polygon,side).positive;
    }
    if(polygon.length<3)continue;
    for(let i=0;i<polygon.length;i++)remember(cross(polygon.at(i-1)!,polygon[i]));
    for(const other of domains){
      if(instance.support===other.instance.support)continue;
      const line=difference(depth,other.depth);
      const crosses=(points:Point[])=>points.some(p=>dot3(line,p)>0n)&&points.some(p=>dot3(line,p)<0n);
      if(crosses(polygon)&&crosses(other.polygon))remember(line);
    }
    domains.push({instance,depth,sides,polygon});
  }
  // m lines create at most 1 + m*(m+1)/2 cells. Check before building
  // the partition, with a separate upper limit on retained half-edges.
  if(lines.size>96)return;
  let cells=[page];
  for(const line of lines.values()){
    const next:Point[][]=[];
    for(const cell of cells){
      const {positive,negative}=split(cell,line);
      if(positive.length>=3)next.push(positive);
      if(negative.length>=3)next.push(negative);
    }
    cells=next;
  }
  if(cells.reduce((s,p)=>s+p.length,0)*domains.length>240000)return;
  const layers=new Map<number,Map<string,Edge>>();
  for(const cell of cells){
    // Positive homogeneous sum is strictly interior, even in a sliver
    // without a representable floating-point centroid.
    const sample=cell.reduce((a,p)=>a.map((x,i)=>x+p[i]),[0n,0n,0n]);
    const hits=domains.filter(({sides})=>sides.every(line=>dot3(line,sample)>=0n));
    hits.sort((a,b)=>{
      const cmp=dot3(difference(a.depth,b.depth),sample);
      return cmp>0n?1:cmp<0n?-1:0;
    });
    for(const key of keys(hits.map(h=>h.instance))){
      let edges=layers.get(key);
      if(!edges)layers.set(key,edges=new Map());
      addCell(cell,edges);
    }
  }
  return contours(layers,crop);
}

type Edge={a:string,b:string,p:Point,next?:Edge,twin?:Edge};
function addCell(cell:Point[],edges:Map<string,Edge>){
  const ids=cell.map(p=>p.join(','));
  const ring:Edge[]=cell.map((p,i)=>({a:ids[i],b:ids[(i+1)%ids.length],p}));
  for(let i=0;i<ring.length;i++){
    const edge=ring[i];
    edge.next=ring[(i+1)%ring.length];
    const reverse=edge.b+'/'+edge.a,twin=edges.get(reverse);
    if(twin){
      edge.twin=twin;twin.twin=edge;
      edges.delete(reverse);
    }else edges.set(edge.a+'/'+edge.b,edge);
  }
}
function contours(layers:Map<number,Map<string,Edge>>,crop:Crop){
  const neighbours=new Map<string,Set<string>>(),coords=new Map<string,XY>();
  function link(a:string,b:string){
    let other=neighbours.get(a);
    if(!other)neighbours.set(a,other=new Set());
    other.add(b);
  }
  for(const edges of layers.values())for(const {a,b} of edges.values()){link(a,b);link(b,a);}
  const result=new Map<number,XY[][]>();
  for(const [key,edges] of layers){
    const loops:XY[][]=[];
    for(const start of edges.values()){
      const ring:Edge[]=[];
      let edge=start;
      do{
        if(!edges.delete(edge.a+'/'+edge.b))throw Error('出版平面轮廓未闭合');
        ring.push(edge);
        edge=edge.next!;
        while(edge.twin)edge=edge.twin.next!;
      }while(edge!==start);
      const path:XY[]=[];
      for(let i=0;i<ring.length;i++){
        const {a,p}=ring[i];
        if(neighbours.get(a)!.size===2&&!dot3(cross(ring.at(i-1)!.p,p),ring[(i+1)%ring.length].p))continue;
        let xy=coords.get(a);
        if(!xy)coords.set(a,xy=[crop.width*quotient(p[0],p[2]),crop.height*quotient(p[1],p[2])]);
        path.push(xy);
      }
      if(path.length<3)throw Error('出版平面轮廓退化');
      loops.push(path);
    }
    if(loops.length)result.set(key,loops);
  }
  return result;
}
