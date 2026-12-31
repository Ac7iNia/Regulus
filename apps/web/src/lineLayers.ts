import type {LineFamilyData as Family} from '@projective3d/contracts';
import type {CardData} from './lineStudy.ts';
import type {Dot,Row} from './lineSpaceMath.ts';
import {chartEquations,coordinates,inChart} from './lineAtlas.ts';

type Stroke={points:(Dot|undefined)[]};
export type Layer={f:Family;chart?:Row[]};
export const hitColor='#de4c74';

// In a special chart every extra condition is e+b*x+c*y+d*t+a*x*y=0.
// All clipping, tolerances and interpolation here are for display only.
const extent=(p:Dot)=>Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z));
const between=(p:Dot,q:Dot,u:number)=>({x:p.x+(q.x-p.x)*u,y:p.y+(q.y-p.y)*u,z:p.z+(q.z-p.z)*u});
const distance=(a:Dot,b:Dot)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y),Math.abs(a.z-b.z));
const eliminate=(u:Row,v:Row,k:number)=>u.map((x,i)=>x*v[k]-v[i]*u[k]);
// A plane or pencil at infinity can acquire a nonzero (roundoff-sized)
// denominator. Check the original restrictions before emitting a component.
function onSection(rows:Row[],{x,y,z}:Dot,general=false){
  const q=general?z*z-x*x-y*y:x*y;
  return rows.every(([e,b,c,d,a])=>Math.abs(e+b*x+c*y+d*z+a*q)<=
    1e-9*(1+Math.abs(b*x)+Math.abs(c*y)+Math.abs(d*z)+Math.abs(a*q)));
}
// For a split bilinear, x is a common root of b*x+e and a*x+c.
// Use the larger pivot, since a whole factor may be at infinity.
function branches(e:number,b:number,c:number,a:number){
  const root=(i:number,j:number)=>Math.abs(a)>Math.abs(i)?-j/a:i?-e/i:undefined;
  return [root(b,c),root(c,b)];
}
function roots(a:number,b:number,c:number){
  if(!a)return b?[-c/b]:[];
  const d=b*b-4*a*c;
  if(d<0)return [];
  if(!d)return [-b/(2*a)];
  const h=-.5*(b+Math.sign(b||1)*Math.sqrt(d));
  return [h/a,c/h];
}

// Along each interval the active clipping edges stay fixed. Refine the two
// ends of the ruling together, so steep sections have no missing strips.
type Chord=[Dot,Dot];
function sweep(r:number,events:number[],at:(x:number)=>Chord|undefined,emit:(strip:Chord[])=>void,bound=r,pixels=0){
  const tolerance=pixels>0?Math.min(r/1000,.1/pixels):r/1000;
  const cuts=[-bound,...events.filter(x=>Math.abs(x)<bound),bound].sort((a,b)=>a-b);
  const visible=(s?:Chord)=>s&&s.every(p=>extent(p)<=r*(1+1e-9));
  let strip:Chord[]=[];
  function flush(){
    if(strip.length>1)emit(strip);
    strip=[];
  }
  function refine(a:number,b:number,left:Chord,right:Chord,depth:number){
    const mid=(a+b)/2;
    if(depth<52&&mid>a&&mid<b&&strip.length<(pixels?4096:256)){
      const s=at(mid);
      if(s&&visible(s)&&s.some((p,i)=>distance(left[i],right[i])>r/10||
        distance(p,between(left[i],right[i],.5))>tolerance)){
        refine(a,mid,left,s,depth+1);
        refine(mid,b,s,right,depth+1);
        return;
      }
    }
    strip.push(right);
  }
  for(let i=1;i<cuts.length;i++){
    const a=cuts[i-1],b=cuts[i];
    if(a===b)continue;
    const left=at(a),right=at(b);
    if(!left||!right||!visible(left)||!visible(right)||!visible(at((a+b)/2))){flush();continue;}
    if(!strip.length)strip.push(left);
    refine(a,b,left,right,0);
  }
  flush();
}

function ruledSurface([e,b,c,d,a]:Row,r:number,emit:(strip:Chord[])=>void){
  // At fixed x, clip (c+a*x)y+d*t=-(e+b*x) to the square. The active
  // edge changes only at a corner, even if the visible x interval is tiny.
  const events=[-c/a];
  for(const y of [-r,r])for(const z of [-r,r])events.push(-(e+c*y+d*z)/(b+a*y));
  sweep(r,events,x=>{
    const h=c+a*x,k=-e-b*x;
    if(!d){
      if(!h)return;
      return [{x,y:k/h,z:-r},{x,y:k/h,z:r}];
    }
    function end(y:number){
      const z=(k-h*y)/d;
      if(Math.abs(z)<=r||!h)return {x,y,z};
      const t=Math.sign(z)*r;
      return {x,y:(k-d*t)/h,z:t};
    }
    return [end(-r),end(r)];
  },emit);
}

