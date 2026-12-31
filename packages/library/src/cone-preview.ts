import type {Equation,SampledMap} from '@projective3d/contracts';
import type {CentralQuadric} from './quadric-chart.ts';
import {numeric,times} from './polynomial.ts';
import {divide,encode,negate} from './roots.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {displayPosition} from './affine-trace.ts';

const dot=(a:number[],b:number[])=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a:number[],b:number[])=>[
  a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0],
];

function exit(center:readonly number[],d:number[],radius:number){
  const t=Math.min(...d.map((v,i)=>v?(Math.sign(v)*radius-center[i])/v:Infinity));
  return d.map((v,i)=>{
    const x=center[i]+t*v;
    return Math.abs(x)>=radius*(1-64*Number.EPSILON)?Math.sign(x)*radius:x;
  });
}

// A cone ray d=a cos(theta)+b sin(theta)+c changes its first box face
// on a box edge. Include the angles of all face ties so that no cut chord
// jumps across a corner of the box.
function boundaryAngles(center:readonly number[],a:number[],b:number[],c:number[],r:number,n:number,parallel=false){
  const turn=2*Math.PI;
  const angles=Array.from({length:4*n},(_,i)=>turn*i/(4*n));
  for(let i=0;i<3;i++)for(let j=0;j<i;j++)for(const si of [-r,r])for(const sj of [-r,r]){
    const tie=(v:number[])=>v[i]*(sj-center[j])-v[j]*(si-center[i]);
    // For a cylinder only the origin of the ray varies with theta.
    const term=(v:number[])=>parallel?c[j]*v[i]-c[i]*v[j]:tie(v);
    const x=term(a),y=term(b),z=tie(c),length=Math.hypot(x,y);
    if(!length||Math.abs(z)>length)continue;
    const phi=Math.atan2(y,x),delta=Math.acos(-z/length);
    for(const angle of [phi+delta,phi-delta])angles.push((angle+turn)%turn);
  }
  angles.sort((x,y)=>x-y);
  return angles.filter((x,i)=>!i||x-angles[i-1]>1e-12&&turn-x>1e-12);
}

// Rank-two indefinite forms may split over R but not over Q. Construct
// both real planes directly in the completed chart, keeping separate
// indices at their intersection. A rank-one form can give parallel planes.
function sheets(center:readonly number[],axes:number[][],free:number[][],radius:number){
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
  for(const sign of [-1,1]){
    const p=axes.length===1?center.map((x,j)=>x+sign*axes[0][j]):center;
    const u=free[0],v=free[1]??axes[0].map((x,j)=>x+sign*axes[1][j]);
    const raw=cross(u,v),size=Math.hypot(...raw);
    if(!size||!Number.isFinite(size))return;
    const normal=raw.map(x=>x/size),offset=dot(normal,[...p]);
    const corners=new Map<string,number[]>();
    for(let i=0;i<3;i++)if(normal[i]){
      const j=(i+1)%3,k=(i+2)%3;
      for(const a of [-radius,radius])for(const b of [-radius,radius]){
        const x=(offset-normal[j]*a-normal[k]*b)/normal[i];
        if(Math.abs(x)>radius*(1+64*Number.EPSILON))continue;
        const q=[0,0,0];
        q[j]=a;q[k]=b;
        q[i]=Math.abs(x)>=radius*(1-64*Number.EPSILON)?Math.sign(x)*radius:x;
        corners.set(q.join(),q);
      }
    }
    const ring=[...corners.values()];
    if(ring.length<3)continue;
    const pivot=normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
    const j=(pivot+1)%3,k=(pivot+2)%3;
    const mean=(axis:number)=>ring.reduce((s,x)=>s+x[axis],0)/ring.length;
    const x=mean(j),y=mean(k),angle=(q:number[])=>Math.atan2(q[k]-y,q[j]-x);
    ring.sort((a,b)=>normal[pivot]*(angle(a)-angle(b)));
    const start=vertices.length/3;
    for(const q of ring){vertices.push(...q);normals.push(...normal);}
    for(let i=2;i<ring.length;i++)indices.push(start,start+i-1,start+i);
  }
  if(indices.length)return {vertices,indices,normals,parts:undefined};
}

function cylinder(e:Equation,center:readonly number[],a:number[],b:number[],d:number[],radius:number,n:number){
  if(center.some((x,i)=>Math.abs(x)+Math.hypot(a[i],b[i])>=radius))return;
  const angles=boundaryAngles(center,a,b,d,radius,n,true);
  const ring=angles.map(t=>center.map((x,j)=>x+a[j]*Math.cos(t)+b[j]*Math.sin(t)));
  const gradient=surfaceGradient(e),reverse=d.map(x=>-x);
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
  for(let i=0;i<ring.length;i++){
    const j=(i+1)%ring.length,p=ring[i],q=ring[j];
    vertices.push(...exit(p,reverse,radius),...exit(p,d,radius));
    const normal:number[]=[];
    gradient.evaluate(p[0],p[1],p[2],normal);
    const sense=dot(cross(d,q.map((x,k)=>x-p[k])),normal);
    if(!sense||!Number.isFinite(sense))return;
    normals.push(...normal,...normal);
    const x=2*i,y=2*j;
    if(sense>0)indices.push(x,x+1,y+1,x,y+1,y);
    else indices.push(x,y+1,x+1,x,y,y+1);
  }
  if(vertices.every(Number.isFinite))return {vertices,indices,normals,parts:undefined};
}

