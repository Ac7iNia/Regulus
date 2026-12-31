import {Vector4,type OrthographicCamera,type PerspectiveCamera} from 'three/webgpu';
import type {DisplayMap,PublicationMesh,PublicationPatchSet} from '@projective3d/contracts';
import type {LightSample} from './publicationMesh';
import type {Crop} from './publication';
import {evaluatePatch,patchControls,pdfOrder} from './publicationPatchesGeometry.ts';

type XY=[number,number];
type Projection=((u:number,v:number)=>XY|undefined)&{grid?:{points:XY[],cols:number,rows:number}};
type Sample=(x:number,y:number)=>LightSample|undefined;
type Mode='auto'|5|6|7;

function orientation(a:XY,b:XY,c:XY){
  return Math.sign((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]));
}

function weights(x:number,length:number){
  const n=Math.min(length,4),z=x*(length-1),left=Math.max(0,Math.min(length-n,Math.floor(z)-1));
  const result:number[]=[];
  for(let i=0;i<n;i++){
    let t=1;
    for(let j=0;j<n;j++)if(j!==i)t*=(z-left-j)/(i-j);
    result.push(t);
  }
  return {left,result};
}

// The parameter samplers emit a row-major world grid with two consecutive
// triangles per accepted cell. Reject missing cells, atlases and folds.
export function publicationChart(map:DisplayMap,camera:PerspectiveCamera|OrthographicCamera,
  width:number,height:number,crop:Crop):Projection|undefined{
  const {vertices,indices}=map,count=vertices.length/3;
  if(map.polynomial||indices.length<6||count>131072)return;
  const cols=Math.max(...indices.slice(0,6))-1,rows=count/cols;
  if(cols<2||rows<2||!Number.isInteger(rows)||(cols-1)*(rows-1)*6!==indices.length)return;
  const points:XY[]=[],w:number[]=[];
  const p=new Vector4();
  for(let i=0;i<count;i++){
    p.set(vertices[3*i],vertices[3*i+1],vertices[3*i+2],1).applyMatrix4(camera.matrixWorldInverse);
    if(!(-p.z>camera.near&&-p.z<camera.far))return;
    p.applyMatrix4(camera.projectionMatrix);
    if(!(p.w>0&&Number.isFinite(p.x+p.y+p.w)))return;
    points.push([(1+p.x/p.w)*width/2-crop.left,(1-p.y/p.w)*height/2-crop.top]);
    w.push(p.w);
  }
  let sign=0;
  for(let k=0;k<indices.length;k+=6){
    const a=k/6+Math.floor(k/6/(cols-1)),b=a+1,d=a+cols,c=d+1;
    const ring=[a,b,c,d],used=[0,0,0,0];
    for(let j=0;j<6;j++){
      const index=ring.indexOf(indices[k+j]);
      if(index<0)return;
      used[index]++;
    }
    if(used[0]!==used[2]||used[1]!==used[3]||!used[0]||!used[1])return;
    for(const start of [k,k+3])if(!orientation(points[indices[start]],points[indices[start+1]],points[indices[start+2]]))return;
    for(let j=0;j<4;j++){
      const s=orientation(points[ring[j]],points[ring[(j+1)%4]],points[ring[(j+2)%4]]);
      if(!s||sign&&s!==sign)return;
      sign=s;
    }
  }
  // Interpolate the local chart in homogeneous screen coordinates. Taking
  // the differential of this final quotient includes perspective division.
  const project:Projection=(u,v)=>{
    const a=weights(u,cols),b=weights(v,rows);
    let x=0,y=0,h=0;
    for(let j=0;j<b.result.length;j++)for(let i=0;i<a.result.length;i++){
      const k=(b.left+j)*cols+a.left+i,t=b.result[j]*a.result[i]*w[k];
      x+=t*points[k][0];y+=t*points[k][1];h+=t;
    }
    if(h>0&&Number.isFinite((x+y)/h))return [x/h,y/h];
  };
  project.grid={points,cols,rows};
  return project;
}

