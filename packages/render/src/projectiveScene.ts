import {clipSegments,type DisplayCircle,type DisplayFace,type DisplayMap,type DisplayPoint,type DisplayRegion,
  type DisplaySegment,type DisplaySnapshot,type DisplaySphere,type DisplaySurface,type DisplayVector3 as Vec} from '@projective3d/contracts';
import {ballClips,ballLine,ballPoint,ballPolynomial,ballQuadric,quadraticCoefficients,quadricTerms,repeatedSheet} from './projectiveBall.ts';
import {sectionChart} from './projectiveQuadric.ts';
import {projectiveWells} from './projectiveWells.ts';
import type {Span} from './surfaceTexture.ts';
import {polynomialSign,quadricSign} from './surface-accent.ts';

type H=[number,number,number,number];
type Sheet=DisplayFace|DisplaySphere|DisplaySurface|DisplayMap;
type Field=ReturnType<typeof ballPolynomial>;
type Clip=(p:H)=>number;
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const diff=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const offset=(a:Vec,u:Vec,t:number):Vec=>[a[0]+t*u[0],a[1]+t*u[1],a[2]+t*u[2]];
const unit=(a:Vec):Vec=>{const d=Math.hypot(...a);return [a[0]/d,a[1]/d,a[2]/d];};
const lerp=(a:H,b:H,t:number):H=>[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2]),a[3]+t*(b[3]-a[3])];
const project=(p:Vec)=>ballPoint([...p,1])[0];
const at=(m:DisplayMap,i:number):Vec=>[m.vertices[3*i],m.vertices[3*i+1],m.vertices[3*i+2]];

function regions(s:{clip?:readonly DisplayRegion[];bounds?:number}){
  if(!s.clip?.length&&s.bounds!==undefined&&Number.isFinite(s.bounds))
    return [{shape:'box',center:[0,0,0],radius:s.bounds}] as const;
  return s.clip;
}
type Window={center:Vec;radius:number};
function sphericalQuadric(s:DisplaySurface):Window|undefined{
  const [xx,yy,zz,d,xy,xz,xw,yz,yw,zw]=s.coefficients;
  if(!xx||xx!==yy||yy!==zz||xy||xz||yz)return;
  const center:Vec=[-.5*xw/xx,-.5*yw/xx,-.5*zw/xx];
  const radius=Math.sqrt(dot(center,center)-d/xx);
  if(radius>0&&Number.isFinite(radius))return {center,radius};
}
// A tiny bounded clip can lie strictly between every sample of the global
// charts. In that case tessellate its enclosing cube in affine coordinates,
// and still clip against the exact same display regions before projecting.
function localWindow(s:Sheet){
  let box:Window|undefined;
  function include(b:Window){
    const r=b.radius;
    if(r>0&&Number.isFinite(r)&&r<.4*Math.max(1,...b.center.map(Math.abs))&&(!box||r<box.radius))box=b;
  }
  for(const r of regions(s)??[])if(r.shape==='box'||r.shape==='sphere'&&!r.outside)include(r);
  return box;
}
function masks(s:Sheet){
  const masks:Clip[]=[];
  if('cut' in s&&s.cut){
    const {axis,side,offset}=s.cut;
    masks.push(p=>side*(p[axis]-offset*p[3]));
  }
  for(const r of regions(s)??[]){
    if(r.shape==='plane'){
      const [a,b,c]=r.normal;
      masks.push(([x,y,z,w])=>x*a+y*b+z*c-r.offset*w);
    }else if(r.shape==='box'){
      for(let j=0;j<3;j++)for(const sign of [-1,1])
        masks.push(p=>r.radius*p[3]+sign*(p[j]-r.center[j]*p[3]));
    }else{
      const [a,b,c]=r.center;
      masks.push(([x,y,z,w])=>(r.outside?-1:1)*(r.radius*w-Math.hypot(x-a*w,y-b*w,z-c*w)));
    }
  }
  return masks;
}

