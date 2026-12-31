import type {GeometryValue,HomogeneousInput,KernelPort,ParameterTerm,SurfaceRegion,ToolSpecification} from '@projective3d/contracts';
import {coefficient,compute,difference,displayVertices,divide,encode,fraction,guarded,parameterAtlas,
  plus,projectiveSeam,Ring,surfaceCell,surfaceResolution,surfaceTriangle,times,type Rational as Q} from '@projective3d/library';
import type {Metrics} from './index.ts';

const axes=[0,1,2];
const sumQ=(a:Q[])=>a.reduce(plus);
function inverse(g:Q[][]){
  const adj=axes.map(i=>axes.map(j=>{
    const a=g[(j+1)%3],b=g[(j+2)%3],c=(i+1)%3,d=(i+2)%3;
    return difference(times(a[c],b[d]),times(a[d],b[c]));
  }));
  const det=sumQ(g[0].map((x,i)=>times(x,adj[i][0])));
  return adj.map(row=>row.map(x=>divide(x,det)));
}

// E has columns B-A,C-A,D-A. In the direction U=E t the barycentric
// velocities are (-sum t,t) and the three independent gradients are E^-T.
function exactMap(frame:readonly HomogeneousInput[],{gram,edges}:Metrics){
  // A common scale in the metric cancels out of the barycentric contact.
  const regular=edges.every(e=>e.length.squared===edges[0].length.squared);
  if(!regular&&gram.some(row=>row.some(x=>!/^[-+]?\d+(?:\/\d+)?$/.test(x))))return;
  const G=gram.map((row,i)=>row.map((x,j)=>regular?fraction(i===j?2n:1n):coefficient(x)));
  const H=inverse(G),q=[sumQ(H.flat()),...axes.map(i=>H[i][i])];
  const r=new Ring(['u','v','w']);
  type P=ReturnType<Ring['parse']>;
  const sum=(a:P[])=>a.reduce((x,y)=>r.sum(x,y));
  const mul=(a:P[])=>a.reduce((x,y)=>r.mul(x,y));
  const linear=(row:Q[],p:P[])=>sum(row.map((x,i)=>r.scale(p[i],x)));
  const t=axes.map(i=>r.variable(i)),u=[r.scale(sum(t),fraction(-1n)),...t];
  const B=q.map((x,i)=>r.scale(mul(u.filter((_,j)=>j!==i)),x));
  // Relative to A the pedal plane has support N/C. The constant term
  // -product(u) comes from U.(P-F_i), the same for all four feet.
  const C=sum(B),N=r.sub(sum(G.map((row,i)=>r.mul(linear(row,t),B[i+1]))),mul(u));
  const gradient=axes.map(i=>r.sub(r.mul(C,r.derivative(N,i)),r.mul(N,r.derivative(C,i))));
  const bary=H.map(row=>linear(row,gradient));
  const weights=[r.sub(r.mul(C,C),sum(bary)),...bary];
  // All four components have degree six. Keep the original common zeros
  // at C=N=0, including the six edge directions, when taking w=1.
  const terms=(p:P)=>Array.from(p.values(),({powers,value}):ParameterTerm=>({
    powers:[powers[0],powers[1]],coefficient:encode(value)
  }));
  const map:GeometryValue['parameterMap']={field:'C',homogeneous:'tetrahedron',frame,variables:['u','v'],
    polynomials:weights.map(terms),realPlotRanges:['-1','1','-1','1']};
  return {map,sources:B.map(terms)};
}

