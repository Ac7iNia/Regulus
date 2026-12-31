import {Color} from 'three/webgpu';
import type {PublicationGradient} from '@projective3d/contracts';
import {backdrop,decode,encode,paintLayer} from './publicationBlend.ts';
import type {VectorInk} from './publicationLines';

type RGB=[number,number,number];
type Paths=VectorInk['paths'];
type RayLayer={key:number;rgb:RGB;alpha:number};
type Pen={rgb:RGB;weight:number};
const samples=[[.5,.5],[.25,.25],[.75,.75],[.75,.25],[.25,.75],[.1,.5],[.9,.5],[.5,.1],[.5,.9]];

function inside(paths:Paths,x:number,y:number){
  let odd=false;
  for(const ring of paths){
    let a=ring.at(-1)!;
    for(const b of ring){
      if((a[1]>y)!==(b[1]>y)&&x<a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]))odd=!odd;
      a=b;
    }
  }
  return odd;
}

// Probe the actual clipped fragment. A hollow point has no centre ink.
// Sample curves by arc length, independent of the density of their knots.
function probes({paths,clips,stroke}:VectorInk){
  const out:Paths[number]=[];
  if(stroke){
    if(paths.length!==1)return out;
    const path=paths[0];
    const length=(i:number)=>Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]);
    let total=0;
    for(let i=1;i<path.length;i++)total+=length(i);
    const count=Math.min(9,3+2*Math.floor(total/80));
    for(let i=1,j=0,travel=0;i<path.length&&j<count;i++){
      const d=length(i),[x,y]=path[i-1],[u,v]=path[i];
      if(!d)continue;
      while(j<count&&(j+.5)*total/count<=travel+d){
        const t=((j+.5)*total/count-travel)/d;
        j++;
        const a=x+(u-x)*t,b=y+(v-y)*t;
        if(!clips||inside(clips,a,b))out.push([a,b]);
      }
      travel+=d;
    }
  }else{
    let lo=-Infinity,hi=Infinity,top=-Infinity,bottom=Infinity;
    for(const group of [paths,clips])if(group){
      let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
      for(const path of group)for(const [x,y] of path){
        x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
      }
      lo=Math.max(x0,lo);hi=Math.min(x1,hi);top=Math.max(y0,top);bottom=Math.min(y1,bottom);
    }
    if(lo<hi&&top<bottom)for(const [u,v] of samples){
      const x=lo+(hi-lo)*u,y=top+(bottom-top)*v;
      if(inside(paths,x,y)&&(!clips||inside(clips,x,y)))out.push([x,y]);
    }
  }
  return out;
}

// Colour the original pen along its axis. Splitting its geometry would
// add round caps at each join and could change its dash phase.
function axial(path:Paths[number],read:(x:number,y:number)=>Pen|undefined):PublicationGradient|undefined{
  const [[x,y],[u,v]]=path,length=Math.hypot(u-x,v-y);
  if(!length)return;
  const stops:PublicationGradient['stops']=[];
  const cache=new Map<number,RGB>();
  function sample(t:number){
    const found=cache.get(t);
    if(found)return found;
    if(cache.size>=257)return;
    // At a clipped endpoint the exact ray can belong to the next band.
    const inset=Math.min(.01,.03/length);
    const a=t===0?inset:t===1?1-inset:t;
    const pen=read(x+a*(u-x),y+a*(v-y));
    if(!pen)return;
    const bytes=pen.rgb.map(c=>255*c) as RGB;
    cache.set(t,bytes);
    return bytes;
  }
  function push(t:number,c:RGB){
    stops.push([t,'#'+c.map(z=>Math.round(z).toString(16).padStart(2,'0')).join('')]);
  }
  function fit(a:number,b:number,p:RGB,q:RGB,level:number):boolean{
    // Check device-space interpolation against the actual rounded stops.
    for(const r of [.5,.25,.75]){
      const probe=sample(a+(b-a)*r);
      if(!probe)return false;
      if((b-a)*length>64||probe.some((z,i)=>Math.abs(z-((1-r)*Math.round(p[i])+r*Math.round(q[i])))>1)){
        if(level>=12)return false;
        const t=(a+b)/2,m=sample(t);
        return !!m&&fit(a,t,p,m,level+1)&&fit(t,b,m,q,level+1);
      }
    }
    push(b,q);return true;
  }
  const start=sample(0),end=sample(1);
  if(!start||!end)return;
  push(0,start);
  if(fit(0,1,start,end,0))return {type:'linear',coords:[x,y,u,v],stops};
}