type Straight=(p:Row,v:Row)=>void;
function sectionCurve(base:CardData,{f,chart}:Layer,r:number,strokes:Stroke[],dots:Dot[],pixels:number){
  const rows=chartEquations(base,f);
  const general=base.family.type==='complex';
  // Clip an affine pencil without sampling an arbitrarily scaled RP1.
  function straight(p:Row,v:Row){
    let lo=-Infinity,hi=Infinity;
    for(let i=0;i<3;i++){
      if(!v[i]){
        if(Math.abs(p[i])>r*(1+1e-10))return;
        continue;
      }
      const a=(-r-p[i])/v[i],b=(r-p[i])/v[i];
      lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
    }
    const at=(t:number)=>({x:p[0]+v[0]*t,y:p[1]+v[1]*t,z:p[2]+v[2]*t});
    const points=[at(lo),at(hi)];
    if(lo<hi&&points.every(p=>extent(p)<=r*(1+1e-9)&&onSection(rows,p,general)))strokes.push({points});
  }
  if(f.type==='pencil'){
    const cols=chart??f.preview?.basis;
    if(!base.chart||!cols)return;
    let [u,v]=cols.map(col=>coordinates(base.chart!,col));
    if(!u||!v)return;
    if(Math.abs(u[0])<Math.abs(v[0]))[u,v]=[v,u];
    if(u[0])straight(u.slice(1,4).map(x=>x/u[0]),eliminate(v,u,0).slice(1,4));
    return;
  }
  let [u,v]=rows;
  if(!u||!v)return;
  if(general)return generalCurve(rows,f,r,straight,strokes,dots,pixels);
  if(Math.abs(u[3])<Math.abs(v[3]))[u,v]=[v,u];
  // Cancellation in a tilted axial frame can leave a tiny height coefficient.
  // Ignore it only below the endpoint residual budget over the entire box.
  if(!u[3]||f.rank!==3&&Math.abs(u[3])*Math.max(1,r)<1e-10){
    // Both equations omit t. Solve a line against a bilinear in (x,y).
    // A real root contributes a whole vertical pencil, even at a double root.
    if(Math.abs(u[4])<Math.abs(v[4]))[u,v]=[v,u];
    let [e,b,c,,a]=u,[E,B,C]=a?eliminate(v,u,4):v;
    const swap=Math.abs(B)>Math.abs(C);
    if(swap){[B,C]=[C,B];[b,c]=[c,b];}
    if(!C)return;
    const A=-a*B,D=b*C-c*B-a*E,F=e*C-c*E;
    if(f.inertia&&f.rank===2&&!Math.min(f.inertia[0],f.inertia[1]))return;
    for(const x of f.rank===1?(A?[-D/(2*A)]:[]):roots(A,D,F)){
      const y=-(E+B*x)/C;
      straight(swap?[y,x,0]:[x,y,0],[0,0,1]);
    }
    return;
  }
  let [e,b,c,d,a]=u,[E,B,C,,A]=eliminate(v,u,3);
  if(f.rank===2){
    // Each component lifts to its own straight line.
    const [x,y]=branches(E,B,C,A);
    if(x!==undefined)straight([x,0,-(e+b*x)/d],[0,1,-(c+a*x)/d]);
    if(y!==undefined)straight([0,y,-(e+c*y)/d],[1,0,-(b+a*y)/d]);
    return;
  }
  const swap=Math.abs(B)>Math.abs(C);
  if(swap){[B,C]=[C,B];[b,c]=[c,b];}
  // y=-(E+B*x)/(C+A*x), with the same denominator for the height.
  // Split at the pole and all six faces of the box before subdivision.
  const events=[-C/A];
  for(const edge of [-r,r]){
    events.push(-(E+C*edge)/(B+A*edge));
    const k=e+d*edge;
    events.push(...roots(b*A-a*B,k*A+b*C-c*B-a*E,k*C-c*E));
  }
  sweep(r,events,x=>{
    const h=C+A*x;
    if(!h)return;
    const y=-(E+B*x)/h,z=-(e+b*x+(c+a*x)*y)/d;
    const p=swap?{x:y,y:x,z}:{x,y,z};
    return onSection(rows,p)?[p,p]:undefined;
  },strip=>strokes.push({points:strip.map(s=>s[0])}),r,pixels);
}

