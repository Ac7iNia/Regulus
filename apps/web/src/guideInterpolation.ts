import type {DisplayVector3 as Vec} from '@projective3d/contracts';
import type {ConstructionGuide} from '@projective3d/render';
import {svdSmall} from '@projective3d/basic';
import {numericQuadricPairPreview} from '@projective3d/library';
import {along,cross,dot,sub,times} from './guideGeometry.ts';
import type {Frame} from './planeGeometry.ts';

// Everything below is a short-lived display fit on normalized world
// positions. The selected definitions and final exact solve are untouched.
const counts=new Map([['ConicPoints',5],['TwistedCubic',6],['WeddleQuartic',6],
  ['EllipticQuartic',8],['QuadricPoints',9],['AutoQuadric',9]]);
const axes:Vec[]=[[1,0,0],[0,1,0],[0,0,1]];
type World=(p:Vec)=>Vec;

export function interpolationGuide(g:ConstructionGuide,tool:string,points:Vec[],sheet?:Frame){
  if(points.length!==counts.get(tool))return false;
  const center=points.reduce<Vec>((q,p)=>along(q,p,1/points.length),[0,0,0]);
  const scale=Math.max(...points.map(p=>Math.hypot(...sub(p,center))));
  if(!(scale>0&&Number.isFinite(scale)))return true;
  const world:World=p=>along(center,p,scale);
  const local=points.map(p=>times(sub(p,center),1/scale));
  if(!local.every(p=>p.every(Number.isFinite)))return true;
  if(points.length>6)quadrics(g,local,world,center,scale,sheet);
  else{
    const frame=coordinates(local);
    if(frame){
      if(tool==='WeddleQuartic')weddle(g,frame,world,local.at(-1)!,sheet);
      else rationalCurve(g,frame,world);
    }
  }
  return true;
}

// Express the last two points e,f in the simplex of the preceding points.
// The maximal minors of [I e f] must all be resolved in the display fit.
function coordinates(points:Vec[]){
  const base=points.slice(0,-2),[a,b,c,d]=base;
  const u=sub(b,a),v=sub(c,a),normal=cross(u,v),w=d?sub(d,a):normal;
  const det=dot(normal,w);
  if(!(Math.abs(det)>1e-10))return;
  const rows=[cross(v,w),cross(w,u),normal].map(r=>times(r,1/det));
  const local=(p:Vec)=>{
    const h=sub(p,a),x=dot(rows[0],h),y=dot(rows[1],h),z=dot(rows[2],h);
    return d?[1-x-y-z,x,y,z]:[1-x-y,x,y];
  };
  const last=points.slice(-2);
  if(!d&&last.some(p=>Math.abs(dot(normal,sub(p,a)))>1e-8*Math.sqrt(det)))return;
  const [e,f]=last.map(p=>{
    const q=local(p),s=Math.hypot(...q);
    return q.map(x=>x/s);
  });
  for(let i=0;i<base.length;i++){
    if(Math.min(Math.abs(e[i]),Math.abs(f[i]))<1e-9)return;
    for(let j=0;j<i;j++)if(Math.abs(e[i]*f[j]-e[j]*f[i])<1e-9)return;
  }
  return {base,e,f,local};
}
type Simplex=NonNullable<ReturnType<typeof coordinates>>;

