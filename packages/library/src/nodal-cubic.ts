import type {Equation} from '@projective3d/contracts';
import {frameMatrix} from './coordinate-frame.ts';
import {numeric} from './polynomial.ts';
import {encode} from './roots.ts';
import {cubicNormals,surfaceGradient} from './surface-gradient.ts';

type Point={p:number[];positive:number;negative:number;seam:boolean;node:boolean;index?:number};

// A cubic with a double point at each coordinate vertex cannot contain
// a squared variable. For F = sum b_i prod_{j!=i} lambda_j, b_i != 0,
// lambda_i = b_i mu_i reduces F to the symmetric Cayley cubic. In the
// signed sums 4 mu = (W+X+Y+Z, W+X-Y-Z, W-X+Y-Z, W-X-Y+Z) it becomes
// W^3 - W(X^2+Y^2+Z^2) + 2XYZ = 0. This is a display parametrization
// only. All incidences and sections still use the input polynomial.
export function nodalCubic(e:Equation,world:Equation,radius:number,n:number){
  if(!e.frame||e.degree!==3||e.terms.length!==4)return;
  const weights=Array<number>(4).fill(0);
  for(const {powers,coefficient} of e.terms){
    if(powers.some(k=>k>1))return;
    weights[powers.indexOf(0)]=numeric(coefficient);
  }
  const scale=Math.max(...weights.map(Math.abs));
  if(!scale||weights.some(b=>!Number.isFinite(b/scale)||b/scale===0))return;
  const h=frameMatrix(e.frame).map(r=>r.map(x=>numeric(encode(x))));
  const [[a,b,c],[d,f,g],[i,j,k]]=h.map(r=>r.slice(0,3).map(x=>x-r[3]));
  const det=a*(f*k-g*j)-b*(d*k-g*i)+c*(d*j-f*i);
  if(!det||!Number.isFinite(det))return;
  const matrix=h.map(r=>r.map((x,t)=>x*(weights[t]/scale)));
  const gradient=surfaceGradient(world);
  const normal=cubicNormals(world);
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
  // The hash only selects a bucket. Compare all three rounded display
  // coordinates, including collisions at a node or along a chart boundary.
  type Seam={x:number;y:number;z:number;id:number;next?:Seam};
  const seams=new Map<number,Seam>();
  const tolerance=32*Number.EPSILON*radius;

  // The projective change of coordinates can take a patch through world
  // infinity. Clip both cones of the finite display box before division.
  function mask(p:number[],sign:number){
    const r=radius*sign*p[3];
    return (r<p[0]?1:0)|(r< -p[0]?2:0)|(r<p[1]?4:0)|(r< -p[1]?8:0)|(r<p[2]?16:0)|(r< -p[2]?32:0);
  }
  function point(p:number[],seam:boolean,node=false):Point{
    return {p,positive:mask(p,1),negative:mask(p,-1),seam,node,index:undefined};
  }
  // A box cut of the projective triangle is on its chord, generally not
  // on the original cubic. Correct in the free coordinates of that face
  // or box edge, with a local displacement bound. The seam key remains
  // the original cut so adjacent patches share the corrected vertex.
  function onBox(a:number[]){
    const fixed=a.map(x=>Math.abs(Math.abs(x)-radius)<=tolerance);
    let p=a.map((x,j)=>fixed[j]?Math.sign(x)*radius:x);
    const row:number[]=[];
    let best=p,error=Infinity;
    for(let k=0;k<=4;k++){
      row.length=0;
      const value=gradient.evaluate(p[0],p[1],p[2],row,true);
      if(!(Math.abs(value)<error))break;
      best=p;error=Math.abs(value);
      if(k===4)break;
      for(let j=0;j<3;j++)if(fixed[j])row[j]=0;
      const length=Math.hypot(...row);
      if(!length||Math.abs(value)<=16*Number.EPSILON*length*radius)break;
      const next=p.map((x,j)=>x-value/length*(row[j]/length));
      if(!next.every(x=>Math.abs(x)<=radius)||Math.hypot(next[0]-a[0],next[1]-a[1],next[2]-a[2])>radius/n)break;
      p=next;
    }
    return best;
  }
  function vertex({p,seam,node}:Point){
    const w=p[3];
    if(!w)throw new Error('隐式显示超出范围');
    let x=p[0]/w,y=p[1]/w,z=p[2]/w;
    if(!Number.isFinite(x+y+z))throw new Error('隐式显示超出范围');
    // Only chart seams and freshly clipped vertices need welding. Inside a
    // chart neighboring triangles already refer to the same point.
    const id=vertices.length/3;
    if(seam){
      const a=Math.round(x/radius*1e12),b=Math.round(y/radius*1e12),c=Math.round(z/radius*1e12);
      const hash=(Math.imul(a,73856093)^Math.imul(b,19349663)^Math.imul(c,83492791));
      const first=seams.get(hash);
      for(let s=first;s;s=s.next)if(s.x===a&&s.y===b&&s.z===c)return s.id;
      seams.set(hash,{x:a,y:b,z:c,id,next:first});
      if(!node&&(Math.abs(Math.abs(x)-radius)<=tolerance||Math.abs(Math.abs(y)-radius)<=tolerance||Math.abs(Math.abs(z)-radius)<=tolerance))
        [x,y,z]=onBox([x,y,z]);
    }
    vertices.push(x,y,z);
    // At the apex there is no unique tangent plane. Give the vertex
    // zero weight in the interpolation of the regular normals.
    if(node)normals.push(0,0,0);
    else normal(x,y,z,normals);
    return id;
  }
  function emit(u:Point,v:Point,w:Point,sign:number){
    const x=u.index??=vertex(u),y=v.index??=vertex(v),z=w.index??=vertex(w);
    if(x===y||y===z||x===z)return;
    // The Jacobian contributes sign(det H * product b_i); the implicit
    // function is rescaled by product b_i / worldW^3. The b signs cancel.
    if(det*sign>0)indices.push(x,y,z);
    else indices.push(x,z,y);
  }
  function clip(u:Point,v:Point,w:Point,sign:number,bits:number){
    let polygon=[u,v,w];
    for(let side=0;bits&&polygon.length>=3;side++,bits>>=1){
      if(!(bits&1))continue;
      const axis=side>>1,sense=side%2?-1:1;
      const distance=(p:number[])=>sign*radius*p[3]-sense*p[axis];
      const out:Point[]=[];
      let prev=polygon.at(-1)!.p,lo=distance(prev);
      for(const next of polygon){
        const q=next.p,hi=distance(q);
        if((lo<0&&hi>0)||(lo>0&&hi<0)){
          const den=hi-lo;
          const p=[(hi*prev[0]-lo*q[0])/den,(hi*prev[1]-lo*q[1])/den,
            (hi*prev[2]-lo*q[2])/den,(hi*prev[3]-lo*q[3])/den];
          p[axis]=sign*sense*radius*p[3];
          out.push(point(p,true));
        }
        if(hi>=0)out.push(next);
        prev=q;lo=hi;
      }
      polygon=out;
    }
    for(let t=2;t<polygon.length;t++)emit(polygon[0],polygon[t-1],polygon[t],sign);
  }
  function triangle(u:Point,v:Point,w:Point){
    const pos=u.positive|v.positive|w.positive,neg=u.negative|v.negative|w.negative;
    if(!pos)emit(u,v,w,1);
    else if(!(u.positive&v.positive&w.positive))clip(u,v,w,1,pos);
    if(!neg)emit(u,v,w,-1);
    else if(!(u.negative&v.negative&w.negative))clip(u,v,w,-1,neg);
  }

  // (Z-XY)^2 = (1-X^2)(1-Y^2) in W=1. The compact part consists of
  // four triangles (cos u,cos v,cos(u+v)), u,v >= 0, u+v <= pi.
  // The four outer sheets have three sectors each: the largest absolute
  // coordinate is cosh(u+v), the others cosh u and cosh v. Compactify
  // with s=exp(-u), t=exp(-v) and multiply by 2st. This also includes
  // the lines at canonical infinity when they become finite in the frame.
  function chart(size:number,central:boolean,sample:(r:number,l:number)=>Point){
    let prev:Point[]=[];
    for(let r=0;r<=size;r++){
      const row:Point[]=[];
      for(let l=0;l<=(central?size-r:size);l++){
        const p=sample(r,l);
        row.push(p);
        if(!r)continue;
        if(l)triangle(prev[l],row[l-1],p);
        if(l+1<prev.length)triangle(prev[l],p,prev[l+1]);
      }
      prev=row;
    }
  }
  const m=2*n,cos=Array.from({length:m+1},(_,r)=>Math.cos(Math.PI*r/m));
  function coordinate(a:number[],u:number,v:number,s:number,t:number){
    return a[0]*u+a[1]*v+a[2]*s+a[3]*t;
  }
  for(const sx of [1,-1])for(const sy of [1,-1]){
    function map(x:number,y:number,z:number,w:number,seam:boolean,node:boolean){
      x*=sx;y*=sy;z*=sx*sy;
      const u=w+x+y+z,v=w+x-y-z,s=w-x+y-z,t=w-x-y+z;
      return point([coordinate(matrix[0],u,v,s,t),coordinate(matrix[1],u,v,s,t),
        coordinate(matrix[2],u,v,s,t),coordinate(matrix[3],u,v,s,t)],seam,node);
    }
    chart(m,true,(r,l)=>map(cos[r],cos[l],cos[r+l],1,!r||!l||r+l===m,
      (!r&&!l)||r===m||l===m));
    for(let axis=0;axis<3;axis++)chart(n,false,(r,l)=>{
      const s=(1-r/n)**2,t=(1-l/n)**2;
      const x=t*(1+s*s),y=s*(1+t*t),z=1+s*s*t*t;
      const seam=!r||!l||r===n||l===n,node=!r&&!l;
      // Swap the first two axes for the opposite winding of the horns.
      if(axis===0)return map(y,x,z,2*s*t,seam,node);
      if(axis===1)return map(z,y,x,2*s*t,seam,node);
      return map(x,z,y,2*s*t,seam,node);
    });
  }
  if(!indices.length)return;
  return {vertices,indices,normals,parts:undefined};
}
