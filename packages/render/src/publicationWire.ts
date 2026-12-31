import {Color,type OrthographicCamera,type PerspectiveCamera} from 'three/webgpu';
import type {DisplayFace,DisplayVector3} from '@projective3d/contracts';
import {planePatch} from './planePatch.ts';
import {planeEdges} from './publicationPlaneStyle.ts';
import type {PublicationHit,Sheet} from './pointVisibility.ts';
import type {VectorInk} from './publicationLines.ts';
import type {Crop} from './publication';

type Sample={x:number;y:number;q:DisplayVector3;side:number;chart:string};
type Point=[number,number];
type GridHit=Pick<PublicationHit,'position'|'valid'|'chart'|'side'>;
const contrast=(tint:Color)=>tint.r+tint.g+tint.b<.45?'#ffffff':'#101820';

// Same coordinates as applySurfaceStyle. SphereGeometry has been rotated
// around X by pi/2, so the longitude seam lies on the negative X meridian.
function coordinates(surface:Sheet,density:number):(p:DisplayVector3)=>DisplayVector3{
  if('center' in surface){
    const [a,b,c]=surface.center;
    return ([x,y,z])=>[
      (Math.PI+Math.atan2(y-b,x-a))*8/Math.PI*density,
      (Math.PI/2+Math.atan2(z-c,Math.hypot(x-a,y-b)))*8/Math.PI*density,0
    ];
  }
  if('vertices' in surface&&!('kind' in surface)&&surface.region!=='patch'){
    const {u,v}=planePatch(surface);
    return ([x,y,z])=>[(x*u.x+y*u.y+z*u.z)*density,(x*v.x+y*v.y+z*v.z)*density,0];
  }
  return ([x,y,z])=>[x*density,y*density,z*density];
}