const dot=(x:number[],y:number[])=>x[0]*y[0]+x[1]*y[1]+x[2]*y[2];
const cross=([x,y,z]:number[],[a,b,c]:number[])=>[y*c-z*b,z*a-x*c,x*b-y*a];
function contact(frame:readonly HomogeneousInput[],kernel:KernelPort,domain?:readonly SurfaceRegion[]){
  const [origin,...vertices]=displayVertices(frame,kernel);
  const E=vertices.map(p=>p.map((x,i)=>x-origin[i]));
  const cof=axes.map(i=>cross(E[(i+1)%3],E[(i+2)%3])),det=dot(E[0],cof[0]);
  if(!det||!Number.isFinite(det))throw new Error('标架超出预览精度');
  const dual=cof.map(row=>row.map(x=>x/det));
  for(const i of axes)for(const j of axes)
    if(!(Math.abs(dot(E[i],dual[j])-Number(i===j))<=1e-10))throw new Error('标架超出预览精度');
  const g0=axes.map(i=>dual[0][i]+dual[1][i]+dual[2][i]);
  const q0=dot(g0,g0),q=dual.map(row=>dot(row,row)),G=E.map(row=>E.map(v=>dot(row,v)));
  const tolerance=512*Number.EPSILON*(q0+q[0]+q[1]+q[2]);
  const a=[0,0,0],b=[0,0,0],grad=[0,0,0];
  // In each chart P=A+E b/C is the pedal source, not the contact.
  // Filter chart samples independently, before welding chart seams.
  const tests=domain?.flatMap(region=>region.preview.map(clip=>({clip,closed:region.closed})));
  function admitted(C:number){
    const coord=(j:number)=>origin[j]+(E[0][j]*b[0]+E[1][j]*b[1]+E[2][j]*b[2])/C;
    const x=coord(0),y=coord(1),z=coord(2);
    for(const {clip,closed} of tests!){
      const v=clip.shape==='plane'?clip.normal[0]*x+clip.normal[1]*y+clip.normal[2]*z-clip.offset:
        (clip.outside?-1:1)*(clip.radius**2-(x-clip.center[0])**2-(y-clip.center[1])**2-(z-clip.center[2])**2);
      if(!(closed?v>=0:v>0))return false;
    }
    return true;
  }
  function chart(pivot:number){
    const [i,j]=axes.filter(x=>x!==pivot);
    const t=[0,0,0];
    t[pivot]=1;
    // C has degree at most two in each chart variable. Convert its
    // values on a 3x3 stencil into tensor-product Bernstein coefficients.
    // Requiring one strict sign on the whole cell rejects crossings,
    // tangencies and base points even though the map's weight C² is even.
    function cubic(x:number,y:number){
      return q0*x*y-(1+x+y)*(q[i]*y+q[j]*x+q[pivot]*x*y);
    }
    function clear(x:number,y:number,s:number,h:number){
      const u=(x+s)/2,v=(y+h)/2;
      const A=cubic(x,y),B=cubic(x,h),C=cubic(s,y),D=cubic(s,h);
      const left=2*cubic(x,v)-(A+B)/2,right=2*cubic(s,v)-(C+D)/2;
      const low=2*cubic(u,y)-(A+C)/2,high=2*cubic(u,h)-(B+D)/2;
      const middle=4*cubic(u,v)-(A+B+C+D)/4-(left+right+low+high)/2;
      return Math.min(A,B,C,D,left,right,low,high,middle)>tolerance||
        Math.max(A,B,C,D,left,right,low,high,middle)<-tolerance;
    }
    function point(x:number,y:number,out:number[],offset:number,radius:number){
      t[i]=x;t[j]=y;
      const z=-1-x-y,C=cubic(x,y);
      if(!(Math.abs(C)>tolerance))return false;
      for(let k=0;k<3;k++){
        a[k]=dot(G[k],t);
        b[k]=q[k]*z*t[(k+1)%3]*t[(k+2)%3];
      }
      if(tests&&!admitted(C))return false;
      const support=(dot(a,b)-z*x*y)/C;
      for(let k=0;k<3;k++){
        const l=(k+1)%3,m=(k+2)%3,w=t[l]*t[m],v=z-t[k];
        const dc=(q0-q[k])*w+v*(q[l]*t[m]+q[m]*t[l]);
        const dn=dot(G[k],b)-q[k]*a[k]*w+v*(q[l]*a[l]*t[m]+q[m]*a[m]*t[l]-w);
        grad[k]=(dn-support*dc)/C;
      }
      for(let k=0;k<3;k++){
        const c=origin[k]+grad[0]*dual[0][k]+grad[1]*dual[1][k]+grad[2]*dual[2][k];
        if(!(Math.abs(c)<=radius))return false;
        out[offset+k]=c;
      }
      return true;
    }
    return {clear,point};
  }
  return chart;
}

