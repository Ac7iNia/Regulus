import {regular,type PatchBounds} from './parameter-patch.ts';
import type {SurfaceFocus} from '@projective3d/contracts';

// Preview-only shared strip refinement. Each child lies in its approved
// parent rectangle. No child can straddle a domain cut, and both sides
// of a row/column use exactly the same sequence of parameter values.
type Point=readonly number[];
type Position=(u:number,v:number)=>Point;
type Gap={box:[number,number,number,number];reason:'jacobian'|'domain'|'phase'|'projection'|'accuracy'|'budget'};
type Grid={u:number[];v:number[];accepted:Uint8Array;limited:boolean;unresolved?:Gap[]};
function cross(a:Point,b:Point){
  return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
}
function delta(a:Point,b:Point){return [a[0]-b[0],a[1]-b[1],a[2]-b[2]];}
const dot=(a:Point,b:Point)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

// A quadratic through the two edges and center estimates the tangents
// at both ends. Compare their normals with the other tangent held fixed.
// A near reversal gets a second test with much shorter one-sided steps.
function direction(a:Point,m:Point,b:Point,transverse:Point,tol:number){
  const d=delta(b,a),s=delta(delta(b,m),delta(m,a));
  const before=cross([d[0]-2*s[0],d[1]-2*s[1],d[2]-2*s[2]],transverse);
  const after=cross([d[0]+2*s[0],d[1]+2*s[1],d[2]+2*s[2]],transverse);
  const length=Math.sqrt(dot(before,before)*dot(after,after));
  const cos=length?dot(before,after)/length:1;
  const ratio=Math.sqrt(dot(s,s))/(2*tol);
  return {pieces:Math.max(Math.ceil(Math.sqrt(ratio)),cos<-.9?8:cos<.8?2:1),suspect:cos<-.9};
}

function inspect(at:Position,l:number,r:number,b:number,t:number,tol:number){
  const x=(l+r)/2,y=(b+t)/2,m=at(x,y),left=at(l,y),right=at(r,y),bottom=at(x,b),top=at(x,t);
  if(![left,right,bottom,top,m].every(p=>Math.max(Math.abs(p[0]),Math.abs(p[1]),Math.abs(p[2]))<=1e8))return;
  const du=delta(right,left),dv=delta(top,bottom);
  return {m,u:direction(left,m,right,dv,tol),v:direction(bottom,m,top,du,tol),left,right,bottom,top,du,dv};
}

function reverses(a:Point,b:Point,tangent:Point){
  const p=cross(a,tangent),q=cross(b,tangent);
  return dot(p,q)<-.995*Math.sqrt(dot(p,p)*dot(q,q));
}

