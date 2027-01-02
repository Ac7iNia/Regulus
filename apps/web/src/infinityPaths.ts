import {conicPreview} from '@projective3d/library';
import {roots} from '@projective3d/render/polynomial-ray';

type XY=[number,number];
type Term={powers:readonly number[];coefficient:number};
type Box={left:number;right:number;bottom:number;top:number};
type Drawing={paths:XY[][];points:XY[];edge:XY[];wholeEdge:boolean};
const near=1e-12;
const inside=([u,v]:XY)=>Math.max(Math.abs(u),Math.abs(v))<=1+near;

// Display only. Each entry [i][j] represents u^i v^j t^(degree-i-j).
// Accumulate the absolute contributions separately to suppress cancellation
// from a rotated basis without discarding a small non-cancelling coefficient.
function transform(terms:readonly Term[],basis:readonly (readonly number[])[],degree:number,scale:number){
  const matrix=()=>Array.from({length:degree+1},()=>Array<number>(degree+1).fill(0));
  const p=matrix(),mass=matrix(),m=matrix();
  for(const {coefficient,powers} of terms){
    if(!coefficient)continue;
    m[0][0]=coefficient/scale;
    let n=0;
    for(let k=0;k<3;k++)for(let h=0;h<powers[k];h++){
      const x=basis[0][k],y=basis[1][k],z=basis[2][k];
      n++;
      for(let i=n;i>=0;i--)for(let j=n-i;j>=0;j--)
        m[i][j]=(i?m[i-1][j]*x:0)+(j?m[i][j-1]*y:0)+(i+j<n?m[i][j]*z:0);
    }
    for(let i=0;i<=degree;i++)for(let j=0;j<=degree-i;j++){
      p[i][j]+=m[i][j];mass[i][j]+=Math.abs(m[i][j]);
    }
  }
  for(let i=0;i<=degree;i++)for(let j=0;j<=degree-i;j++)
    if(Math.abs(p[i][j])<=near*mass[i][j])p[i][j]=0;
  return p;
}

// A rotated multiple root can split or disappear in binary64. Recheck
// stationary contacts against the scale of the univariate restriction.
function hits(p:number[]){
  const result=roots(p,-1,1);
  if(p.length<3)return result;
  const tolerance=64*Number.EPSILON*Math.max(...p.map(Math.abs));
  for(const s of roots(p.slice(1).map((a,i)=>a*(i+1)),-1,1)){
    if(Math.abs(evaluate(p,s))>tolerance)continue;
    for(let i=result.length-1;i>=0;i--)if(Math.abs(result[i]-s)<1e-6)result.splice(i,1);
    result.push(s);
  }
  return result;
}

// Two bounded charts of RP1 avoid both huge slopes and missing vertical roots.
function directions(form:number[]){
  const edge:XY[]=[];
  for(const swap of [false,true])for(const s of hits(swap?[...form].reverse():form.slice())){
    const r=Math.hypot(1,s),x=(swap?1:s)/r,y=(swap?s:1)/r;
    if(!edge.some(([a,b])=>Math.abs(a*y-b*x)<1e-9))edge.push([x,y]);
  }
  return edge;
}

// Diagonalize the quadratic part in the normalized visible square. The
// existing analytic sampler clips each branch before tessellation.
function conic(p:number[][],out:Drawing){
  const a=p[2][0],b=p[1][1]/2,c=p[0][2],d=p[1][0]/2,e=p[0][1]/2,f=p[0][0];
  const angle=Math.atan2(2*b,a-c)/2+(a+c<0?Math.PI/2:0);
  const co=Math.cos(angle),si=Math.sin(angle);
  const l=a*co*co+2*b*co*si+c*si*si;
  const m=(a*c-b*b)/l;
  const h=d*co+e*si,k=e*co-d*si;
  const central=Math.abs(m)>near*Math.abs(l);
  const u=-h/l,v=central?-k/m:0;
  const level=f+h*u+k*v;
  const zero=Math.abs(level)<=near*(Math.abs(f)+Math.abs(h*u)+Math.abs(k*v));
  const parabola=!central&&Math.abs(k)>near*Math.hypot(d,e);
  const rank=central?(zero?2:3):parabola?3:zero?1:2;
  const result=conicPreview({kind:'curve',points:[],approximate:true,
    conic:{rank,affineRank:central?2:1,axes:[0,1,3]},
    previewConic:{origin:[co*u-si*v,si*u+co*v,0],x:[co,si,0],y:[-si,co,0],scale:1,
      a:l,c:central?m:0,e:parabola?k:0,f:zero?0:level}},112,1);
  if(result.status!=='valid')return;
  for(const [x,y] of result.display??[])out.points.push([x,y]);
  if(!result.sampledMap)return;
  const {vertices,indices}=result.sampledMap;
  const at=(i:number):XY=>[vertices[3*i],vertices[3*i+1]];
  for(let i=0;i<indices.length;i+=2){
    const x=at(indices[i]),y=at(indices[i+1]),path=out.paths.at(-1),last=path?.at(-1);
    if(path&&last&&Math.hypot(x[0]-last[0],x[1]-last[1])<near)path.push(y);
    else out.paths.push([x,y]);
  }
}