// The surface mesh was shaded without the intervening pen. Let B be the
// linear colour behind the pen, F the final linear colour without it, and
// w its opacity times the transmission in front. Replacing just the pen
// ink X changes the device result by w*(X-encode(B)). Solve for that ink,
// retaining one native stroke with exactly its original depth and alpha.
export function matchMark(item:VectorInk,key:number,at:(x:number,y:number)=>RayLayer[],transparent:boolean):
  Pick<VectorInk,'linearRGB'|'gradient'>|undefined{
  const opacity=item.opacity??1;
  // An opaque pen blocks any external paper, even on a transparent page.
  // With a translucent pen the unknown external background still matters.
  if(transparent&&opacity!==1||!Number.isFinite(key)||Number.isInteger(key)||!(opacity>0&&opacity<=1))return;
  const points=probes(item);
  if(points.length<3)return;
  const original=item.linearRGB??new Color(item.color).toArray();
  let previous:RayLayer[]|undefined;
  function solve(x:number,y:number):Pen|undefined{
    const layers=at(x,y);
    if(previous){
      if(previous.length!==layers.length)return;
      for(let i=0;i<layers.length;i++)if(previous[i].key!==layers[i].key)return;
    }
    previous=layers;
    const bg=backdrop(transparent);
    let i=layers.length-1;
    for(;i>=0&&layers[i].key<key;i--)paintLayer(bg,layers[i].rgb,layers[i].alpha);
    if(i<0||!bg.exact)return;
    const below=bg.premultiplied.slice(),alpha=bg.alpha;
    let w=opacity;
    for(;i>=0;i--){
      const s=layers[i];
      paintLayer(bg,s.rgb,s.alpha);
      w*=1-s.alpha;
    }
    if(!bg.exact||!(w>0&&bg.alpha>0))return;
    const rgb:RGB=[0,0,0];
    for(let c=0;c<3;c++){
      const b=below[c],f=bg.premultiplied[c];
      // The target with the pen has alpha 1. The two reference colours
      // without it must be encoded straight, then premultiplied again.
      const before=alpha?alpha*encode(b/alpha):0;
      const value=before+(encode(f+w*(original[c]-b))-bg.alpha*encode(f/bg.alpha))/w;
      if(!(value>=-1e-10&&value<=1+1e-10))return;
      rgb[c]=Math.max(0,Math.min(1,value));
    }
    return {rgb,weight:w};
  }
  const low=[0,0,0],high=[1,1,1],sum=[0,0,0];
  let weight=0;
  for(const [x,y] of points){
    const pen=solve(x,y);
    if(!pen)return;
    weight+=pen.weight;
    for(let c=0;c<3;c++){
      low[c]=Math.max(low[c],pen.rgb[c]-1/(255*pen.weight));
      high[c]=Math.min(high[c],pen.rgb[c]+1/(255*pen.weight));
      sum[c]+=pen.weight*pen.rgb[c];
    }
  }
  if(low.every((v,c)=>v<=high[c]))
    return {linearRGB:sum.map((v,c)=>decode(Math.max(low[c],Math.min(high[c],v/weight)))) as RGB};
  if(item.stroke&&!item.clips&&item.paths[0].length===2){
    const gradient=axial(item.paths[0],solve);
    if(gradient)return {gradient};
  }
}
