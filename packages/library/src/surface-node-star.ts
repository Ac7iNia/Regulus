import type {Equation} from '@projective3d/contracts';
import {recordBox,type GridStats} from './adaptive-grid.ts';
import {regularNeighbourhood} from './surface-certificates.ts';
import {inspectCone,type ConeProbe,type ConeRegion} from './surface-cone.ts';
import {coneChart} from './surface-cone-chart.ts';
import type {surfaceGradient} from './surface-gradient.ts';

type V=[number,number,number];
type Mesh={vertices:number[];normals:number[];indices:number[]};
type Chart=NonNullable<ReturnType<typeof coneChart>>;

// Cut only whole triangles. The boundary of the removed chain must
// consist of two simple directed cycles, one on each side of the node.
function boundary(mesh:Mesh,p:V,chart:Chart){
  const {vertices:v,indices:I}=mesh,n=v.length/3;
  const delta=(i:number):V=>[v[3*i]-p[0],v[3*i+1]-p[1],v[3*i+2]-p[2]];
  const distance=new Float64Array(n);
  let first=Infinity;
  for(let i=0;i<n;i++){
    const x=v[3*i]-p[0],y=v[3*i+1]-p[1],z=v[3*i+2]-p[2];
    const d=distance[i]=x*x+y*y+z*z;
    if(d>0&&d<first)first=d;
  }
  const limit=first*8,edges=new Set<number>(),interior=new Set<number>(),removed=new Set<number>();
  const neighbours=new Map<number,number[]>();
  const projected=new Map<number,V>();
  let R=0,h=0;
  for(let i=0;i<I.length;i+=3){
    if(distance[I[i]]>limit&&distance[I[i+1]]>limit&&distance[I[i+2]]>limit)continue;
    if(removed.size>=512)return;
    removed.add(i);
    for(let k=0;k<3;k++){
      const a=I[i+k],b=I[i+(k+1)%3];
      const id=Math.min(a,b)*n+Math.max(a,b);
      if(a===b||interior.has(id))return;
      if(edges.delete(b*n+a))interior.add(id);
      else{
        if(edges.has(a*n+b))return;
        edges.add(a*n+b);
      }
      if(!projected.has(a)){
        const q=chart.project(delta(a));
        projected.set(a,q);
        neighbours.set(a,[]);
        R=Math.max(R,Math.hypot(q[0],q[1]));
        h=Math.max(h,Math.abs(q[2]));
      }
      neighbours.get(a)!.push(b);
    }
  }
  R*=1.01;
  if(!(h<R*1.5))return;
  const next=new Map<number,number>();
  for(const key of edges)next.set(Math.floor(key/n),key%n);
  if(next.size!==edges.size)return;
  const rings=new Map<number,number[]>();
  while(next.size){
    const start=next.keys().next().value!,ring:number[]=[];
    const side=Math.sign(projected.get(start)![2]);
    if(!side||rings.has(side))return;
    let a=start,turn=0;
    do{
      const b=next.get(a);
      if(b===undefined)return;
      const [x,y,z]=projected.get(a)!,[u,v]=projected.get(b)!;
      const area=(x*v-y*u)*side*chart.sign;
      if(!(z*side>0&&area>0))return;
      turn+=Math.atan2(area,x*u+y*v);
      ring.push(a);
      next.delete(a);
      a=b;
    }while(a!==start);
    if(Math.abs(turn-2*Math.PI)>1e-9)return;
    rings.set(side,ring);
  }
  if(rings.size!==2)return;
  // No unrelated closed component or orphaned interior vertex can be
  // swallowed by this edit, even when it lies inside the search sphere.
  const rim=new Set([...rings.values()].flat()),connected=new Set(rim);
  for(const a of connected)for(const b of neighbours.get(a)!)connected.add(b);
  if(connected.size!==projected.size)return;
  // Every edge of the cut must already have exactly one opposite mate
  // on the retained mesh. In particular never cap a clipped component.
  const matched=new Set<number>();
  for(let i=0;i<I.length;i+=3)if(!removed.has(i))for(let k=0;k<3;k++){
    const a=I[i+k],b=I[i+(k+1)%3];
    if(projected.has(a)&&!rim.has(a)||edges.has(a*n+b))return;
    if(!edges.has(b*n+a))continue;
    if(matched.has(b*n+a))return;
    matched.add(b*n+a);
  }
  if(matched.size!==edges.size)return;
  return {R,rings,removed,projected};
}