// The same rational normal curve in P² and P³. Its ith coordinate is
// e_i*f_i * product_{j != i}(s*f_j+t*e_j). Split RP¹ at the prescribed
// points so even tightly clustered parameters retain their own samples.
function rationalCurve(g:ConstructionGuide,{base,e,f}:Simplex,world:World){
  const angles=[0,Math.PI/2,...e.map((x,i)=>Math.atan2(-f[i],x))].map(a=>a<0?a+Math.PI:a).sort((a,b)=>a-b);
  angles.push(Math.PI);
  let budget=1800;
  const at=(t:number)=>{
    const c=Math.cos(t),s=Math.sin(t);
    const forms=e.map((x,i)=>c*f[i]+s*x);
    let derivative=0;
    const weights=e.map((x,i)=>{
      let h=x*f[i],dh=0;
      for(let j=0;j<e.length;j++)if(i!==j){
        dh=dh*forms[j]+h*(c*e[j]-s*f[j]);
        h*=forms[j];
      }
      derivative+=dh;
      return h;
    });
    const w=weights.reduce((s,x)=>s+x,0);
    const p=base.reduce<Vec>((s,x,i)=>along(s,x,weights[i]/w),[0,0,0]);
    return {p,w,derivative:derivative/(base.length-1),inside:Math.hypot(...p)<12};
  };
  type Sample=ReturnType<typeof at>;
  function visit(lo:number,hi:number,a:Sample,b:Sample,depth:number){
    if(--budget<0)return;
    const mid=(lo+hi)/2,m=at(mid);
    if(depth>=4&&!a.inside&&!m.inside&&!b.inside)return;
    const chord=sub(b.p,a.p),delta=sub(m.p,a.p);
    const t=Math.max(0,Math.min(1,dot(delta,chord)/dot(chord,chord)));
    const error=Math.hypot(...along(delta,chord,-t));
    // The two inner Bernstein weights follow from the endpoint directional
    // derivatives. Require one strict sign throughout, even for a double pole.
    const c=Math.cos(hi-lo),s=Math.sin(hi-lo);
    const finite=a.w*b.w>0&&a.w*(c*a.w+s*a.derivative)>0&&b.w*(c*b.w-s*b.derivative)>0;
    if(depth>=4&&a.inside&&b.inside&&m.inside&&finite&&error<.0006){
      g.strokes.push({a:world(a.p),b:world(b.p)});
    }else if(depth<16){
      visit(lo,mid,a,m,depth+1);visit(mid,hi,m,b,depth+1);
    }
  }
  for(let i=1;i<angles.length;i++)visit(angles[i-1],angles[i],at(angles[i-1]),at(angles[i]),0);
}

const terms=([x,y,z]:Vec)=>[x*x,y*y,z*z,1,x*y,x*z,x,y*z,y,z];
const form=(q:number[],p:Vec)=>terms(p).reduce((s,x,i)=>s+x*q[i],0);
const matrix=([a,b,c,d,e,f,h,i,j,k]:number[])=>[
  [a,e/2,f/2,h/2],[e/2,b,i/2,j/2],[f/2,i/2,c,k/2],[h/2,j/2,k/2,d]];

// Avoid displaying the elliptic quartic sampler's smooth-curve assumption
// when the binary determinant quartic has a numerically repeated root.
function smooth(a:number[][],b:number[][]){
  const det=(s:number,t:number)=>{
    const [p,q,r,u]=a.map((row,i)=>row.map((x,j)=>s*x+t*b[i][j]));
    const minor=(v:number[],w:number[],i:number,j:number)=>v[i]*w[j]-v[j]*w[i];
    const pair=(i:number,j:number,k:number,l:number)=>minor(p,q,i,j)*minor(r,u,k,l)+minor(p,q,k,l)*minor(r,u,i,j);
    return pair(0,1,2,3)-pair(0,2,1,3)+pair(0,3,1,2);
  };
  const x=det(1,0),w=det(0,1),plus=det(1,1),minus=det(1,-1);
  const z=(plus+minus)/2-x-w,sum=(plus-minus)/2;
  const v=(det(1,2)-x-4*z-16*w-2*sum)/6,y=sum-v;
  const I=12*x*w-3*y*v+z*z,J=72*x*z*w+9*y*z*v-27*x*v*v-27*y*y*w-2*z**3;
  return Math.abs(4*I**3-J*J)>1e-10*Math.max(...[x,y,z,v,w].map(Math.abs))**6;
}

