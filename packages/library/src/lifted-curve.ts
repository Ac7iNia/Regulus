import type {Equation} from '@projective3d/contracts';
import {equationRevision} from './equation-revision.ts';
import {liftTerms} from './homogenize.ts';
import {pullback} from './common-surface.ts';
import {numeric,type Rational} from './polynomial.ts';
import {centralQuadric} from './quadric-chart.ts';
import {divide,encode,negate,one,zero} from './roots.ts';

const value=(q:Rational)=>numeric(encode(q));
export type AngularTerm={i:number;j:number;c:number};

// A cylinder with a definite transverse section has the global chart
// P = O + U cos(t) + V sin(t) + D s. Pull back the second form *before*
// rounding to check the degree in s after any change of frame.
function project(cylinder:Equation,other:Equation){
  if(cylinder.degree!==2||other.degree<2||other.terms.length>128)return;
  const q=centralQuadric([cylinder]);
  if(!q||q.axes.length!==2||q.free.length!==1||!q.constant[0])return;
  const [a,b]=q.axes,[d]=q.free;
  const squared=q.axes.map(({weight})=>divide(negate(q.constant),weight));
  const scale=squared.map(x=>Math.sqrt(value(x)));
  if(!scale.every(x=>x>0&&Number.isFinite(x)))return;
  const matrix=q.center.map((x,i)=>[a.direction[i],b.direction[i],d[i],x]);
  matrix.push([zero,zero,zero,one]);
  const e=pullback(other,matrix,{left:24000});
  const U=a.direction.map(x=>value(x)*scale[0]),V=b.direction.map(x=>value(x)*scale[1]);
  return {O:q.center.map(value),U,V,D:d.map(value),e,scale,squared,matrix};
}
export type CylinderChart=NonNullable<ReturnType<typeof project>>;

// Retain at most one partner per cylinder. Both inputs participate
// in the pullback and an edit on either side invalidates it.
type Revision=ReturnType<typeof equationRevision>;
const cache=new WeakMap<Revision,{other:Revision;result:CylinderChart|undefined;image?:Revision}>();
export function cylinderChart(cylinder:Equation,other:Equation){
  if(cylinder.degree!==2)return;
  const key=equationRevision(cylinder,liftTerms(cylinder)),rhs=equationRevision(other,liftTerms(other));
  const previous=cache.get(key);
  if(previous?.other===rhs&&(!previous.result||previous.image===equationRevision(previous.result.e)))return previous.result;
  const result=project(cylinder,other);
  cache.set(key,{other:rhs,result,image:result&&equationRevision(result.e)});
  return result;
}

function linear(chart:CylinderChart){
  const {e,scale}=chart,A:AngularTerm[]=[],B:AngularTerm[]=[];
  for(const {powers:[i,j,k],coefficient} of e.terms){
    if(k>1)return;
    const c=numeric(coefficient)*scale[0]**i*scale[1]**j;
    if(!Number.isFinite(c)||!c)return;
    (k?A:B).push({i,j,c:k?c:-c});
  }
  if(!A.length)return;
  return {A,B,degree:e.degree};
}
type Profile=NonNullable<ReturnType<typeof linear>>;
type IntervalBounds={size:number;first:number;second:number};
type RootPair={
  factor:AngularTerm;
  radicand:AngularTerm[];
  bound:(X:number[],Y:number[],endpointMin:number,dt:number,guard:number)=>
    (IntervalBounds&{rounding:number})|undefined;
};

function evaluate(terms:AngularTerm[],x:number,y:number){
  let z=0;
  for(const {i,j,c} of terms)z+=c*x**i*y**j;
  return z;
}

// On a quadrant, |cos| and |sin| are monotone. Bound a polynomial
// and its first two angular derivatives using their endpoint maxima.
// This is a display error estimate in f64, not an interval certificate.
export function angularBounds(terms:AngularTerm[],X:number[],Y:number[]){
  let size=0,first=0,second=0;
  for(const {i,j,c} of terms){
    const k=Math.abs(c),s=k*X[i]*Y[j];
    size+=s;
    if(i)first+=k*i*X[i-1]*Y[j+1];
    if(j)first+=k*j*X[i+1]*Y[j-1];
    second+=s*(i+j+2*i*j);
    if(i>1)second+=k*i*(i-1)*X[i-2]*Y[j+2];
    if(j>1)second+=k*j*(j-1)*X[i+2]*Y[j-2];
  }
  return {size,first,second};
}

