import {boxShape} from './surface-box.ts';
import {refineTips} from './surface-tip.ts';
import {surfaceLattice} from './surface-lattice.ts';
import type {Equation,SurfaceFocus} from '@projective3d/contracts';
import type {surfaceGradient} from './surface-gradient.ts';

type Field=ReturnType<typeof surfaceGradient>;
type Mesh={vertices:number[];indices:number[];normals:number[]};
type Edge={first:number;second:number;sag:number};
const next=(i:number)=>i%3===2?i-2:i+1;

// Keep the projection of the corrected midpoint close to the midpoint
// in *each incident triangle's* barycentric coordinates. This rejects large
// tangential shifts on slivers. Even three perturbed midpoints still form
// a positively oriented central triangle in the parent plane.
function safeShift(v:number[],a:number,b:number,c:number,x:number,y:number,z:number){
  const u=v[b]-v[a],w=v[b+1]-v[a+1],t=v[b+2]-v[a+2];
  const r=v[c]-v[a],s=v[c+1]-v[a+1],h=v[c+2]-v[a+2];
  const aa=u*u+w*w+t*t,ab=u*r+w*s+t*h,bb=r*r+s*s+h*h;
  const p=x*u+y*w+z*t,q=x*r+y*s+z*h;
  const du=bb*p-ab*q,dv=aa*q-ab*p;
  return Math.max(Math.abs(du),Math.abs(dv),Math.abs(du+dv))<.07*(aa*bb-ab*ab);
}

// The direction balancing tangential shifts divided by altitude is
// proportional to n1/h1 + n2/h2 for unit face normals n1,n2. Recover
// it from oriented double areas divided by their squared lengths.
function balanced(v:number[],a:number,b:number,c:number,d:number){
  const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2];
  function direction(j:number){
    const p=v[j]-v[a],q=v[j+1]-v[a+1],r=v[j+2]-v[a+2];
    const u=y*r-z*q,w=z*p-x*r,t=x*q-y*p,s=u*u+w*w+t*t;
    return [u/s,w/s,t/s];
  }
  const p=direction(c),q=direction(d);
  const u=p[0]-q[0],w=p[1]-q[1],t=p[2]-q[2],s=Math.hypot(u,w,t);
  return [u/s,w/s,t/s];
}