// Only the border triangles need clipping. Cache each interpolant by
// source edge so a visible branch ends on the box without a sawtooth rim.
function clipBorder(v:number[],border:number[],indices:number[],radius:number){
  const cuts=Array.from({length:6},()=>new Map<number,number>());
  for(let k=0;k<border.length;k+=3){
    let polygon=border.slice(k,k+3);
    for(let plane=0;plane<6&&polygon.length;plane++){
      const axis=plane>>1,sign=plane%2?1:-1;
      const distance=(i:number)=>radius-sign*v[3*i+axis];
      if(polygon.every(i=>distance(i)>=0))continue;
      const next:number[]=[];
      for(let j=0;j<polygon.length;j++){
        const a=polygon[j],b=polygon[(j+1)%polygon.length],x=distance(a),y=distance(b);
        if(x>=0)next.push(a);
        if(x*y>=0)continue;
        const key=Math.min(a,b)*2**26+Math.max(a,b);
        let id=cuts[plane].get(key);
        if(id===undefined){
          id=v.length/3;
          cuts[plane].set(key,id);
          const t=x/(x-y);
          for(let l=0;l<3;l++)v.push(l===axis?sign*radius:v[3*a+l]+t*(v[3*b+l]-v[3*a+l]));
        }
        next.push(id);
      }
      polygon=next;
    }
    for(let j=2;j<polygon.length;j++)surfaceTriangle(indices,v,polygon[0],polygon[j-1],polygon[j]);
  }
}

function sample(frame:readonly HomogeneousInput[],kernel:KernelPort,n:number,radius:number,domain?:readonly SurfaceRegion[]){
  // Use integer coordinates on a common dyadic lattice. A cell cut by
  // C=0 can still contain a small, perfectly finite piece of the envelope.
  const chart=contact(frame,kernel,domain),atlas=parameterAtlas(),step=256,N=n*step,stride=N+1;
  let emitted=false;
  const coord=(i:number)=>(2*i-N)/N;
  const seams=new Set<string>();
  const patches=axes.map(pivot=>{
    const {point,clear}=chart(pivot),seam=projectiveSeam(pivot,true,N);
    const vertices:number[]=[],keys:number[]=[],leaves:number[]=[],mid=[0,0,0];
    const ids=new Map<number,number>();
    let budget=2*n*n;
    const extent=(id:number)=>Math.max(Math.abs(vertices[3*id]),Math.abs(vertices[3*id+1]),Math.abs(vertices[3*id+2]));
    const near=(id:number)=>id>=0&&extent(id)<=1.25*radius;
    function vertex(key:number){
      const known=ids.get(key);
      if(known!==undefined)return known;
      const i=Math.floor(key/stride),j=key%stride,offset=vertices.length;
      if(!point(coord(i),coord(j),vertices,offset,2*radius)){
        vertices.length=offset;ids.set(key,-1);return -1;
      }
      const id=keys.push(key)-1;
      ids.set(key,id);
      const edge=seam(key);
      if(edge){seams.add(edge.key);if(edge.opposite)seams.add(edge.opposite);}
      return id;
    }
    function visit(i:number,j:number,w:number){
      const k=i*stride+j,l=k+stride*w;
      const a=vertex(k),b=vertex(l),c=vertex(k+w),d=vertex(l+w);
      const x=coord(i),y=coord(j),s=coord(i+w),h=coord(j+w);
      const center=point((x+s)/2,(y+h)/2,mid,0,2*radius);
      if(!center&&Math.max(a,b,c,d)<0)return;
      const finite=center&&Math.min(a,b,c,d)>=0;
      if(!finite){
        // Avoid refining the outer safety box when none of the finite
        // probes comes near the visible volume.
        if(!near(a)&&!near(b)&&!near(c)&&!near(d)&&
          !(center&&Math.max(Math.abs(mid[0]),Math.abs(mid[1]),Math.abs(mid[2]))<=1.25*radius))return;
      }
      if(finite&&clear(x,y,s,h)){
        let span=0,error=0;
        for(let axis=0;axis<3;axis++){
          const p=vertices[3*a+axis],q=vertices[3*b+axis],r=vertices[3*c+axis],t=vertices[3*d+axis];
          const lo=Math.min(p,q,r,t,mid[axis]),hi=Math.max(p,q,r,t,mid[axis]);
          if(hi< -radius||lo>radius)return;
          span=Math.max(span,hi-lo);
          error=Math.max(error,Math.abs(mid[axis]-(p+q+r+t)/4));
        }
        const terminal=w===1||budget===0;
        if(span<=radius/2&&error<=radius/50||terminal&&span<=radius&&error<=radius/8){
          leaves.push(k,w,mid[0],mid[1],mid[2]);
          return;
        }
      }
      if(w<=1||budget<=0)return;
      budget--;
      const m=w/2;
      visit(i,j,m);visit(i+m,j,m);visit(i,j+m,m);visit(i+m,j+m,m);
    }
    for(let i=0;i<N;i+=step)for(let j=0;j<N;j+=step)visit(i,j,step);
    return ()=>{
      // A coarser neighbour must reuse every finer edge vertex, also
      // across charts. Fan only the cells with such hanging nodes.
      const split=(k:number)=>{
        const id=ids.get(k);
        if(id!==undefined)return id>=0;
        const boundary=seam(k);
        return boundary&&seams.has(boundary.key)&&vertex(k)>=0;
      };
      const indices:number[]=[],border:number[]=[],ring:number[]=[];
      function edge(k:number,l:number,w:number){
        if(w>1){
          const m=(k+l)/2;
          if(split(m)){edge(k,m,w/2);edge(m,l,w/2);return;}
        }
        ring.push(ids.get(k)!);
      }
      for(let i=0;i<leaves.length;i+=5){
        const k=leaves[i],w=leaves[i+1],l=k+stride*w;
        ring.length=0;
        edge(k,l,w);edge(l,l+w,w);edge(l+w,k+w,w);edge(k+w,k,w);
        const x=leaves[i+2],y=leaves[i+3],z=leaves[i+4];
        const inside=ring.every(j=>extent(j)<=radius);
        const dst=inside&&Math.max(Math.abs(x),Math.abs(y),Math.abs(z))<=radius?indices:border;
        if(ring.length===4)surfaceCell(dst,vertices,ring[0],ring[1],x,y,z,ring[3],ring[2]);
        else{
          const center=vertices.length/3;
          vertices.push(x,y,z);keys.push(-1);
          for(let j=0;j<ring.length;j++)surfaceTriangle(dst,vertices,center,ring[j],ring[(j+1)%ring.length]);
        }
      }
      clipBorder(vertices,border,indices,radius);
      emitted||=indices.length>0;
      atlas.append({vertices,indices,normals:[],limited:budget===0},id=>keys[id]>=0?seam(keys[id]):undefined,3,pivot===1);
    };
  });
  for(const emit of patches)emit();
  if(domain&&!emitted)return {vertices:[],indices:[],normals:[],samplingRadius:radius};
  return {...atlas.finish(),samplingRadius:radius};
}