// March the actual hit coordinates in screen space. Keep one compound
// stroke so shared endpoints and grid crossings receive opacity only once.
export function wireInk(paths:VectorInk['paths'],hitAt:(x:number,y:number)=>GridHit|undefined,
  surface:Sheet,originId:string,opacity:number,scale:number,affine=false):VectorInk[]{
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const loop of paths)for(const [x,y] of loop){
    left=Math.min(left,x);right=Math.max(right,x);
    top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  const width=right-left,height=bottom-top;
  if(!(width>0&&height>0&&opacity>0))return [];
  const density=surface.wireDensity??1,style=surface.wireStyle??'solid';
  const pitch=Math.min(3,Math.max(2,3/Math.sqrt(scale),Math.sqrt(width*height/1_200_000)));
  const nx=Math.ceil(width/pitch),ny=Math.ceil(height/pitch);
  function overBudget():never{throw new Error(originId+' 的出版网格线超出预算, 请缩小取景或降低线框密度');}
  if(!((affine||(nx+1)*(ny+1)<=1_600_000)&&density>0&&Number.isFinite(density)))overBudget();
  const toGrid=coordinates(surface,density),period='center' in surface?16*density:0;
  const lines:VectorInk['paths']=[];
  let budget=3_000_000;
  function sample(x:number,y:number):Sample|undefined{
    if(--budget<0)overBudget();
    const h=hitAt(x,y);
    if(!h||!h.valid)return;
    const q=toGrid(h.position);
    if(!q.every(v=>Number.isFinite(v)&&Math.abs(v)<1e14))overBudget();
    return {x,y,q,chart:h.chart,side:h.side};
  }
  function diff(a:Sample,b:Sample,i:number){
    const delta=b.q[i]-a.q[i];
    return i===0&&period?delta-period*Math.round(delta/period):delta;
  }
  const same=(a:Sample,b:Sample)=>a.side===b.side&&a.chart===b.chart;
  // Refine a projected crossing by resampling its ray. A spatially linear
  // coordinate generally isn't linear along a projected perspective edge.
  function crossing(a:Sample,b:Sample,s:number,t:number,i:number){
    if(s===0)return a;
    if(t===0)return b;
    for(let step=0;step<5;step++){
      const k=s/(s-t);
      const p=sample(a.x+k*(b.x-a.x),a.y+k*(b.y-a.y));
      if(!p||!same(a,p))return;
      const residual=s+diff(a,p,i);
      if(Math.abs(residual)<1e-9)return p;
      if(residual*s<0){b=p;t=residual;}else{a=p;s=residual;}
    }
    return Math.abs(s)<Math.abs(t)?a:b;
  }
  function emit(a:Sample,b:Sample,j:number){
    if(a.x===b.x&&a.y===b.y)return;
    function at(t:number):Point{return [a.x+t*(b.x-a.x),a.y+t*(b.y-a.y)];}
    function segment(lo:number,hi:number){
      if(hi<=lo)return;
      if(lines.length>=500_000)overBudget();
      lines.push([at(lo),at(hi)]);
    }
    if(style==='solid'){segment(0,1);return;}
    // wireGrid uses three pattern repeats per interval of the transverse
    // coordinate. A page-space dash array would slide under perspective.
    const start=3*a.q[j],span=3*diff(a,b,j);
    const radius=style==='dotted'?.085:style==='dashed'?.30:.22;
    if(Math.abs(span)<1e-12){
      const d=Math.abs(start-Math.round(start));
      if(d<radius||style==='dash-dot'&&d>.43)segment(0,1);
      return;
    }
    if(Math.abs(span)>500_000)overBudget();
    const end=start+span;
    if(!Number.isSafeInteger(Math.floor(start))||!Number.isSafeInteger(Math.ceil(end)))overBudget();
    function interval(center:number,r:number){
      const mid=(center-start)/span,half=r/Math.abs(span);
      segment(Math.max(0,mid-half),Math.min(1,mid+half));
    }
    for(let n=Math.floor(Math.min(start,end));n<=Math.ceil(Math.max(start,end));n++){
      interval(n,radius);
      if(style==='dash-dot')interval(n+.5,.07);
    }
  }
  function triangle(a:Sample,b:Sample,c:Sample){
    if(!same(a,b)||!same(a,c))return;
    for(let i=0;i<3;i++){
      const dx=diff(a,b,i),dy=diff(a,c,i);
      const grad=Math.hypot(dx/(b.x-a.x),dy/(c.y-a.y));
      if(!(grad>1e-6&&grad<.28))continue;
      const u=a.q[i],v=u+dx,w=u+dy;
      const level=Math.floor(Math.max(u,v,w));
      if(level<=Math.min(u,v,w))continue;
      if(!Number.isSafeInteger(level))overBudget();
      // With pitch <= 3 and grad < .28, a diagonal can still span two
      // levels. Treat exact vertices as belonging to the upper half-space.
      const j=(i+1)%3,k=(i+2)%3;
      const jacobian=(r:number)=>Math.abs(dx*diff(a,c,r)-dy*diff(a,b,r));
      const phase=jacobian(j)>=jacobian(k)?j:k;
      for(let n=level;n>Math.min(u,v,w);n--){
        const ab=(u<n)!==(v<n),ac=(u<n)!==(w<n);
        const p=ab?crossing(a,b,u-n,v-n,i):crossing(a,c,u-n,w-n,i);
        const q=ab&&ac?crossing(a,c,u-n,w-n,i):crossing(b,c,v-n,w-n,i);
        if(p&&q)emit(p,q,phase);
      }
    }
  }
  function cell(x:number,y:number,w:number,h:number,a?:Sample,b?:Sample,c?:Sample,d?:Sample){
    if(!a&&!b&&!c&&!d)return;
    if(a&&b&&c&&d){
      triangle(a,b,c);triangle(d,c,b);
    }else if(Math.max(w,h)>.4){
      // Approach a missing boundary hit from the valid side only. Do not
      // connect distinct components across gaps or holes in the hit domain.
      const u=w/2,v=h/2;
      const m=sample(x+u,y+v),ab=sample(x+u,y),ac=sample(x,y+v),bd=sample(x+w,y+v),cd=sample(x+u,y+h);
      cell(x,y,u,v,a,ab,ac,m);cell(x+u,y,u,v,ab,b,m,bd);
      cell(x,y+v,u,v,ac,m,c,cd);cell(x+u,y+v,u,v,m,bd,cd,d);
    }
  }
  if(affine){
    // The orthographic extension of a plane has an affine grid. Clip
    // each complete level to the visible mask, including holes. Its
    // transverse coordinate is also affine, even on an oblique plane.
    const a=sample(left,top),b=sample(right,top),c=sample(left,bottom);
    if(!a||!b||!c)throw Error(originId+' 的平面网格投影无效');
    for(let i=0;i<3;i++){
      const dx=b.q[i]-a.q[i],dy=c.q[i]-a.q[i];
      const grad=Math.hypot(dx/width,dy/height);
      if(!(grad>1e-6&&grad<.28))continue;
      const j=(i+1)%3,k=(i+2)%3;
      const jacobian=(r:number)=>Math.abs(dx*(c.q[r]-a.q[r])-dy*(b.q[r]-a.q[r]));
      const phase=jacobian(j)>=jacobian(k)?j:k;
      const lo=Math.ceil(a.q[i]+Math.min(0,dx)+Math.min(0,dy));
      const hi=Math.floor(a.q[i]+Math.max(0,dx)+Math.max(0,dy));
      if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||hi-lo>500_000)overBudget();
      for(let n=lo;n<=hi;n++){
        const delta=n-a.q[i];
        const ends:Sample[]=[];
        function add(x:number,y:number){
          if(x<0||x>1||y<0||y>1)return;
          const p=sample(left+x*width,top+y*height);
          if(p)ends.push(p);
        }
        if(dx){add(delta/dx,0);add((delta-dy)/dx,1);}
        if(dy){add(0,delta/dy);add(1,(delta-dx)/dy);}
        if(ends.length<2)continue;
        const first=ends[0];
        const span=(s:Sample)=>Math.hypot(s.x-first.x,s.y-first.y);
        emit(first,ends.reduce((p,q)=>span(p)>span(q)?p:q),phase);
      }
    }
  }else{
    // The visible domain can contain many contours. Only two grid rows
    // remain live, independent of the eventual physical output resolution.
    const dx=width/nx,dy=height/ny;
    const row=(y:number)=>Array.from({length:nx+1},(_,i)=>sample(left+i*dx,y));
    let prev=row(top);
    for(let j=0;j<ny;j++){
      const next=row(top+(j+1)*dy);
      for(let i=0;i<nx;i++)cell(left+i*dx,top+j*dy,dx,dy,prev[i],prev[i+1],next[i],next[i+1]);
      prev=next;
    }
  }
  if(!lines.length)return [];
  let color=surface.color??'#7797c7';
  if('planeGrid' in surface&&surface.planeGrid){
    const tint=new Color(color),ink=contrast(tint);
    if(surface.wireframe)color='#'+tint.lerp(new Color(ink),.4).getHexString();
    else{color=ink;opacity*=.4;}
  }
  return [{paths:lines,clips:paths,originId,color,opacity,stroke:1.68}];
}

export function planeBorderInk(surface:DisplayFace,clips:VectorInk['paths'],originId:string,opacity:number,
  camera:OrthographicCamera|PerspectiveCamera,width:number,height:number,crop:Crop,limit:number,pointScale:number,scale=1):VectorInk[]{
  const {paths}=planeEdges(surface,camera,width,height,crop,limit,1.2*pointScale,scale);
  const color=contrast(new Color(surface.color??'#7797c7'));
  return paths.length?[{originId,color,opacity:.7*opacity,stroke:2.4,paths,clips}]:[];
}
