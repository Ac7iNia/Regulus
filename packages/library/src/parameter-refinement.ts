import type {SurfaceFocus} from '@projective3d/contracts';
import {alignCover} from './parameter-cover.ts';
import type {PolynomialTerm} from './polynomial.ts';

type Terms=readonly PolynomialTerm[];

// One flatness test constructs 1+2+...+(d+1) homogeneous controls.
// Charge those before dense allocation, then charge each actual visit.
// Even 384 seed cells plus all 16384 splits at d=12 fit this budget.
export function curveWork(polys:readonly Terms[],n:number){
  if(!Number.isSafeInteger(n)||n<1||n>16384)throw new Error('参数曲线分辨率超出显示预算');
  let degree=1;
  for(const poly of polys)for(const term of poly){
    const k=term.powers[0];
    if(!Number.isSafeInteger(k)||k<0)throw new Error('参数曲线幂次非法');
    degree=Math.max(degree,k);
  }
  const cost=(degree+1)*(degree+2)/2;
  const visits=Math.floor(8_388_608/cost);
  if(visits<n)throw new Error('参数曲线控制点超出显示预算');
  return {degree,visits};
}

// Project homogeneous controls before dividing. The original world mesh is
// shared across views, so an outside arc skips only that camera's error test.
// Both common depth conventions are covered. Actual clipping remains the
// renderer's job and never edits the stored parameter domain.
function projectedFlat(view:SurfaceFocus,size:number){
  const m=view.clip,viewport=view.viewport;
  if(!m||m.length!==16||!m.every(Number.isFinite)||!viewport?.every(x=>x>0&&Number.isFinite(x))||viewport.length!==2)return;
  const xy=new Float64Array(size/2),weight=new Float64Array(size/4);
  return (controls:Float64Array,sign:number)=>{
    let common=63,anyDepth=0,allDepth=7,positive=true;
    for(let j=0;j<size;j+=4){
      const a=controls[j]*sign,b=controls[j+1]*sign,c=controls[j+2]*sign,d=controls[j+3]*sign;
      const x=m[0]*a+m[4]*b+m[8]*c+m[12]*d;
      const y=m[1]*a+m[5]*b+m[9]*c+m[13]*d;
      const z=m[2]*a+m[6]*b+m[10]*c+m[14]*d;
      const w=m[3]*a+m[7]*b+m[11]*c+m[15]*d;
      common&=(x< -w?1:0)|(x>w?2:0)|(y< -w?4:0)|(y>w?8:0)|(z< -w?16:0)|(z>w?32:0);
      const depth=(z< -w?1:0)|(z<0?2:0)|(z>w?4:0);
      anyDepth|=depth;
      allDepth&=depth;
      if(!(w>0)){positive=false;continue;}
      weight[j/4]=w;
      xy[j/2]=x/w*viewport[0]/2;
      xy[j/2+1]=y/w*viewport[1]/2;
    }
    if(common)return true;
    if(!positive)return false;
    const x=xy[0],y=xy[1],dx=xy[xy.length-2]-x,dy=xy[xy.length-1]-y;
    const length=dx*dx+dy*dy;
    // If the hull straddles a depth boundary, also bound longitudinal
    // error. Collinear projected controls alone can hide a clipped gap.
    const splitDepth=anyDepth!==allDepth;
    for(let i=2;i<xy.length;i+=2){
      const px=xy[i]-x,py=xy[i+1]-y;
      const t=!splitDepth&&length?Math.min(1,Math.max(0,(px*dx+py*dy)/length)):0;
      if(!((px-t*dx)**2+(py-t*dy)**2<=.125**2))return false;
      // Degree elevation bounds the difference from the chord at the
      // same parameter, including tangential motion on steep graphs.
      const j=i/2,l=(weight.length-j)*weight[j],r=j*weight[j-1];
      const ex=(l*px+r*(xy[i-2]-x-dx))/(l+r);
      const ey=(l*py+r*(xy[i-1]-y-dy))/(l+r);
      if(!(ex*ex+ey*ey<=.125**2))return false;
    }
    return true;
  };
}

