import type {SampledMap} from '@projective3d/contracts';
import {checkEllipsoidMesh} from './ellipsoid-precision.ts';
import {oversizedCoefficient} from './ideal.ts';
import {rationalWords} from './numeric/binary-source.ts';
import {times,type Rational as Q} from './polynomial.ts';
import type {CentralQuadric} from './quadric-chart.ts';
import {compare,difference,divide,negate,one} from './roots.ts';

const axes=[0,1,2],precision='椭球截片超出显示精度';
const abs=(x:Q)=>x[0]<0n?negate(x):x;
function bounded(x:Q){
  if(oversizedCoefficient(x))throw new Error('椭球截片超过预览预算');
  return x;
}

// The caller has proved positive, axis-aligned semiaxes. On each
// exterior axis write h >= 0 for inward distance and g for the gap to
// the centre. Its increment h(2g+h)/a² is strictly increasing. After
// subtracting the minimum, all increments sum to the same level L.
function footprint(q:CentralQuadric,squares:Q[],r:Q){
  const gaps=q.center.map(x=>bounded(difference(abs(x),r)));
  const outside=axes.filter(i=>gaps[i][0]>0n);
  if(outside.length<2)return;
  let level=one;
  for(const i of outside)
    level=bounded(difference(level,bounded(divide(bounded(times(gaps[i],gaps[i])),squares[i]))));
  if(level[0]<0n)return;
  const widths=squares.map(x=>bounded(times(x,level)));
  for(const i of axes){
    // The depth derivative varies by sqrt(1+width/gap²). On a uniform
    // simplex keep this ratio <= sqrt(2) on every exterior axis. Near
    // a tangency the slope can vary arbitrarily even on the first cell.
    if(gaps[i][0]>0n&&compare(widths[i],bounded(times(gaps[i],gaps[i])))>0n)return;
    // The opposite face costs (g+2r)²-g² = 4r|c|. A transverse
    // interval must miss both remaining faces, including tangencies.
    const limit=gaps[i][0]>0n?times([4n,1n],times(r,abs(q.center[i]))):times(gaps[i],gaps[i]);
    if(compare(widths[i],bounded(limit))>=0n)return;
  }
  const x=outside[0],z=outside.at(-1)!;
  return {gaps,widths,order:[x,3-x-z,z],edge:outside.length===2,touch:!level[0]};
}

function positive([a,b]:Q){
  const x=rationalWords(a,b,false).hi;
  if(!(x>=2**-1022&&Number.isFinite(x)))throw new Error(precision);
  return x;
}