// Keep homogeneous coordinates until after clipping. There is no affine
// division at w=0, including when a cutting plane reaches the boundary.
function sheetBuilder(s:Sheet){
  const source:H[]=[],vertices:number[]=[],indices:number[]=[],normals:number[]=[],clips=masks(s);
  const index=new Map<number,number>();
  function add(p:H){return source.push(p)-1;}
  function compact(i:number){
    let id=index.get(i);
    if(id!==undefined)return id;
    const p=ballPoint(source[i])[0];
    if(!p)return -1;
    id=vertices.length/3;
    vertices.push(...p);normals.push(0,0,0);index.set(i,id);
    return id;
  }
  const point=(i:number):Vec=>[vertices[i*3],vertices[i*3+1],vertices[i*3+2]];
  function emit(i:number,j:number,k:number){
    if(i<0||j<0||k<0||i===j||j===k||k===i)return;
    const a=point(i),b=point(j),c=point(k);
    const n=cross(diff(b,a),diff(c,a));
    if(!dot(n,n))return;
    indices.push(i,j,k);
    for(const id of [i,j,k])for(let h=0;h<3;h++)normals[3*id+h]+=n[h];
  }
  function triangle(a:number,b:number,c:number,negative?:H,axis=3){
    if(a===b||a===c||b===c)return;
    if(negative){
      // The zero set may pass exactly through a lattice node. Orient with
      // a strictly negative corner, in the chart before nonlinear projection.
      // This is the sign of det[A,B,C,negative] expanded at the fixed axis.
      const p=source[a],i=axis===0?1:0,j=axis<=1?2:1,k=axis===3?2:3;
      const delta=(q:H):Vec=>[q[i]-p[i],q[j]-p[j],q[k]-p[k]];
      const det=dot(cross(delta(source[b]),delta(source[c])),delta(negative));
      if(det*p[axis]*(axis%2?-1:1)<0)[b,c]=[c,b];
    }
    if(!clips.length){emit(compact(a),compact(b),compact(c));return;}
    let poly=[a,b,c];
    for(const mask of clips){
      const next:number[]=[];
      let i=poly.at(-1)!,x=mask(source[i]);
      for(const j of poly){
        const y=mask(source[j]);
        if(x*y<0){
          let lo=0,hi=1;
          for(let k=0;k<24;k++){
            const t=(lo+hi)/2;
            if((mask(lerp(source[i],source[j],t))>=0)===(x>=0))lo=t;else hi=t;
          }
          next.push(add(lerp(source[i],source[j],x>=0?lo:hi)));
        }
        if(y>=0)next.push(j);
        i=j;x=y;
      }
      if(next.length<3)return;
      poly=next;
    }
    for(let j=2;j<poly.length;j++)emit(compact(poly[0]),compact(poly[j-1]),compact(poly[j]));
  }
  function finish():DisplayMap|undefined{
    if(!indices.length)return;
    for(let i=0;i<normals.length;i+=3){
      const d=Math.hypot(normals[i],normals[i+1],normals[i+2]);
      if(d)for(let k=0;k<3;k++)normals[i+k]/=d;
    }
    return {id:s.id,ownerId:'ownerId' in s?s.ownerId:undefined,kind:'surface',color:s.color??'#7993b7',
      shading:s.shading??'diffuse',opacity:s.opacity,occlude:s.occlude,wireframe:s.wireframe,wireStyle:s.wireStyle,
      vertices:new Float64Array(vertices),indices:new Uint32Array(indices),normals:new Float32Array(normals)};
  }
  return {add,triangle,finish,clips,box:localWindow(s),vertices,indices};
}
type Builder=ReturnType<typeof sheetBuilder>;