// Trace both signs on the same angular partition. A single index can
// belong to both sheets only at an explicit zero of the signed factor.
export function traceLift({O,U,V,D}:CylinderChart,{A,B,degree}:Profile,radius:number,n:number,pair?:RootPair,
  chargeVisit?:(cost:number)=>void){
  const base=Math.hypot(...U,...V),height=Math.hypot(...D);
  const tolerance=3.5e-5*Math.min(1,base)*(36/n)**2;
  const cost=degree+A.length+B.length+(pair?.radicand.length??0);
  const guard=Number.EPSILON*32*cost;
  if(!(base>0&&height>0&&Number.isFinite(base+height)&&tolerance>guard*(base+Math.hypot(...O))))return;
  const vertices:number[]=[],indices:number[]=[];
  const X=[1],Y=[1],upper:number[]=[],lower:number[]=[];
  let work=250000;
  function point(x:number,y:number){
    const denominator=evaluate(A,x,y),center=evaluate(B,x,y);
    const world=(s:number)=>O.map((c,i)=>c+U[i]*x+V[i]*y+D[i]*s);
    if(!pair)return {x,y,denominator,p:world(center/denominator),root:1};
    const {i,j}=pair.factor,contact=!!i&&x===0||!!j&&y===0;
    const root=evaluate(pair.radicand,x,y);
    const delta=x**i*y**j*Math.sqrt(root);
    const p=world((center+delta)/denominator);
    return {x,y,denominator,p,q:contact?p:world((center-delta)/denominator),root};
  }
  type Point=ReturnType<typeof point>;
  function visit(a:Point,b:Point,dt:number,depth:number):boolean{
    // Internal experiments can supply a cancellable per-request meter.
    // All ordinary callers retain the fixed visit ceiling.
    if(chargeVisit)chargeVisit(cost);
    else work-=cost;
    if(work<0||depth>24||vertices.length>=3*16384)return false;
    if(!(a.denominator*b.denominator>0&&a.root>0&&b.root>0)||!a.p.every(x=>Math.abs(x)<radius))return false;
    if(a.q&&(!a.q.every(x=>Math.abs(x)<radius)||a.q!==a.p&&a.q.every((x,j)=>x===a.p[j])))return false;
    const x=Math.max(Math.abs(a.x),Math.abs(b.x)),y=Math.max(Math.abs(a.y),Math.abs(b.y));
    for(let i=1;i<=degree+2;i++){X[i]=X[i-1]*x;Y[i]=Y[i-1]*y;}
    const g=angularBounds(A,X,Y);
    // Every parameter lies within dt/2 of an endpoint. Never bridge a
    // possible pole or silently discard a generator where A and B vanish.
    const minA=Math.min(Math.abs(a.denominator),Math.abs(b.denominator))-dt*g.first/2-guard*g.size;
    const gap=pair?.bound(X,Y,Math.min(a.root,b.root),dt,guard);
    if(minA>0&&(!pair||gap)){
      const f=angularBounds(B,X,Y);
      if(gap){f.size+=gap.size;f.first+=gap.first;f.second+=gap.second;}
      const s=f.size/minA;
      // Differentiate A*s=B twice, then bound the interpolation error
      // in world space. Refining the projected ellipse alone misses bends.
      const first=(f.first+g.first*s)/minA;
      const second=(f.second+g.second*s+2*g.first*first)/minA;
      const rounding=height*(guard*(f.size+s*g.size)+(gap?.rounding??0))/minA;
      const error=(base+height*second)*dt*dt/8+rounding;
      const inside=(p:number[])=>p.every(x=>Math.abs(x)+error<radius);
      if(error<tolerance&&inside(a.p)&&inside(b.p)&&(!a.q||!b.q||
          (a.q!==a.p||b.q!==b.p)&&inside(a.q)&&inside(b.q))){
        upper.push(vertices.length/3);
        vertices.push(...a.p);
        if(a.q){
          lower.push(a.q===a.p?upper.at(-1)!:vertices.length/3);
          if(a.q!==a.p)vertices.push(...a.q);
        }
        return true;
      }
    }
    const u=a.x+b.x,v=a.y+b.y,r=Math.hypot(u,v),m=point(u/r,v/r);
    return visit(a,m,dt/2,depth+1)&&visit(m,b,dt/2,depth+1);
  }
  const corners=[point(1,0),point(0,1),point(-1,0),point(0,-1)];
  // A resolution-dependent seed avoids long plateaus between dyadic
  // subdivision levels. Keep exact quadrant ends shared across charts.
  const countPerQuadrant=Math.max(1,Math.ceil(n/4)),dt=Math.PI/(2*countPerQuadrant);
  let start=corners[0];
  for(let k=0;k<4;k++)for(let j=1;j<=countPerQuadrant;j++){
    const t=k*Math.PI/2+j*dt;
    const end=j===countPerQuadrant?corners[(k+1)%4]:point(Math.cos(t),Math.sin(t));
    if(!visit(start,end,dt,0))return;
    start=end;
  }
  for(const row of [upper,lower])
    for(let i=0;i<row.length;i++)indices.push(row[i],row[(i+1)%row.length]);
  return {vertices,indices,normals:[] as number[]};
}

// Only replace the general path when the complete finite loop fits.
// Cropped loops, poles, unsupported coefficients and budget exhaustion
// leave the caller's original equations untouched for the other charts.
export function liftedCurve(world:Equation[],radius:number,n:number){
  if(world.length!==2||world.some(e=>e.frame||e.degree<2))return;
  if(!Number.isFinite(radius)||radius<=0||!Number.isFinite(n)||n<=0||4*Math.ceil(n/4)>16384)return;
  for(const i of [0,1]){
    try{
      const q=cylinderChart(world[i],world[1-i]),profile=q&&linear(q);
      if(q&&profile){
        const result=traceLift(q,profile,radius,n);
        if(result)return result;
      }
    }catch{/* Exact change of coordinates unavailable within budget. */}
  }
}
