import type {ConstructionDefinition,ConstructionResult,GeometryValue,HomogeneousInput,KernelPort,SampledMap} from '@projective3d/contracts';
import {compute,numericPaths,surfaceResolution} from '@projective3d/library';

type Chart={weights:number[];center:number[];frame:number[]};
type Model=Pick<NonNullable<GeometryValue['septic']>,'pole'|'pivot'|'fixed'>&{preview:Chart|null};
// Four barycentric coordinates, their sum, and the world affine point.
// Only a sign-separated sum permits use of the affine coordinates.
type Sample=Float64Array;
type Arc=(t:number,out:Sample)=>void;
type Span={read:Arc;lo:number;hi:number;a:Float64Array;b:Float64Array};

// On the torus choose representatives X and X+vU for the conjugate pair.
// x_i(x_i+v u_i)=q p_i describes their projective closure after projection.
// Curves are sampled from this model, never by intersecting a pair of
// quartic meshes (which also share six extraneous base lines).
export function pivotSeptic(d:ConstructionDefinition,kernel:KernelPort,points:readonly HomogeneousInput[],pivotPoint:HomogeneousInput):ConstructionResult{
  const {preview,...model}=compute(kernel,{protocolVersion:1,op:'construct',tool:'PivotSeptic',points:[...points,pivotPoint]}) as Model;
  const value:GeometryValue={kind:'curve',points:[],septic:{...model,frame:points.slice(0,4),fixedPoint:points[4],pivotPoint}};
  if(!preview)return {status:'valid',value,display:null,displayReason:'未取得枢点和共轭极点的实坐标'};
  numericPaths.set(value,{locate:locator(preview,model.fixed)});
  const sampledMap=sample(preview,model.fixed,surfaceResolution(d,48));
  return sampledMap.indices.length?{status:'valid',value,display:[],sampledMap}:
    {status:'valid',value,display:null,displayReason:'未取得可显示的有限实弧段'};
}

// Bracket a local minimum on each pole-free chart independently of the
// display resolution. Endpoints only guide the search. The reported point
// always comes from evaluating the original square-root parameterization.
function locator(chart:Chart,fixed:boolean){
  let spans:Span[]|undefined;
  return (p:number[])=>{
    if(!spans)sample(chart,fixed,64,spans=[]);
    let best=Infinity,span:Span|undefined;
    for(const s of spans){
      const {a,b}=s;
      let d=0,n=0;
      for(let i=0;i<3;i++){const v=b[i]-a[i];d+=v*v;n+=v*(p[i]-a[i]);}
      const t=Math.max(0,Math.min(1,n/d));
      let error=0;
      for(let i=0;i<3;i++)error+=(p[i]-a[i]-t*(b[i]-a[i]))**2;
      if(error<best){best=error;span=s;}
    }
    if(!span)return;
    const {read}=span,out=new Float64Array(8);
    let {lo,hi}=span,point:number[]|undefined;
    best=Infinity;
    function distance(t:number){
      read(t,out);
      const d=(out[5]-p[0])**2+(out[6]-p[1])**2+(out[7]-p[2])**2;
      if(d<best){best=d;point=[out[5],out[6],out[7]];}
      return d;
    }
    distance(lo);distance(hi);
    for(let i=0;i<72;i++){
      const a=(2*lo+hi)/3,b=(lo+2*hi)/3;
      if(distance(a)<distance(b))hi=b;else lo=a;
    }
    return point;
  };
}

