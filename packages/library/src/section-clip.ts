import type {ParameterTerm,SurfaceSection} from '@projective3d/contracts';
import {numeric} from './polynomial.ts';
import {groupSegments} from './contour.ts';
import {sectionPieces} from './section-pieces.ts';
import {sectionPreview} from './surface-preview.ts';
import type {ParameterPath} from './numeric-parameter.ts';
import {diff,length,offset,project,type Constraint} from './numeric-projection.ts';

type V=number[];
type Terms=readonly ParameterTerm[];
const unit=(i:number,j:number):Terms=>[{powers:[i,j],coefficient:'1'}];
const uv:SurfaceSection['world']=[unit(1,0),unit(0,1),[],unit(0,0)];

export function sectionConstraint(poly:Terms):Constraint{
  const terms=poly.map(({powers:[i,j],coefficient})=>({i,j,c:numeric(coefficient)}));
  return ([u,v])=>{
    let value=0,du=0,dv=0;
    for(const {i,j,c} of terms){
      value+=c*u**i*v**j;
      if(i)du+=i*c*u**(i-1)*v**j;
      if(j)dv+=j*c*u**i*v**(j-1);
    }
    return {value,row:[du,dv]};
  };
}

// Affine half-planes in the first parameter chart. Work only on constant-W
// graph restrictions, so a segment contained in the clipped parameter box
// cannot cross a hidden pole.
export function clippedSection(section:SurfaceSection,path:ParameterPath,limits:V[],n:number){
  const sides=limits.map(([a,b,c])=>{
    const d=Math.hypot(a,b);
    if(!d||!Number.isFinite(d))throw new Error('无法稳定换算参数边界');
    const row=[a/d,b/d],bound=c/d;
    return (p:readonly number[])=>({value:row[0]*p[0]+row[1]*p[1]-bound,row});
  });
  const box=path.ranges;
  const inside=(p:readonly number[])=>{
    const e=4e-12+128*Number.EPSILON*Math.hypot(...p);
    return p.every((x,i)=>x>=box[2*i]-e&&x<=box[2*i+1]+e)&&sides.every(g=>g(p).value<=e);
  };
  const vertices:V=[];
  const pieces=sectionPieces(section.polynomial).map(polynomial=>({polynomial,cut:sectionConstraint(polynomial)}));
  const edges:number[]=[];
  function vertex(p:V){
    const q=path.map(p[0],p[1]);
    if(!q.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e8))return -1;
    const id=vertices.length/3;
    vertices.push(...q);
    return id;
  }
  for(const {polynomial,cut} of pieces){
    let mesh;
    try{mesh=sectionPreview({...section,world:uv,polynomial},n);}
    catch{continue;}
    const ids=new Map<number,number>();
    const point=(i:number)=>mesh.vertices.slice(3*i,3*i+2);
    function original(i:number){
      if(!ids.has(i))ids.set(i,vertex(point(i)));
      return ids.get(i)!;
    }
    function segment(i:number,j:number){
      const a=point(i),b=point(j),d=diff(b,a);
      let lo=0,hi=1,first:Constraint|undefined,last:Constraint|undefined;
      for(const g of sides){
        const x=g(a).value,y=g(b).value;
        if(x>0&&y>0)return;
        if(x<=0&&y<=0)continue;
        const t=x/(x-y);
        if(x>0&&lo<t){lo=t;first=g;}
        if(y>0&&hi>t){hi=t;last=g;}
      }
      if(hi<=lo)return;
      function edge(k:number,t:number,side?:Constraint){
        if(!side)return original(k);
        const seed=offset(a,d,t),q=project(seed,[cut,side])?.p;
        if(!q||!inside(q)||length(diff(q,seed))>length(d))return -1;
        return vertex(q);
      }
      const p=edge(i,lo,first),q=edge(j,hi,last);
      if(p>=0&&q>=0&&p!==q)edges.push(p,q);
    }
    for(let k=0;k<mesh.indices.length;k+=2)segment(mesh.indices[k],mesh.indices[k+1]);
  }
  if(!edges.length)throw new Error('当前两个参数范围内未采到交线');
  // Endpoint candidates for attachment come from solving the constraints
  // independently on each side, never from the clipped display mesh.
  let boundary:V[]|undefined;
  function contacts(){
    if(boundary)return boundary;
    boundary=[];
    for(const {cut} of pieces)for(const side of sides){
      const [a,b]=side([0,0]).row,i=Math.abs(a)>Math.abs(b)?1:0;
      for(let k=0;k<=12;k++){
        const seed=[0,0];
        seed[i]=box[2*i]+(box[2*i+1]-box[2*i])*k/12;
        seed[1-i]=-side(seed).value/(i?a:b);
        const q=project(seed,[cut,side])?.p;
        if(q&&inside(q))boundary.push(path.map(q[0],q[1]));
      }
    }
    return boundary;
  }
  const restricted:ParameterPath={...path,continuous:(a,b)=>inside(a)&&inside(b)};
  return {restricted,contacts,sampledMap:{vertices,indices:edges,normals:[],parts:groupSegments(edges,vertices.length/3)}};
}