// One static display pass, never a source of new components. A shared
// interior edge is split by index on both sides or left alone on both.
export function refineSurface(mesh:Mesh,field:Field,radius:number,n:number,focus?:SurfaceFocus){
  const {vertices:v,normals:g,indices:I}=mesh;
  if(!I.length||I.length>(focus?2_100_000:270000)||v.length!==g.length)return;
  const local=focus&&focus.unitsPerPixel>0&&Number.isFinite(focus.unitsPerPixel)?focus:undefined;
  const reach=local?Math.max(1024,...local.viewport??[])*local.unitsPerPixel:Infinity;
  const count=v.length/3,candidates=new Map<number,Edge>();
  const tolerance=local?Math.min(radius/(n*n),local.unitsPerPixel*.115):radius/(n*n);
  const capacity=Math.min(local?24576:4096,Math.max(1,Math.floor(I.length/8)));
  const shape=!local&&field.world?.degree>=4?boxShape(field):undefined;
  let spokes=0;
  for(let i=0;i<I.length;i++){
    const a=3*I[i],b=3*I[next(i)];
    if(local){
      // A symmetric edge test gives both incident faces the same decision.
      // Clamp work to the visual neighbourhood; never delete distant sheets.
      const c=local.center;
      if(Math.abs(v[a]+v[b]-2*c[0])>2*reach||Math.abs(v[a+1]+v[b+1]-2*c[1])>2*reach||
        Math.abs(v[a+2]+v[b+2]-2*c[2])>2*reach)continue;
    }else if(g[a]===0&&g[a+1]===0&&g[a+2]===0)spokes++;
    // First-order sagitta estimate from the endpoint normal rotation.
    // The signed estimate must also agree with the actual field correction.
    let sag=((g[b]-g[a])*(v[b]-v[a])+(g[b+1]-g[a+1])*(v[b+1]-v[a+1])+
      (g[b+2]-g[a+2])*(v[b+2]-v[a+2]))/8;
    if(!(g[a]*g[b]+g[a+1]*g[b+1]+g[a+2]*g[b+2]>.5))continue;
    if(local&&Math.abs(sag)<=tolerance)continue;
    if(Math.abs(sag)<=tolerance){
      // On an inflection chord the endpoint normals can agree. Their
      // mean then has a measurable component along the chord instead.
      const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2];
      const tilt=(g[a]+g[b])*x+(g[a+1]+g[b+1])*y+(g[a+2]+g[b+2])*z;
      if(!(tilt*tilt>.0025*(x*x+y*y+z*z))){
        // Equal tangent planes can conceal a whole bump. Require a
        // consistent directional derivative on the entire chord box
        // and enough possible curvature before accepting a midpoint.
        if(!shape||Math.abs(sag)>tolerance*.1||Math.abs(tilt)>tolerance||
           g[a]*g[b]+g[a+1]*g[b+1]+g[a+2]*g[b+2]<.9999)continue;
        const {g:grad,G,H,f,spread}=shape([(v[a]+v[b])/2,(v[a+1]+v[b+1])/2,(v[a+2]+v[b+2])/2],
          [Math.abs(x)/2,Math.abs(y)/2,Math.abs(z)/2]);
        const slope=grad[0]*g[a]+grad[1]*g[a+1]+grad[2]*g[a+2];
        const lower=slope-G[0]*Math.abs(g[a])-G[1]*Math.abs(g[a+1])-G[2]*Math.abs(g[a+2]);
        const bound=H[0]*x*x+H[4]*y*y+H[8]*z*z+2*(H[1]*Math.abs(x*y)+H[2]*Math.abs(x*z)+H[5]*Math.abs(y*z));
        if(!(lower>0&&bound>8*tolerance*lower&&Math.abs(f)>tolerance*slope&&Math.abs(f)<=spread))continue;
        sag=-f/slope;
      }
    }
    const key=I[i]<I[next(i)]?I[i]*count+I[next(i)]:I[next(i)]*count+I[i];
    const prior=candidates.get(key);
    if(!prior)candidates.set(key,{first:i,second:-1,sag});
    else prior.second=prior.second===-1&&I[prior.first]!==I[i]?i:-2;
  }
  if(!candidates.size&&!spokes)return;
  // A cut adds one vertex and two triangles. Limit both growth and field
  // evaluations, even when many candidate edges are near a singularity.
  const limit=capacity-Math.min(2*spokes,256,Math.floor(capacity/4));
  const order=[...candidates.values()];
  if(order.length>limit)order.sort((a,b)=>Math.abs(b.sag)-Math.abs(a.sag));
  const split=new Uint32Array(I.length),gradient=[0,0,0];
  let added=0,attempts=0;
  // Expanded high-degree fields can lose the zero of an inflection
  // chord to cancellation far from the origin. Only check exact dyadic
  // coordinates, without rounding a general point onto the lattice.
  let verify:ReturnType<typeof surfaceLattice>|null;
  function midpointZero(x:number,y:number,z:number,f:number){
    const k=2**23;
    if(!Number.isSafeInteger(2*k*x)||!Number.isSafeInteger(2*k*y)||!Number.isSafeInteger(2*k*z))return false;
    if(verify===undefined)verify=typeof field.world?.terms[0]?.coefficient==='string'?
      surfaceLattice(field.world as Equation,1,2)??null:null;
    if(!verify)return false;
    const value=Float64Array.of(f);
    verify(value,[k*x,k*y,k*z],[0,0,0],1/k,Math.abs(f));
    return value[0]===0;
  }
  for(const {first,second,sag} of order){
    if(second<0)continue;
    if(added>=limit||attempts++>=(local?49152:8192))break;
    const a=3*I[first],b=3*I[second];
    const x=(v[a]+v[b])/2,y=(v[a+1]+v[b+1])/2,z=(v[a+2]+v[b+2])/2;
    const dx=g[a]+g[b],dy=g[a+1]+g[b+1],dz=g[a+2]+g[b+2];
    const length=Math.hypot(dx,dy,dz);
    let u=dx/length,w=dy/length,t=dz/length;
    const c=3*I[next(next(first))],d=3*I[next(next(second))];
    if(Math.abs(sag)>tolerance&&(!safeShift(v,a,b,c,u*sag,w*sag,t*sag)||!safeShift(v,a,b,d,u*sag,w*sag,t*sag))){
      const [U,W,T]=balanced(v,a,b,c,d);
      if(U*u+W*w+T*t>.94){u=U;w=W;t=T;}
    }
    // Restrict motion to the local normal. Bail on a turning, vanishing
    // or rapidly varying derivative: the root may belong to another sheet.
    let offset=0,initial=0,checked=false;
    const scale=Math.max(tolerance,Math.abs(sag));
    for(let step=0;step<5;step++){
      const X=x+offset*u,Y=y+offset*w,Z=z+offset*t;
      if(!(Math.max(Math.abs(X),Math.abs(Y),Math.abs(Z))<radius))break;
      const f=field.evaluate(X,Y,Z,gradient,true);
      const slope=gradient[0]*u+gradient[1]*w+gradient[2]*t;
      const size=Math.hypot(gradient[0],gradient[1],gradient[2]);
      if(!step)initial=slope;
      if(!(slope>.9*size&&slope>.5*initial&&slope<2*initial))break;
      const correction=offset===0&&f!==0&&Math.abs(sag)<=tolerance&&Math.abs(f/slope)<.1*tolerance&&
        midpointZero(x,y,z,f)?0:f/slope;
      if(step&&Math.abs(correction)<=1e-10*scale){
        // A negligible positional correction is useful only if the
        // normalized interpolant misses the true normal by about 2 deg.
        const alignment=(j:number)=>gradient[0]*g[j]+gradient[1]*g[j+1]+gradient[2]*g[j+2];
        if(Math.abs(sag)<=tolerance&&Math.abs(offset)<=tolerance&&alignment(a)+alignment(b)>.9994*size*length)break;
        if(Math.min(alignment(a),alignment(b))<.75*size)break;
        if(!safeShift(v,a,b,c,X-x,Y-y,Z-z)||!safeShift(v,a,b,d,X-x,Y-y,Z-z))break;
        split[first]=split[second]=v.length/3;
        v.push(X,Y,Z);
        g.push(gradient[0]/size,gradient[1]/size,gradient[2]/size);
        added++;
        break;
      }
      offset-=correction;
      if(offset/sag>.55&&offset/sag<1.7)continue;
      // High-order contact makes the endpoint rotation overestimate
      // the sag (factor d/2 for x^d with even d). Admit the smaller
      // correction only with compatible one-sided derivatives. Nearby
      // layers can have matching unit normals but very different slopes.
      if(!(offset/sag>.1&&offset/sag<=.55||Math.abs(offset)<=.1*tolerance))break;
      if(!checked){
        let agrees=true;
        for(const j of [a,b]){
          field.evaluate(v[j],v[j+1],v[j+2],gradient,true);
          const derivative=gradient[0]*u+gradient[1]*w+gradient[2]*t;
          if(!(derivative>.5*initial&&derivative<2*initial))agrees=false;
        }
        if(!agrees)break;
        checked=true;
      }
    }
  }
  if(!added){
    if(spokes)refineTips(mesh,field,radius,capacity);
    return;
  }
  const out:number[]=[];
  const distance=(a:number,b:number)=>(v[3*a]-v[3*b])**2+(v[3*a+1]-v[3*b+1])**2+(v[3*a+2]-v[3*b+2])**2;
  for(let i=0;i<I.length;i+=3){
    const p=split[i],q=split[i+1],r=split[i+2];
    const a=I[i],b=I[i+1],c=I[i+2];
    if(!p&&!q&&!r)out.push(a,b,c);
    else if(p&&q&&r)out.push(a,p,r,p,b,q,r,q,c,p,q,r);
    else{
      // Rotate to start on a split edge with an unsplit predecessor.
      // In the two-cut case choose the shorter remaining diagonal.
      const j=p&&!r?i:q&&!p?i+1:i+2;
      const A=I[j],B=I[next(j)],C=I[next(next(j))],P=split[j],Q=split[next(j)];
      if(!Q)out.push(A,P,C,P,B,C);
      else{
        out.push(P,B,Q);
        if(distance(A,Q)<distance(P,C))out.push(A,P,Q,A,Q,C);
        else out.push(A,P,C,P,Q,C);
      }
    }
  }
  mesh.indices=out;
  if(spokes)refineTips(mesh,field,radius,capacity-added);
}
