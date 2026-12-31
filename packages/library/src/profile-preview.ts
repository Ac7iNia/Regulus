import type {DisplayVector3,Equation} from '@projective3d/contracts';
import {signAtRoot} from './research-finite.ts';
import {squareFree} from './research-interval.ts';
import {graphSection} from './graph-section.ts';
import {checkProfile,profileCycles,type ProfileRun} from './profile-branches.ts';
import {boxRadius} from './affine-trace.ts';
import {planeProjection,pullback} from './common-surface.ts';
import {coefficient,gcd,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {powerPreview,type Projection} from './power-preview.ts';
import {add,compare,decompose,difference,divide,encode,midpoint,negate,one,product,scale,trim,valueAt,zero,type Poly} from './roots.ts';

// Display chart for an implicit surface with elliptic sections, an
// extrusion or a plane curve. After a rational change to world coordinates,
// choose a slicing coordinate t and complete the square over Q[t]:
//
//   (u - U(t) + g (v - V(t)))² + d (v - V(t))² = H(t).
//
// Positive d gives ellipses. With d = g = 0 the two points of a plane
// section (or the two generators of a cylinder) coalesce where H vanishes.
// The roots are temporary mesh stations only. No new geometry or branch
// identity is inferred from the topology of the sampled image.
const axes=[0,1,2];
const half:Q=[-1n,2n];
const numberOf=(q:Q)=>{
  const a=Number(q[0]),b=Number(q[1]);
  return Number.isFinite(a)&&Number.isFinite(b)?a/b:numeric(encode(q));
};
const square=(p:Poly)=>product(p,p);
const derivative=(p:Poly)=>p.slice(1).map((c,i)=>times(c,[BigInt(i+1),1n]));

function profile(e:Equation,t:number,i:number,j:number,plane?:Q[]){
  let a=zero,b=zero,c=zero;
  const B:Poly=[],C:Poly=[],G:Poly=[];
  for(const {powers:p,coefficient:s} of e.terms){
    const k=p[t],q=coefficient(s);
    if(p[i]+p[j]>=2){
      if(k||p[i]+p[j]!==2)return;
      if(p[i]===2)a=q;
      else if(p[j]===2)c=q;
      else b=times(q,[1n,2n]);
    }else{
      const row=p[i]?B:p[j]?C:G;
      while(row.length<=k)row.push(zero);
      row[k]=q;
    }
  }
  if(!a[0])return;
  const g=divide(b,a),k=difference(c,times(g,b)),d=divide(k,a);
  if(d[0]<0n)return;
  const E=add(C,scale(B,negate(g)));
  if(!d[0]&&(g[0]||E.length))return;
  const A=scale(B,divide(half,a));
  let V=d[0]?scale(E,divide(half,k)):[];
  const U=add(A,scale(V,negate(g)));
  const H=add(add(square(A),scale(square(V),d)),scale(G,negate(divide(one,a))));
  if(!H.length||H.length>13)return;
  if(plane)V=add(trim([plane[3],plane[t]]),scale(U,plane[i]));
  const transverse=plane?trim([plane[i]]):[];
  return {i,j,t,U,V,H,g:numberOf(g),d:numberOf(d),transverse,
    kind:plane?'curve' as const:d[0]?'tube' as const:'cylinder' as const,
    sign:a[0]>0n?1:-1};
}
type Profile=NonNullable<ReturnType<typeof profile>>;
function section(world:Equation[]){
  const plane=world.find(e=>e.degree===1);
  let e=world.find(e=>e.degree>=3);
  if(!e||e.degree>12||e.terms.length>80||world.length!==1&&!plane)return;
  if(!plane)return {e};
  const rows=planeProjection(plane),j=rows.findIndex((r,k)=>!r[k][0]);
  if(j<0||j===3)return;
  if(e.terms.some(term=>term.powers[j]))e=pullback(e,rows);
  return {e,projection:{axis:j,row:rows[j]}};
}
function findProfile(e:Equation,projection?:Projection){
  if(projection){
    const {axis:j,row}=projection;
    for(const t of axes)if(t!==j){
      const p=profile(e,t,3-j-t,j,row);
      if(p)return p;
    }
  }else for(const t of axes){
    const i=(t+1)%3,j=(t+2)%3;
    const p=profile(e,t,i,j)??profile(e,t,j,i);
    if(p)return p;
  }
}

class PrecisionLimit extends Error{}
// Clear denominators once. Evaluating a translated polynomial in floating
// point can lose all significant digits inside a sub-cell oval. This exact
// Horner evaluation works once per row, never once per triangle.
function evaluator(p:Poly){
  const den=p.reduce((a,[,b])=>a/gcd(a,b)*b,1n);
  const coefficients=p.map(([a,b])=>a*(den/b));
  return ([x,y]:Q)=>{
    if(!coefficients.length)return 0;
    let value=coefficients.at(-1)!,power=1n;
    for(let i=coefficients.length-2;i>=0;i--){
      power*=y;
      value=value*x+coefficients[i]*power;
    }
    const result=numberOf([value,den*power]);
    if(value&&result===0)throw new PrecisionLimit('截面数值超出显示精度');
    return result;
  };
}
type Station={t:Q;order:number;low?:Q;high?:Q};
function stations(p:Profile,bound:Q){
  const low=negate(bound),high=bound;
  const events:Station[]=[{t:low,order:0},{t:high,order:0}];
  const isolated:DisplayVector3[]=[];
  let extent=zero;
  // A negative leading term of even degree excludes both tails. A
  // closed profile also needs every isolated real root and an enclosure
  // of each lifted coordinate strictly inside the display window.
  let closed=p.kind==='curve'&&p.H.length>=3&&p.H.length%2===1&&p.H.at(-1)![0]<0n;
  const abs=(x:Q)=>x[0]<0n?negate(x):x;
  function cuts(poly:Poly,level=false){
    if(poly.length<2)return;
    if(poly.length>(level&&closed?37:13)||poly.some(q=>q.some(n=>n.toString(2).length>1024)))throw new Error('截面超出预览预算');
    // The leading coefficient gives the sign at negative infinity.
    // Even multiplicity with two negative sides is an isolated real
    // point. Two positive sides meet instead at a common mesh station.
    let negative=(poly.at(-1)![0]<0n)!==(poly.length%2===0);
    let previous:Q|undefined;
    for(const {interval:[a,b],multiplicity} of decompose(poly).roots){
      if(level&&(compare(a,low)<=0n||compare(b,high)>=0n||previous&&compare(previous,a)>=0n||
        !Number.isSafeInteger(multiplicity)||multiplicity<1))closed=false;
      previous=b;
      const point=level&&p.kind==='curve'&&negative&&multiplicity%2===0;
      if(multiplicity%2)negative=!negative;
      if(compare(b,low)<0n||compare(a,high)>0n)continue;
      // A negative-side even root contributes only an isolated point.
      // Its exact face tests below are independent of the arc envelope.
      if(level&&!point)for(const endpoint of [a,b])if(compare(abs(endpoint),extent)>0n)extent=abs(endpoint);
      let t=midpoint(a,b);
      for(const end of [low,high])if(compare(a,end)<=0n&&compare(b,end)>=0n){
        if(valueAt(poly,end)[0])throw new Error('显示盒边界的截面位置未分离');
        t=end;
      }
      if(point){
        const xyz:[number,number,number]=[0,0,0];
        xyz[p.t]=numberOf(t);
        let visible=true;
        for(const [axis,poly] of [[p.i,p.U],[p.j,p.V]] as const){
          const q=valueAt(poly,t);
          const width=difference(b,a);
          let error=zero;
          if(width[0]){
            const r=compare(abs(a),abs(b))>0n?abs(a):abs(b);
            error=times(width,valueAt(derivative(poly).map(abs),r));
            if(numberOf(error)>1e-10*Math.max(1,Math.abs(numberOf(q))))
              throw new PrecisionLimit('孤立点位置超出显示精度');
          }
          // A rounded midpoint may lie just outside a face even when
          // the algebraic point is exactly on it. Evaluate the sign in
          // its isolated embedding whenever the enclosure touches it.
          let coordinate=q;
          for(const face of [low,high]){
            const delta=difference(q,face);
            const sign=error[0]&&compare(abs(delta),error)<=0n?
              signAtRoot(squareFree(p.H),[a,b],add(poly,[negate(face)])):delta[0];
            if(sign*face[0]>=0n)closed=false;
            if(sign*face[0]>0n)visible=false;
            else if(!sign||delta[0]*face[0]>0n)coordinate=face;
          }
          xyz[axis]=numberOf(coordinate);
        }
        if(visible)isolated.push(xyz);
      }
      events.push({t,order:level?multiplicity:0,low:a,high:b});
    }
  }
  cuts(p.H,true);
  // A graph crosses a box face only if (face - center)² = weight² H.
  // Some events belong to the opposite sign. Retain the shared partition,
  // then test each branch independently in every open interval.
  if(p.kind!=='tube'){
    // With H negative at both ends every real branch lies between
    // isolated roots. Bound the remaining two coordinates there before
    // spending time isolating intersections with distant box faces.
    if(valueAt(p.H,low)[0]>=0n||valueAt(p.H,high)[0]>=0n)extent=bound;
    const magnitude=(poly:Poly)=>valueAt(poly.map(abs),extent);
    function faces(center:Poly,offsetSquared:Poly){
      const gap=difference(bound,magnitude(center));
      if(gap[0]>0n&&compare(times(gap,gap),magnitude(offsetSquared))>0n)return;
      closed=false;
      for(const side of [low,high])cuts(add(square(add(center,[side])),scale(offsetSquared,negate(one))));
    }
    faces(p.U,p.H);
    if(p.kind==='curve')faces(p.V,product(p.H,square(p.transverse)));
  }
  events.sort((a,b)=>Number(compare(a.t,b.t)));
  const result:Station[]=[];
  for(const event of events){
    const last=result.at(-1);
    if(last&&compare(last.t,event.t)===0n)last.order=Math.max(last.order,event.order);
    else result.push(event);
  }
  return {events:result,isolated,closed};
}

// Identify H(t)=a-b*(t-c)^m by (t-c)*H'=m*H+constant over Q.
// On a whole interval between two simple tips, the scaled signed
// (m/2)-th power of t-c and the scaled ring radius lie on a circle.
// This works for translated profiles without expanding a large shift
// in floating point. Only the spacing of interior mesh rows changes.
function powerInterval(p:Profile){
  const h=p.H,m=h.length-1;
  // A nonlinear centerline can bend even where H is constant to high
  // order. Retain the full interior sampling there.
  if(p.kind==='curve'||p.U.length>2||p.V.length>2||m<4||m%2||h[m][0]>=0n)return;
  const c=divide(negate(h[m-1]),times(h[m],[BigInt(m),1n]));
  for(let i=1;i<m;i++){
    const left=times(h[i],[BigInt(i-m),1n]);
    const right=times(times(h[i+1],c),[BigInt(i+1),1n]);
    if(compare(left,right)!==0n)return;
  }
  return (u:number):Q=>{
    // Ease into the equator to bound the first angular advance there.
    const x=2*u-1,angle=Math.PI/2*Math.abs(x)**1.5;
    const pos=Math.sign(x)*Math.sin(angle)**(2/m);
    return [BigInt(Math.round((1+pos)*2**42)),1n<<43n];
  };
}

function sample(p:Profile,radius:number,n:number,world:Equation[]){
  const {i,j,t,kind,g,sign}=p,tube=kind==='tube',curve=kind==='curve';
  const winding=sign*(i===(t+1)%3?1:-1);
  const d=Math.sqrt(p.d),slope=evaluator(p.transverse);
  if(tube&&!(d>0))return;
  const {events,isolated,closed}=stations(p,boxRadius(radius));
  if(p.H.length>13&&!closed)return;
  const U=evaluator(p.U),V=evaluator(p.V),H=evaluator(p.H);
  const dU=evaluator(derivative(p.U)),dV=evaluator(derivative(p.V)),dH=evaluator(derivative(p.H));
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
  const spacing=events.some((s,i)=>s.order===1&&events[i+1]?.order===1)?powerInterval(p):undefined;
  // Move part of the fixed triangle budget from parallels to meridians
  // for superelliptic profiles, which turn sharply along the slice axis.
  const steps=curve?2*n:tube&&spacing&&n>=8?2*Math.ceil(5*n/9):n;
  const ring=tube&&steps!==n?4*Math.floor(n*n/(2*steps)):2*n;
  const directions=Array.from({length:tube?2*ring:0},(_,k)=>[Math.cos(k*Math.PI/ring),Math.sin(k*Math.PI/ring)]);
  const seams=new Map<Station,Map<number,number[]>>();
  function station(s:Station,branch:number,shift=0){
    const q=s.t,h=s.order?0:H(q);
    if(!(h>=0))throw new Error('截面未分离');
    const root=Math.sqrt(h),u=U(q),v=V(q),x=numberOf(q);
    if(h>0&&(u+root===u-root||tube&&v+root/d===v-root/d))
      throw new PrecisionLimit('截面过薄, 超出显示精度');
    const a=curve?0:dU(q),b=curve?0:dV(q),c=curve?0:dH(q),row:number[]=[];
    const point=[0,0,0],normal=[0,0,0];
    point[t]=x;
    const count=tube?(s.order?1:ring):curve?1:2;
    for(let k=0;k<count;k++){
      const [cos,sin]=tube?directions[2*k+shift]:[branch,0];
      const dy=tube?root*sin/d:curve?root*cos*slope(q):(k?radius:-radius);
      point[j]=v+dy;
      point[i]=u+root*cos-g*dy;
      for(const axis of [i,j]){
        // Ellipses clipped transversely require a different chart.
        if(!(Math.abs(point[axis])<=radius*(1+1e-10)))throw new Error('截面超出显示盒');
        point[axis]=Math.max(-radius,Math.min(radius,point[axis]));
      }
      row.push(vertices.length/3);
      vertices.push(...point);
      if(curve)continue;
      const du=2*root*cos,dv=2*root*(g*cos+d*sin);
      normal[i]=du;normal[j]=dv;normal[t]=-c-a*du-b*dv;
      const length=Math.hypot(...normal);
      if(!Number.isFinite(length))throw new PrecisionLimit('法向超出显示精度');
      if(s.order>1||!length)normals.push(0,0,0);
      else for(const y of normal)normals.push(y/length*sign);
    }
    return row;
  }
  function edge(s:Station,branch:number){
    const key=s.order?0:branch;
    let rows=seams.get(s);
    if(!rows){rows=new Map();seams.set(s,rows);}
    let row=rows.get(key);
    if(!row){row=station(s,branch);rows.set(key,row);}
    return row;
  }
  // A fixed number of stations can still leave long chords between
  // accurate vertices. Check in space, including the varying lift W(t).
  // Both ends stay on this one branch and never cross a cut.
  let remaining=16384;
  function segment(a:number,b:number,l:bigint,r:bigint,den:bigint,branch:number,depth=0){
    // Children share a dyadic denominator. No rational gcd is required
    // at a probe, even when the endpoints came from different cuts.
    const mid=l+r,d=2n*den,q:Q=[mid,d],h=H(q);
    if(!(h>0))throw new PrecisionLimit('截面细分超出显示精度');
    const root=branch*Math.sqrt(h);
    const point=[0,0,0];
    point[t]=numberOf(q);point[i]=U(q)+root;point[j]=V(q)+slope(q)*root;
    if(!point.every(x=>Math.abs(x)<=radius*(1+1e-10)))throw new Error('截面超出显示盒');
    let length=0,dot=0;
    for(let k=0;k<3;k++){
      const dx=vertices[3*b+k]-vertices[3*a+k];
      length+=dx*dx;dot+=dx*(point[k]-vertices[3*a+k]);
    }
    const u=length?Math.min(1,Math.max(0,dot/length)):0;
    let error=0;
    for(let k=0;k<3;k++)
      error+=(point[k]-((1-u)*vertices[3*a+k]+u*vertices[3*b+k]))**2;
    const limit=.032*Math.max(1,...point.map(Math.abs))/(n*n);
    if(error<=limit*limit){indices.push(a,b);return;}
    if(depth>=16||--remaining<0)throw new Error('截线细分超出预算');
    const m=vertices.length/3;
    for(const x of point)vertices.push(Math.max(-radius,Math.min(radius,x)));
    segment(a,m,2n*l,mid,d,branch,depth+1);
    segment(m,b,mid,2n*r,d,branch,depth+1);
  }
  function triangle(a:number,b:number,c:number,orientation:number){
    if(a===b||b===c||a===c)return;
    if(orientation>0)indices.push(a,b,c);else indices.push(a,c,b);
  }
  const runs:ProfileRun[]=[];
  let positive=false;
  for(let k=1;k<events.length;k++){
    const left=events[k-1],right=events[k],mid=midpoint(left.t,right.t);
    const h=H(mid);
    if(closed){
      if(left.order%2)positive=!positive;
      if(!h||positive!==(h>0))throw new PrecisionLimit('截面根区间超出显示精度');
    }
    if(!(h>0))continue;
    const width=difference(right.t,left.t);
    const start=indices.length;
    let split=start;
    for(const branch of tube?[1]:[-1,1]){
      if(branch===1)split=indices.length;
      if(!tube&&(Math.abs(U(mid)+branch*Math.sqrt(h))>radius||
          curve&&Math.abs(V(mid)+branch*slope(mid)*Math.sqrt(h))>radius))continue;
      if(numberOf(width)<=128*Number.EPSILON*Math.max(Math.abs(numberOf(left.t)),Math.abs(numberOf(right.t))))
        throw new PrecisionLimit('截面间距超出显示精度');
      let row=edge(left,branch),last=left.t;
      for(let m=1;m<=steps;m++){
        // Quadratic spacing at simple roots compensates the square root
        // in the radial coordinate. Retain a uniform slice at a double cone.
        const a=m*(left.order===1?m:steps),b=(steps-m)*(right.order===1?steps-m:steps);
        const fraction:Q=spacing?spacing(m/steps):[BigInt(a),BigInt(a+b)];
        // Stagger adjacent ellipses by half an angular step to halve the
        // turn across each diagonal. End rows keep the shared seam index.
        const shift=tube&&m!==steps?m%2:0;
        const q=m===steps?right.t:plus(left.t,times(width,fraction));
        const next=m===steps?edge(right,branch):station({t:q,order:0},branch,shift);
        if(curve){
          const g=gcd(last[1],q[1]),d=last[1]/g;
          segment(row[0],next[0],last[0]*(q[1]/g),q[0]*d,d*q[1],branch);
        }
        else for(let r=0;r<(tube?ring:1);r++){
          const u=row[r%row.length],v=row[(r+1)%row.length];
          const w=next[(r+1)%next.length],z=next[r%next.length];
          if(shift){
            triangle(u,v,z,winding*branch);
            triangle(v,w,z,winding*branch);
            continue;
          }
          triangle(u,v,w,winding*branch);
          triangle(u,w,z,winding*branch);
        }
        row=next;last=q;
      }
    }
    if(closed){
      // Rounding an algebraic event to its midpoint must not place a
      // neighbouring regular vertex on the wrong side of the event.
      const separated=(endpoint:Q,index:number,side:number)=>{
        const x=numberOf(endpoint),y=vertices[3*index+t];
        return side*(y-x)>16*Number.EPSILON*Math.max(Math.abs(x),Math.abs(y));
      };
      for(const [a,b] of [[start,split],[split,indices.length]]){
        if(a>=b||!separated(left.high!,indices[a+1],1)||!separated(right.low!,indices[b-2],-1))
          throw new PrecisionLimit('截面相邻分支超出显示精度');
      }
      runs.push({start,split,end:indices.length,left:left.order,right:right.order});
    }
  }
  if(closed){
    const ordered=profileCycles(runs,indices,vertices,t);
    const checked=checkProfile(world,vertices,isolated);
    if(!ordered||checked===false)throw new PrecisionLimit('截线拼接或回代超出显示精度');
    return {vertices,indices:ordered,normals,...isolated.length&&{isolated},preserveVertexPrecision:true as const,
      coverage:{status:checked?'verified' as const:'unverified' as const,unresolved:0}};
  }
  return {vertices,indices,normals,...isolated.length&&{isolated}};
}

export function profilePreview(world:Equation[],radius:number,n:number){
  let slice;
  try{
    const graph=graphSection(world);
    if(graph)return sample(graph,radius,n,world);
    slice=section(world);
    if(!slice)return;
    const p=findProfile(slice.e,slice.projection);
    if(p)return sample(p,radius,n,world);
  }catch(error){
    if(error instanceof PrecisionLimit)throw error;
    return; // Keep the general adaptive preview if this chart is unavailable.
  }
  return powerPreview(slice.e,radius,n,slice.projection);
}