function line(out:Drawing,a:number,b:number,c:number){
  const ends:XY[]=[];
  function add(p:XY){
    if(inside(p)&&!ends.some(([x,y])=>Math.hypot(p[0]-x,p[1]-y)<near))ends.push(p);
  }
  for(const t of [-1,1]){
    if(b)add([t,-(a*t+c)/b]);
    if(a)add([-(b*t+c)/a,t]);
  }
  if(ends.length===2)out.paths.push(ends);
}

function evaluate(p:number[],x:number){
  let z=0;
  for(let i=p.length-1;i>=0;i--)z=z*x+p[i];
  return z;
}

function value(p:number[][],x:number,y:number){
  let z=0;
  for(let i=p.length-1;i>=0;i--)z=z*x+evaluate(p[i],y);
  return z;
}

// Isolated points need not meet a single grid line. Seek stationary zeros
// from local minima of |F|, excluding saddle points and repeated arcs.
function isolated(p:number[][],out:Drawing){
  const dx=(f:number[][])=>f.slice(1).map((row,i)=>row.map(c=>c*(i+1)));
  const dy=(f:number[][])=>f.map(row=>row.slice(1).map((c,j)=>c*(j+1)));
  const u=dx(p),v=dy(p),uu=dx(u),uv=dy(u),vv=dy(v);
  const n=20,at=(i:number)=>2*i/n-1;
  const samples=Array.from({length:n+1},(_,i)=>Array.from({length:n+1},(_,j)=>Math.abs(value(p,at(i),at(j)))));
  for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){
    const z=samples[i][j];
    if(z>samples[i-1]?.[j]||z>samples[i+1]?.[j]||z>samples[i][j-1]||z>samples[i][j+1])continue;
    let x=at(i),y=at(j);
    for(let k=0;k<24;k++){
      const a=value(uu,x,y),b=value(uv,x,y),c=value(vv,x,y),det=a*c-b*b;
      if(!(det>near*(a*a+c*c)))break;
      const d=value(u,x,y),e=value(v,x,y);
      const h=(c*d-b*e)/det,l=(a*e-b*d)/det;
      x-=h;y-=l;
      if(!inside([x,y]))break;
      if(Math.hypot(h,l)>1e-10)continue;
      const mass=value(p.map(row=>row.map(Math.abs)),Math.abs(x),Math.abs(y));
      if(Math.abs(value(p,x,y))<=near*mass&&!out.points.some(([s,t])=>Math.hypot(s-x,t-y)<1e-7))
        out.points.push([x,y]);
      break;
    }
  }
}