const distance=(a:XY,b:XY)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const mid=(p:XY,q:XY):XY=>[(p[0]+q[0])/2,(p[1]+q[1])/2];

function rectangle(path:XY[]):Projection|undefined{
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
  for(const [x,y] of path){
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
  if(!(x0<x1&&y0<y1))return;
  let area=0;
  for(let i=0;i<path.length;i++){
    const [x,y]=path[i],[a,b]=path[(i+1)%path.length];
    if(!(x===a&&(x===x0||x===x1)||y===b&&(y===y0||y===y1)))return;
    area+=(x-x0)*(b-y);
  }
  if(Math.abs(Math.abs(area)/((x1-x0)*(y1-y0))-1)<1e-12)
    return (u,v)=>[x0+u*(x1-x0),y0+v*(y1-y0)];
}

function follows(a:XY[],b:XY[],tol:number){
  for(let i=0;i<a.length;i++){
    for(const [x,y] of [a[i],mid(a[i],a[(i+1)%a.length])]){
      let found=false;
      for(let j=0;j<b.length;j++){
        const p=b[j],q=b[(j+1)%b.length];
        if(x<Math.min(p[0],q[0])-tol||x>Math.max(p[0],q[0])+tol||
          y<Math.min(p[1],q[1])-tol||y>Math.max(p[1],q[1])+tol)continue;
        const dx=q[0]-p[0],dy=q[1]-p[1],u=x-p[0],v=y-p[1];
        const t=Math.max(0,Math.min(1,(u*dx+v*dy)/(dx*dx+dy*dy||1)));
        if(Math.hypot(u-t*dx,v-t*dy)<=tol){found=true;break;}
      }
      if(!found)return false;
    }
  }
  return true;
}

// A clipped chart, disconnected pieces and occlusion holes cannot use a
// single regular grid. Check both directed deviations against the live rim.
function matches(path:XY[],project:Projection,tol:number){
  const ring:XY[]=[];
  function append(a:XY,b:XY,p:XY,q:XY,depth:number):boolean{
    if(ring.length>=2048)return false;
    const uv=mid(a,b),r=project(...uv);
    if(!r)return false;
    if(depth>=2&&distance(mid(p,q),r)<=tol/4){
      ring.push(p);return true;
    }
    return depth<12&&append(a,uv,p,r,depth+1)&&append(uv,b,r,q,depth+1);
  }
  const corners:XY[]=[[0,0],[1,0],[1,1],[0,1]];
  for(let i=0;i<4;i++){
    const a=corners[i],b=corners[(i+1)%4],p=project(...a),q=project(...b);
    if(!p||!q||!append(a,b,p,q,0))return false;
  }
  return follows(path,ring,tol)&&follows(ring,path,tol);
}

const probes:XY[]=[
  [.5,.5],[.5,0],[1,.5],[.5,1],[0,.5],
  [.25,.25],[.25,.75],[.75,.25],[.75,.75],
  [.17,.63],[.63,.17],[.41,.87],[.87,.41],[.13,.13],[.87,.87]
];
type Vertex={point:XY;light:LightSample;encoded:number[]};
const device=(t:number)=>t<=.0031308?12.92*t:1.055*t**(1/2.4)-.055;
const quantized=(t:number)=>Math.round(device(Math.fround(t))*255)/255;
function valid(s:LightSample|undefined):s is LightSample{
  return !!s&&Number.isFinite(s.depth)&&s.rgb.every(x=>x>=0&&x<=1)&&
    (!s.normal||s.normal.every(Number.isFinite)&&s.normal.some(Boolean))&&
    (s.field===undefined||Number.isFinite(s.field))&&
    (s.band===undefined||Number.isInteger(s.band))&&(s.branch===undefined||Number.isFinite(s.branch));
}

// DeviceRGB is interpolated after sRGB encoding. The depth and normal
// guards match the Type 4 lighting mesh, including both sides of a sheet.
function accurate(s:LightSample,corners:Vertex[],w:number[]){
  let depth=0;
  for(let j=0;j<4;j++){
    const t=corners[j].light;
    if(s.band!==t.band||s.branch!==t.branch||!!s.normal!==!!t.normal)return false;
    depth+=w[j]*t.depth;
    if(s.normal&&t.normal){
      const [x,y,z]=t.normal;
      if(Math.abs(x*s.normal[0]+y*s.normal[1]+z*s.normal[2])<.975)return false;
    }
  }
  if(Math.abs(s.depth-depth)>.02*Math.max(1e-8,Math.abs(s.depth),Math.abs(depth)))return false;
  for(let k=0;k<3;k++){
    let channel=0;
    for(let j=0;j<4;j++)channel+=corners[j].encoded[k]*w[j];
    if(Math.abs(device(s.rgb[k])-channel)>1/180)return false;
  }
  return true;
}

// The Type 5 diagonal joins the second and third sample in row order.
// With clockwise corners a,b,c,d the two triangles are abd and bcd.
function mixWeights(type:5|6|7,u:number,v:number){
  if(type!==5)return [(1-u)*(1-v),u*(1-v),u*v,(1-u)*v];
  return u+v<=1?[1-u-v,u,0,v]:[0,1-v,u+v-1,1-u];
}

type Cell={corners:Vertex[];at:(u:number,v:number)=>XY};

// Invert the candidate at all retained ray samples. An isolated peak that
// made the adaptive Type 4 mesh must not disappear between regular probes.
function retainsSamples(mesh:PublicationMesh,cells:Cell[],type:5|6|7,n:number,tol:number){
  const clamp=(t:number)=>Math.max(0,Math.min(n,t));
  for(let k=0;k<mesh.xy.length/2;k++){
    let s=n/2,t=n/2;
    for(let step=0;;step++){
      const i=Math.min(Math.floor(s),n-1),j=Math.min(Math.floor(t),n-1);
      const {at,corners}=cells[j*n+i],u=s-i,v=t-j;
      const [x,y]=at(u,v),dx=mesh.xy[k*2]-x,dy=mesh.xy[k*2+1]-y;
      if(Math.hypot(dx,dy)<=tol){
        const w=mixWeights(type,u,v);
        for(let m=0;m<3;m++){
          let encoded=0;
          for(let l=0;l<4;l++)encoded+=corners[l].encoded[m]*w[l];
          if(!(Math.abs(encoded-device(mesh.rgb[k*3+m]))<=1/180))return false;
        }
        break;
      }
      if(step===8)return false;
      const h=1e-5,a=at(u+h,v),b=at(u,v+h);
      const det=(a[0]-x)*(b[1]-y)-(b[0]-x)*(a[1]-y);
      if(!det||!Number.isFinite(det))return false;
      s=clamp(s+h*(dx*(b[1]-y)-dy*(b[0]-x))/det);
      t=clamp(t+h*(dy*(a[0]-x)-dx*(a[1]-y))/det);
      if(!Number.isFinite(s+t))return false;
    }
  }
  return true;
}

function fit(type:5|6|7,n:number,project:Projection,read:Sample,tol:number,mesh:PublicationMesh):PublicationPatchSet|undefined{
  const vertices:Vertex[]=[],xy:number[]=[],rgb:number[]=[];
  const cells:Cell[]=[];
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
    const point=project(i/n,j/n);
    if(!point?.every(Number.isFinite))return;
    const light=read(...point);
    if(!valid(light))return;
    vertices.push({point,light,encoded:light.rgb.map(quantized)});
    if(type===5){xy.push(...point);rgb.push(...light.rgb);}
  }
  let sign=0;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const a=j*(n+1)+i,d=a+n+1;
    const corners=[vertices[a],vertices[a+1],vertices[d+1],vertices[d]];
    const points=corners.map(v=>v.point);
    for(let k=0;k<4;k++){
      const s=orientation(points[k],points[(k+1)%4],points[(k+2)%4]);
      if(!s||sign&&s!==sign)return;
      sign=s;
    }
    const local=(u:number,v:number)=>project((i+u)/n,(j+v)/n);
    const net=type===5?undefined:patchControls(type,local,points,sign);
    if(type!==5&&!net)return;
    const at=(u:number,v:number,w=mixWeights(type,u,v)):XY=>{
      if(net)return evaluatePatch(net,u,v);
      let x=0,y=0;
      for(let k=0;k<4;k++){x+=w[k]*points[k][0];y+=w[k]*points[k][1];}
      return [x,y];
    };
    for(const [u,v] of probes){
      const p=local(u,v),w=mixWeights(type,u,v),q=at(u,v,w);
      if(!p||!(distance(p,q)<=tol))return;
      const s=read(...p);
      if(!valid(s)||!accurate(s,corners,w))return;
      if(distance(p,q)>tol*1e-6){
        const atFit=read(...q);
        if(!valid(atFit)||!accurate(atFit,corners,w))return;
      }
    }
    // Include the original samples in the geometry check. Adaptive strips
    // may be non-uniform, even when the cell topology is rectangular.
    if(project.grid){
      const {cols,rows,points}=project.grid;
      for(let y=Math.ceil(j*(rows-1)/n);y<=(j+1)*(rows-1)/n;y++)
        for(let x=Math.ceil(i*(cols-1)/n);x<=(i+1)*(cols-1)/n;x++)
          if(!(distance(at(x*n/(cols-1)-i,y*n/(rows-1)-j),points[y*cols+x])<=tol))return;
    }
    if(net){
      for(let k=0;k<(type===6?12:16);k++)xy.push(...net[pdfOrder[k]]);
      for(const {light} of corners)rgb.push(...light.rgb);
    }
    cells.push({corners,at});
  }
  if(!retainsSamples(mesh,cells,type,n,tol))return;
  return {type,xy:new Float64Array(xy),rgb:new Float32Array(rgb),...type===5&&{columns:n+1}};
}