export const resampleSimsonEnvelope:NonNullable<ToolSpecification['resample']>=(d,value,kernel)=>{
  try{
    const radius=Math.min(1e8,d.appearance?.bounds??4);
    const {frame,sourceDomain}=value.simsonEnvelope!;
    if(sourceDomain?.some(r=>!r.preview.length))throw new Error('生成域超出预览范围');
    const sampledMap=sample(frame,kernel,surfaceResolution(d,72),radius,sourceDomain);
    return {status:'valid',value,display:[],sampledMap,...!sampledMap.indices.length&&{displayReason:'未采到生成域内的有限包络片'}};
  }catch(error){
    return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};
  }
};

export const simsonEnvelope:ToolSpecification['evaluate']=guarded((d,[tetra],kernel)=>{
  const sourceDomain=tetra.regionDomain;
  if(tetra.kind==='surface'&&(!sourceDomain||!tetra.isogonalSurface?.infinity))
    return {status:'invalid',reason:'请选择已限制数学区域的 Simson-Wallace 曲面'};
  const frame=tetra.isogonalSurface?.frame??tetra.points;
  const metric=compute(kernel,{protocolVersion:1,op:'construct',tool:'TetraMetrics',points:frame}) as Metrics;
  let exact:ReturnType<typeof exactMap>;
  try{exact=exactMap(frame,metric);}
  catch(error){return {status:'unsupported',reason:error instanceof Error?error.message:String(error)};}
  const value:GeometryValue={kind:'surface',points:[],simsonEnvelope:{frame,
    ...sourceDomain&&{sourceDomain,sources:exact?.sources}},parameterMap:exact?.map};
  return resampleSimsonEnvelope(d,value,kernel);
});