function quadrics(g:ConstructionGuide,points:Vec[],world:World,center:Vec,scale:number,sheet?:Frame){
  const n=points.length,fit=svdSmall(points.map(terms));
  if(!fit?.converged||fit.singularValues[n-1]<1e-9*fit.singularValues[0])return;
  const forms=fit.right.slice(n);
  if(forms.some(q=>points.some(p=>!(Math.abs(form(q,p))<1e-10))))return;
  if(n===8){
    const pair=forms.map(matrix);
    if(!smooth(pair[0],pair[1]))return;
    let sampled;
    try{sampled=numericQuadricPairPreview(pair,3);}catch{return;}
    if(!sampled)return;
    const {vertices,indices}=sampled;
    const at=(i:number):Vec=>[vertices[3*i],vertices[3*i+1],vertices[3*i+2]];
    for(let i=0;i<indices.length;i+=2){
      const a=at(indices[i]),b=at(indices[i+1]);
      if(Math.max(Math.hypot(...a),Math.hypot(...b))<12)g.strokes.push({a:world(a),b:world(b)});
    }
    return;
  }
  // Expand scale² Q((X-center)/scale) in the renderer's coefficient order.
  const q=forms[0],expanded=q.slice(),[x,y,z]=times(center,-1/scale);
  expanded[3]=form(q,[x,y,z])*scale*scale;
  expanded[6]=(2*q[0]*x+q[4]*y+q[5]*z+q[6])*scale;
  expanded[8]=(2*q[1]*y+q[4]*x+q[7]*z+q[8])*scale;
  expanded[9]=(2*q[2]*z+q[5]*x+q[7]*y+q[9])*scale;
  const size=Math.max(...expanded.map(Math.abs));
  if(!(size>0&&Number.isFinite(size)))return;
  const coefficients=expanded.map(x=>x/size);
  if(points.some(p=>!(Math.abs(form(coefficients,world(p)))*size/(scale*scale)<1e-8)))return;
  // Large translations may erase the radius in f32 even when the CPU fit is
  // accurate. Keep the local sheet section independent of this GPU guard.
  const upload=coefficients.map(Math.fround);
  if(points.every(p=>{
    const [x,y,z]=world(p).map(Math.fround);
    const residual=terms([x,y,z]).reduce((s,t,i)=>Math.fround(s+Math.fround(Math.fround(t)*upload[i])),0);
    return Math.max(Math.abs(residual),Math.abs(form(upload,[x,y,z])))*size/(scale*scale)<1e-3;
  }))g.quadric=coefficients;
  if(sheet)section(g,p=>form(q,p),world,points.at(-1)!,sheet.u,sheet.v,48);
}

// A quadric through the coordinate vertices has only mixed terms. At a
// proposed vertex X, scaling each coefficient by X_i X_j leaves three
// equal opposite pairs summing to zero. The remaining conditions at e,f
// are dependent exactly when this quartic of opposite minors vanishes.
function weddle(g:ConstructionGuide,{e,f,local}:Simplex,world:World,cursor:Vec,sheet?:Frame){
  const field=(p:Vec)=>{
    const [w,x,y,z]=local(p);
    const a=([i,j,k,l]:number[])=>(i*z-l*w)*(j*y-k*x);
    const b=([i,j,k,l]:number[])=>(i*y-k*w)*(j*z-l*x);
    return a(e)*b(f)-b(e)*a(f);
  };
  for(let i=0;i<3;i++)for(const h of [-.5,0,.5])
    section(g,field,world,times(axes[i],h),axes[(i+1)%3],axes[(i+2)%3],20);
  if(sheet)section(g,field,world,cursor,sheet.u,sheet.v,36);
}

// Transient planar wire sections. Share edge roots and omit ambiguous
// cells rather than connecting unrelated branches across a singularity.
function section(g:ConstructionGuide,field:(p:Vec)=>number,world:World,o:Vec,u:Vec,v:Vec,n:number){
  const width=n+1,reach=n>20?2.25:1.3;
  const sample=(i:number,j:number)=>along(o,u,reach*(2*i/n-1),v,reach*(2*j/n-1));
  const values=new Float64Array(width*width),edges=new Map<number,Vec>();
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)values[j*width+i]=field(sample(i,j));
  const edge=(k:number,d:number)=>{
    const key=2*k+Number(d!==1);
    const seen=edges.get(key);
    if(seen)return seen;
    const a=sample(k%width,Math.floor(k/width)),dir=d===1?u:v;
    let lo=0,hi=2*reach/n;
    for(let i=0;i<24;i++){
      const t=(lo+hi)/2;
      if((field(along(a,dir,t))<0)===(values[k]<0))lo=t;
      else hi=t;
    }
    const p=world(along(a,dir,(lo+hi)/2));
    edges.set(key,p);
    return p;
  };
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const k=j*width+i,hits:Vec[]=[];
    if((values[k]<0)!==(values[k+1]<0))hits.push(edge(k,1));
    if((values[k]<0)!==(values[k+width]<0))hits.push(edge(k,width));
    if((values[k+1]<0)!==(values[k+1+width]<0))hits.push(edge(k+1,width));
    if((values[k+width]<0)!==(values[k+1+width]<0))hits.push(edge(k+width,1));
    if(hits.length===2)g.strokes.push({a:hits[0],b:hits[1]});
  }
}
