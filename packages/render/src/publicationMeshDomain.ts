import {ShapeUtils,Vector2} from 'three/webgpu';
import {integers,quotient} from './publicationPlanes.ts';

type XY=[number,number];
type Ring={path:Vector2[];area:number;lo:Vector2;hi:Vector2;holes?:Ring[]};
const tolerance=1e-9;

function cross(a:Vector2,b:Vector2,c:Vector2){
  return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
}
function magnitude(a:Vector2,b:Vector2,c:Vector2){
  return Math.abs((b.x-a.x)*(c.y-a.y))+Math.abs((b.y-a.y)*(c.x-a.x));
}

// A long, narrow diagonal can lose its whole area when subtracting the
// two products. Recover the area of the display doubles in that case.
function signedArea(paths:Vector2[][]){
  let sum=0,error=0,scale=0;
  for(const path of paths){
    const a=path[0];
    for(let i=2;i<path.length;i++){
      const b=path[i-1],c=path[i];
      const l=(b.x-a.x)*(c.y-a.y),r=(b.y-a.y)*(c.x-a.x);
      scale+=Math.abs(l)+Math.abs(r);
      const value=l-r-error,next=sum+value;
      error=(next-sum)-value;sum=next;
    }
  }
  if(Math.abs(sum)*tolerance>32*Number.EPSILON*scale)return sum;
  const coords=[1];
  for(const path of paths)for(const p of path)coords.push(p.x,p.y);
  const v=integers(coords);
  let twice=0n,k=1;
  for(const path of paths){
    let j=k+2*(path.length-1);
    for(let i=0;i<path.length;i++,k+=2){
      twice+=v[j]*v[k+1]-v[j+1]*v[k];j=k;
    }
  }
  return twice===0n?0:quotient(twice,v[0]*v[0])||NaN;
}

// A cheap sign test away from collinearity. Never turn a thin nonzero
// determinant into a shared edge by applying a distance tolerance.
export function turn(a:Vector2,b:Vector2,c:Vector2){
  const d=cross(a,b,c);
  return Math.abs(d)>8*Number.EPSILON*magnitude(a,b,c)?d:signedArea([[a,b,c]]);
}

// Signed area and triangulated area can agree even if a folded contour
// has lost a lobe. Detect proper crossings and repeated, equally oriented
// boundaries before trusting the ring decomposition. Shared edges of
// adjacent faces have opposite directions and remain legal.
function crossing(rings:Ring[]){
  const edges=rings.flatMap(({path})=>path.map((a,i)=>{
    const b=path[(i+1)%path.length];
    return {a,b,left:Math.min(a.x,b.x),right:Math.max(a.x,b.x),low:Math.min(a.y,b.y),high:Math.max(a.y,b.y)};
  }));
  edges.sort((a,b)=>a.left-b.left);
  const active=new Set<typeof edges[number]>();
  let work=4_000_000;
  for(const e of edges){
    const {a,b}=e;
    for(const other of active){
      if(--work<0)return true;
      if(other.right<e.left){active.delete(other);continue;}
      if(other.high<e.low||other.low>e.high)continue;
      const {a:c,b:d}=other;
      if(a===d||b===c)continue;
      const u=Math.sign(turn(a,b,c)),v=Math.sign(turn(a,b,d));
      if(!u&&!v){
        const axis=a.x===b.x?'y':'x';
        if((a[axis]<b[axis])===(c[axis]<d[axis])&&
          Math.max(Math.min(a[axis],b[axis]),Math.min(c[axis],d[axis]))<
          Math.min(Math.max(a[axis],b[axis]),Math.max(c[axis],d[axis])))return true;
      }else if(u*v<0&&Math.sign(turn(c,d,a))*Math.sign(turn(c,d,b))<0)return true;
    }
    active.add(e);
  }
  return false;
}

// A point on the rim has no parity. In particular, the first point
// of a hole can touch the *right* edge of its parent.
function side(p:Vector2,ring:Ring){
  let odd=false;
  for(let i=0,j=ring.path.length-1;i<ring.path.length;j=i++){
    const a=ring.path[j],b=ring.path[i];
    if(p.y<Math.min(a.y,b.y)||p.y>Math.max(a.y,b.y))continue;
    if(a.y===b.y){
      if(p.x>=Math.min(a.x,b.x)&&p.x<=Math.max(a.x,b.x))return 0;
      continue;
    }
    if(a.equals(p)||b.equals(p))return 0;
    const d=a.x===b.x?cross(a,b,p):signedArea([[a,b,p]]);
    if(!d&&p.x>=Math.min(a.x,b.x)&&p.x<=Math.max(a.x,b.x))return 0;
    if((a.y>p.y)!==(b.y>p.y)&&(d>0)===(b.y>a.y))odd=!odd;
  }
  return odd?1:-1;
}