// Eliminate the determinant and rotate (x,y) so the remaining plane only
// involves the horizontal coordinate h and height t. Use the better scaled
// free coordinate u on that plane, and v perpendicular to h. The second
// restriction becomes -a*v² + L*v + A*u² + B*u + C = 0, with no uv term.
function generalCurve(rows:Row[],f:Family,r:number,straight:Straight,strokes:Stroke[],dots:Dot[],pixels:number){
  let [q,p]=rows;
  if(Math.abs(p[4])>Math.abs(q[4]))[p,q]=[q,p];
  const [e,b,c,d,a]=q;
  const [E,X,Y,T]=a?eliminate(p,q,4):p;
  const H=Math.hypot(X,Y),alongT=H>=Math.abs(T);
  if(!H&&!T)return;
  const cos=H?X/H:1,sin=H?Y/H:0;
  const [h0,h1,t0,t1]=alongT?[-E/H,-T/H,0,1]:[0,1,-E/T,-H/T];
  const at=(u:number,v:number)=>{
    const h=h0+h1*u;
    return {x:cos*h-sin*v,y:sin*h+cos*v,z:t0+t1*u};
  };
  const line=(v:number,slope:number)=>{
    const p=at(0,v);
    straight([p.x,p.y,p.z],[cos*h1-sin*slope,sin*h1+cos*slope,t1]);
  };
  const K=b*cos+c*sin,L=c*cos-b*sin;
  const A=a*(t1*t1-h1*h1),B=K*h1+d*t1+2*a*(t0*t1-h0*h1),C=e+K*h0+d*t0+a*(t0*t0-h0*h0);
  // Two affine restrictions leave at most one finite line. Check both
  // original restrictions at its clipped endpoints, including roundoff
  // when one of the components is in the exceptional hyperplane.
  if(!a||f.rank!==3&&Math.abs(a)*r<1e-13*Math.max(Math.abs(B),Math.abs(L))){
    if(Math.abs(L)>Math.abs(B))line(-C/L,-B/L);
    else if(B){
      const p=at(-C/B,0);
      straight([p.x,p.y,p.z],[-sin,cos,0]);
    }
    return;
  }
  if(f.rank===1)return line(L/(2*a),0);
  if(f.rank===2){
    // The discriminant is constant or a square up to sign. A negative
    // square leaves just the real singular member of a conjugate pair.
    const P=4*a*A,R=4*a*B;
    if(Math.abs(A)<=1e-14*Math.abs(a)){
      if(f.inertia&&!Math.min(f.inertia[0],f.inertia[1]))return;
      for(const v of roots(-a,L,C))line(v,0);
    }else if(P<0){
      const p=at(-R/(2*P),L/(2*a));
      if(extent(p)<=r&&onSection(rows,p,true))dots.push(p);
    }else{
      const u=-R/(2*P),s=Math.sqrt(P)/(2*a);
      for(const slope of [s,-s])line(L/(2*a)-u*slope,slope);
    }
    return;
  }
  // If height barely changes, solving for v at sampled heights loses
  // precision. Interchange the two coordinates and solve for u instead.
  const swap=Math.abs(B)>Math.max(Math.abs(L),2*r*Math.abs(A));
  const axes=[[cos*h0,cos*h1,-sin],[sin*h0,sin*h1,cos],[t0,t1,0]];
  if(swap)for(const axis of axes)[axis[1],axis[2]]=[axis[2],axis[1]];
  sweepConic(swap?[-a,L,C,B,-A]:[A,B,C,L,a],axes,r,p=>onSection(rows,p,true),strokes,pixels);
}

function sweepConic([A,B,C,L,a]:Row,axes:Row[],r:number,valid:(p:Dot)=>boolean,strokes:Stroke[],pixels:number){
  // Between discriminant zeros and the six box faces each signed root
  // stays real and visible, or outside. Never connect across a missing arc.
  const P=4*a*A,R=4*a*B,S=L*L+4*a*C;
  const events=roots(P,R,S);
  for(const [origin,du,dv] of axes){
    for(const edge of [-r,r]){
      const h=edge-origin;
      if(!dv){if(du)events.push(h/du);continue;}
      events.push(...roots(A*dv*dv-a*du*du,B*dv*dv+(2*a*h-L*dv)*du,C*dv*dv+L*h*dv-a*h*h));
    }
  }
  for(const sign of a?[-1,1]:[-Math.sign(L)])sweep(r,events,u=>{
    const disc=(P*u+R)*u+S;
    const error=32*Number.EPSILON*(Math.abs(P*u*u)+Math.abs(R*u)+Math.abs(S));
    if(disc < -error)return;
    const root=sign*Math.sqrt(disc<=error?0:disc);
    const v=L*root<0?-2*((A*u+B)*u+C)/(L-root):(L+root)/(2*a);
    const [x,y,z]=axes.map(([origin,du,dv])=>origin+du*u+dv*v);
    const p={x,y,z};
    return valid(p)?[p,p]:undefined;
  },strip=>strokes.push({points:strip.map(s=>s[0])}),Math.SQRT2*r,pixels);
}

