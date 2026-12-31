import type {Equation} from '@projective3d/contracts';
import type {GridStats} from './adaptive-grid.ts';
import type {BalanceAudit} from './surface-balanced-tree.ts';
import {numeric} from './polynomial.ts';
import {boxShape,type BoxVector as V} from './surface-box.ts';
import {surfaceGradient} from './surface-gradient.ts';

type Cell={face:number;x:number;y:number;w:number;children?:Cell[]};
const size=512,pitch=2*size+1;
function direction(face:number,x:number,y:number):V{
  const s=face%2?size:-size;
  return face<2?[s,x,y]:face<4?[y,s,x]:[x,y,s];
}
function split(c:Cell){
  const {face,x,y}=c,w=c.w/2;
  return c.children=Array.from({length:4},(_,i)=>({face,x:x+w*(i&1),y:y+w*(i>>1),w}));
}

// Each chart is a cube face, q=(1,u,v) up to axis permutation and sign.
// If F(t*q) has one change of sign by degree over an ENTIRE face tile,
// it has just one positive root. Every direction belongs to a tile and
// both sides of a cube seam use the same integer direction as their key.
export function balancedShell(e:Equation,r:number,n:number,stats?:GridStats,audit?:BalanceAudit){
  if(!(r>0&&Number.isFinite(r))||e.frame||e.degree<3||e.degree>12||e.terms.length>64||n>64)return;
  const terms=e.terms.map(({coefficient,powers:[x,y,z]})=>({c:numeric(coefficient),x,y,z,d:x+y+z}));
  const constant=terms.find(t=>!t.d)?.c;
  if(!constant||terms.some(t=>!t.c||!Number.isFinite(t.c)||t.d===1))return;
  const sign=-Math.sign(constant),level=Math.abs(constant);
  if(!terms.some(t=>t.d===2)||!terms.some(t=>t.d>2))return;
  for(const t of terms)t.c*=sign;
  // Cheap rejection before allocating a tree. This does not authorize
  // any vertex. Acceptance checks all directions, including clipping.
  const field=surfaceGradient(e);
  for(let i=0;i<6;i++){
    const [x,y,z]=direction(i,0,0);
    if(!(sign*field.evaluate(r*x/size,r*y/size,r*z/size)>0))return;
  }
  const shape=boxShape(field);
  const lower=new Float64Array(e.degree+1),upper=new Float64Array(e.degree+1);
  const minimum=Array.from({length:3},()=>new Float64Array(e.degree+1));
  const maximum=Array.from({length:3},()=>new Float64Array(e.degree+1));
  const guard=Number.EPSILON*(512+terms.length*8);
  const roots=Array.from({length:6},(_,face):Cell=>({face,x:-size,y:-size,w:2*size}));
  const leaves=new Set<Cell>();
  const limit=Math.min(128000,Math.floor(3_000_000/terms.length));
  let boxes=0,depth=0,seams=0,maxRatio=1,error=0;
  function value(row:Float64Array,t:number){
    let f=0;
    for(let d=e.degree;d>=2;d--)f=t*f+row[d];
    return t*t*f;
  }
  function visit(cell:Cell):boolean{
    if(++boxes>limit||leaves.size>34000)return false;
    const {face,x,y,w}=cell;
    const low=direction(face,x,y),high=direction(face,x+w,y+w);
    for(let k=0;k<3;k++){
      const a=low[k]/size,b=high[k]/size;
      const lo=minimum[k],hi=maximum[k];
      lo[0]=hi[0]=1;
      let l=1,h=1;
      for(let d=1;d<=e.degree;d++){
        l*=a;h*=b;
        lo[d]=d%2?l:a<=0&&b>=0?0:Math.min(l,h);
        hi[d]=d%2?h:Math.max(l,h);
      }
    }
    lower.fill(0);upper.fill(0);
    for(const {c,x,y,z,d} of terms){
      if(!d)continue;
      const a=c*minimum[0][x],b=c*maximum[0][x],u=minimum[1][y],v=maximum[1][y];
      const l=Math.min(a*u,a*v,b*u,b*v),h=Math.max(a*u,a*v,b*u,b*v);
      const s=minimum[2][z],t=maximum[2][z];
      const m=Math.min(l*s,l*t,h*s,h*t),M=Math.max(l*s,l*t,h*s,h*t);
      lower[d]+=m-guard*Math.abs(m);
      upper[d]+=M+guard*Math.abs(M);
    }
    const descend=()=>w>2&&split(cell).every(visit);
    for(let i=2;i<=e.degree;i++){
      if(upper[i]<0)return false;
      if(lower[i]<0)return descend();
    }
    if(!(value(upper,r)>level))return false;
    if(!(value(lower,r)>level*(1+guard)))return descend();
    // Opposite coefficient bounds enclose the entire root band.
    // Preserve outward brackets even for a root near the zero end.
    let a=0,b=r;
    while(b>0&&value(lower,b/2)>level*(1+guard))b/=2;
    const end=b;
    for(let j=0;j<14;j++){
      const t=(a+b)/2;
      if(value(lower,t)>level*(1+guard))b=t;else a=t;
    }
    const outer=b;
    a=0;b=end;
    for(let j=0;j<14;j++){
      const t=(a+b)/2;
      if(value(upper,t)<level*(1-guard))a=t;else b=t;
    }
    let slope=0;
    for(let d=e.degree;d>=2;d--)slope=slope*a+d*lower[d];
    slope*=a*(1-guard);
    if(!(slope>0))return descend();
    const center:V=[0,0,0],half:V=[0,0,0];
    let norm=0;
    for(let j=0;j<3;j++){
      const u=low[j]/size,v=high[j]/size;
      const l=u<0?u*outer:u*a,h=v>0?v*outer:v*a;
      center[j]=(l+h)/2;half[j]=(h-l)/2;
      norm+=Math.max(u*u,v*v);
    }
    const {H}=shape(center,half);
    // A convex combination of vertices remains on a ray in this
    // tile. Conversely the triangle covers its full projected triangle.
    // Taylor's formula on the enclosing box plus Var(X)<=width^2/4
    // bounds both directions by the same interpolation error / slope.
    const ratio=Math.sqrt(norm)/slope;
    let remainder=0,turn=0;
    for(let j=0;j<3;j++){
      const delta=H[3*j]*half[0]+H[3*j+1]*half[1]+H[3*j+2]*half[2];
      remainder+=delta*half[j]/2;turn+=delta*delta;
    }
    const bound=remainder*ratio;
    if(!(bound<=3.2*outer/(n*n)&&Math.sqrt(turn)*ratio<=.3))return descend();
    error=Math.max(error,bound);leaves.add(cell);
    return true;
  }
  if(!roots.every(visit))return;
  // Fold a half-grid step over a cube edge into the adjacent chart.
  // At a corner all three charts already meet along pairwise edges.
  function neighbour(face:number,x:number,y:number){
    if(Math.abs(x)>size||Math.abs(y)>size){
      if(Math.abs(x)>size&&Math.abs(y)>size)return;
      const p=direction(face,x,y),a=face>>1;
      const k=(a+(Math.abs(x)>size?1:2))%3;
      p[a]=Math.sign(p[a])*(size-.5);
      face=2*k+Number(p[k]>0);x=p[(k+1)%3];y=p[(k+2)%3];
    }
    let cell=roots[face];
    while(cell.children){
      const h=cell.w/2;
      cell=cell.children[Number(x>=cell.x+h)+2*Number(y>=cell.y+h)];
    }
    return cell;
  }
  const queue=[...leaves];
  for(let i=0;i<queue.length;i++){
    const fine=queue[i];
    if(!leaves.has(fine))continue;
    const {face,x,y,w}=fine;
    for(const u of [x-.5,x+w/2,x+w+.5])for(const v of [y-.5,y+w/2,y+w+.5]){
      const coarse=neighbour(face,u,v);
      if(!coarse||coarse.w<=2*w)continue;
      if(leaves.size>36000)return;
      leaves.delete(coarse);
      for(const child of split(coarse)){leaves.add(child);queue.push(child);}
      queue.push(fine);
    }
  }
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
  const ids=new Map<number,number>();
  let invalid=false;
  function vertex(face:number,i:number,j:number){
    const [u,v,w]=direction(face,i,j),key=u+pitch*(v+pitch*w),found=ids.get(key);
    if(found!==undefined)return found;
    const x=u/size,y=v/size,z=w/size,g:V=[0,0,0];
    let l=0,h=r;
    for(let j=0;j<64;j++){
      const t=h/2;
      if(!(sign*field.evaluate(t*x,t*y,t*z)>0))break;
      h=t;
    }
    let t=h;
    for(let step=0;step<64;step++){
      const f=field.evaluate(t*x,t*y,t*z,g,true),df=x*g[0]+y*g[1]+z*g[2];
      if(sign*df>0&&Math.abs(f)<=level*1e-13){
        const length=Math.hypot(...g),id=vertices.length/3;
        if(!Number.isFinite(length))break;
        vertices.push(t*x,t*y,t*z);
        for(const q of g)normals.push(q/length);
        ids.set(key,id);
        return id;
      }
      if(sign*f>0)h=t;else l=t;
      const next=t-f/df;
      t=next>l&&next<h&&step<20?next:(l+h)/2;
    }
    invalid=true;
    return 0;
  }
  for(const {face,x,y,w} of leaves){
    const h=w/2,ring:number[]=[];
    depth=Math.max(depth,Math.log2(2*size/w));
    function side(a:number,b:number,dx:number,dy:number){
      ring.push(vertex(face,a,b));
      const X=a+dx*h,Y=b+dy*h;
      const adjacent=neighbour(face,X+dy*.5,Y-dx*.5)!;
      const ratio=w/adjacent.w;
      maxRatio=Math.max(maxRatio,ratio,1/ratio);
      if(ratio>1){ring.push(vertex(face,X,Y));seams++;}
    }
    side(x,y,1,0);side(x+w,y,0,1);side(x+w,y+w,-1,0);side(x,y+w,0,-1);
    if(sign*(face%2?1:-1)<0)ring.reverse();
    if(ring.length===4)indices.push(ring[0],ring[1],ring[2],ring[0],ring[2],ring[3]);
    else{
      const middle=vertex(face,x+h,y+h);
      for(let i=0;i<ring.length;i++)indices.push(middle,ring[i],ring[(i+1)%ring.length]);
    }
    if(invalid)return;
  }
  if(maxRatio>2)return;
  if(stats){stats.cells+=boxes;stats.depth=Math.max(stats.depth,depth);}
  if(audit)Object.assign(audit,{boxes,depth,maxRatio,seams,error});
  return {vertices,indices,normals};
}