// Seven charts cover w>=0. One homogeneous coordinate has magnitude
// one and the remaining three run on a uniform lattice. Chart seams and
// antipodal faces use the same diagonals in global coordinate order.
function implicit(field:Field,out:Builder,linear=false){
  const n=12,width=2*n+1,volume=width**4,{box}=out;
  type Sample={id:number;p:H;f:number};
  const roots=new Map<number,number>();
  function root(a:Sample,b:Sample){
    if(!a.f)b=a;
    if(!b.f)a=b;
    const key=Math.min(a.id,b.id)*volume+Math.max(a.id,b.id);
    const prior=roots.get(key);
    if(prior!==undefined)return prior;
    let t=0;
    if(a!==b&&linear)t=a.f/(a.f-b.f);
    else if(a!==b){
      let l=0,r=1;
      const p=a.p,dx=b.p[0]-p[0],dy=b.p[1]-p[1],dz=b.p[2]-p[2],dw=b.p[3]-p[3];
      for(let i=0;i<18;i++){
        t=(l+r)/2;
        const f=field(p[0]+t*dx,p[1]+t*dy,p[2]+t*dz,p[3]+t*dw);
        if(!f)break;
        if((a.f<0)===(f<0))l=t;else r=t;
      }
    }
    const id=out.add(lerp(a.p,b.p,t));
    roots.set(key,id);
    return id;
  }
  function tetra(a:Sample,b:Sample,c:Sample,d:Sample,axis:number){
    const pos:Sample[]=[],neg:Sample[]=[];
    for(const sample of [a,b,c,d])(sample.f<0?neg:pos).push(sample);
    if(!neg.length||!pos.length)return;
    const negative=neg[0].p;
    if(pos.length===2){
      const u=root(pos[0],neg[0]),v=root(pos[0],neg[1]),w=root(pos[1],neg[1]),z=root(pos[1],neg[0]);
      out.triangle(u,v,w,negative,axis);out.triangle(u,w,z,negative,axis);
    }else{
      const [single,other]=pos.length===1?[pos[0],neg]:[neg[0],pos];
      out.triangle(root(single,other[0]),root(single,other[1]),root(single,other[2]),negative,axis);
    }
  }
  for(let axis=box?3:0;axis<4;axis++)for(const sign of axis===3?[1]:[-1,1]){
    const [u,v,w]=[0,1,2,3].filter(k=>k!==axis);
    let previous:Sample[]=[];
    for(let k=w===3?0:-n;k<=n;k++){
      const row:Sample[]=[];
      for(let j=-n;j<=n;j++)for(let i=-n;i<=n;i++){
        const p:H=[0,0,0,0];
        p[axis]=sign*n;p[u]=i;p[v]=j;p[w]=k;
        const id=((p[0]+n)*width+p[1]+n)*width**2+(p[2]+n)*width+p[3]+n;
        for(let h=0;h<4;h++)p[h]/=n;
        if(box)for(let h=0;h<3;h++)p[h]=box.center[h]+box.radius*p[h];
        row.push({id,p,f:field(...p)});
        if(i===-n||j===-n||!previous.length)continue;
        const r=row.length-1;
        const a=previous[r-width-1],b=previous[r-width],c=previous[r-1],d=previous[r],
          e=row[r-width-1],f=row[r-width],g=row[r-1],h=row[r];
        const low=Math.min(a.f,b.f,c.f,d.f,e.f,f.f,g.f,h.f),high=Math.max(a.f,b.f,c.f,d.f,e.f,f.f,g.f,h.f);
        if(!(low<0&&high>=0&&Number.isFinite(low)&&Number.isFinite(high)))continue;
        tetra(a,b,d,h,axis);tetra(a,b,f,h,axis);tetra(a,c,d,h,axis);
        tetra(a,c,g,h,axis);tetra(a,e,f,h,axis);tetra(a,e,g,h,axis);
      }
      previous=row;
    }
  }
}