// Preview only. Homogeneous maps first prove each *original* cell pole-free
// in parameterGrid. Numeric controls below decide only how finely to draw it.
export function curveGrid(polys:readonly Terms[],axis:readonly number[],numeric:(s:string)=>number,
  denominator?:Terms,frame?:number[][],finite?:(i:number,j:number)=>boolean,unitsPerPixel?:number,
  clear?:(a:number,b:number)=>boolean,focus?:SurfaceFocus,checkpoint?:()=>void){
  // A reflection-symmetric map on an asymmetric interval may retrace
  // only part of its image. Match the knots on both preimages, retaining
  // both original source parameters for the display and picking paths.
  // Atlas coordinates [-1,1] always keep their original integer seam ids.
  const lo=axis[0],hi=axis.at(-1)!,seeds=axis.length-1;
  if(seeds>=3&&lo<0&&hi>0&&-lo!==hi&&(!finite||clear)&&
      polys.some(row=>row.some(t=>t.powers[0]))&&
      polys.every(row=>row.every(t=>t.powers[0]%2===0))){
    const shared=Math.min(-lo,hi),outer=Math.max(-lo,hi);
    const k=Math.min(Math.floor((seeds-1)/2),Math.max(1,Math.round(seeds*shared/(hi-lo))));
    const extra=seeds-2*k;
    const core=Array.from({length:2*k+1},(_,j)=>shared*((j-k)/k));
    const tail=Array.from({length:extra},(_,j)=>j===extra-1?outer:shared+(outer-shared)*((j+1)/extra));
    axis=-lo>hi?[...tail.reverse().map(t=>-t),...core]:[...core,...tail];
    // The old integer lattice no longer describes these endpoints.
    if(finite)finite=i=>clear!(axis[i],axis[i+1]);
  }
  const n=axis.length-1;
  const {degree,visits}=curveWork(denominator?[...polys,denominator]:polys,n);
  const power=new Float64Array(4*(degree+1));
  for(let j=0;j<(frame?4:3);j++)for(const term of polys[j]){
    const i=term.powers[0]*4,c=numeric(term.coefficient);
    if(frame)for(let k=0;k<3;k++)power[i+k]+=frame[j][k]*c;
    else power[i+j]+=c;
  }
  // The tetrahedral weight was summed exactly before any conversion.
  if(denominator){
    for(const term of denominator)power[term.powers[0]*4+3]+=numeric(term.coefficient);
  }else power[3]=1;

  const vertices:number[]=[],indices:number[]=[];
  // Parameters follow vertex insertion order, including adaptive splits.
  // Limit optional picking data to 128 KiB of samples plus 33 XYZW rows.
  let parameters:number[]|undefined=degree<=32?[]:undefined;
  function append(t:number){
    if(checkpoint&&vertices.length%96===0)checkpoint();
    if(parameters?.length===16384)parameters=undefined;
    parameters?.push(t);
    let x=0,y=0,z=0,w=0;
    for(let k=degree*4;k>=0;k-=4){
      x=x*t+power[k];y=y*t+power[k+1];z=z*t+power[k+2];w=w*t+power[k+3];
    }
    x/=w;y/=w;z/=w;
    if(!(Math.max(Math.abs(x),Math.abs(y),Math.abs(z))<=1e8)){
      if(!denominator)throw new Error('参数映射超出显示范围');
      vertices.push(0,0,0);
      return false;
    }
    vertices.push(x,y,z);
    return true;
  }

  const controls=new Float64Array(power.length);
  const projected=focus?[focus,...focus.additional??[]].map(v=>projectedFlat(v,power.length)).filter(f=>!!f):[];
  const tolerance=Math.min(1e-4,3/(n*n));
  const screen=!projected.length&&unitsPerPixel&&unitsPerPixel>0?unitsPerPixel/8:Infinity;
  // Without a camera transform the world-space target is a proxy. Also
  // bound sag relative to chord length on very large and unbounded arcs,
  // without making the tolerance depend on distance from the origin.
  // At high degree a unit interval can turn almost vertically inside
  // a single lattice cell. Tighten the long-chord allowance accordingly.
  const relative=Math.min(.0005,.125/n,.04/degree);
  function flat(a:number,b:number,u:number,v:number,depth:number){
    // Horner in the Bernstein basis on [u,v]. Multiplication by the
    // degree-one polynomial [u,v] elevates the degree at each step.
    for(let j=0;j<4;j++)controls[j]=power[degree*4+j];
    for(let k=1;k<=degree;k++){
      const offset=4*(degree-k);
      for(let j=0;j<4;j++)controls[k*4+j]=power[offset+j]+v*controls[k*4-4+j];
      for(let i=k-1;i>0;i--){
        const left=(k-i)/k*u,right=i/k*v;
        for(let j=0;j<4;j++){
          const p=i*4+j;
          controls[p]=power[offset+j]+left*controls[p]+right*controls[p-4];
        }
      }
      for(let j=0;j<4;j++)controls[j]=power[offset+j]+u*controls[j];
    }
    const sign=Math.sign(controls[3]);
    if(!sign||!(sign*controls[4*degree+3]>0))return false;
    const x=vertices[a],y=vertices[a+1],z=vertices[a+2];
    const dx=vertices[b]-x,dy=vertices[b+1]-y,dz=vertices[b+2]-z;
    const len2=dx*dx+dy*dy+dz*dz;
    // Do not chase differences smaller than the outgoing Float32 grid
    // on arcs very near a pole. This floor applies to the preview only.
    const floor=Math.min(x*x+y*y+z*z,vertices[b]**2+vertices[b+1]**2+vertices[b+2]**2)*2**-48;
    const proxy=Math.max(tolerance*tolerance,len2*relative*relative,depth>=12?floor:0);
    const limit=Math.min(proxy,Math.max(screen*screen,floor));
    // Same-sign weights give a convex hull bound on the whole arc.
    // Use distance to the segment, not to its infinite supporting line.
    for(let j=4;j<4*degree;j+=4){
      const w=controls[j+3];
      if(!(sign*w>0))return false;
      const px=controls[j]/w-x,py=controls[j+1]/w-y,pz=controls[j+2]/w-z;
      const t=len2?Math.min(1,Math.max(0,(px*dx+py*dy+pz*dz)/len2)):0;
      if(!((px-t*dx)**2+(py-t*dy)**2+(pz-t*dz)**2<=limit))return false;
    }
    for(const test of projected)if(!test(controls,sign))return false;
    return true;
  }

  // Reserve the lattice indices first: atlas seams use parameter indices,
  // even if two distinct preimages have the same affine position.
  const usable=axis.map(append);
  // On a constant reduced chart all recovered chords would have zero
  // length. Keep the seed index contract and the original denominator
  // gap. Still allow recovery if no full finite seed cell exists.
  const constant=polys.every(row=>row.every(term=>!term.powers[0]));
  const recoverSides=!constant||!usable.some((ok,i)=>ok&&usable[i+1]&&(!finite||finite(i,0)));
  let budget=16384,remaining=visits;
  function segment(a:number,b:number,u:number,v:number,depth:number){
    if(--remaining<0)throw new Error('参数曲线细分超出显示预算');
    if(flat(3*a,3*b,u,v,depth)){indices.push(a,b);return;}
    const t=(u+v)/2,m=vertices.length/3;
    if(--budget<0||depth===20||!(u<t&&t<v))throw new Error('参数曲线细分超出显示预算');
    if(!append(t))return;
    segment(a,m,u,t,depth+1);
    segment(m,b,t,v,depth+1);
  }
  // A rejected seed cell may contain a very short excluded interval.
  // Recover its regular sides separately. The guard uses the original
  // denominator on the exact binary endpoints, even for removable poles.
  // Consecutive poles can bound a whole finite component. Probe inside
  // even if both lattice values are invalid. Preserve the ordinary split
  // budget for reachable arcs on entirely out-of-range inputs.
  // A cancelled base factor can have arbitrarily close distinct roots.
  // Only the original guard sees them. Isolate them to binary resolution
  // without spending the same depth on wholly out-of-range branches.
  let hiddenProbes=2048;
  function recover(a:number,b:number,u:number,v:number,depth:number){
    if(!clear||depth>=48)return;
    if(!usable[a]&&!usable[b]&&(depth>=4||hiddenProbes--<=0))return;
    const t=u+(v-u)/2,m=vertices.length/3;
    if(!(u<t&&t<v))return;
    if(--budget<0)throw new Error('参数曲线细分超出显示预算');
    usable[m]=append(t);
    function half(i:number,j:number,l:number,r:number){
      // Leave a few representable steps around exclusions so a rounded
      // world coordinate cannot become the excluded endpoint again.
      const pad=4*Number.EPSILON*Math.max(Math.abs(l),Math.abs(r));
      if(r-l<=pad)return;
      if(usable[i]&&usable[j]&&clear!(l-pad,r+pad))segment(i,j,l,r,0);
      else recover(i,j,l,r,depth+1);
    }
    half(a,m,u,t);
    half(m,b,t,v);
  }
  for(let i=0;i<n;i++){
    if(checkpoint&&!(i%32))checkpoint();
    if(usable[i]&&usable[i+1]&&(!finite||finite(i,0)))segment(i,i+1,axis[i],axis[i+1],0);
    else if(denominator&&recoverSides)recover(i,i+1,axis[i],axis[i+1],0);
  }
  if(!indices.length)throw new Error('显示区间内没有可安全连接的有限采样片');
  const aligned=parameters&&(!finite||clear)&&
    alignCover(denominator?[...polys,denominator]:polys,parameters,vertices,indices,append,flat);
  return {vertices,indices:aligned??indices,normals:[],...parameters&&{curveParameters:{t:Float64Array.from(parameters),power}}};
}