function relative(r:Ring,parent:Ring){
  for(const p of r.path){
    const relation=side(p,parent);
    if(relation)return relation;
  }
  // An inscribed polygon may have all its vertices on the outer rim.
  for(let i=0;i<r.path.length;i++){
    const a=r.path[i],b=r.path[(i+1)%r.path.length];
    const relation=side(new Vector2(a.x+(b.x-a.x)/2,a.y+(b.y-a.y)/2),parent);
    if(relation)return relation;
  }
  return 0;
}

// Split closed walks at repeated junctions before computing winding.
// Oppositely wound lobes have positive even-odd coverage even if their
// signed areas cancel. No merging of merely close vertices is allowed.
function trace(loop:XY[],rings:Ring[]){
  const path:Vector2[]=[],at=new Map<string,number>();
  function close(index:number){
    const points=path.splice(index);
    for(const p of points)at.delete(p.x+','+p.y);
    if(points.length<3)return true;
    const area=signedArea([points]);
    if(!Number.isFinite(area))return false;
    if(!area)return points.every(p=>signedArea([[points[0],points[1],p]])===0);
    const lo=new Vector2(Infinity,Infinity),hi=new Vector2(-Infinity,-Infinity);
    for(const p of points){lo.min(p);hi.max(p);}
    rings.push({path:points,area,lo,hi});
    return true;
  }
  for(const [x,y] of loop){
    if(!Number.isFinite(x)||!Number.isFinite(y))return false;
    const key=x+','+y,index=at.get(key);
    if(index!==undefined&&!close(index))return false;
    at.set(key,path.length);path.push(new Vector2(x,y));
  }
  return close(0);
}

// Fill an even-odd domain. A hole within a hole starts a new component.
export function meshDomain(paths:XY[][]){
  const rings:Ring[]=[];
  for(const loop of paths)if(!trace(loop,rings))return;
  const order=rings.sort((a,b)=>Math.abs(b.area)-Math.abs(a.area));
  for(let i=0;i<order.length;i++){
    const r=order[i];
    let parent:Ring|undefined;
    for(let j=i-1;j>=0;j--){
      const candidate=order[j];
      if(candidate.lo.x>r.lo.x||candidate.lo.y>r.lo.y||candidate.hi.x<r.hi.x||candidate.hi.y<r.hi.y)continue;
      const relation=relative(r,candidate);
      if(!relation)return;
      if(relation>0){parent=candidate;break;}
    }
    if(parent?.holes)parent.holes.push(r);
    else r.holes=[];
  }
  const points:Vector2[]=[],faces:number[][]=[];
  for(const outer of order){
    if(!outer.holes)continue;
    const base=points.length,group=[outer,...outer.holes];
    for(const r of group){
      // Left normals point into the filled side, including on hole rims.
      if((r.area>0)!==(r===outer))r.path.reverse();
      for(const p of r.path)points.push(p);
    }
    const expected=outer.holes.length?signedArea(group.map(r=>r.path)):Math.abs(outer.area);
    if(!(expected>0&&Number.isFinite(expected)))return;
    const first=faces.length;
    // Earcut's winding sum can cancel far from zero. Retry in a local
    // chart, then change the direction used to bridge touching holes.
    // The original points and all directed boundaries stay intact.
    const accepted=[0,1,2].some(chart=>{
      const local=group.map(({path})=>chart?path.map(p=>{
        const x=p.x-outer.lo.x,y=p.y-outer.lo.y;
        return chart===1?new Vector2(x,y):new Vector2(y,-x);
      }):path.slice());
      if(local.some(path=>path[0].equals(path.at(-1)!)))return false;
      const tris=ShapeUtils.triangulateShape(local[0],local.slice(1));
      faces.length=first;
      let actual=0;
      for(const tri of tris){
        let a=base+tri[0],b=base+tri[1],c=base+tri[2];
        const p=points[a],q=points[b],r=points[c];
        let area=cross(p,q,r);
        // Rotate a sliver's triangle to the best-conditioned origin. The
        // mesh builder uses this same anchor when testing a positive area.
        const m=magnitude(p,q,r);
        if(Math.abs(area)*tolerance<=32*Number.EPSILON*m){
          const n=magnitude(q,r,p),k=magnitude(r,p,q);
          if(n<m&&n<=k)[a,b,c]=[b,c,a];
          else if(k<m)[a,b,c]=[c,a,b];
          area=cross(points[a],points[b],points[c]);
          if(!area){
            if(signedArea([[p,q,r]])!==0)return false;
            continue;
          }
        }
        faces.push(area>0?[a,b,c]:[a,c,b]);
        actual+=Math.abs(area);
      }
      // Never turn an unsuccessful triangulation into a partially shaded layer.
      return actual>0&&Math.abs(actual-expected)<=tolerance*Math.min(expected,Math.abs(outer.area));
    });
    if(!accepted)return;
  }
  if(crossing(rings))return;
  return {points,faces,rings};
}