// On either side of its vertex a coordinate contribution a*s²+b*s
// is monotone. Invert it with the non-cancelling quadratic root, even
// when a tends to zero and the chart restriction becomes a plane.
function parts(a:number,b:number,r:number){
  const vertex=a?-b/(2*a):r,cuts=Math.abs(vertex)<r?[-r,vertex,r]:[-r,r];
  const value=(s:number)=>(a*s+b)*s;
  return cuts.slice(1).map((end,i)=>{
    const start=cuts[i],left=value(start),right=value(end);
    const sign=Math.sign(right-left),lo=Math.min(left,right),hi=Math.max(left,right);
    function inverse(q:number,eps=0){
      // Both bounds can be within roundoff for a nearly constant term.
      // Preserve the nearer one so a thin interval still spans the box.
      if(q-lo<=hi-q&&q-lo<=eps)return sign>0?start:end;
      if(hi-q<=eps)return sign>0?end:start;
      const root=sign*Math.sqrt(Math.max(0,b*b+4*a*q));
      return sign*b>=0?2*q/(b+root):(root-b)/(2*a);
    }
    const interpolate=(x:number,y:number,t:number)=>!a||x===y?x+(y-x)*t:inverse(value(x)*(1-t)+value(y)*t);
    return {lo,hi,inverse,interpolate};
  });
}

// Clip each height slice by intersecting two intervals of quadratic
// contributions. The ends change formula only at a box edge or a vertex.
// Keeping the extrema as sweep events includes both tips of a two-sheeted
// hyperboloid and the true apex of an incidence cone, even off the grid.
function generalSurface([e,b,c,d,a]:Row,r:number,emit:(strip:Chord[],arc:(chord:Chord,t:number)=>Dot)=>void){
  const linear=[b,c,d],quad=[-a,-a,a],order=[0,1,2];
  if(Math.max(...linear.map(Math.abs))>2*r*Math.abs(a))order.sort((i,j)=>Math.abs(linear[j])-Math.abs(linear[i]));
  const [i,j,k]=order;
  if(!a&&!linear[i])return;
  const point=(x:number,y:number,z:number)=>{
    const p=[0,0,0];p[i]=x;p[j]=y;p[k]=z;
    return {x:p[0],y:p[1],z:p[2]};
  };
  const eps=32*Number.EPSILON*(Math.abs(e)+r*(Math.abs(b)+Math.abs(c)+Math.abs(d)+3*r*Math.abs(a)));
  for(const x of parts(quad[i],linear[i],r))for(const y of parts(quad[j],linear[j],r)){
    const events=a?[-linear[k]/(2*quad[k])]:[];
    for(const h of [x.lo,x.hi])for(const v of [y.lo,y.hi])events.push(...roots(quad[k],linear[k],e+h+v));
    sweep(r,events,z=>{
      const sum=-e-(linear[k]+quad[k]*z)*z;
      const lo=Math.max(y.lo,sum-x.hi),hi=Math.min(y.hi,sum-x.lo);
      if(lo>hi+eps)return;
      const end=(v:number,edge:number)=>point(x.inverse(sum-v,eps),y.lo===y.hi?edge:y.inverse(v,eps),z);
      return [end(lo,-r),end(hi,r)];
    },strip=>emit(strip,([p,q],t)=>{
      if(!t)return p;
      if(t===1)return q;
      const l=[p.x,p.y,p.z],h=[q.x,q.y,q.z];
      // A cosine step is uniform in angle for a complete quarter circle.
      const s=a?(1-Math.cos(Math.PI*t))/2:t;
      return point(x.interpolate(l[i],h[i],s),y.interpolate(l[j],h[j],s),l[k]);
    }));
  }
}

