import {Vector2} from 'three/webgpu';
import {turn} from './publicationMeshDomain.ts';

type XY=[number,number];
type Edge={lo:XY;hi:XY;cuts?:Map<number,number>};
type Level=Map<number,Vector2>;
function xAt(e:Edge,y:number){
  const x=e.cuts?.get(y);
  if(x!==undefined)return x;
  const {lo,hi}=e;
  if(y===lo[1])return lo[0];
  if(y===hi[1])return hi[0];
  return lo[0]+(hi[0]-lo[0])*((y-lo[1])/(hi[1]-lo[1]));
}

// Use an incident vertex's original x when an edge is retraced with a
// different number of knots. The fast distance check only avoids doing
// exact work. Collinearity of the stored doubles decides every snap.
function join(e:Edge,p:XY){
  const [x,y]=p;
  if(y<=e.lo[1]||y>=e.hi[1])return;
  const diff=xAt(e,y)-x;
  if(!diff||Math.abs(diff)>16*Number.EPSILON*(Math.abs(e.lo[0])+Math.abs(e.hi[0])))return;
  if(turn(new Vector2(...e.lo),new Vector2(...e.hi),new Vector2(x,y))===0)
    (e.cuts??=new Map()).set(y,x);
}

// A projected fold need not be a simple polygon. If the ring triangulator
// rejects the domain, partition its even-odd fill at endpoints and proper
// crossings. Work only on the rejected layer. Keep the original PDF clip.
export function sweepDomain(paths:XY[][],budget:number){
  const edges:Edge[]=[],levels=new Set<number>();
  let work=4_000_000;
  for(const path of paths){
    let a=path.at(-1)!;
    for(const b of path){
      if(!Number.isFinite(b[0])||!Number.isFinite(b[1]))return;
      if(a[1]!==b[1]){
        edges.push(a[1]<b[1]?{lo:a,hi:b}:{lo:b,hi:a});
        levels.add(b[1]);levels.add(a[1]);
      }
      a=b;
    }
  }
  const live=new Set<Edge>();
  edges.sort((a,b)=>a.lo[1]-b.lo[1]);
  for(const a of edges){
    const y=a.lo[1];
    for(const b of live){
      if(--work<0)return;
      if(b.hi[1]<=y){live.delete(b);continue;}
      const top=Math.min(a.hi[1],b.hi[1]);
      join(b,a.lo);
      if(top===a.hi[1])join(b,a.hi);
      else join(a,b.hi);
      const d=xAt(a,y)-xAt(b,y),f=xAt(a,top)-xAt(b,top);
      if(!(d<0&&f>0||d>0&&f<0))continue;
      const t=y+(top-y)*(d/(d-f));
      if(!(t>y&&t<top))return;
      const x=xAt(a,t);
      (a.cuts??=new Map()).set(t,x);
      (b.cuts??=new Map()).set(t,x);
      levels.add(t);
      if(levels.size>2*budget+2)return;
    }
    live.add(a);
  }
  const ys=[...levels].sort((a,b)=>a-b);
  const points:Vector2[]=[],faces:number[][]=[],rings:{path:Vector2[]}[]=[];
  const ids=new Map<Vector2,number>();
  const rows:Level[]=ys.map(()=>new Map());
  const strips:{i:number;left:number;right:number;nextLeft:number;nextRight:number}[]=[];
  function vertex(i:number,x:number){
    if(!rows[i].has(x)){
      const p=new Vector2(x,ys[i]);
      rows[i].set(x,p);ids.set(p,points.length);points.push(p);
    }
  }
  live.clear();
  let cursor=0;
  for(let i=0;i+1<ys.length;i++){
    const a=ys[i],b=ys[i+1];
    while(cursor<edges.length&&edges[cursor].lo[1]<=a)live.add(edges[cursor++]);
    const events=[];
    for(const e of live){
      if(--work<0)return;
      if(e.hi[1]<=a){live.delete(e);continue;}
      const x=xAt(e,a),u=xAt(e,b);
      if(!Number.isFinite(x)||!Number.isFinite(u))return;
      events.push({x,u});
    }
    if(events.length%2)return;
    events.sort((p,q)=>p.x-q.x||p.u-q.u);
    for(let j=0;j<events.length;j+=2){
      const l=events[j],r=events[j+1];
      if(l.u>r.u||j&&l.u<events[j-1].u)return;
      if(l.x===r.x&&l.u===r.u)continue;
      if(strips.length>=budget)return;
      vertex(i,l.x);vertex(i,r.x);vertex(i+1,l.u);vertex(i+1,r.u);
      strips.push({i,left:l.x,right:r.x,nextLeft:l.u,nextRight:r.u});
    }
  }

  // Share every knot across consecutive strips. In particular a hole can
  // start midway along a long edge. A T-junction there would open cracks
  // as soon as the lighting mesh bisects a shared edge.
  const lines=rows.map(row=>{
    const path=[...row.values()].sort((a,b)=>a.x-b.x);
    const index=new Map(path.map((p,i)=>[p.x,i]));
    return (a:number,b:number)=>path.slice(index.get(a)!,index.get(b)!+1);
  });
  const id=(p:Vector2)=>ids.get(p)!;
  for(const {i,left,right,nextLeft,nextRight} of strips){
    const a=lines[i](left,right),b=lines[i+1](nextLeft,nextRight);
    if(faces.length+a.length+b.length-2>budget)return;
    rings.push({path:a.concat(b.slice().reverse())});
    let j=0,k=0;
    while(j+1<a.length||k+1<b.length){
      if(k+1===b.length||j+1<a.length&&a[j+1].x<=b[k+1].x){
        faces.push([id(a[j]),id(a[j+1]),id(b[k])]);j++;
      }else{
        faces.push([id(a[j]),id(b[k+1]),id(b[k])]);k++;
      }
    }
  }
  return {points,faces,rings};
}