function rebuild(e:Equation,mesh:Mesh,p:V,regions:ConeRegion[]):ConeProbe|undefined{
  let chart;
  try{chart=coneChart(e,p);}catch{return;}
  if(!chart)return;
  const cut=boundary(mesh,p,chart);
  if(!cut)return;
  const {R,rings,removed,projected}=cut,lift=chart.section(R);
  if(!lift)return;
  // Certify the rest of every expanded return box. Only boxes wholly
  // inside the convex-fibre chart may bypass the regularity test.
  if(regions.length){
    const regular=regularNeighbourhood(e,undefined,undefined,(a,b)=>
      p.reduce((s,x,i)=>s+Math.max(Math.abs(a[i]-x),Math.abs(b[i]-x))**2,0)<.99*R*R);
    for(const {low,high} of regions){
      if(!regular(low.map((x,i)=>2*x-high[i]) as V,high.map((x,i)=>2*x-low[i]) as V))return;
    }
  }
  const {vertices:v,normals:g,indices:I}=mesh;
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const sides:ConeProbe['sides']=[[],[]];
  const n=v.length/3;
  for(const [side,ring] of rings){
    const samples=sides[side<0?0:1];
    for(let j=0;j<16;j++){
      const s=lift(R/32*Math.cos(j*Math.PI/8),R/32*Math.sin(j*Math.PI/8),side);
      if(!s)return;
      samples.push(s);
    }
    // Check the inherited rim against the unique root on its own
    // half-fibre before reusing its existing IDs and vertex normals.
    for(const id of ring){
      const [x,y]=projected.get(id)!,q=lift(x,y,side);
      if(!q||!q.position.every((t,k)=>Math.abs(t-v[3*id+k])<R*1e-7))return;
      if(!(q.normal.reduce((s,t,k)=>s+t*g[3*id+k],0)>.999))return;
    }
    // Each apex has a one-sided display normal: the direction of the
    // mean linearized gradient on a symmetric section of the tangent cone.
    const apex=n+vertices.length/3;
    vertices.push(...p);
    normals.push(...chart.axis.map(x=>x*side*chart.sign));
    let inner:number[]=[];
    for(const scale of [.25,.5,.75]){
      const outer:number[]=[];
      for(let j=0;j<ring.length;j++){
        const [x,y]=projected.get(ring[j])!,[u,v]=projected.get(ring[(j+1)%ring.length])!;
        for(const t of [0,.25,.5,.75]){
          const q=lift(scale*(x+t*(u-x)),scale*(y+t*(v-y)),side);
          if(!q)return;
          outer.push(n+vertices.length/3);
          vertices.push(...q.position);
          normals.push(...q.normal);
        }
      }
      for(let j=0;j<outer.length;j++){
        const k=(j+1)%outer.length;
        indices.push(inner[j]??apex,outer[j],outer[k]);
        if(inner.length)indices.push(inner[j],outer[k],inner[k]);
      }
      inner=outer;
    }
    for(let j=0;j<ring.length;j++){
      const k=(j+1)%ring.length,a=ring[j],b=ring[k],m=inner[4*j+2];
      indices.push(a,b,m, a,m,inner[4*j+1], a,inner[4*j+1],inner[4*j],
        b,inner[4*k],inner[4*j+3], b,inner[4*j+3],m);
    }
  }
  // All checks succeeded. Compact only orphaned vertices, keeping the
  // surviving exterior indices in their original order.
  const map=new Int32Array(n).fill(-1);
  for(let i=0;i<I.length;i+=3)if(!removed.has(i))for(let j=i;j<i+3;j++)map[I[j]]=0;
  let count=0;
  for(let i=0;i<n;i++)if(map[i]===0){
    map[i]=count++;
    for(let j=0;j<3;j++){v[3*map[i]+j]=v[3*i+j];g[3*map[i]+j]=g[3*i+j];}
  }
  let at=0;
  for(let i=0;i<I.length;i+=3)if(!removed.has(i))for(let j=i;j<i+3;j++)I[at++]=map[I[j]];
  I.length=at;
  v.length=g.length=3*count;
  for(const x of vertices)v.push(x);
  for(const x of normals)g.push(x);
  for(const i of indices)I.push(i<n?map[i]:count+i-n);
  return {center:p,axis:chart.axis,regions,sides,resolved:true};
}

export function resolveNodes(e:Equation,field:ReturnType<typeof surfaceGradient>,pending:ConeRegion[],mesh?:Mesh,stats?:GridStats){
  const probes:ConeProbe[]=[];
  for(const region of pending)inspectCone(e,field,region,probes);
  const sites=probes.map(c=>c.center);
  if(mesh&&e.degree<=4){
    const {vertices:v,normals:g}=mesh;
    for(let i=0;i<g.length&&sites.length<8;i+=3)if(g[i]===0&&g[i+1]===0&&g[i+2]===0){
      if(!sites.some(p=>p.every((x,k)=>v[i+k]===x)))sites.push([v[i],v[i+1],v[i+2]]);
    }
    for(let i=0;i<sites.length;i++){
      const result=rebuild(e,mesh,sites[i],probes[i]?.regions??[]);
      if(result)probes[i]=result;
    }
  }
  if(!stats)return;
  for(const probe of probes)if(probe)(stats.cones??=[]).push(probe);
  for(const region of pending)if(!probes.some(c=>c.resolved&&c.regions.includes(region))){
    stats.limited=true;
    recordBox(stats,region.low,region.high,'depth');
  }
}
