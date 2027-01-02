import type {Equation,SampledMap} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {pullback} from './common-surface.ts';
import {adaptiveRing} from './ellipsoid-preview.ts';
import {isAlgebraicEquation} from './equations.ts';
import {checkOrderedFrame} from './frame-conditioned.ts';
import {liftTerms} from './homogenize.ts';
import {oversizedCoefficient} from './ideal.ts';
import {normalizedShell} from './local-power-chart.ts';
import {powerCoordinates} from './local-power-form.ts';
import {coefficient,fraction,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import type {Projection} from './power-preview.ts';
import {compare,difference,divide,encode,negate,one,zero} from './roots.ts';
import {checkedPoint} from './support-residual.ts';

const xyz=[0,1,2];
const absolute=(q:Q)=>q[0]<0n?negate(q):q;
const real=(q:Q)=>numeric(encode(q));
const precision='混合幂曲面或截线回代超出显示精度';
const coverage={status:'verified' as const,unresolved:0};
function bounded(x:Q){
  if(oversizedCoefficient(x))throw new Error('扰动界超出系数预算');
  return x;
}
function power(q:Q,d:number):Q{
  if(Math.max(...q.map(x=>x.toString(2).length))*d>4096)throw new Error('扰动界超出次数预算');
  return [q[0]**BigInt(d),q[1]**BigInt(d)];
}

// Propose an upward dyadic rounding and verify it by powering in Q.
// Floating point selects a candidate only, never the inequality.
function upper(q:Q,d:number){
  const x=real(q)**(1/d),k=Math.floor(Math.log2(x));
  const bits=Math.min(36,Math.floor(4080/d)-Math.abs(k)-2);
  if(bits<8||!Number.isFinite(k))throw new Error(precision);
  const m=BigInt(Math.ceil(x*2**(bits-k)));
  for(const n of [m,m+1n]){
    const v=fraction(n<<BigInt(Math.max(0,k-bits)),1n<<BigInt(Math.max(0,bits-k)));
    if(compare(power(v,d),q)>=0n)return v;
  }
  throw new Error(precision);
}

type Term={x:number;y:number;z:number;k:number;c:number};
type Cost={p:readonly number[];k:number;value:Q;size:Q};
const safety:Q=[7n,8n];

// In the unscaled local chart, charge each mixed term of a lower
// homogeneous layer to its pure powers by weighted AM-GM. Positive
// even terms need no charge. This also handles a semidefinite layer.
function nonnegative(layer:Cost[]){
  const balance=[zero,zero,zero];
  for(const {p,k,value} of layer){
    const axis=p.indexOf(k);
    if(axis>=0&&axis<3)balance[axis]=bounded(plus(balance[axis],value));
    else if(value[0]<0n||xyz.some(i=>p[i]%2))for(const i of xyz)
      balance[i]=bounded(difference(balance[i],times(absolute(value),fraction(BigInt(p[i]),BigInt(k)))));
  }
  return balance.every(a=>a[0]>=0n);
}

// Along each unit d-norm ray write F = P(t) + R(t) - 1 with P a
// polynomial in t with nonnegative coefficients and lowest degree m.
// Its degree-d coefficient is at least 1-loss. For t>=1 the slope
// t F' >= d*(1-loss-B)*t^d, B the cost of R. At any root with t<1,
// t F' >= m + sum (k-m)R_k t^k. A strict lower bound proves the
// unique positive crossing, including for large positive perturbations.
function envelope(costs:Cost[],d:number,isolated:boolean,total:Q){
  if(!isolated&&compare(total,safety)<=0n)return total;
  const load=[zero,zero,zero],layers=new Map<number,Cost[]>();
  for(const t of costs){
    if(t.k===d){
      if(t.value[0]<0n||xyz.some(i=>t.p[i]%2))for(const i of xyz)
        load[i]=bounded(plus(load[i],times(t.size,fraction(BigInt(t.p[i]),BigInt(d)))));
    }else{
      const group=layers.get(t.k)??[];
      group.push(t);layers.set(t.k,group);
    }
  }
  let m=d,loss=load.reduce((a,b)=>compare(a,b)>0n?a:b);
  const residual:Cost[]=[];
  for(const [k,layer] of layers){
    if(k%2===0&&nonnegative(layer)){m=Math.min(k,m);continue;}
    for(const t of layer){
      if(t.value[0]>0n&&xyz.every(i=>!(t.p[i]%2)))m=Math.min(k,m);
      else residual.push(t);
    }
  }
  if(isolated&&residual.length)return;
  let slope=zero;
  for(const t of residual){
    loss=bounded(plus(loss,t.size));
    slope=bounded(plus(slope,times(t.size,fraction(BigInt(Math.abs(t.k-m)),BigInt(m)))));
  }
  if(compare(loss,safety)<=0n&&compare(slope,safety)<=0n)return loss;
}

// Write F = sum u_i^d - 1 + R(u) after translating the origin and
// scaling each exact axis by its positive extent. B bounds the absolute
// coefficient sum of R. Along a ray of unit d-norm, |R(t)| <= B max(1,t^d).
// At every zero with t<=1, t F' = d - sum (d-k) R_k >= d(1-B).
// For t>=1, t F' >= d(1-B)t^d. Thus there is exactly one positive
// root per direction and t^d <= 1/(1-B). At level zero a homogeneous
// R satisfying the same bound leaves just the origin.
function certify(e:Equation,radius:number,n:number,plane:Projection|undefined,chart:ReturnType<typeof powerCoordinates>){
  if(!chart||chart.values.size>128)return;
  const {inverse,rows,powers,orientation,local}=chart,d=e.degree;
  const rest=Array.from(chart.values,([key,c])=>({powers:key.split(',').map(Number),coefficient:encode(c)}));
  // Separable perturbations retain their existing axis/window path.
  if(!rest.some(t=>t.powers.slice(0,3).filter(Boolean).length>=2))return;
  const affine=[...inverse,[zero,zero,zero,one]];
  const transform=local?local.rows.map(r=>[0,1,2,3].map(j=>
    bounded(r.reduce((s,c,i)=>plus(s,times(c,affine[i][j])),zero)))):affine;
  const change=plane?transform.map(r=>[r[0],r[1],zero,r[3]]):transform;
  const reduced=pullback({degree:d,terms:rest},change,{left:50000,maxTerms:128});
  const nonconstant=reduced.terms.filter(t=>t.powers[3]<d);
  if(!nonconstant.length||n*n*nonconstant.length>200000)return;
  const level=negate(coefficient(reduced.terms.find(t=>t.powers[3]===d)?.coefficient??'0'));
  const isolated=!level[0];
  const sign=powers[0].weight[0]<0n?-1:1;
  const scale=isolated?(sign<0?negate(one):one):level;
  if(powers.some(p=>p.weight[0]*scale[0]<=0n))return;
  const sizes=powers.map(p=>bounded(divide(scale,p.weight)));
  const extents=sizes.map(q=>real(q)**(1/d)),caps=sizes.map(q=>upper(q,d));
  let total=zero;
  const terms:Term[]=[],costs:Cost[]=[];
  for(const t of nonconstant){
    const q=bounded(divide(coefficient(t.coefficient),scale));
    let size=absolute(q),c=real(q);
    for(let i=0;i<sizes.length;i++)if(t.powers[i]){
      size=bounded(times(size,power(caps[i],t.powers[i])));
      c*=extents[i]**t.powers[i];
    }
    total=bounded(plus(total,size));
    if(!Number.isFinite(c)||!c)return;
    const [x,y,z,w]=t.powers;
    terms.push({x,y,z,k:d-w,c});
    costs.push({p:t.powers,k:d-w,value:q,size});
  }
  const bound=envelope(costs,d,isolated,total);
  if(!bound)return;
  const r=boxRadius(radius),origin=inverse.map(row=>row[3]);
  if(isolated){
    if(origin.some(q=>compare(absolute(q),r)>0n))return;
    return {point:origin,weights:powers.map(p=>p.weight)};
  }
  // Containment must follow from the whole radial envelope, including
  // the eliminated coordinate on an oblique carrier plane.
  const limits=sizes.map(q=>upper(divide(q,difference(one,bound)),d));
  for(const [j,row] of inverse.entries()){
    const width=limits.reduce((s,u,i)=>bounded(plus(s,times(u,absolute(row[i])))),absolute(origin[j]));
    if(compare(width,r)>=0n)return;
  }
  if(plane)extents.push(1);
  const matrix=rows.map((row,i)=>xyz.map(j=>real(row[j])/extents[i]));
  const vectors=inverse.map(row=>xyz.map(i=>real(row[i])*extents[i]));
  const center=origin.map(real);
  if(![...matrix.flat(),...vectors.flat(),...center].every(Number.isFinite))return;
  if(xyz.some(i=>!center[i]&&origin[i][0]||xyz.some(j=>
    !matrix[i][j]&&rows[i][j][0]||!vectors[i][j]&&inverse[i][j][0])))return;
  return {terms,d,center,matrix,vectors,orientation,sign,curve:!!plane};
}

type Chart=Extract<NonNullable<ReturnType<typeof certify>>,{terms:Term[]}>;
const dot=(r:number[],x:number,y:number,z:number)=>r[0]*x+r[1]*y+r[2]*z;
function generate(chart:Chart,n:number,radius:number):SampledMap{
  const {terms,d,center,matrix:M,vectors:V,orientation,sign,curve}=chart;
  const size=V.map((r,i)=>Math.abs(center[i])+2*(Math.abs(r[0])+Math.abs(r[1])+(curve?0:Math.abs(r[2]))));
  const amplification=Math.max(...M.map(r=>r.reduce((s,v,i)=>s+Math.abs(v)*size[i],0)));
  if(!(16*Number.EPSILON*d*amplification<1e-10))throw new Error(precision);
  const coefficients=new Float64Array(terms.length);
  const normals:number[]=[],vertices:number[]=[];
  function point(x:number,y:number,z:number){
    const norm=(x**d+y**d+z**d)**(1/d);
    x/=norm;y/=norm;z/=norm;
    for(let i=0;i<terms.length;i++){
      const p=terms[i];
      coefficients[i]=p.c*x**p.x*y**p.y*z**p.z;
    }
    let lo=0,hi=2,t=1;
    for(let step=0;step<48;step++){
      const base=t**(d-1);
      let value=base*t-1,slope=d*base;
      for(let i=0;i<terms.length;i++){
        const k=terms[i].k,q=coefficients[i]*t**(k-1);
        value+=q*t;slope+=q*k;
      }
      if(Math.abs(value)<1e-13)break;
      if(value<0)lo=t;else hi=t;
      const next=t-value/slope;
      t=next>lo&&next<hi?next:(lo+hi)/2;
    }
    const index=vertices.length/3;
    for(let i=0;i<3;i++){
      const a=center[i]+t*dot(V[i],x,y,z);
      if(!(Math.abs(a)<=radius))throw new Error(precision);
      vertices.push(a);
    }
    return index;
  }
  const topology=curve?adaptiveRing(n,Math.max(...V.map(r=>Math.hypot(r[0],r[1]))),vertices,
    ([x,y])=>point(x,y,0)):normalizedShell(n,d,sign*orientation);
  if('vertices' in topology){
    const v=topology.vertices;
    for(let i=0;i<v.length;i+=3)point(v[i],v[i+1],v[i+2]);
  }
  // Independently map published world vertices back to the equation
  // before accepting the coverage certificate or emitting any normals.
  for(let i=0;i<vertices.length;i+=3){
    const a=vertices[i]-center[0],b=vertices[i+1]-center[1],c=vertices[i+2]-center[2];
    const x=dot(M[0],a,b,c),y=dot(M[1],a,b,c),z=dot(M[2],a,b,c);
    let dx=d*x**(d-1),dy=d*y**(d-1),dz=d*z**(d-1),f=x**d+y**d+z**d-1,size=f+2;
    for(const p of terms){
      const u=x**p.x,v=y**p.y,w=z**p.z;
      const value=p.c*u*v*w;
      f+=value;size+=Math.abs(value);
      if(p.x)dx+=p.c*p.x*x**(p.x-1)*v*w;
      if(p.y)dy+=p.c*p.y*u*y**(p.y-1)*w;
      if(p.z)dz+=p.c*p.z*u*v*z**(p.z-1);
    }
    if(!(Math.abs(f)+size*16*d*Number.EPSILON<1e-10)||curve&&!(Math.abs(z)<1e-11))throw new Error(precision);
    if(curve)continue;
    for(let j=0;j<3;j++)normals.push(sign*(dx*M[0][j]+dy*M[1][j]+dz*M[2][j]));
    const length=Math.hypot(normals[i],normals[i+1],normals[i+2]);
    if(!(length>0&&Number.isFinite(length)))throw new Error(precision);
    for(let j=i;j<i+3;j++)normals[j]/=length;
  }
  return {vertices,normals,indices:topology.indices,parts:'parts' in topology?topology.parts:undefined,coverage,preserveVertexPrecision:true};
}

// A mixed term x_i^(d-1)*x_j changes the moments used to propose a
// common shear. Try the original axes as a second exact decomposition.
// Every non-pure term must then pass the same proof as a remainder.
function diagonal(e:Equation,plane?:Projection){
  const terms=liftTerms(e)??e.terms;
  if(!terms.some(({powers:[x,y,z]})=>x+y+z===e.degree&&(x&&y||x&&z||y&&z)))return;
  return powerCoordinates(e,plane,true);
}

export function perturbedPowerPreview(e:Equation,radius:number,n:number,plane?:Projection):SampledMap|undefined{
  if(e.degree<=12||e.degree>128||e.degree%2||e.terms.length>192)return;
  return samplePerturbation(e,radius,n,plane);
}

function samplePerturbation(e:Equation,radius:number,n:number,plane?:Projection):SampledMap|undefined{
  let chart;
  try{chart=certify(e,radius,n,plane,powerCoordinates(e,plane));}catch{/* Try the unchanged axes. */}
  if(!chart)try{chart=certify(e,radius,n,plane,diagonal(e,plane));}catch{return;}
  if(!chart)return;
  if(chart.point)return {vertices:[],indices:[],normals:[],isolated:[checkedPoint(e,chart.point,chart.weights)],coverage};
  return generate(chart,n,radius);
}

// This is a dispatch hint only. The stored lift is invalidated by any
// coefficient edit. The frame and the radial bound are checked anew.
export function liftedPerturbationCandidate(e:Equation):boolean{
  if(!e.frame||e.sourceChart||e.degree<=12||e.degree>128||e.degree%2)return false;
  const terms=liftTerms(e);
  return !!terms&&terms.length<=192&&terms.some(({powers:[x,y,z]})=>x&&y||x&&z||y&&z);
}

// A short affine lift can have thousands of homogeneous terms or several
// hundred world terms. Recover all leading powers and subtract them over
// Q before applying the residual budget. The independently expanded world
// polynomial must pass the same test, with no dependence on lift metadata.
export function liftedPerturbationPreview(e:Equation,radius:number,n:number):SampledMap|undefined{
  if(!Number.isSafeInteger(n)||n<2||n>160||!(radius>0&&Number.isFinite(radius)))return;
  if(e.frame){
    if(!liftedPerturbationCandidate(e))return;
    checkOrderedFrame(e);
  }else if(e.degree<=12||e.degree>64||e.degree%2||e.terms.length<=192||e.terms.length>2048||
    !e.terms.some(t=>t.powers[3]===e.degree))return;
  if(isAlgebraicEquation(e))return;
  return samplePerturbation(e,radius,n);
}