// Offline contour checks use a single singular vertex and its two links.
// A sampled display needs a distinct limiting normal per sector instead.
// Along a generator of the cone the unit normal is constant.
export function displayCone(mesh:SampledMap,n:number):SampledMap{
  const {vertices:v,normals:g,indices:tri}=mesh;
  if(mesh.parts||!tri.length||g[0]!==0||g[1]!==0||g[2]!==0||!tri.every((k,i)=>i%3!==0||k===0))return mesh;
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const count=v.length/3-1;
  for(let layer=1;layer<=n;layer++){
    const base=(layer-1)*count-1;
    for(let i=3;i<v.length;i++){
      vertices.push(v[i%3]+(v[i]-v[i%3])*layer/n);
      normals.push(g[i]);
    }
    for(let i=0;i<tri.length;i+=3){
      const a=tri[i+1],b=tri[i+2],u=base+a,w=base+b;
      if(layer===1){
        // Append the tip copies after the rings so adjacent sectors share
        // every regular vertex, but never interpolate across the two links.
        indices.push(n*count+i/3,u,w);
      }else indices.push(u-count,u,w,u-count,w,w-count);
    }
  }
  for(let i=0;i<tri.length;i+=3){
    const a=3*tri[i+1],b=3*tri[i+2];
    const normal=[0,1,2].map(k=>g[a+k]+g[b+k]),length=Math.hypot(...normal);
    vertices.push(v[0],v[1],v[2]);
    normals.push(...(length?normal.map(x=>x/length):g.slice(a,a+3)));
  }
  return {vertices,normals,indices};
}

// The affine center and inertia are exact. A nondegenerate indefinite
// quadratic form at a zero center has a double cone in R³, or a pair of
// crossing lines in a plane, even when no rational plane factors exist.
export function ruledQuadricPreview(world:Equation[],chart:CentralQuadric,radius:number,n:number){
  try{
    const center=displayPosition(chart.center);
    const plus=chart.axes.filter(a=>a.weight[0]>0n),minus=chart.axes.filter(a=>a.weight[0]<0n);
    const constant=chart.constant;
    if(constant[0]){
      if(world.length!==1||!chart.free.length||!chart.axes.length||
         chart.axes.some(a=>a.weight[0]*constant[0]>0n))return;
    }else if(!plus.length||!minus.length)return;
    const order=plus.length>=minus.length?[...plus,...minus]:[...minus,...plus];
    const unit=constant[0]?constant:order[0].weight;
    const axes=order.map(({direction,weight})=>{
      const ratio=divide(weight[0]*unit[0]<0n?negate(unit):unit,weight);
      return direction.map(x=>(x[0]<0n?-1:1)*Math.sqrt(numeric(encode(times(ratio,times(x,x))))));
    });
    const [a,b,c]=axes;
    if(chart.free.length){
      const free=chart.free.map(row=>row.map(x=>numeric(encode(x))));
      return b&&constant[0]?cylinder(world[0],center,a,b,free[0],radius,n):sheets(center,axes,free,radius);
    }
    if(center.some(x=>Math.abs(x)>=radius))return;
    const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
    if(!c){
      for(const sign of [-1,1]){
        const d=a.map((x,j)=>x+sign*b[j]);
        vertices.push(...exit(center,d,radius),...exit(center,d.map(x=>-x),radius));
      }
      if(!vertices.every(Number.isFinite))return;
      return {vertices,indices:[0,1,2,3],normals,parts:[{start:0,count:2},{start:2,count:2}]};
    }
    const gradient=surfaceGradient(world[0]);
    vertices.push(...center);
    normals.push(0,0,0);
    for(const sign of [-1,1]){
      const tip=c.map(x=>sign*x);
      const angles=boundaryAngles(center,a,b,tip,radius,n);
      const start=vertices.length/3;
      const rays=angles.map(theta=>a.map((x,j)=>x*Math.cos(theta)+b[j]*Math.sin(theta)+tip[j]));
      for(let i=0;i<rays.length;i++){
        const j=(i+1)%rays.length;
        const p=exit(center,rays[i],radius);
        if(!p.every(Number.isFinite))return;
        vertices.push(...p);
        gradient.evaluate(p[0],p[1],p[2],normals);
        const sense=dot(cross(rays[i],rays[j]),normals.slice(-3));
        if(!sense||!Number.isFinite(sense))return;
        if(sense>0)indices.push(0,start+i,start+j);
        else indices.push(0,start+j,start+i);
      }
    }
    return {vertices,indices,normals,parts:undefined};
  }catch{/* Ill-conditioned coordinates keep the grid fallback. */}
}