export function surface(base:CardData,layer:Layer,r:number,pixels=0,wireDensity=1){
  const density=Math.max(.25,Math.min(4,wireDensity));
  const {f}=layer,strokes:Stroke[]=[],dots:Dot[]=[],faces:Dot[][]=[];
  const special=base.family.type==='special';
  const step=(i:number,n:number)=>r*(2*i/n-1);
  const include=(p?:Dot)=>p&&extent(p)<=r*(special?1+1e-9:1.65)?p:undefined;
  const links=(p:Dot,q:Dot)=>(p.x-q.x)**2+(p.y-q.y)**2+(p.z-q.z)**2<(.65*r)**2;
  const line=(samples:(Dot|undefined)[])=>{
    const points:(Dot|undefined)[]=[];
    let previous:Dot|undefined;
    for(const sample of samples){
      if(previous&&sample&&!links(previous,sample))points.push(undefined);
      points.push(sample);previous=sample;
    }
    strokes.push({points});
  };
  // Share samples between the two families of grid lines and the cells used
  // for filling and picking. A chart pole splits both the wire and the cells.
  function patch(rows:number,cols:number,rowStep:number|((i:number)=>boolean),colStep:number,at:(i:number,j:number)=>Dot|undefined){
    const grid=Array.from({length:rows+1},(_,i)=>Array.from({length:cols+1},(_,j)=>include(at(i,j))));
    for(let i=0;i<=rows;i++)if(typeof rowStep==='number'?i%rowStep===0:rowStep(i))line(grid[i]);
    for(let j=0;j<=cols;j+=colStep)line(grid.map(row=>row[j]));
    for(let i=1;i<=rows;i++){
      for(let j=1;j<=cols;j++){
        const p=grid[i-1][j-1],q=grid[i-1][j],s=grid[i][j],t=grid[i][j-1];
        if(p&&q&&s&&t&&links(p,q)&&links(q,s)&&links(s,t)&&links(t,p))faces.push([p,q,s,t]);
      }
    }
  }
  function stripPatch(strip:Chord[],arc:(chord:Chord,t:number)=>Dot){
    // Dense tessellation near a pole must not create a solid band of ink.
    let last=0;
    const wire=(i:number)=>{
      if(i&&i<strip.length-1&&strip[i].every((p,j)=>distance(p,strip[last][j])<r/(8*density)))return false;
      last=i;
      return true;
    };
    const wires=Math.round((special?12:6)*density),stride=Math.ceil(24/wires),cols=wires*stride;
    patch(strip.length-1,cols,wire,stride,(i,j)=>arc(strip[i],j/cols));
  }
  if(f.dimension===2){
    const rows=chartEquations(base,f),[row,other]=rows;
    if(!row)return {strokes,dots,faces};
    function plane(value:number,fixedX:boolean){
      if(!Number.isFinite(value)||Math.abs(value)>r*(1+1e-9))return;
      const wires=Math.round(12*density),stride=Math.ceil(24/wires),n=wires*stride;
      const at=(i:number,j:number)=>({x:fixedX?value:step(i,n),y:fixedX?step(i,n):value,z:step(j,n)});
      if([0,n].every(i=>onSection(rows,at(i,0))&&onSection(rows,at(i,n))))patch(n,n,stride,stride,at);
    }
    const [e,b,c,d,a]=row;
    if(f.type==='star'||f.type==='field'){
      // A projective plane on a singular complex can lie on one branch
      // of a reducible surface. Its second independent condition matters.
      if(other&&special){
        // If both xy coefficients vanish the entire plane is outside this chart.
        const [k,i,j]=eliminate(row,other,4);
        if(Math.abs(i)>Math.abs(j))plane(-k/i,true);
        else if(j)plane(-k/j,false);
      }
    }else if(special&&f.rank===2){
      const [x,y]=branches(e,b,c,a);
      if(x!==undefined)plane(x,true);
      if(y!==undefined)plane(y,false);
    }else if(special){
      const swap=Math.abs(b)>Math.abs(c);
      // The axis is the vertex of the special complex. Its coefficient d
      // vanishes precisely on the singular sections (rank below four).
      ruledSurface([e,swap?c:b,swap?b:c,f.rank===3?0:d,a],r,strip=>stripPatch(strip,([left,right],t)=>{
        const p=between(left,right,t);
        return swap?{x:p.y,y:p.x,z:p.z}:p;
      }));
    }else if(base.family.type==='complex')generalSurface(row,r,stripPatch);
  }else if(f.dimension===1){
    sectionCurve(base,layer,r,strokes,dots,pixels);
  }else for(const m of f.members){
    const v=m.preview&&include(inChart(base,m.preview));
    if(v)dots.push(v);
  }
  return {strokes,dots,faces};
}