function split(axis:number[],counts:Uint8Array){
  const values=[axis[0]],parent:number[]=[];
  for(let i=0;i<counts.length;i++)for(let j=1;j<=counts[i];j++){
    values.push(j===counts[i]?axis[i+1]:axis[i]+(axis[i+1]-axis[i])*j/counts[i]);
    parent.push(i);
  }
  return {values,parent};
}
// Measure midpoint displacement after camera projection. A hidden cell
// never spends this view's pixel budget. World-space tests still apply.
function viewBudget(view:SurfaceFocus){
  const clip=view.clip,size=view.viewport;
  if(!clip||clip.length!==16||!clip.every(Number.isFinite)||!size?.every(x=>x>0&&Number.isFinite(x)))return;
  function project(p:Point){
    const [x,y,z]=p;
    const m=clip!;
    const a=m[0]*x+m[4]*y+m[8]*z+m[12],b=m[1]*x+m[5]*y+m[9]*z+m[13];
    const c=m[2]*x+m[6]*y+m[10]*z+m[14],w=m[3]*x+m[7]*y+m[11]*z+m[15];
    const outside=(a< -w?1:0)|(a>w?2:0)|(b< -w?4:0)|(b>w?8:0)|(c< -w?16:0)|(c>w?32:0);
    return {x:a/w,y:b/w,w,outside};
  }
  return (p:Point,s:Point)=>{
    const a=project(p),b=project(s);
    if(a.outside&b.outside)return 0;
    if(!(a.w>0&&b.w>0))return 8;
    const error=Math.hypot(size[0]*(a.x-b.x),size[1]*(a.y-b.y))/2;
    return Math.sqrt(error/.125);
  };
}
const middle=(a:Point,b:Point)=>[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];
// Taylor around a point of either triangle. The barycentric variance
// of an axis inside a rectangle is at most width²/4. Cauchy-Schwarz
// gives |uv covariance| <= width*height/4, independently of the diagonal.
export function patchTolerance(focus:SurfaceFocus){
  const views=[focus,...focus.additional??[]];
  function tolerance(box:readonly (readonly number[])[]){
    let goal=.004;
    for(const view of views){
      const m=view.clip,size=view.viewport;
      if(!m||!size){if(view.unitsPerPixel>0)goal=Math.min(goal,view.unitsPerPixel/5);continue;}
      const row=(j:number)=>{
        let l=m[12+j],r=l;
        for(let k=0;k<3;k++){
          const c=m[4*k+j];
          l+=c*box[k][c>=0?0:1];r+=c*box[k][c>=0?1:0];
        }
        return [l,r];
      };
      const [w,W]=row(3),[x,X]=row(0),[y,Y]=row(1),[z,Z]=row(2);
      if(x>W||X< -W||y>W||Y< -W||Z< -W||z>W)continue;
      if(!(w>0))return 0;
      const norm=(j:number)=>Math.hypot(m[j],m[j+4],m[j+8]);
      const dx=size[0]*(norm(0)+norm(3)*Math.max(-x,X)/w)/(2*w);
      const dy=size[1]*(norm(1)+norm(3)*Math.max(-y,Y)/w)/(2*w);
      goal=Math.min(goal,.24/Math.hypot(dx,dy));
    }
    return goal;
  }
  return tolerance;
}
export function verify(grid:Grid,bounds:PatchBounds,capacity:number,focus?:SurfaceFocus):Grid{
  const tolerance=focus?patchTolerance(focus):()=>Infinity;
  let visits=0,known=new Uint8Array(grid.accepted.length);
  for(let pass=0;pass<22;pass++){
    const {u,v,accepted}=grid,n=u.length-1,m=v.length-1;
    const rows=new Uint8Array(n).fill(1),cols=new Uint8Array(m).fill(1);
    const demandU=new Float64Array(n),demandV=new Float64Array(m);
    const failed:number[]=[],unsafe=new Map<number,Gap['reason']>();
    // Before probing individual cells, enclose a whole block. The same
    // derivative and Jacobian bounds hold on every accepted descendant.
    if(pass===0&&n*m>=1024){
      const block=n*m>4096?8:4;
      for(let i=0;i<n;i+=block)for(let j=0;j<m;j+=block){
        const r=Math.min(n,i+block),t=Math.min(m,j+block);
        const patch=bounds(u[i],u[r],v[j],v[t]);
        visits++;
        if(!patch||!regular(patch.u,patch.v))continue;
        const goal=tolerance(patch.box);
        if(!(goal>0))continue;
        for(let s=i;s<r;s++)for(let p=j;p<t;p++){
          const h=u[s+1]-u[s],k=v[p+1]-v[p];
          const error=(patch.uu*h*h+2*patch.uv*h*k+patch.vv*k*k)/8;
          if(Number.isFinite(error)&&error<=goal)known[s*m+p]=1;
          // At capacity the block proves regularity for every child.
          // Keep a conservative accuracy warning if the block bound
          // does not fit. Never skip the test for a singular block.
          else if(n*m===capacity&&Number.isFinite(error))known[s*m+p]=2;
        }
      }
    }
    let nx=n,ny=m;
    for(let i=0;i<n;i++)for(let j=0;j<m;j++){
      if(!accepted[i*m+j])continue;
      if(known[i*m+j]){
        if(known[i*m+j]===2)failed.push(i*m+j);
        continue;
      }
      const h=u[i+1]-u[i],k=v[j+1]-v[j];
      const q=visits++<262144?bounds(u[i],u[i+1],v[j],v[j+1]):undefined;
      const a=q?q.uu*h*h:Infinity,b=q?q.vv*k*k:Infinity,c=q?2*q.uv*h*k:Infinity;
      const rank=q&&regular(q.u,q.v);
      const goal=rank?tolerance(q.box):0;
      if(goal>0&&Number.isFinite(a+b+c)&&(a+b+c)/8<=goal){known[i*m+j]=1;continue;}
      if(!(goal>0)||!Number.isFinite(a+b+c))unsafe.set(i*m+j,visits>262144?'budget':
        !q||!Number.isFinite(a+b+c)?'domain':!rank?'jacobian':'projection');
      failed.push(i*m+j);
      // A whole strip costs one new vertex per transverse knot. Rank
      // requests by the largest per-cell bound removed by a bisection,
      // including half the mixed term. Never privilege the first rows.
      if(a>=b/2)demandU[i]=Math.max(demandU[i],goal>0?(.75*a+.5*c)/goal:Infinity);
      if(b>=a/2)demandV[j]=Math.max(demandV[j],goal>0?(.75*b+.5*c)/goal:Infinity);
    }
    if(!failed.length)return grid;
    if(pass<21&&visits<262144&&nx*ny<capacity){
      const ranked=(d:Float64Array)=>Array.from(d.keys()).filter(i=>d[i]>0).sort((i,j)=>d[j]-d[i]);
      const x=ranked(demandU),y=ranked(demandV);
      let i=0,j=0;
      while(i<x.length||j<y.length){
        const a=i<x.length&&(nx+1)*ny<=capacity?demandU[x[i]]:0;
        const b=j<y.length&&nx*(ny+1)<=capacity?demandV[y[j]]:0;
        if(!a&&!b)break;
        if(a>b||a===b&&nx*m<=ny*n){rows[x[i++]]=2;nx++;}
        else{cols[y[j++]]=2;ny++;}
      }
    }
    if(nx===n&&ny===m||visits>=262144){
      // Keep the incidence of a proven regular patch under an explicit
      // accuracy warning. Domain cuts and unresolved rank are never joined.
      const unresolved=grid.unresolved?.slice()??[];
      for(const k of failed){
        const i=Math.floor(k/m),j=k%m,reason=unsafe.get(k);
        if(reason)accepted[k]=0;
        const last=unresolved.at(-1);
        if(last&&last.reason===(reason??'accuracy')&&last.box[0]===u[i]&&last.box[3]===v[j])last.box[3]=v[j+1];
        else unresolved.push({box:[u[i],u[i+1],v[j],v[j+1]],reason:reason??'accuracy'});
      }
      return {...grid,limited:true,unresolved};
    }
    const x=split(u,rows),y=split(v,cols),mask=new Uint8Array(nx*ny);
    const done=new Uint8Array(nx*ny);
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
      const k=x.parent[i]*m+y.parent[j];
      mask[i*ny+j]=accepted[k];
      done[i*ny+j]=known[k];
    }
    known=done;
    grid={...grid,u:x.values,v:y.values,accepted:mask};
  }
  return grid;
}

