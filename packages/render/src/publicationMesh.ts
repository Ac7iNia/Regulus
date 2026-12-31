import type {PublicationMesh} from '@projective3d/contracts';
import {meshDomain} from './publicationMeshDomain.ts';
import {sweepDomain} from './publicationMeshSweep.ts';

type Triple=[number,number,number];
type Box=[number,number,number,number];
export type LightSample={rgb:Triple;normal?:Triple;depth:number;band?:number;field?:number;branch?:number;alpha?:number};
export type LightingMeshStats={triangulationMs:number;refinementMs:number;samples:number;triangles:number};
type Inward=[number,number];
type Vertex={x:number;y:number;id:number;s?:LightSample;display?:Triple;encoded?:number;index?:number;rim?:Inward};
type Edge={a:Vertex;b:Vertex;span:number;boundary?:boolean;mid?:Vertex;cut?:[Vertex,Vertex];faces:Face[]};
type Face={v:Vertex[];e:Edge[];error:number;split:number;inside?:Vertex;fallback?:LightSample;missing?:boolean;cost:number};
const same=(a:LightSample,b:LightSample)=>a.branch===b.branch&&a.band===b.band;
const srgb=(x:number)=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055;
const display=(v:Vertex)=>v.display??=(v.s!.rgb.map(srgb) as Triple);
const byte=(t:number)=>Math.round(255*srgb(Math.fround(t)));
function encoded(v:Vertex){
  const rgb=v.s!.rgb;
  return v.encoded??=byte(rgb[0])|byte(rgb[1])<<8|byte(rgb[2])<<16;
}
const largeProbes=[[.23,.17,.6],[.17,.6,.23],[.17,.06,.77],[.06,.77,.17],[.77,.17,.06]];
const span=(a:Vertex,b:Vertex)=>Math.hypot(b.x-a.x,b.y-a.y);
const area2=(a:Vertex,b:Vertex,c:Vertex)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);

// A max-heap of outstanding errors. Bisecting a shared edge retires both
// incident triangles. Stale entries are skipped when popped.
function push(queue:Face[],face:Face){
  let i=queue.length;
  while(i){
    const parent=(i-1)>>1;
    if(queue[parent].error>=face.error)break;
    queue[i]=queue[parent];i=parent;
  }
  queue[i]=face;
}
function pop(queue:Face[]){
  const first=queue[0],last=queue.pop()!;
  if(queue.length){
    let i=0;
    while(i*2+1<queue.length){
      let k=i*2+1;
      if(k+1<queue.length&&queue[k+1].error>queue[k].error)k++;
      if(last.error>=queue[k].error)break;
      queue[i]=queue[k];i=k;
    }
    queue[i]=last;
  }
  return first;
}

// Compare the actual ray to a projected barycentric interpolation. DeviceRGB
// interpolates encoded channels. The opacity mask interpolates coverage
// directly, so a smooth tint alone cannot certify a grazing silhouette.
function residual(p:Vertex,a:Vertex,b:Vertex,c:Vertex,u:number,v:number,w:number,opacity:number,colorScale=180){
  const s=p.s!,sa=a.s!,sb=b.s!,sc=c.s!;
  const x=display(a),y=display(b),z=display(c),q=display(p);
  const ra=encoded(a),rb=encoded(b),rc=encoded(c);
  const d=u*sa.depth+v*sb.depth+w*sc.depth;
  let error=Math.abs(d-s.depth)/(.02*Math.max(1e-8,Math.abs(d),Math.abs(s.depth)));
  if(s.alpha!==undefined||sa.alpha!==undefined||sb.alpha!==undefined||sc.alpha!==undefined){
    const alpha=u*(sa.alpha??opacity)+v*(sb.alpha??opacity)+w*(sc.alpha??opacity);
    error=Math.max(error,Math.abs(alpha-(s.alpha??opacity))*255);
  }
  for(let i=0;i<3;i++){
    const shift=8*i,rounded=(u*((ra>>shift)&255)+v*((rb>>shift)&255)+w*((rc>>shift)&255))/255;
    error=Math.max(error,Math.abs(q[i]-u*x[i]-v*y[i]-w*z[i])*colorScale,Math.abs(q[i]-rounded)*colorScale);
  }
  if(s.normal){
    const [nx,ny,nz]=s.normal;
    for(const t of [sa,sb,sc])if(t.normal){
      const [i,j,k]=t.normal;
      error=Math.max(error,(1-Math.abs(nx*i+ny*j+nz*k))/.025);
    }
  }
  return error;
}

