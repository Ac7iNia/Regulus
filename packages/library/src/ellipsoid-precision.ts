import type {SampledMap} from '@projective3d/contracts';
import {rationalWords} from './numeric/binary-source.ts';
import {plus,times,type Rational as Q} from './polynomial.ts';
import type {CentralQuadric} from './quadric-chart.ts';
import {difference,divide,negate,zero} from './roots.ts';

const precision='椭球或截线的局部坐标超出显示精度';
const axes=[0,1,2];
const cross=(a:Q[],b:Q[])=>axes.map(i=>{
  const j=(i+1)%3,k=(i+2)%3;
  return difference(times(a[j],b[k]),times(a[k],b[j]));
});
function real([n,d]:Q){
  const x=rationalWords(n,d,false).hi;
  if(n&&!(Math.abs(x)>=2**-1022&&Number.isFinite(x)))throw new Error(precision);
  return x;
}

// Invert the exact congruence, independently of the rounded semiaxes
// used for drawing. On a plane, complete the basis by its exact normal
// so that motion off the plane is also measured in local units.
function inverse(q:CentralQuadric){
  const [a,b,c]=q.axes.map(t=>t.direction),ab=cross(a,b),last=c??ab;
  const det=ab.reduce((s,x,i)=>plus(s,times(x,last[i])),zero);
  const dual=[cross(b,last),cross(last,a),ab];
  const rows=q.axes.map(({weight},i)=>{
    const scale=Math.sqrt(real(divide(negate(weight),q.constant)));
    return dual[i].map(x=>real(divide(x,det))*scale);
  });
  if(!c){
    const normal=ab.map(real),size=Math.max(...rows.flat().map(Math.abs));
    rows.push(normal.map(x=>size*x/Math.hypot(...normal)));
  }
  return {rows,sign:det[0]<0n?-1:1};
}

// Separation of two exact quadrics alone says nothing about the spacing
// of adjacent samples on one of them. Check the actual binary64 positions,
// including the low word of each translated center. The roundoff guard
// accounts for subtraction, the dual coefficients and three-term dots.
export function checkEllipsoidMesh(q:CentralQuadric,m:SampledMap,orientation:number){
  const {rows:[a,b,c],sign}=inverse(q),surface=q.axes.length===3;
  const [u,v,w]=q.center.map(([n,d])=>rationalWords(n,d,true));
  const [sx,sy,sz]=axes.map(i=>Math.max(Math.abs(a[i]),Math.abs(b[i]),Math.abs(c[i])));
  const tail=sx*Math.abs(u.lo)+sy*Math.abs(v.lo)+sz*Math.abs(w.lo);
  const {vertices,indices,normals}=m,scale=Math.max(sx,sy,sz);
  // Propagate componentwise errors through B^T B. A narrow x axis
  // must not amplify rounding in independent y and z coordinates.
  const [hx,hy,hz]=axes.map(i=>[a,b,c].reduce((s,row)=>
    s+Math.abs(row[i])*(Math.max(...row.map(Math.abs))/scale),0));
  const offset=hx*Math.abs(u.lo)+hy*Math.abs(v.lo)+hz*Math.abs(w.lo);
  const local=new Float64Array(vertices.length);
  let tolerance=0;
  for(let i=0;i<vertices.length;i+=3){
    const dx=vertices[i]-u.hi-u.lo,dy=vertices[i+1]-v.hi-v.lo,dz=vertices[i+2]-w.hi-w.lo;
    const x=local[i]=a[0]*dx+a[1]*dy+a[2]*dz;
    const y=local[i+1]=b[0]*dx+b[1]*dy+b[2]*dz;
    const z=local[i+2]=c[0]*dx+c[1]*dy+c[2]*dz;
    const guard=64*Number.EPSILON*(1+tail+sx*Math.abs(dx)+sy*Math.abs(dy)+sz*Math.abs(dz));
    if(!(Math.abs(x*x+y*y+z*z-1)+guard<1e-7&&(surface||Math.abs(z)+guard<1e-7)))
      throw new Error(precision);
    tolerance=Math.max(tolerance,guard);
    if(surface){
      // Small radial error need not imply an accurate normal on a
      // highly eccentric shell. The true gradient is proportional
      // to the transpose of the inverse applied to the local point.
      const gx=(a[0]*x+b[0]*y+c[0]*z)/scale;
      const gy=(a[1]*x+b[1]*y+c[1]*z)/scale;
      const gz=(a[2]*x+b[2]*y+c[2]*z)/scale;
      const dot=orientation*(gx*normals[i]+gy*normals[i+1]+gz*normals[i+2]);
      const error=64*Number.EPSILON*(offset+hx*Math.abs(dx)+hy*Math.abs(dy)+hz*Math.abs(dz));
      if(!(dot>1e4*error&&dot*dot>(1-1e-7)*(gx*gx+gy*gy+gz*gz)))throw new Error(precision);
    }
  }
  // The template on S^2 has one consistently oriented cone per face.
  // On S^1 only the signed sector is needed. Reject collapsed edges,
  // flipped cells and nearly flat determinants after rounding.
  for(let i=0;i<indices.length;i+=surface?3:2){
    const j=3*indices[i],k=3*indices[i+1];
    const x=local[j],y=local[j+1],z=local[j+2],p=local[k],r=local[k+1],s=local[k+2];
    let area=x*r-y*p;
    if(surface){
      const l=3*indices[i+2];
      area=sign*orientation*((y*s-z*r)*local[l]+(z*p-x*s)*local[l+1]+area*local[l+2]);
    }
    if(!(area>16*tolerance))throw new Error(precision);
  }
}