function sphere(s:DisplaySphere|DisplaySurface,out:Builder,{center,radius}:Window){
  // Aim the polar axis at the tightest cap. A near-tangent oblique plane
  // can leave a complete ring much smaller than one ordinary latitude.
  let pole:Vec=[0,0,1],cos=-1;
  function cap(axis:Vec,height:number){
    const length=Math.hypot(...axis);
    if(!length)return;
    const t=height/(length*radius);
    if(t>cos){pole=unit(axis);cos=t;}
  }
  function aligned(k:number,side:number,d:number){
    const axis:[number,number,number]=[0,0,0];
    axis[k]=side;
    cap(axis,side*(d-center[k]));
  }
  if('cut' in s&&s.cut)aligned(s.cut.axis,s.cut.side,s.cut.offset);
  for(const r of regions(s)??[]){
    if(r.shape==='plane')cap(r.normal,r.offset-dot(r.normal,center));
    else if(r.shape==='box'){
      for(let k=0;k<3;k++)for(const side of [-1,1])aligned(k,side,r.center[k]-side*r.radius);
    }else{
      const dir=diff(r.center,center),height=(radius**2+dot(dir,dir)-r.radius**2)/2;
      if(r.outside)cap(diff(center,r.center),-height);else cap(dir,height);
    }
  }
  if(cos>=1)return;
  if(cos<.7&&out.box&&out.box.radius<radius){
    const [a,b,c]=center;
    implicit((x,y,z,w)=>(x-a*w)**2+(y-b*w)**2+(z-c*w)**2-(radius*w)**2,out);
    return;
  }
  const angle=Math.acos(cos);
  const u=unit(cross(Math.abs(pole[1])<.8?[0,1,0]:[1,0,0],pole)),v=cross(pole,u);
  roundPatch(out,center,u,v,pole,radius,angle,64);
}
// Rings in homogeneous coordinates include the end circles at infinity.
// Each sheet starts separately. A collapsed ring shares a single vertex.
function sectionPatch(c:readonly number[],out:Builder){
  const chart=sectionChart(c);
  if(!chart)return false;
  if(chart.kind==='empty')return true;
  if(chart.kind==='planes'){
    const [a,b,c,d]=chart.plane;
    for(const sign of chart.half?[-1,1]:[1])
      implicit((x,y,z,w)=>sign*(a*x+b*y+c*z+d*w)-chart.half*w,out,true);
    return true;
  }
  const {kind,center,axis,u,v,radius,slope,half,reverse}=chart;
  const scale=Math.max(1,...center.map(Math.abs)),crossSize=Math.hypot(1,...v);
  // In homogeneous space the closest point on the centre line is
  // perpendicular to its direction. Uniform angles about that foot give
  // t = foot + span*tan(theta), even far outside the affine unit cube.
  const foot=-dot(center,axis)/dot(axis,axis);
  const span=Math.hypot(...offset(center,axis,foot),1)/Math.hypot(...axis);
  if(!(span>0&&Number.isFinite(span)))return false;
  if(kind==='ellipsoid'){
    const extent=Math.hypot(radius*crossSize,half*Math.hypot(...axis));
    if(extent>.25*scale&&Math.min(radius,half)>.025*scale||out.box&&extent>out.box.radius)return false;
    const start=Math.atan2(half-foot,span),end=Math.atan2(-half-foot,span);
    const polar=half>2*span?(fraction:number)=>{
      const t=foot+span*Math.tan(start+fraction*(end-start));
      return Math.acos(Math.max(-1,Math.min(1,t/half)));
    }:undefined;
    roundPatch(out,center,offset([0,0,0],u,radius),offset([0,0,0],v,radius),
      offset([0,0,0],axis,half),1,Math.PI,extent>.25*scale?64:32,polar);
    return out.vertices.length>0;
  }
  // Retain the full seven charts for broad sections where a uniform
  // ring would be coarser.
  const width=Math.max(radius,slope)*crossSize;
  // A wide ellipse can still be much thinner than a single lattice
  // cell. Keep its closed rings while their longest axis is moderate.
  // s_min s_max = |u x v|, s_max >= max(1, |v|).
  const thinCylinder=kind==='cylinder'&&width<=scale&&
    radius*Math.hypot(...cross(u,v))<.02*scale*Math.max(1,Math.hypot(...v));
  if(width>.12*scale&&!thinCylinder)return false;
  const n=32,m=32;
  const both=kind==='connected'||kind==='cylinder';
  for(const side of kind==='split'?[-1,1]:[kind==='paraboloid'?chart.side:1]){
    let prev:number[]=[];
    for(let j=both?-m:0;j<=m;j++){
      const theta=j*Math.PI/(2*m),s=Math.sin(theta),q=Math.abs(j)===m?0:Math.cos(theta);
      let w=q,t=foot*q+span*s,r=Math.hypot(radius*q,slope*t);
      if(kind==='split'){
        t=side*Math.hypot(half*q,s);
        r=slope*s;
      }else if(kind==='paraboloid'){
        t=side*s*s;w=q*q;r=slope*s*q;
      }
      const row:number[]=[];
      for(let i=0;i<n;i++){
        if(!r&&i){row.push(row[0]);continue;}
        const angle=2*Math.PI*i/n,a=r*Math.cos(angle),b=r*Math.sin(angle);
        const point=(k:number)=>center[k]*w+axis[k]*t+u[k]*a+v[k]*b;
        row.push(out.add([point(0),point(1),point(2),w]));
      }
      if(prev.length)for(let i=0;i<n;i++){
        const k=(i+1)%n;
        const [p,q]=reverse===(side<0)?[prev,row]:[row,prev];
        out.triangle(p[i],p[k],q[i]);
        out.triangle(p[k],q[k],q[i]);
      }
      prev=row;
    }
  }
  return out.vertices.length>0;
}
function roundPatch(out:Builder,center:Vec,u:Vec,v:Vec,pole:Vec,radius:number,angle:number,n:number,polar?:(fraction:number)=>number){
  angularPatch(out,angle,n,(x,y,z)=>offset(offset(offset(center,pole,radius*z),u,radius*x),v,radius*y),polar);
}
function angularPatch(out:Builder,angle:number,n:number,position:(x:number,y:number,z:number)=>Vec,polar?:(fraction:number)=>number){
  const m=Math.max(8,Math.ceil(n*angle/(2*Math.PI)));
  const rows:number[][]=[];
  for(let j=0;j<=m;j++){
    const phi=polar&&j&&j<m?polar(j/m):angle*j/m,z=Math.cos(phi),r=Math.sin(phi);
    const row:number[]=[];
    for(let i=0;i<n;i++){
      const theta=2*Math.PI*i/n;
      row.push((j===0||angle===Math.PI&&j===m)&&i?row[0]:out.add([...position(r*Math.cos(theta),r*Math.sin(theta),z),1]));
    }
    rows.push(row);
    if(!j)continue;
    const prev=rows[j-1];
    for(let i=0;i<n;i++){
      const k=(i+1)%n;
      out.triangle(prev[i],row[i],row[k]);
      out.triangle(prev[i],row[k],prev[k]);
    }
  }
}
function plane(f:DisplayFace,out:Builder){
  const [a,b,c]=f.vertices,u=diff(b,a),v=diff(c,a),normal=unit(cross(u,v));
  if(f.region==='full'||f.region==='half'){
    if(f.region==='half'){
      const n=unit(cross(normal,u)),d=dot(a,n);
      out.clips.push(([x,y,z,w])=>x*n[0]+y*n[1]+z*n[2]-d*w);
    }
    const d=dot(a,normal);
    implicit((x,y,z,w)=>normal[0]*x+normal[1]*y+normal[2]*z-d*w,out);
    return;
  }
  const n=20;
  let prev:number[]=[];
  for(let i=0;i<=n;i++){
    const row:number[]=[];
    for(let j=0;j<=n-i;j++){
      row.push(out.add([...offset(offset(a,u,i/n),v,j/n),1]));
      if(!i)continue;
      out.triangle(prev[j],row[j],prev[j+1]);
      if(j)out.triangle(row[j-1],row[j],prev[j]);
    }
    prev=row;
  }
}
function sampled(m:DisplayMap,out:Builder){
  const ids:number[]=[],p:Vec[]=[];
  for(let i=0;i<m.vertices.length/3;i++){
    const v=at(m,i);
    ids.push(out.add([...v,1]));p.push(project(v));
  }
  const count=m.indices.length||p.length;
  for(let i=0;i+2<count;i+=3){
    const a=m.indices[i]??i,b=m.indices[i+1]??(i+1),c=m.indices[i+2]??(i+2);
    if(!p[a]||!p[b]||!p[c])continue;
    if(Math.min(dot(p[a],p[b]),dot(p[b],p[c]),dot(p[c],p[a]))<-.5)continue;
    out.triangle(ids[a],ids[b],ids[c]);
  }
}