// Solve on the grid lines themselves. Sign-change marching squares alone
// would miss an even factor. A hit is shared by the cells on either side.
function trace(p:number[][],out:Drawing){
  // Coprime grid dimensions keep the diagonals off interior grid vertices.
  const nx=p.length>10?49:97,ny=nx+2;
  const cells=new Map<number,XY[]>(),links=new Map<XY,XY[]>();
  function cell(i:number,j:number,q:XY){
    if(i<0||i>=nx||j<0||j>=ny)return;
    const key=i*ny+j;
    const hits=cells.get(key);
    if(hits)hits.push(q);else cells.set(key,[q]);
  }
  for(const swap of [false,true]){
    const rows=swap?p.map((_,i)=>p.map(row=>row[i])):p;
    const n=swap?nx:ny,m=swap?ny:nx;
    for(let j=0;j<=n;j++){
      const t=2*j/n-1;
      const cuts=hits(rows.map(row=>evaluate(row,t)));
      for(const s of cuts){
        if(swap&&(j===0||j===n)&&Math.abs(s)===1)continue;
        const i=Math.min(m-1,Math.floor((s+1)*m/2));
        const q:XY=swap?[t,s]:[s,t];
        if(swap){cell(j-1,i,q);cell(j,i,q);}
        else {cell(i,j-1,q);cell(i,j,q);}
        links.set(q,[]);
      }
    }
  }
  function connect(q:XY,r:XY){
    links.get(q)!.push(r);links.get(r)!.push(q);
  }
  for(const hits of cells.values())while(hits.length>=2){
    if(hits.length===3){
      const ends=hits.filter(([x,y])=>Math.abs(x)===1||Math.abs(y)===1);
      if(ends.length===1){
        for(const q of hits)if(q!==ends[0])connect(q,ends[0]);
        break;
      }
    }
    const q=hits.pop()!;
    let best=0,residual=Infinity;
    if(hits.length>1)for(let i=0;i<hits.length;i++){
      const r=hits[i],error=Math.abs(value(p,(r[0]+q[0])/2,(r[1]+q[1])/2));
      if(error<residual){best=i;residual=error;}
    }
    const r=hits.splice(best,1)[0];
    connect(q,r);
  }
  for(const count of [1,2])for(const [start,adjacent] of links){
    if(adjacent.length!==count)continue;
    const path=[start];
    let current=start;
    while(links.has(current)){
      const next=links.get(current)!.find(q=>q!==path.at(-2));
      links.delete(current);
      if(!next)break;
      path.push(next===start?[...start]:next);current=next;
    }
    out.paths.push(path);
  }
  isolated(p,out);
}

export function infinityPaths(terms:readonly Term[],basis:readonly (readonly number[])[],box:Box):Drawing{
  const out:Drawing={paths:[],points:[],edge:[],wholeEdge:false};
  const {left,right,bottom,top}=box;
  const x=(left+right)/2,y=(bottom+top)/2,w=(right-left)/2,h=(top-bottom)/2;
  const degree=terms[0]?.powers.slice(0,3).reduce((a,b)=>a+b,0);
  // Bound the cost of dense basis expansion and derivative-root subdivision.
  if(!degree||degree>24||!(w>0&&h>0)||![x,y,w,h].every(Number.isFinite)||
    basis.length!==3||basis.some(row=>row.length<3||!row.every(Number.isFinite)))return out;
  let scale=0;
  for(const {coefficient,powers} of terms){
    if(powers.length<3||powers.some(t=>!Number.isInteger(t)||t<0)||powers[0]+powers[1]+powers[2]!==degree||
      powers.slice(3).some(Boolean))return out;
    scale=Math.max(scale,Math.abs(coefficient));
  }
  if(!scale||!Number.isFinite(scale))return out;
  const local=transform(terms,basis,degree,scale);
  if(!local.some(row=>row.some(Boolean))||local.some(row=>!row.every(Number.isFinite)))return out;
  const form=local.map((row,i)=>row[degree-i]);
  out.wholeEdge=form.every(z=>!z);
  if(!out.wholeEdge)out.edge=directions(form);
  let lo=degree,hi=0;
  for(let i=0;i<=degree;i++)for(let j=0;j<=degree-i;j++)if(local[i][j]){
    lo=Math.min(lo,i+j);hi=Math.max(hi,i+j);
  }
  if(!hi)return out;
  if(lo===hi){
    // A binary form is a pencil through the chart origin, possibly with
    // only conjugate factors and therefore a single real point.
    const lines=hi===degree?out.edge:directions(local.slice(0,hi+1).map((row,i)=>row[hi-i]));
    for(const [a,b] of lines)line(out,b*w,-a*h,b*x-a*y);
    if(!lines.length&&inside([-x/w,-y/h]))out.points.push([-x/w,-y/h]);
  }else{
    const [u,v,t]=basis;
    const p=transform(terms,[u.map(a=>w*a),v.map(a=>h*a),t.map((a,i)=>a+x*u[i]+y*v[i])],degree,scale);
    if(p.some(row=>!row.every(Number.isFinite)))return out;
    if(hi===1)line(out,p[1][0],p[0][1],p[0][0]);
    else if(hi===2)conic(p,out);
    else trace(p,out);
  }
  function restore(q:XY){q[0]=x+w*q[0];q[1]=y+h*q[1];}
  out.paths.forEach(path=>path.forEach(restore));
  out.points.forEach(restore);
  return out;
}
