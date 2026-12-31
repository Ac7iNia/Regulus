import type {PublicationCommand as Command} from '@projective3d/contracts';
import type {PublicationFrame} from '@projective3d/render';
import {fitChain,unit,type XY} from './vectorFit.ts';

type Ink=NonNullable<PublicationFrame['ink']>;
type Vertex={id:number;p:XY;edges:Edge[];cut?:boolean;tangent?:XY};
type Edge={a:Vertex;b:Vertex;left:number;right:number;top:number;bottom:number;fixed:boolean};
const dir=(a:XY,b:XY)=>unit([b[0]-a[0],b[1]-a[1]]);
const dot=(a:XY,b:XY)=>a[0]*b[0]+a[1]*b[1];

// Check against the entire ink stack, including unpainted clip boundaries.
// Nonincident edges whose expanded boxes meet remain straight. This also
// protects narrow holes, self-contacts, T junctions and true crossings.
function protect(edges:Edge[],tol:number){
  edges.sort((a,b)=>a.left-b.left);
  let budget=2000000;
  for(let i=0;i<edges.length;i++){
    const a=edges[i];
    for(let j=i+1;j<edges.length;j++){
      const b=edges[j];
      if(b.left>a.right+2*tol)break;
      if(--budget<0)return false;
      if(b.bottom<a.top-2*tol||b.top>a.bottom+2*tol)continue;
      if(a.a===b.a||a.a===b.b||a.b===b.a||a.b===b.b)continue;
      a.fixed=b.fixed=true;
    }
  }
  return true;
}

// Build one graph, even when a clip or a neighbouring layer traverses
// a shared contour in reverse. Mesh and dash geometry stays untouched.
export function fitGraph(ink:Ink,tol:number,frames:XY[][]){
  const nodes=new Map<string,Vertex>(),edges=new Map<number,Edge>();
  const loops=new Map<XY[],Vertex[]>(),lines=new Map<XY[],Vertex[]>();
  let count=frames.reduce((n,f)=>n+f.length,0);
  for(const item of ink){
    for(const poly of item.paths)count+=poly.length;
    for(const poly of item.clips??[])count+=poly.length;
  }
  // Bound work on pathological scenes. The input is already a qualified
  // display polyline and is also the fallback for all failed candidates.
  if(count>150000||count<4||!(tol>0&&Number.isFinite(tol)))return;
  const key=(a:Vertex,b:Vertex)=>Math.min(a.id,b.id)*count+Math.max(a.id,b.id);
  function register(poly:XY[],closed:boolean,fixed:boolean,hints?:Ink[number]['tangents']){
    if(poly.length<(closed?3:2))throw new Error('导出轮廓无效');
    const path=poly.map(([x,y],i)=>{
      if(!Number.isFinite(x+y))throw new Error('导出轮廓无效');
      const id=x+','+y;
      let v=nodes.get(id);
      if(!v){v={id:nodes.size,p:[x,y],edges:[]};nodes.set(id,v);}
      if(hints?.length===poly.length){
        const t=hints[i];
        if(!t||!Number.isFinite(t[0]+t[1])||!Math.hypot(...t))v.cut=true;
        else if(v.tangent&&Math.abs(dot(v.tangent,unit(t)))<.999999)v.cut=true;
        else v.tangent=unit(t);
      }
      return v;
    });
    if(closed)path.push(path[0]);
    path[0].cut=path.at(-1)!.cut=true;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],id=key(a,b),old=edges.get(id);
      if(path[i-2]===b)a.cut=true;
      if(old){old.fixed||=fixed;continue;}
      const edge={a,b,fixed:fixed||a===b,left:Math.min(a.p[0],b.p[0]),right:Math.max(a.p[0],b.p[0]),
        top:Math.min(a.p[1],b.p[1]),bottom:Math.max(a.p[1],b.p[1])};
      a.edges.push(edge);b.edges.push(edge);edges.set(id,edge);
    }
    (closed?loops:lines).set(poly,path);
  }
  for(const frame of frames)register(frame,true,true);
  for(const {paths,clips,stroke,dash,mesh,tangents} of ink){
    for(const p of paths)register(p,stroke===undefined,!!mesh||!!dash,tangents);
    for(const p of clips??[])register(p,true,!!mesh);
  }
  for(const v of nodes.values()){
    const [a,b]=v.edges;
    if(v.edges.length===1)continue;
    const vector=(e:Edge)=>dir(v.p,e.a===v?e.b.p:e.a.p);
    if(v.edges.length!==2||dot(vector(a),vector(b))>-Math.cos(Math.PI/6)){
      for(const edge of v.edges)edge.fixed=true;
    }
  }
  if(!protect(Array.from(edges.values()),tol))return;
  for(const edge of edges.values())if(edge.fixed)edge.a.cut=edge.b.cut=true;

  return (poly:XY[],stroke:boolean)=>{
    const path=(stroke?lines:loops).get(poly)!;
    const out:Command[]=[['M',...path[0].p]];
    for(let i=0,j=1;j<path.length;j++){
      if(!path[j].cut)continue;
      if(j-i<3){
        for(let k=i+1;k<=j;k++)if(stroke||k<path.length-1)out.push(['L',...path[k].p]);
      }else{
        const span=path.slice(i,j+1),points=span.map(v=>v.p);
        const t=span.map(({p,tangent},k):XY=>{
          const prev=k?dir(points[k-1],p):undefined;
          const next=k+1<points.length?dir(p,points[k+1]):undefined;
          const lead=prev??next!;
          if(tangent)return dot(tangent,lead)>0?tangent:[-tangent[0],-tangent[1]];
          if(prev&&next)return unit([prev[0]+next[0],prev[1]+next[1]]);
          const n=prev?dir(points[k-2],points[k-1]):dir(points[k+1],points[k+2]);
          return unit([3*lead[0]-n[0],3*lead[1]-n[1]]);
        });
        for(const cmd of fitChain(points,t,tol))out.push(cmd);
      }
      i=j;
    }
    if(!stroke)out.push(['Z']);
    return out;
  };
}