export function refineSurfaceStrips(grid:Grid,at:Position,capacity=65536,focus?:SurfaceFocus,bounds?:PatchBounds,verifyOnly=false):Grid{
  if(verifyOnly&&bounds)return verify(grid,bounds,capacity,focus);
  const refined=estimate(grid,at,capacity,focus,!!(bounds&&focus));
  return bounds&&focus?verify(refined,bounds,capacity,focus):refined;
}
function estimate(grid:Grid,at:Position,capacity:number,focus:SurfaceFocus|undefined,verifyLater:boolean){
  const views=focus?[focus,...focus.additional??[]].map(viewBudget).filter(f=>!!f):[];
  const tolerance=!views.length&&focus&&focus.unitsPerPixel>0?Math.min(.004,focus.unitsPerPixel/8):.004;
  const {u,v,accepted}=grid,n=u.length-1,m=v.length-1;
  const rows=new Uint8Array(n).fill(1),cols=new Uint8Array(m).fill(1);
  const suspect=new Uint8Array(n*m);
  let limited=grid.limited;
  function request(counts:Uint8Array,i:number,want:number,screen=true){
    if(want>64)limited=true;
    // With whole-cell verification still to come, reserve one binary
    // level instead of rounding every full strip up to a power of two.
    // The second pass then spends that budget where the bound requires it.
    const pieces=screen&&verifyLater&&views.length?Math.ceil(want/2):2**Math.ceil(Math.log2(want));
    counts[i]=Math.min(64,Math.max(counts[i],pieces));
  }
  for(let i=0;i<n;i++)for(let j=0;j<m;j++){
    if(!accepted[i*m+j])continue;
    const cell=inspect(at,u[i],u[i+1],v[j],v[j+1],tolerance);
    if(!cell){accepted[i*m+j]=0;continue;}
    request(rows,i,cell.u.pieces,false);
    request(cols,j,cell.v.pieces,false);
    if(cell.u.suspect||cell.v.suspect)suspect[i*m+j]=1;
    if(!views.length)continue;
    const midU=middle(cell.left,cell.right),midV=middle(cell.bottom,cell.top);
    // The mixed difference detects a bilinear saddle even when both
    // axial second differences vanish. Reuse the stronger axis splits.
    const a=middle(at(u[i],v[j]),at(u[i+1],v[j+1]));
    const b=middle(at(u[i+1],v[j]),at(u[i],v[j+1]));
    if(![...a,...b].every(Number.isFinite)){accepted[i*m+j]=0;continue;}
    const mixed=middle(a,b);
    for(const measure of views){
      request(rows,i,Math.max(1,measure(cell.m,midU)));
      request(cols,j,Math.max(1,measure(cell.m,midV)));
      const q=Math.max(measure(mixed,a),measure(mixed,b));
      if(q*q>rows[i]*cols[j]){
        request(rows,i,q);
        request(cols,j,q);
      }
    }
  }
  const total=(a:Uint8Array)=>a.reduce((s,x)=>s+x,0);
  let nx=total(rows),ny=total(cols);
  if(nx===n&&ny===m)return grid;
  if(nx*ny>Math.max(n*m,capacity)){
    limited=true;
    // Scale both sets of strip demands together. Halving only one
    // axis can waste nearly half of the budget on a symmetric patch.
    const scaled=(a:Uint8Array,f:number)=>a.reduce((s,k)=>s+Math.max(1,Math.floor(f*k)),0);
    let low=0,high=1;
    for(let step=0;step<16;step++){
      const f=(low+high)/2;
      if(scaled(rows,f)*scaled(cols,f)<=Math.max(n*m,capacity))low=f;
      else high=f;
    }
    for(const a of [rows,cols])for(let k=0;k<a.length;k++)a[k]=Math.max(1,Math.floor(low*a[k]));
    nx=total(rows);ny=total(cols);
  }
  const {values:x,parent:pi}=split(u,rows),{values:y,parent:pj}=split(v,cols);
  const mask=new Uint8Array(nx*ny);
  for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
    const k=pi[i]*m+pj[j];
    if(!accepted[k])continue;
    const l=x[i],r=x[i+1],b=y[j],t=y[j+1];
    if(!(l<r&&b<t)){limited=true;continue;}
    if(suspect[k]&&!verifyLater){
      const cell=inspect(at,l,r,b,t,.004);
      if(!cell)continue;
      const midX=(l+r)/2,midY=(b+t)/2,h=(r-l)/1024,g=(t-b)/1024;
      if(cell.u.suspect&&reverses(delta(at(l+h,midY),cell.left),delta(cell.right,at(r-h,midY)),cell.dv))continue;
      if(cell.v.suspect&&reverses(delta(at(midX,b+g),cell.bottom),delta(cell.top,at(midX,t-g)),cell.du))continue;
    }
    mask[i*ny+j]=1;
  }
  return {...grid,u:x,v:y,accepted:mask,limited};
}