function sample({weights:p,center:u,frame}:Chart,fixed:boolean,n:number,spans?:Span[]):SampledMap{
  const vertices:number[]=[],indices:number[]=[];
  const tolerance=.06/n,maxDepth=28;
  // Reuse endpoints and one midpoint per recursion level across all
  // charts. An accepted endpoint is projected only once per arc.
  const samples=Array.from({length:maxDepth+3},()=>new Float64Array(8));
  function trace(arc:Arc){
    // Every coordinate is monotone within a chart. Enclose the whole
    // denominator, including even-multiplicity poles between samples.
    let budget=4096;
    function read(t:number,out:Sample){
      arc(t,out);
      const h=out[4]=out[0]+out[1]+out[2]+out[3];
      for(let j=0;j<3;j++)
        out[5+j]=(out[0]*frame[j]+out[1]*frame[j+3]+out[2]*frame[j+6]+out[3]*frame[j+9])/h;
    }
    function visit(t:number,a:Sample,s:number,b:Sample,depth:number){
      if(--budget<0)return;
      let low=0,high=0,scale=0;
      for(let i=0;i<4;i++){
        if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))return;
        low+=Math.min(a[i],b[i]);high+=Math.max(a[i],b[i]);
        scale+=Math.max(Math.abs(a[i]),Math.abs(b[i]));
      }
      const mid=(t+s)/2,m=samples[depth+2];
      read(mid,m);
      const margin=64*Number.EPSILON*scale;
      if(low>margin||high< -margin){
        let length=0,dot=0,inside=true;
        for(let i=5;i<8;i++){
          if(Math.min(a[i],b[i],m[i])>1e5||Math.max(a[i],b[i],m[i])< -1e5)return;
          inside=inside&&Math.abs(a[i])<1e7&&Math.abs(b[i])<1e7;
          const delta=b[i]-a[i];
          length+=delta*delta;dot+=delta*(m[i]-a[i]);
        }
        const r=length?Math.max(0,Math.min(1,dot/length)):0;
        const error=Math.hypot(
          m[5]-a[5]-r*(b[5]-a[5]),m[6]-a[6]-r*(b[6]-a[6]),m[7]-a[7]-r*(b[7]-a[7]));
        if(inside&&error<tolerance){
          if(length>0){
            if(spans){spans.push({read,lo:t,hi:s,a:a.slice(5),b:b.slice(5)});return;}
            const k=vertices.length/3;
            vertices.push(a[5],a[6],a[7],b[5],b[6],b[7]);indices.push(k,k+1);
          }
          return;
        }
      }else if(depth>=3&&Math.max(Math.abs(a[4]),Math.abs(m[4]),Math.abs(b[4]))<=margin)return;
      if(depth<maxDepth){
        visit(t,a,mid,m,depth+1);visit(mid,m,s,b,depth+1);
      }
    }
    read(0,samples[0]);
    for(let i=1;i<=n&&budget>0;i++){
      const b=samples[i&1];
      read(i/n,b);
      visit((i-1)/n,samples[(i-1)&1],i/n,b,0);
    }
  }

  if(fixed){
    // Two ratios x_i/u_i, one for each part of an unordered bipartition.
    // Both halves of RP^1 are needed even for an interior fixed point.
    for(let mask=1;mask<8;mask++)for(const sign of [1,-1])
      trace((t,out)=>{for(let i=0;i<4;i++)out[i]=u[i]*((mask>>i)&1?1-t:sign*t);});
  }else for(const direction of [1,-1]){
    // v=1 and 4q=direction*r. Each negative radicand slope gives
    // an upper endpoint. Compactify the unbounded side by setting 4q=1.
    const end=Math.min(...p.map((v,i)=>v*direction<0?u[i]**2/Math.abs(v):Infinity));
    if(end===0)continue;
    const unbounded=p.every(v=>direction*v>0);
    const range=unbounded?1:end;
    if(!Number.isFinite(range))continue;
    const weights=p.map(v=>direction*v),roots=unbounded?weights.map(Math.sqrt):[];
    const zero=u.includes(0);
    for(let mask=0;mask<16;mask++){
      const sign=p.map((_,i)=>mask>>i&1?1:-1);
      const base=u.every((v,i)=>sign[i]*v>=0);
      trace((t,out)=>{
        const r=range*t*(2-t);
        for(let i=0;i<4;i++){
          const v=u[i],a=weights[i],root=Math.sqrt(Math.max(0,v*v+a*r));
          // Cancel a common factor at the all-zero representative
          // analytically. Other small roots use the conjugate binomial.
          if(base)out[i]=!v?sign[i]*Math.sqrt(a):a*(zero?Math.sqrt(r):1)/(sign[i]*root+v);
          else out[i]=sign[i]*v>0?a*r/(sign[i]*root+v):sign[i]*root-v;
        }
      });
      if(unbounded)trace((t,out)=>{
        for(let i=0;i<4;i++){
          const v=u[i],root=Math.hypot(v*t,roots[i]);
          out[i]=sign[i]*v>0?weights[i]/(sign[i]*root+v*t):sign[i]*root-v*t;
        }
      });
    }
  }
  return {vertices,indices,normals:[]};
}