// Coordinate pair size depends on the final page bounds. A Type 4 strip
// needs at least three records to start and one per subsequent triangle.
// Compare raw record sizes at all supported widths before spending rays.
function recordBytes(type:5|6|7,n:number,pair:number){
  if(type===5)return (pair+3)*(n+1)**2;
  return (13+pair*(type===6?12:16))*n*n-(6+4*pair)*n*(n-1);
}

export function publicationPatches(paths:XY[][],sample:Sample,scale:number,mesh:PublicationMesh,
  mode:Mode,chart?:Projection):PublicationPatchSet|undefined{
  if(paths.length!==1||paths[0].length<4||paths[0].length>2048||!mesh.indices.length||
    !(scale>0&&Number.isFinite(scale))||!paths[0].every(p=>p.every(Number.isFinite)))return;
  const tol=.04/scale;
  if(chart&&!matches(paths[0],chart,tol))return;
  const project=chart??rectangle(paths[0]);
  if(!project)return;
  // One budget for all candidates. Keep the original layer's Type 4
  // representation intact if a ray is missing or the chart is too costly.
  let remaining=32000;
  const read:Sample=(x,y)=>--remaining>=0?sample(x,y):undefined;
  const types:(5|6|7)[]=mode==='auto'?[5,6,7]:[mode];
  const trials:{type:5|6|7;n:number;score:number}[]=[];
  const records=2+mesh.indices.length/3;
  for(let n=1;n<=32;n*=2)for(const type of types){
    if(mode==='auto'&&[4,6,8].some(pair=>recordBytes(type,n,pair)>=(4+pair)*records))continue;
    const score=recordBytes(type,n,6)+(type===5?2:type===6?18:26)*n*n;
    trials.push({type,n,score});
  }
  for(const {type,n} of trials.sort((a,b)=>a.score-b.score)){
    const candidate=fit(type,n,project,read,tol,mesh);
    if(candidate)return candidate;
    if(remaining<=0)return;
  }
}