// A whole parameter edge may map to a single vertex (cone tips, poles).
// Keep the neighboring noncollapsed triangle with its original winding.
export function surfaceTriangle(indices:number[],v:number[],a:number,b:number,c:number){
  const p=3*a,q=3*b,r=3*c;
  const x=v[q]-v[p],y=v[q+1]-v[p+1],z=v[q+2]-v[p+2];
  const u=v[r]-v[p],w=v[r+1]-v[p+1],h=v[r+2]-v[p+2];
  if(y*h!==z*w||z*u!==x*h||x*w!==y*u)indices.push(a,b,c);
}

// Both diagonals interpolate the parameter-space center. Prefer the one
// whose midpoint better approximates the evaluated surface there. Neither
// triangle crosses a cell boundary, so atlas seams and incidence are intact.
export function surfaceCell(indices:number[],vertices:number[],a:number,b:number,x:number,y:number,z:number,c=a+1,d=b+1){
  const error=(p:number,q:number)=>
    (vertices[p]+vertices[q]-2*x)**2+
    (vertices[p+1]+vertices[q+1]-2*y)**2+
    (vertices[p+2]+vertices[q+2]-2*z)**2;
  if(error(3*a,3*d)<.99*error(3*b,3*c)){
    surfaceTriangle(indices,vertices,a,b,d);
    surfaceTriangle(indices,vertices,a,d,c);
  }else{
    surfaceTriangle(indices,vertices,a,b,c);
    surfaceTriangle(indices,vertices,c,b,d);
  }
}