/** Geometry is crop-local in CSS pixels. scale is reference pixels per CSS pixel.
 * Each invocation receives a single ordered hit layer, never composited colors. */
export function lightingMesh(paths:[number,number][][],sample:(x:number,y:number)=>LightSample|undefined,
  scale:number,issue:(bounds:Box,reason:string)=>void,
  options:{budget?:number;stats?:LightingMeshStats;fallback?:Triple;opacity?:number;balanced?:boolean;orderedLayer?:boolean;
    onEmpty?:()=>void;layerSignature?:(x:number,y:number)=>number}={}):PublicationMesh|undefined{
  const start=performance.now(),primary=meshDomain(paths);
  const budget=Math.max(0,Math.floor(options.budget??50000)),stats=options.stats;
  const domain=primary?.faces.length?primary:sweepDomain(paths,budget),ready=performance.now();
  const opacity=options.opacity??1;
  if(stats)stats.triangulationMs+=ready-start;
  const box:Box=[Infinity,Infinity,-Infinity,-Infinity];
  function extend(b:Box,x:number,y:number){
    b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.max(b[2],x);b[3]=Math.max(b[3],y);
  }
  for(const path of paths)for(const [x,y] of path)extend(box,x,y);
  // Only a completed parity sweep can certify that a non-empty contour
  // list contains no fill. A failed or over-budget sweep never gets here.
  if(domain&&!domain.faces.length&&options.onEmpty&&scale>0&&Number.isFinite(scale)){
    options.onEmpty();return;
  }
  if(!Number.isFinite(box[0]))return;
  if(!domain?.faces.length||!(scale>0&&Number.isFinite(scale))){
    issue(box,'可见域剖分失败');return;
  }
  const over='光照网格达到三角形预算',missing='光照缺失有效单侧样本';
  const fallback=options.fallback?.every(t=>t>=0&&t<=1)?{rgb:options.fallback,depth:0}:undefined;
  if(domain.faces.length>budget){issue(box,over);return;}
  const warnings=new Map<string,Box>(),areas=new Map<string,number>();
  function warn(vertices:Vertex[],reason:string){
    const [a,p,q]=vertices;
    areas.set(reason,(areas.get(reason)??0)+area2(a,p,q)*.5*scale*scale);
    let b=warnings.get(reason);
    if(!b)warnings.set(reason,b=[Infinity,Infinity,-Infinity,-Infinity]);
    for(const p of vertices)extend(b,p.x,p.y);
  }
  let id=0,calls=0;
  function read(x:number,y:number){
    calls++;
    const s=sample(x,y);
    if(s&&Number.isFinite(s.depth)&&s.rgb.every(t=>t>=0&&t<=1)&&
      (s.alpha===undefined||s.alpha>=0&&s.alpha<=1)&&
      (!s.normal||s.normal.every(Number.isFinite)&&s.normal.some(Boolean))&&
      (s.field===undefined||Number.isFinite(s.field))&&(s.band===undefined||Number.isInteger(s.band))&&
      (s.branch===undefined||Number.isFinite(s.branch)))return s;
  }
  function unit(dx:number,dy:number):Inward{
    const len=Math.hypot(dx,dy);
    return len?[dx/len,dy/len]:[.8,.6];
  }
  function probe(x:number,y:number,inward?:Inward){
    const exact=read(x,y);
    if(exact)return exact;
    // The polygon approximation can miss the true contour. Keep coordinates
    // fixed and move the evaluation ray into this layer, including samples of
    // thin triangles whose sides lie closer than the contour error.
    if(inward){
      for(const distance of [.0001,.012,.04,.09]){
        const s=read(x+inward[0]*distance/scale,y+inward[1]*distance/scale);
        if(s)return s;
      }
    }
    // Refinement creates interior chords with no inherited rim normal.
    // Near a fold the true contour can cross such a chord. Probe within
    // the contour tolerance only when the caller enforces both the root
    // count and the occurrence. Never borrow a different sheet's sample.
    if(inward||options.orderedLayer){
      for(const distance of inward?[.012,.04,.09]:[.012,.04]){
        const d=distance/scale;
        const side=read(x+d,y)??read(x-d,y)??read(x,y+d)??read(x,y-d);
        if(side)return side;
      }
    }
    // The exact sample can lie on a singular line, even on a four-way
    // junction. Use a consistent oblique one-sided limit at such a vertex.
    const dx=.00008/scale,dy=.00006/scale;
    const oblique=read(x+dx,y+dy)??(inward?read(x-dx,y-dy):undefined);
    const signature=options.layerSignature;
    if(oblique||!options.orderedLayer||!signature)return oblique;
    // Two boundaries can lie between consecutive probes. Bracket a
    // change in the hit stack and approach it from both sides. Only
    // read() may supply a color, with the original layer and normal
    // checks intact. Stay within the same one-sided error allowance.
    const origin=signature(x,y);
    const directions:Inward[]=[[1,0],[-1,0],[0,1],[0,-1]];
    if(inward)directions.unshift(inward);
    const unbracketed:Inward[]=[];
    for(const [u,v] of directions){
      let lo=0;
      let bracket=false;
      for(const distance of inward?[.0001,.012,.04,.09]:[.0001,.012,.04]){
        let hi=distance/scale;
        if(signature(x+u*hi,y+v*hi)===origin){lo=hi;continue;}
        bracket=true;
        for(let k=0;k<28;k++){
          const mid=(lo+hi)/2,a=x+u*mid,b=y+v*mid;
          const s=read(a,b);
          if(s)return s;
          if(signature(a,b)===origin)lo=mid;else hi=mid;
        }
        break;
      }
      if(!bracket)unbracketed.push([u,v]);
    }
    // A folded contour can enter and leave a four-hit strip between
    // two equal two-hit signatures. Use the unused bisection probes
    // on those directions, nearest first, without changing the rim,
    // the allowed displacement or the 28-ray limit per direction.
    const step=(inward?.09:.04)/(32*scale);
    for(let i=1;i<=28;i++)for(const [u,v] of unbracketed){
      const s=read(x+u*step*i,y+v*step*i);
      if(s)return s;
    }
  }
  function point(x:number,y:number,inward?:Inward):Vertex{return {x,y,s:probe(x,y,inward),id:id++};}
  const byPoint=new Map<typeof domain.points[number],Vertex>();
  for(const {path} of domain.rings)for(let i=0;i<path.length;i++){
    const a=path.at(i-1)!,b=path[(i+1)%path.length],p=path[i];
    if(byPoint.has(p))continue;
    const left=unit(a.y-p.y,p.x-a.x),right=unit(p.y-b.y,b.x-p.x);
    const inward=unit(left[0]+right[0],left[1]+right[1]);
    const vertex=point(p.x,p.y,inward);
    vertex.rim=inward;
    byPoint.set(p,vertex);
  }
  const vertices=domain.points.map(p=>byPoint.get(p)!);
  const leaves=new Set<Face>(),queue:Face[]=[],edges=new Map<number,Edge>();
  let total=0;
  const key=(a:Vertex,b:Vertex)=>Math.min(a.id,b.id)*2**26+Math.max(a.id,b.id);
  function edge(a:Vertex,b:Vertex){
    const k=key(a,b);
    let e=edges.get(k);
    if(!e)edges.set(k,e={a,b,span:span(a,b)*scale,faces:[]});
    return e;
  }
  for(const {path} of domain.rings)for(let i=0;i<path.length;i++){
    const side=edge(byPoint.get(path[i])!,byPoint.get(path[(i+1)%path.length])!);
    // A seam between sweep strips is an interior edge.
    side.boundary=domain===primary||!side.boundary;
  }
  function midpoint(e:Edge){
    if(!e.mid){
      const {a,b}=e;
      const inward=e.boundary?unit(a.y-b.y,b.x-a.x):a.rim??b.rim;
      const p=e.mid=point((a.x+b.x)/2,(a.y+b.y)/2,inward);
      if(e.boundary)p.rim=inward;
    }
    return e.mid;
  }
  // Locate a true band/branch transition on the shared projected edge.
  // The two sides reuse identical coordinates but keep separate ray colors.
  function crossing(e:Edge,from:Vertex){
    if(!e.cut){
      let a=e.a,b=e.b;
      for(let n=0;n<32&&span(a,b)*scale>.002;n++){
        const m=n===0?midpoint(e):point((a.x+b.x)/2,(a.y+b.y)/2);
        if(!m.s)break;
        if(same(a.s!,m.s))a=m;
        else b=m;
      }
      const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
      e.cut=[{x,y,s:a.s,id:id++},{x,y,s:same(b.s!,e.b.s!)?b.s:e.b.s,id:id++}];
    }
    return from===e.a?e.cut:[e.cut[1],e.cut[0]];
  }
  // For a single separator, check its chord at two opposite offsets.
  // Field floor alone is insufficient to bound screen-space contour error.
  function separator(f:Face,i:number){
    const j=(i+1)%3,k=(i+2)%3,a=f.v[i];
    const [p,u]=crossing(f.e[i],a),[q,v]=crossing(f.e[k],a);
    const length=span(p,q);
    if(length*scale>=.03){
      const x=(p.x+q.x)/2,y=(p.y+q.y)/2,t=.035/(scale*length);
      const dx=(p.y-q.y)*t,dy=(q.x-p.x)*t;
      const l=read(x+dx,y+dy),r=read(x-dx,y-dy);
      if(!l||!r||!same(l,a.s!)||!same(r,f.v[j].s!))return false;
    }
    // A band is constant on each side. On a branch boundary either
    // sheet can carry a varying irradiance right up to the shared seam.
    if(a.s!.branch===f.v[j].s!.branch&&f.v.every(v=>v.s!.alpha===undefined))return true;
    function smooth(a:Vertex,b:Vertex,c:Vertex){
      const center=point((a.x+b.x+c.x)/3,(a.y+b.y+c.y)/3);
      if(!center.s)return false;
      if(!same(center.s,a.s!)){
        const d=Math.abs((p.x-center.x)*(q.y-center.y)-(p.y-center.y)*(q.x-center.x));
        return d*scale<=.04*length;
      }
      return residual(center,a,b,c,1/3,1/3,1/3,opacity)<=1;
    }
    return smooth(a,p,q)&&smooth(u,f.v[j],f.v[k])&&smooth(u,f.v[k],v);
  }
  function assess(f:Face){
    const {v,e}=f;
    const longest=e[1].span>e[0].span?1:0;
    const large=f.split=e[2].span>e[longest].span?2:longest;
    const max=e[large].span;
    const [a,b,c]=v;
    const rim=a.rim??b.rim??c.rim;
    const center=point((a.x+b.x+c.x)/3,(a.y+b.y+c.y)/3,rim);
    const mids=e.map(midpoint);
    const hold=point(.6*a.x+.23*b.x+.17*c.x,.6*a.y+.23*b.y+.17*c.y,rim);
    const found=center.s??hold.s??mids.find(m=>m.s)?.s??v.find(p=>p.s)?.s;
    f.fallback=found??fallback??f.fallback;
    if(!center.s||!hold.s||mids.some(m=>!m.s)||v.some(p=>!p.s)){
      // Refine the transition rim, not the entire interior of a missing patch.
      f.missing=true;
      const height=area2(a,b,c)*scale*scale/max;
      f.error=found&&height>.025?max/.1:0;return;
    }
    let isolated=-1;
    if(f.cost===3)isolated=v.findIndex((p,i)=>!same(p.s!,v[(i+1)%3].s!)&&!same(p.s!,v[(i+2)%3].s!));
    let change=f.cost>3;
    const colorScale=options.balanced&&f.cost===1?135:180;
    let worst=0;
    for(let i=0;i<3;i++){
      const p=v[i],q=v[(i+1)%3],m=mids[i];
      const left=same(p.s!,m.s!),right=same(q.s!,m.s!);
      if(!left&&!right||Math.abs((p.s!.band??0)-(q.s!.band??0))>1){
        change=true;break;
      }
      if(!left||!right)continue;
      worst=Math.max(worst,residual(m,p,q,q,.5,.5,0,opacity,colorScale));
    }
    if(!change)for(const p of [center,hold]){
      if(v.every(q=>!same(q.s!,p.s!))){
        change=true;f.inside=p;break;
      }
      if(f.cost===1){
        const err=p===center?residual(p,a,b,c,1/3,1/3,1/3,opacity,colorScale):residual(p,a,b,c,.6,.23,.17,opacity,colorScale);
        // Insert a new interior extremum directly. Otherwise the child
        // quadrature can miss a small peak seen only by the parent.
        if(err>1&&worst<=1)f.inside=p;
        worst=Math.max(worst,err);
      }
    }
    // Only spend the extra rays on large faces that look smooth so far.
    // Rotate both an interior and a near-edge stencil to catch narrow glints.
    if(f.cost===1&&!change&&worst<=1&&max>64)for(const [u,v,w] of largeProbes){
      const p=point(u*a.x+v*b.x+w*c.x,u*a.y+v*b.y+w*c.y,rim);
      if(!p.s){
        f.missing=true;
        f.error=area2(a,b,c)*scale*scale/max>.025?max/.1:0;
        return;
      }
      if(!same(p.s,a.s!)){change=true;f.inside=p;break;}
      worst=Math.max(worst,residual(p,a,b,c,u,v,w,opacity,colorScale));
      if(worst>1){f.inside=p;break;}
    }
    if(!change&&isolated>=0&&!separator(f,isolated))change=true;
    if(f.inside&&area2(a,b,c)<.1*(max/scale)**2)
      f.inside=undefined;
    // Rank faces by their worst residual, but always bisect the longest
    // side to prevent an unbounded cascade of nearly collinear triangles.
    // Only smooth interpolation is eligible for compression. Keep the
    // full refinement criterion at a change of sheet or colour band.
    f.error=change?max/.06:Math.min(worst,max/.08);
  }
  const mixed=(a:Vertex,b:Vertex)=>Number(!!a.s&&!!b.s&&!same(a.s,b.s));
  function add(a:Vertex,b:Vertex,c:Vertex,fallback?:LightSample){
    const v=[a,b,c],e=[edge(a,b),edge(b,c),edge(c,a)];
    const cost=1+mixed(a,b)+mixed(b,c)+mixed(c,a);
    const f:Face={v,e,cost,error:0,split:0,fallback};
    for(const x of e)x.faces.push(f);
    leaves.add(f);total+=cost;
    assess(f);
    if(f.error>1)push(queue,f);
  }
  function retire(f:Face){
    leaves.delete(f);total-=f.cost;
    for(const e of f.e)e.faces.splice(e.faces.indexOf(f),1);
  }
  for(const [a,b,c] of domain.faces)add(vertices[a],vertices[b],vertices[c]);
  while(queue.length&&total<budget){
    const f=pop(queue);
    if(!leaves.has(f))continue;
    if(f.inside){
      const p=f.inside;
      if(total+2+2*f.v.reduce((n,q)=>n+mixed(q,p),0)>budget)continue;
      retire(f);
      for(let i=0;i<3;i++)add(f.v[i],f.v[(i+1)%3],p,f.fallback);
    }else{
      // Propagate to a longer incident edge first. Repeatedly halving a
      // neighbour's shortest side can otherwise collapse a narrow crescent.
      let e=f.e[f.split];
      for(;;){
        const longer=e.faces.find(g=>g.e[g.split].span>1.2*e.span);
        if(!longer)break;
        e=longer.e[longer.split];
      }
      const m=midpoint(e);
      const incident=e.faces.slice();
      let next=total;
      for(const g of incident){
        const c=g.v[(g.e.indexOf(e)+2)%3];
        next+=1+mixed(e.a,m)+mixed(e.b,m)-mixed(e.a,e.b)+2*mixed(m,c);
      }
      if(next>budget)continue;
      if(!incident.includes(f))push(queue,f);
      for(const g of incident)retire(g);
      edges.delete(key(e.a,e.b));
      if(e.boundary){edge(e.a,m).boundary=true;edge(m,e.b).boundary=true;}
      for(const g of incident){
        const i=g.e.indexOf(e),c=g.v[(i+2)%3];
        add(g.v[i],m,c,g.fallback);add(m,g.v[(i+1)%3],c,g.fallback);
      }
    }
  }
  const xy:number[]=[],rgb:number[]=[],indices:number[]=[];
  let alpha:number[]|undefined;
  function vertex(p:Vertex){
    if(p.index===undefined){
      p.index=xy.length/2;
      xy.push(p.x,p.y);rgb.push(...p.s!.rgb);
      const value=p.s!.alpha??opacity;
      if(!alpha&&Math.fround(value)!==Math.fround(opacity))alpha=Array(p.index).fill(opacity);
      alpha?.push(value);
    }
    return p.index;
  }
  function emit(a:Vertex,b:Vertex,c:Vertex){
    if(area2(a,b,c)>0)indices.push(vertex(a),vertex(b),vertex(c));
  }
  function flat(f:Face){
    // Preserve every cut also on the unshaded side. A fan rooted at a
    // triangle corner can otherwise skip a collinear edge intersection.
    const clone=(p:Vertex):Vertex=>({...p,s:f.fallback,index:undefined});
    const v=f.v.map(clone);
    const cuts=f.e.map((e,i)=>total<=budget&&mixed(e.a,e.b)?clone(crossing(e,f.v[i])[0]):undefined);
    const count=cuts.filter(Boolean).length;
    if(!count)return emit(v[0],v[1],v[2]);
    if(count===3){
      for(let i=0;i<3;i++)emit(v[i],cuts[i]!,cuts[(i+2)%3]!);
      return emit(cuts[0]!,cuts[1]!,cuts[2]!);
    }
    const i=cuts.findIndex((p,k)=>!!p&&!cuts[(k+1)%3]),j=(i+1)%3,k=(i+2)%3;
    emit(cuts[i]!,v[j],v[k]);
    if(cuts[k]){
      emit(v[i],cuts[i]!,cuts[k]);emit(cuts[i]!,v[k],cuts[k]);
    }else emit(v[i],cuts[i]!,v[k]);
  }
  let empty=false;
  for(const f of leaves){
    const {v,e}=f;
    if(f.error>1||total>budget)warn(v,over);
    if(!f.fallback){empty=true;warn(v,missing);continue;}
    if(f.missing){
      warn(v,missing);flat(f);continue;
    }
    if(f.cost===1){
      // At a crease without a chart identifier the last subpixel triangles
      // may still straddle two limiting normals. Use their own interior
      // sample instead of inventing a gradient between unrelated sheets.
      const folded=e.some(({a,b})=>{
        const u=a.s!.normal,w=b.s!.normal;
        return u&&w&&Math.abs(u[0]*w[0]+u[1]*w[1]+u[2]*w[2])<.8;
      });
      if(folded)flat(f);else emit(v[0],v[1],v[2]);
      continue;
    }
    if(f.cost!==3||total>budget){flat(f);continue;}
    const i=v.findIndex((a,k)=>!same(a.s!,v[(k+1)%3].s!)&&!same(a.s!,v[(k+2)%3].s!));
    const j=(i+1)%3,k=(i+2)%3;
    const [p,r]=crossing(e[i],v[i]),[q,s]=crossing(e[k],v[i]);
    emit(v[i],p,q);emit(r,v[j],v[k]);emit(r,v[k],s);
  }
  if(stats){
    stats.samples+=calls;stats.triangles+=indices.length/3;stats.refinementMs+=performance.now()-ready;
  }
  for(const [reason,bounds] of warnings)
    issue(bounds,reason+', 涉及 '+Number(areas.get(reason)!.toPrecision(4))+' 参考 px²');
  if(empty||!indices.length)return;
  return {xy:new Float64Array(xy),rgb:new Float32Array(rgb),indices:new Uint32Array(indices),
    ...alpha&&{alpha:new Float32Array(alpha)}};
}
