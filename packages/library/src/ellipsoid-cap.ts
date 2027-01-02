import type {SampledMap} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {ellipsoidCorner} from './ellipsoid-corner.ts';
import {checkEllipsoidMesh} from './ellipsoid-precision.ts';
import {oversizedCoefficient} from './ideal.ts';
import {rationalWords} from './numeric/binary-source.ts';
import {plus,times,type Rational as Q} from './polynomial.ts';
import type {CentralQuadric} from './quadric-chart.ts';
import {compare,difference,divide,negate} from './roots.ts';

const precision='椭球截片超出显示精度';
const abs=(x:Q)=>x[0]<0n?negate(x):x;
const square=(x:Q)=>times(x,x);
function bounded(x:Q){
  if(oversizedCoefficient(x))throw new Error('椭球截片超过预览预算');
  return x;
}

// The centre is strictly beyond one face. At inward distance h from
// that face only the near root is visible. In transverse units the
// disk has squared radius 1-gap²/a², with a the axial semiaxis.
// Prove that the opposite face and all sides miss this whole disk.
function footprint(q:CentralQuadric,r:Q){
  if(q.free.length||!q.constant[0]||q.axes.length<2)return;
  const axis=q.center.findIndex(c=>compare(abs(c),r)>0n);
  if(axis<0)return;
  // Store squared semiaxes. An axial section omits its fixed coordinate.
  const radii:Q[]=[];
  for(const {weight,direction} of q.axes){
    const i=direction.findIndex(x=>x[0]);
    if(i<0||radii[i]||direction[i][0]!==direction[i][1]||
       direction.some((x,j)=>j!==i&&x[0])||weight[0]*q.constant[0]>=0n)return;
    radii[i]=bounded(divide(negate(q.constant),weight));
  }
  if(!radii[axis])return;
  if(q.axes.length===3&&q.center.some((x,i)=>i!==axis&&compare(abs(x),r)>0n))
    return {corner:true as const,r,radii};
  const c=abs(q.center[axis]),gap=bounded(difference(c,r));
  const height=bounded(difference(radii[axis],bounded(square(gap))));
  if(height[0]<0n||compare(radii[axis],bounded(square(plus(c,r))))>=0n)return;
  const fraction=bounded(divide(height,radii[axis]));
  const widths=radii.map(a=>bounded(times(a,fraction)));
  for(let i=0;i<3;i++)if(i!==axis){
    const room=bounded(difference(r,abs(q.center[i])));
    if(room[0]<=0n||widths[i]&&compare(widths[i],bounded(square(room)))>=0n)return;
  }
  return {corner:false as const,axis,gap,height,fraction,radii,widths};
}

export function ellipsoidCap(q:CentralQuadric,radius:number,n:number,orientation:number):SampledMap|undefined{
  if(!Number.isSafeInteger(n)||n<1||n>160)return;
  let plan;
  try{plan=footprint(q,boxRadius(radius));}catch{return;}
  if(!plan)return;
  if(plan.corner)return ellipsoidCorner(q,plan.radii,plan.r,radius,n,orientation);
  const {axis}=plan,side=q.center[axis][0]<0n?-1:1,surface=q.axes.length===3;
  const j=(axis+(plan.radii[(axis+1)%3]?1:2))%3,k=(axis+2)%3;
  const center=q.center.map(([a,b])=>rationalWords(a,b,true));
  const coverage={status:'verified' as const,unresolved:0};
  if(!plan.height[0]){
    const pole:[number,number,number]=[center[0].hi,center[1].hi,center[2].hi];
    pole[axis]=side*radius;
    if(!pole.every((x,i)=>i===axis||Math.abs(x)<radius))throw new Error(precision);
    const normal=[0,0,0];
    normal[axis]=-side*orientation;
    checkEllipsoidMesh(q,{vertices:pole,normals:normal,indices:[]},orientation);
    return {vertices:[],normals:[],indices:[],isolated:[pole],coverage};
  }
  const real=([a,b]:Q)=>{
    const x=rationalWords(a,b,false).hi;
    if(!(x>=2**-1022&&Number.isFinite(x)))throw new Error(precision);
    return x;
  };
  const gap=real(plan.gap),height=real(plan.height),angle=Math.atan2(Math.sqrt(height),gap);
  const radii=plan.radii.map(real),width=plan.widths.map(x=>Math.sqrt(real(x)));
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  function point(u:number,t:number){
    // Rationalize sqrt(gap²+v)-gap. The rim is exactly on the face.
    const v=height*(1-u*u),depth=v/(Math.hypot(gap,Math.sqrt(v))+gap);
    const delta=[0,0,0];
    delta[axis]=-side*(gap+depth);
    delta[j]=width[j]*u*Math.cos(t);
    if(surface)delta[k]=width[k]*u*Math.sin(t);
    const g=delta.map((x,i)=>radii[i]?x/radii[i]:0),norm=Math.hypot(...g);
    if(!(norm>0&&Number.isFinite(norm)))throw new Error(precision);
    for(let i=0;i<3;i++){
      const c=center[i],x=i===axis?side*(radius-depth):c.hi+delta[i];
      const rim=i===axis&&Math.abs(u)===1;
      if(!(rim?x===side*radius:Math.abs(x)<radius))throw new Error(precision);
      if(i!==axis&&width[i]&&!(Math.abs(x-c.hi-c.lo-delta[i])<1e-7*width[i]))throw new Error(precision);
      vertices.push(x);
      if(surface)normals.push(orientation*g[i]/norm);
    }
  }
  if(!surface){
    // Traverse the arc in positive order in the two exact chart axes.
    const direction=q.axes[0].direction[axis][0]?-side:side;
    for(let i=-n;i<=n;i++){
      const u=Math.abs(i)===n?Math.sign(i):Math.sin(angle*i/n)/Math.sin(angle);
      point(direction*u,0);
      if(i<n)indices.push(i+n,i+n+1);
    }
    const mesh={vertices,normals,indices,parts:[{start:0,count:indices.length}],coverage};
    checkEllipsoidMesh(q,mesh,orientation);
    return mesh;
  }
  // Do not request smaller cells than the existing three-point
  // determinant check can separate on the unit sphere.
  const rings=Math.max(1,Math.min(Math.ceil(n/4),Math.floor(Math.sqrt(real(plan.fraction)/(16384*Number.EPSILON)))));
  const face=(a:number,b:number,c:number)=>{
    if(side*orientation<0)indices.push(a,b,c);else indices.push(a,c,b);
  };
  point(0,0);
  let previous=0;
  for(let r=1;r<=rings;r++){
    const start=vertices.length/3,m=12*r;
    const u=r===rings?1:Math.sin(angle*r/rings)/Math.sin(angle);
    for(let s=0;s<m;s++){
      point(u,2*Math.PI*s/m);
      const inner=s-Math.floor(s/r),next=start+(s+1)%m;
      const mid=r===1?0:previous+inner%(m-12);
      face(mid,start+s,next);
      if(s%r<r-1)face(mid,next,previous+(inner+1)%(m-12));
    }
    previous=start;
  }
  const mesh={vertices,normals,indices,coverage};
  checkEllipsoidMesh(q,mesh,orientation);
  return mesh;
}
