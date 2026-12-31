import type {Equation,SampledMap} from '@projective3d/contracts';
import {boxRadius,displayPosition} from './affine-trace.ts';
import {pullback} from './common-surface.ts';
import {adaptiveRing} from './ellipsoid-preview.ts';
import {oversizedCoefficient} from './ideal.ts';
import {powerCoordinates} from './local-power-form.ts';
import {coefficient,fraction,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {powerShell,type Projection} from './power-preview.ts';
import {compare,difference,divide,encode,negate,one,zero} from './roots.ts';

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
// Write F = sum u_i^d - 1 + R(u) after translating the origin and
// scaling each exact axis by its positive extent. B bounds the absolute
// coefficient sum of R. Along a ray of unit d-norm, |R(t)| <= B max(1,t^d).
// At every zero with t<=1, t F' = d - sum (d-k) R_k >= d(1-B).
// For t>=1, t F' >= d(1-B)t^d. Thus there is exactly one positive
// root per direction and t^d <= 1/(1-B). At level zero a homogeneous
// R satisfying the same bound leaves just the origin.
function certify(e:Equation,radius:number,n:number,plane?:Projection){
  const chart=powerCoordinates(e,plane);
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
  if(isolated&&nonconstant.some(t=>t.powers[3]))return;
  const sign=powers[0].weight[0]<0n?-1:1;
  const scale=isolated?(sign<0?negate(one):one):level;
  if(powers.some(p=>p.weight[0]*scale[0]<=0n))return;
  const sizes=powers.map(p=>bounded(divide(scale,p.weight)));
  const extents=sizes.map(q=>real(q)**(1/d)),caps=sizes.map(q=>upper(q,d));
  let bound=zero;
  const terms:Term[]=[];
  for(const t of nonconstant){
    const q=bounded(divide(coefficient(t.coefficient),scale));
    let size=absolute(q),c=real(q);
    for(let i=0;i<sizes.length;i++)if(t.powers[i]){
      size=bounded(times(size,power(caps[i],t.powers[i])));
      c*=extents[i]**t.powers[i];
    }
    bound=bounded(plus(bound,size));
    // Keep numerical room for the radial derivative and root bracket.
    if(compare(bound,[7n,8n])>0n||!Number.isFinite(c)||!c)return;
    const [x,y,z,w]=t.powers;
    terms.push({x,y,z,k:d-w,c});
  }
  const r=boxRadius(radius),origin=inverse.map(row=>row[3]);
  if(isolated){
    if(origin.some(q=>compare(absolute(q),r)>0n))return;
    return {point:displayPosition(origin)};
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
    ([x,y])=>point(x,y,0)):powerShell(n,[d,d,d],[0,0,0],[1,1,1],sign*orientation,false);
  if('vertices' in topology){
    const v=topology.vertices;
    for(let i=0;i<v.length;i+=3)point(v[i],v[i+1],v[i+2]);
  }
  // Independently map published world vertices back to the equation
  // before accepting the coverage certificate or emitting any normals.
  for(let i=0;i<vertices.length;i+=3){
    const a=vertices[i]-center[0],b=vertices[i+1]-center[1],c=vertices[i+2]-center[2];
    const x=dot(M[0],a,b,c),y=dot(M[1],a,b,c),z=dot(M[2],a,b,c);
    let dx=d*x**(d-1),dy=d*y**(d-1),dz=d*z**(d-1),f=x**d+y**d+z**d-1;
    for(const p of terms){
      const u=x**p.x,v=y**p.y,w=z**p.z;
      f+=p.c*u*v*w;
      if(p.x)dx+=p.c*p.x*x**(p.x-1)*v*w;
      if(p.y)dy+=p.c*p.y*u*y**(p.y-1)*w;
      if(p.z)dz+=p.c*p.z*u*v*z**(p.z-1);
    }
    if(!(Math.abs(f)<1e-10)||curve&&!(Math.abs(z)<1e-11))throw new Error(precision);
    if(curve)continue;
    for(let j=0;j<3;j++)normals.push(sign*(dx*M[0][j]+dy*M[1][j]+dz*M[2][j]));
    const length=Math.hypot(normals[i],normals[i+1],normals[i+2]);
    if(!(length>0&&Number.isFinite(length)))throw new Error(precision);
    for(let j=i;j<i+3;j++)normals[j]/=length;
  }
  return {vertices,normals,indices:topology.indices,parts:topology.parts,coverage,preserveVertexPrecision:true};
}

export function perturbedPowerPreview(e:Equation,radius:number,n:number,plane?:Projection):SampledMap|undefined{
  if(e.degree<=12||e.degree>128||e.degree%2||e.terms.length>192)return;
  let chart;
  try{chart=certify(e,radius,n,plane);}catch{return;}
  if(!chart)return;
  if(chart.point)return {vertices:[],indices:[],normals:[],isolated:[chart.point],coverage};
  return generate(chart,n,radius);
}