// Only subdivide occupied boxes that a candidate actually touches.
// Each child partitions its parent's vertices. A small box or a cluster
// of coincident vertices falls back to the original distance predicate.
// No shared work counter can starve the last component in the snapshot.
function ballIndex(v:number[],triangles?:number[]){
  type Node={lo:number[];hi:number[];list:number[];children?:Node[];leaf?:boolean};
  const at=(i:number)=>triangles?3*triangles[i]:i;
  const point=(i:number):Vec=>[v[at(i)],v[at(i)+1],v[at(i)+2]];
  function covered(i:number,p:Vec){
    const a=point(i),b=point(i+1),c=point(i+2);
    const u=diff(b,a),v=diff(c,a),n=cross(u,v),d=diff(p,a),area=dot(n,n);
    if(!area||Math.abs(dot(n,d))>1e-12*Math.sqrt(area))return false;
    const x=dot(cross(d,v),n),y=dot(cross(u,d),n);
    return x>=0&&y>=0&&x+y<=area;
  }
  function box(list:number[]):Node{
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(const i of list)for(let t=0;t<(triangles?3:1);t++){
      const id=at(i+t);
      for(let j=0;j<3;j++){
        lo[j]=Math.min(lo[j],v[id+j]);hi[j]=Math.max(hi[j],v[id+j]);
      }
    }
    return {lo,hi,list};
  }
  const tree=box(Array.from({length:(triangles??v).length/3},(_,i)=>3*i));
  function near(node:Node,p:Vec,r2:number,depth:number):boolean{
    const {lo,hi,list}=node;
    let d=0,k=0;
    for(let j=0;j<3;j++){
      d+=Math.max(lo[j]-p[j],0,p[j]-hi[j])**2;
      if(hi[j]-lo[j]>hi[k]-lo[k])k=j;
    }
    if(d>r2)return false;
    if(!node.leaf&&list.length>24&&depth<24){
      node.leaf=true;
      const mid=(lo[k]+hi[k])/2;
      if(lo[k]<mid&&mid<hi[k]){
        const l:number[]=[],r:number[]=[];
        for(const i of list){
          const x=triangles?(v[at(i)+k]+v[at(i+1)+k]+v[at(i+2)+k])/3:v[i+k];
          (x<mid?l:r).push(i);
        }
        if(l.length&&r.length){
          node.children=[box(l),box(r)];
          node.list=[];
        }
      }
    }
    if(node.children)return near(node.children[0],p,r2,depth+1)||near(node.children[1],p,r2,depth+1);
    if(triangles)return list.some(i=>covered(i,p));
    for(const i of list)if((p[0]-v[i])**2+(p[1]-v[i+1])**2+(p[2]-v[i+2])**2<=r2)return true;
    return false;
  }
  return (p:Vec,r:number)=>near(tree,p,r*r,0);
}
// An affine preview can resolve a closed island wholly inside a grid
// cell, even if another part of the same polynomial was already drawn.
// Preserve only small disjoint components with no projected grid vertex
// in their enclosing ball. Component indices never become object IDs.
function islands(m:DisplayMap,out:Builder){
  const {indices}=m;
  if(indices.length<12||!out.vertices.length)return;
  const parent=Int32Array.from({length:m.vertices.length/3},(_,i)=>i);
  function root(i:number){
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  for(let i=0;i+2<indices.length;i+=3){
    const a=root(indices[i]);
    parent[root(indices[i+1])]=a;
    parent[root(indices[i+2])]=a;
  }
  const parts=new Map<number,{p:Vec;r2:number;count:number}>();
  for(let i=0;i<parent.length;i++){
    const k=root(i);
    if(i===k)continue;
    let part=parts.get(k);
    if(!part){
      const p=project(at(m,k));
      if(!p)continue;
      parts.set(k,part={p,r2:0,count:1});
    }
    if(part.r2>.04)continue;
    const p=project(at(m,i));
    if(!p){part.r2=Infinity;continue;}
    const d=diff(p,part.p);
    part.r2=Math.max(part.r2,dot(d,d));part.count++;
  }
  const missing=new Set<number>(),v=out.vertices;
  const indexed=parts.size>32?ballIndex(v):undefined;
  let triangleIndex:ReturnType<typeof ballIndex>|undefined;
  next:for(const [k,{p,r2,count}] of parts){
    if(r2>.04||count<4||!r2)continue;
    const r=Math.sqrt(r2)+1e-5;
    const near=(i:number)=>(p[0]-v[i])**2+(p[1]-v[i+1])**2+(p[2]-v[i+2])**2<=r*r;
    if(indexed){
      if(indexed(p,r))continue;
      // A sampled tile can lie inside a coarser triangle, well away
      // from all its vertices. Don't draw the same sheet a second time.
      triangleIndex??=ballIndex(v,out.indices);
      if(triangleIndex(p,1e-12))continue;
    }else for(let i=0;i<v.length;i+=3)if(near(i))continue next;
    missing.add(k);
  }
  if(!missing.size)return;
  const ids=new Map<number,number>();
  function add(i:number){
    if(!ids.has(i))ids.set(i,out.add([...at(m,i),1]));
    return ids.get(i)!;
  }
  for(let i=0;i+2<indices.length;i+=3)if(missing.has(root(indices[i])))
    out.triangle(add(indices[i]),add(indices[i+1]),add(indices[i+2]));
}
function surface(s:Sheet){
  const out=sheetBuilder(s);
  if('coefficients' in s){
    const ball=sphericalQuadric(s);
    if(ball)sphere(s,out,ball);
    else if(!sectionPatch(s.coefficients,out)){
      const root=repeatedSheet(quadricTerms(s.coefficients));
      const c=s.coefficients;
      implicit(root?ballPolynomial(root):ballQuadric(quadricSign(c)<0?c.map(x=>-x):c),out);
    }
  }else if('radius' in s)sphere(s,out,s);
  else if(!('kind' in s))plane(s,out);
  else if(s.polynomial?.length){
    // Preserve the original quadratic offsets before trying the
    // approximate sparse square root of a higher-degree sheet.
    const root=quadraticCoefficients(s.polynomial)?undefined:repeatedSheet(s.polynomial);
    const terms=root??s.polynomial;
    const c=quadraticCoefficients(terms);
    if(!c||!sectionPatch(c,out)){
      const oriented=polynomialSign(terms)<0?terms.map(t=>({...t,c:-t.c})):terms;
      implicit(ballPolynomial(oriented),out);
      if(!c&&!s.indices.length&&!s.vertices.length){
        let near:ReturnType<typeof ballIndex>|undefined;
        for(const {center,radius,position} of projectiveWells(oriented)){
          // The compacting map has operator norm at most one. Exclude
          // already sampled components conservatively in ball space.
          near??=ballIndex(out.vertices);
          if(!near(project(center),radius+1e-6))angularPatch(out,Math.PI,20,position);
        }
      }
    }
    if(out.vertices.length)islands(s,out);
    // A repeated sheet has no sign change. Preserve any available real
    // samples instead of inferring that the real locus is empty.
    else sampled(s,out);
  }else sampled(s,out);
  return out.finish();
}
function curve(s:DisplayMap|DisplayCircle|DisplaySegment):DisplayMap|undefined{
  const spans:Span[]=[];
  const clips=regions(s);
  function segment(a:Vec,b:Vec){
    for(const [p,q] of clipSegments(a,b,clips)){
      const x=project(p),y=project(q);
      if(!x||!y||dot(x,y)<-.5)continue;
      spans.push([x,y]);
    }
  }
  if('endpoints' in s){
    const points=ballLine(s);
    spans.push(...ballClips(points.slice(1).map((p,i)=>[points[i],p]),{clip:clips}));
  }else if('radius' in s){
    const n=unit(s.normal),u=unit(cross(n,Math.abs(n[0])<.8?[1,0,0]:[0,1,0])),v=cross(n,u);
    let a=offset(s.center,u,s.radius);
    for(let i=1;i<=160;i++){
      const theta=i*Math.PI/80,b=offset(offset(s.center,u,s.radius*Math.cos(theta)),v,s.radius*Math.sin(theta));
      segment(a,b);a=b;
    }
  }else{
    const indexed=!!s.indices.length,count=s.indices.length||s.vertices.length/3;
    for(let i=0;i+1<count;i+=indexed?2:1)segment(at(s,s.indices[i]??i),at(s,s.indices[i+1]??(i+1)));
  }
  if(!spans.length)return;
  const vertices=new Float64Array(spans.length*6);
  for(const [i,[a,b]] of spans.entries()){vertices.set(a,i*6);vertices.set(b,i*6+3);}
  return {id:s.id,ownerId:'ownerId' in s?s.ownerId:undefined,kind:'curve',color:s.color??'#4b638e',
    size:s.size,lineStyle:s.lineStyle,overlay:s.overlay,carriers:s.carriers,
    vertices,normals:[],indices:Uint32Array.from({length:spans.length*2},(_,i)=>i)};
}

const cache=new WeakMap<object,DisplayMap|undefined>();
export function projectiveScene(snapshot:DisplaySnapshot):DisplaySnapshot{
  const points:DisplayPoint[]=[],maps:DisplayMap[]=[];
  for(const p of snapshot.points){
    const position=project(p.position);
    if(position)points.push({id:p.id,ownerId:p.ownerId,compositeId:p.compositeId,position,color:p.color,label:p.label,
      labelVisible:p.labelVisible,labelFontSize:p.labelFontSize,labelOffset:p.labelOffset,size:p.size,pointShape:p.pointShape,multiplicity:p.multiplicity});
  }
  for(const g of snapshot.complexGuides??[])if(g.kind==='ideal'){
    const [a,b]=ballPoint([...g.center,0]);
    if(!a||!b)continue;
    const p={id:g.id,label:g.label+' ∞',color:g.color,position:a};
    points.push(p,{...p,id:g.id+'#antipode',ownerId:g.id,position:b});
  }
  function append(key:object,build:()=>DisplayMap|undefined){
    if(!cache.has(key))cache.set(key,build());
    const map=cache.get(key);
    if(map)maps.push(map);
  }
  for(const s of snapshot.segments)if(!s.guide)append(s,()=>curve(s));
  for(const s of snapshot.circles??[])append(s,()=>curve(s));
  for(const s of [...snapshot.faces,...snapshot.spheres??[],...snapshot.surfaces??[]])append(s,()=>surface(s));
  for(const m of snapshot.maps??[])append(m,()=>m.kind==='curve'?curve(m):surface(m));
  const labels=snapshot.labels?.flatMap(l=>{
    const position=project(l.position);
    return position?[{...l,position}]:[];
  });
  return {revision:snapshot.revision,points,labels,segments:[],faces:[],maps};
}