export function ellipsoidCorner(q:CentralQuadric,squares:Q[],r:Q,radius:number,n:number,orientation:number):SampledMap|undefined{
  let plan;
  try{plan=footprint(q,squares,r);}catch{return;}
  if(!plan)return;
  const {order,edge,gaps,widths}=plan;
  const center=q.center.map(([a,b])=>rationalWords(a,b,true));
  const side=q.center.map((x,i)=>gaps[i][0]>0n?(x[0]<0n?-1:1):0);
  const coverage={status:'verified' as const,unresolved:0};
  const radii=squares.map(positive);
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const mesh={vertices,normals,indices,coverage};
  function append(p:number[]){
    const g=p.map((x,i)=>(x-center[i].hi-center[i].lo)/radii[i]),norm=Math.hypot(...g);
    if(!(norm>0&&Number.isFinite(norm)))throw new Error(precision);
    vertices.push(...p);
    for(const x of g)normals.push(orientation*x/norm);
  }
  if(plan.touch){
    const at=(i:number)=>side[i]?side[i]*radius:center[i].hi;
    const p:[number,number,number]=[at(0),at(1),at(2)];
    if(p.some((x,i)=>!side[i]&&!(Math.abs(x)<radius)))throw new Error(precision);
    append(p);
    checkEllipsoidMesh(q,mesh,orientation);
    return {vertices:[],indices:[],normals:[],isolated:[p],coverage};
  }

  const gaps64=gaps.map((g,i)=>side[i]?positive(g):0),roots=widths.map(x=>Math.sqrt(positive(x)));
  const denom=roots.map((x,i)=>Math.hypot(x,gaps64[i])+gaps64[i]);
  const span=widths.map((x,i)=>side[i]?positive(x)/denom[i]:roots[i]);
  const direction=side.map(s=>-s||1);
  const origin=axes.map(i=>side[i]?(side[i]*center[i].hi-radius+side[i]*center[i].lo)/span[i]:0);
  for(const i of axes){
    const anchor=side[i]?radius:Math.abs(center[i].hi);
    if(!(span[i]>=2**-1022&&span[i]>128*Number.EPSILON*anchor&&
      Number.isFinite(span[i])&&Number.isFinite(origin[i])))throw new Error(precision);
  }
  const local:number[]=[];
  function point(a:number,b:number,c:number){
    const t=[a,b,c],p=[0,0,0];
    for(let j=0;j<3;j++){
      const i=order[j],s=t[j],g=gaps64[i];
      // Rationalized near root in units of the full depth. Never
      // obtain a depth by subtracting two nearly equal square roots.
      const u=side[i]?s*denom[i]/(Math.hypot(g,roots[i]*Math.sqrt(s))+g):s;
      const x=p[i]=side[i]?side[i]*(radius-span[i]*u):center[i].hi+span[i]*u;
      const v=(side[i]?radius-side[i]*x:x-center[i].hi-center[i].lo)/span[i];
      if(!(side[i]&&s===0?x===side[i]*radius:Math.abs(x)<radius))throw new Error(precision);
      if(!(Math.abs(v-u)<(side[i]?1/(128*n):1e-7)&&Math.abs(v)<2))throw new Error(precision);
      local.push(v);
    }
    append(p);
  }

  // A corner is one simplex. On an edge, use signed transverse
  // coordinate +/-v, distributing 1-v²=(1-v)(1+v) over the two
  // inward depths. Both halves own the same indices along v=0.
  const sheets:number[][]=[];
  for(let s=0;s<=(edge?1:0);s++){
    const rows:number[]=[];
    for(let j=0;j<=n;j++){
      if(s&&j===0){rows.push(0);continue;}
      rows.push(vertices.length/3);
      const v=j/n,m=(edge?1+v:1)/n;
      for(let i=0;i<=n-j;i++)point(i*m,s?-v:v,(n-j-i)*m);
    }
    sheets.push(rows);
  }
  // Apply the full world residual and gradient guards before connecting
  // points. Cone areas of a corner shrink quadratically with its depth.
  // Check each cell in the scaled chart using the actual rounded points.
  checkEllipsoidMesh(q,mesh,orientation);
  const handed=(order[1]===(order[0]+1)%3?1:-1)*direction[0]*direction[1]*direction[2];
  const offset=order.map(i=>origin[i]);
  const dual=order.map(i=>direction[i]*orientation/span[i]);
  const guard=16384*Number.EPSILON;
  function face(i:number,j:number,k:number,sign:number){
    const a=i*3,b=j*3,c=k*3;
    const x=local[b]-local[a],y=local[b+1]-local[a+1],z=local[b+2]-local[a+2];
    const u=local[c]-local[a],v=local[c+1]-local[a+1],w=local[c+2]-local[a+2];
    const p=sign*(y*w-z*v),q=sign*(z*u-x*w),h=sign*(x*v-y*u);
    // The last depth is a single-valued graph. All rows have constant
    // projected height, so positive projected areas also preclude folds.
    // Each scaled coordinate is <2. With the span guard, centre-tail
    // errors after normalizing are <eps. Even allowing 32eps per coordinate,
    // two differences, a cross and a three-term dot fit the guard below.
    const dx=local[a]+offset[0],dy=local[a+1]+offset[1],dz=local[a+2]+offset[2];
    const scale=Math.max(1,Math.abs(dx),Math.abs(dy),Math.abs(dz));
    if(!(h>guard&&p*(dx/scale)+q*(dy/scale)+h*(dz/scale)>guard))throw new Error(precision);
    for(const l of [a,b,c]){
      const nx=normals[l+order[0]]*dual[0],ny=normals[l+order[1]]*dual[1],nz=normals[l+order[2]]*dual[2];
      const norm=Math.max(Math.abs(nx),Math.abs(ny),Math.abs(nz));
      if(!(p*(nx/norm)+q*(ny/norm)+h*(nz/norm)>guard))throw new Error(precision);
    }
    if(handed*sign===orientation)indices.push(i,j,k);else indices.push(i,k,j);
  }
  for(const [s,rows] of sheets.entries())for(let j=0;j<n;j++)for(let i=0;i<n-j;i++){
    const a=rows[j]+i,b=rows[j+1]+i,sign=s?-1:1;
    face(a,a+1,b,sign);
    if(i+1<n-j)face(a+1,b+1,b,sign);
  }
  return mesh;
}
