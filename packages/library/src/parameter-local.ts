import type {SurfaceFocus} from '@projective3d/contracts';
import {regular,type PatchBounds,type PatchHessian} from './parameter-patch.ts';
import {surfaceCell,surfaceTriangle} from './parameter-refinement.ts';
import {patchTolerance} from './surface-strips.ts';

type Rect=[number,number,number,number];
type Reason='domain'|'jacobian'|'projection'|'accuracy';
type Cell={box:Rect;depth:number;axis:number;reason?:Reason;clear:boolean;split?:number};
type Point=(u:number,v:number)=>readonly number[];
type Domain=(a:number,b:number,c:number,d:number,steps?:number)=>boolean;

// Scale the rectangle to the unit square. With s=+1 for the descending
// diagonal and -1 for the ascending one, the Hessian form becomes
// (A-sB) dx² + (C-sB) dy² + sB (dx+s dy)². On either half, x, y and
// x+s y each have range 1, also for any subtriangle with hanging knots.
// Taylor around the interpolated point cancels the linear terms. Each
// squared displacement averages to a variance <= 1/4. Bound the positive
// and negative parts separately over the entire rectangle.
function triangleBound(rows:PatchHessian[],h:number,k:number,s:number){
  let sum=0;
  for(const [A,B,C] of rows){
    const lo=s*h*k*B[s>0?0:1],hi=s*h*k*B[s>0?1:0];
    const pos=Math.max(0,hi)+Math.max(0,h*h*A[1]-lo)+Math.max(0,k*k*C[1]-lo);
    const neg=Math.max(0,-lo)+Math.max(0,hi-h*h*A[0])+Math.max(0,hi-k*k*C[0]);
    sum+=Math.max(pos,neg)**2;
  }
  return Math.sqrt(sum)/8;
}
function normal(bounds:PatchBounds,x:number,y:number){
  const q=bounds(x,x,y,y);
  if(!q)return;
  const [a,b,c]=q.u.map(s=>s[0]),[d,e,f]=q.v.map(s=>s[0]);
  const X=b*f-c*e,Y=c*d-a*f,Z=a*e-b*d,r=Math.hypot(X,Y,Z);
  if(r&&Number.isFinite(r))return [X/r,Y/r,Z/r];
}

// A constant derivative in the ruling direction gives an affine term
// plus F(u +/- v). Triangles between two rulings interpolate the affine
// term exactly. Their full error is bounded by max |F''| * ds² / 8.
function diagonalMesh(u:number[],v:number[],point:Point,bounds:PatchBounds,focus:SurfaceFocus,capacity:number,domain?:Domain){
  const a=u[0],c=v[0],h=u.at(-1)!-a,n=u.length-1;
  if(h!==v.at(-1)!-c)return;
  const patch=bounds(a,u.at(-1)!,c,v.at(-1)!);
  if(!patch?.diagonal||!patch.uv||!regular(patch.u,patch.v))return;
  const goal=patchTolerance(focus)(patch.box);
  const steps=Math.ceil(h*Math.sqrt(Math.max(patch.uu,patch.vv)/(8*goal)));
  if(!(steps>n&&(2*steps-1)*(n+1)+2<=capacity))return;
  if(domain&&!domain(a,u.at(-1)!,c,v.at(-1)!,2*steps))return;
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  let last:number[]=[];
  for(let i=0;i<=2*steps;i++){
    const s=i/steps,start=Math.max(0,s-1),end=Math.min(1,s);
    const ids:number[]=[],count=i===0||i===2*steps?0:n;
    let direction:number[]|undefined;
    for(let j=0;j<=count;j++){
      const step=patch.diagonal>0?count-j:j;
      const x=step===0?start:step===count?end:start+(end-start)*step/count;
      const y=step===0?end:step===count?start:s-x;
      const r=x===1?u.at(-1)!:a+x*h,t=c+(patch.diagonal>0?y:1-y)*h;
      direction??=normal(bounds,r,t);
      const p=point(r,t);
      if(!direction||!p.every(x=>Math.abs(x)<=1e8))return;
      ids.push(vertices.length/3);
      vertices.push(...p);normals.push(...direction);
    }
    if(i)for(let j=0;j<n;j++){
      const a=last.length===1?last[0]:last[j],b=ids.length===1?ids[0]:ids[j];
      if(last.length!==1)surfaceTriangle(indices,vertices,a,b,last[j+1]);
      if(ids.length!==1)surfaceTriangle(indices,vertices,last.length===1?a:last[j+1],b,ids[j+1]);
    }
    last=ids;
  }
  return {vertices,normals,indices,limited:false};
}

// A global tensor grid is preferable for separable curvature. For a
// localized mixed term it pays the cost of crossing every refined column
// with every refined row, including far away from the high-curvature area.
export function localParameterMesh(u:number[],v:number[],point:Point,bounds:PatchBounds,focus:SurfaceFocus,
  capacity:number,domain?:Domain,cut=false,checkpoint?:()=>void,domainAxis?:number){
  const n=u.length-1,m=v.length-1;
  if((n+1)*(m+1)>capacity/2)return;
  const diagonal=diagonalMesh(u,v,point,bounds,focus,capacity,domain);
  if(diagonal)return diagonal;
  const tolerance=patchTolerance(focus);
  let low=Infinity,high=0,unsafe=false,coupled=false;
  for(let i=0;i<n;i+=4)for(let j=0;j<m;j+=4){
    const q=bounds(u[i],u[Math.min(n,i+4)],v[j],v[Math.min(m,j+4)]);
    if(!q){unsafe=true;continue;}
    if(!regular(q.u,q.v))unsafe=true;
    if(q.uv>0&&q.uu>0&&q.vv>0)coupled=true;
    const h=u[i+1]-u[i],k=v[j+1]-v[j];
    const score=(q.uu*h*h+2*q.uv*h*k+q.vv*k*k)/(8*tolerance(q.box));
    low=Math.min(low,score);high=Math.max(high,score);
  }
  if(!cut&&(!coupled||!unsafe&&!(high>Math.max(16,low*8))))return;

  const rows=new Map<number,Map<number,number>>(),cols=new Map<number,number[]>();
  let count=0;
  function knot(x:number,y:number){
    let row=rows.get(x);
    if(!row)rows.set(x,row=new Map());
    if(row.has(y))return;
    row.set(y,-1);
    if(!cols.has(y))cols.set(y,[]);
    cols.get(y)!.push(x);
    count++;
  }
  for(const x of u)for(const y of v)knot(x,y);
  const buckets=Array.from({length:65},():Cell[]=>[]),heads=new Uint32Array(buckets.length);
  let peak=-1,visits=0;
  const leaves:Cell[]=[],unresolved:{box:Rect;reason:Reason}[]=[];
  function finish(cell:Cell){
    const {box,reason}=cell;
    if(reason)unresolved.push({box,reason});
    // Only the accuracy budget may retain an explicitly limited preview.
    if(!reason||reason==='accuracy')leaves.push(cell);
  }
  function inspect(box:Rect,depth:number,clear=false){
    const [a,b,c,d]=box,h=b-a,k=d-c;
    clear||=!domain||domain(...box);
    const q=clear?bounds(...box):undefined;
    if(!(visits++%128))checkpoint?.();
    const x=q?q.uu*h*h:0,y=q?q.vv*k*k:0;
    const goal=q?tolerance(q.box):0;
    let error=q?(x+2*q.uv*h*k+y)/(8*goal):Infinity,split:number|undefined;
    if(Number.isFinite(error)&&error>1&&goal>0&&q?.hessian&&q.uv>0){
      for(const s of [1,-1]){
        const score=triangleBound(q.hessian,h,k,s)/goal;
        if(score<error){error=score;split=s;}
      }
    }
    const reason=!q?'domain':!regular(q.u,q.v)?'jacobian':!(goal>0)?'projection':
      !Number.isFinite(error)?'domain':error>1?'accuracy':undefined;
    // If the original (unreduced) denominator depends on only one
    // axis, splitting transversely cannot isolate any of its zeros.
    // Apply this hint only to domain failures, not to geometric error.
    const axis=!clear&&domainAxis!==undefined?domainAxis:reason==='accuracy'&&Math.max(x,y)>2*Math.min(x,y)?Number(y>x):
      Number(h*(v[m]-v[0])<k*(u[n]-u[0]));
    const cell={box,depth,axis,reason,clear,split} satisfies Cell;
    if(!reason||depth>=30||reason!=='accuracy'&&depth>=16){finish(cell);return;}
    // Bound the priority of a singular cell so no isolated pole can
    // starve neighboring finite sheets. FIFO within each quarter octave.
    const index=reason==='accuracy'?Math.min(64,Math.floor(4*Math.log2(error))):64-4*depth;
    buckets[index].push(cell);
    peak=Math.max(peak,index);
  }
  for(let i=0;i<n;i++)for(let j=0;j<m;j++)inspect([u[i],u[i+1],v[j],v[j+1]],0);
  while(peak>=0){
    if(heads[peak]>=buckets[peak].length){peak--;continue;}
    const cell=buckets[peak][heads[peak]++],{box:[a,b,c,d],axis,depth}=cell;
    const x=(a+b)/2,y=(c+d)/2;
    if(count+2>capacity||visits+2>4*capacity||!(a<x&&x<b&&c<y&&y<d)){finish(cell);continue;}
    if(axis){
      knot(a,y);knot(b,y);
      inspect([a,b,c,y],depth+1,cell.clear);inspect([a,b,y,d],depth+1,cell.clear);
    }else{
      knot(x,c);knot(x,d);
      inspect([a,x,c,d],depth+1,cell.clear);inspect([x,b,c,d],depth+1,cell.clear);
    }
  }

  // Every hanging knot is part of both polygons along the shared edge.
  // Register by source coordinates, never by a spatial proximity weld.
  const vertical=new Map<number,number[]>();
  for(const [x,row] of rows)vertical.set(x,[...row.keys()].sort((a,b)=>a-b));
  for(const xs of cols.values())xs.sort((a,b)=>a-b);
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  function vertex(x:number,y:number){
    const row=rows.get(x)!,old=row.get(y)!;
    if(old!==-1)return old;
    const p=point(x,y),direction=normal(bounds,x,y);
    if(!direction||!p.every(s=>Math.abs(s)<=1e8))return -1;
    const id=vertices.length/3;
    row.set(y,id);
    vertices.push(...p);normals.push(...direction);
    return id;
  }
  function edge(axis:number[],a:number,b:number,at:(s:number)=>number){
    let l=0,r=axis.length;
    while(l<r){
      const k=(l+r)>>1;
      if(axis[k]<a)l=k+1;else r=k;
    }
    const ids:number[]=[];
    while(l<axis.length&&axis[l]<=b)ids.push(at(axis[l++]));
    return ids;
  }
  // A right triangle with subdivided legs. Fan to the far endpoint of
  // the other leg, then reuse the last interior knot for the second fan.
  function half(x:number[],y:number[]){
    const p=x.at(-2)!,q=y.at(-1)!;
    for(let i=1;i<x.length-1;i++)surfaceTriangle(indices,vertices,x[i-1],x[i],q);
    for(let i=1;i<y.length;i++)surfaceTriangle(indices,vertices,p,y[i-1],y[i]);
  }
  for(const {box,split} of leaves){
    const [a,b,c,d]=box;
    const bottom=edge(cols.get(c)!,a,b,x=>vertex(x,c)),right=edge(vertical.get(b)!,c,d,y=>vertex(b,y));
    const top=edge(cols.get(d)!,a,b,x=>vertex(x,d)).reverse(),left=edge(vertical.get(a)!,c,d,y=>vertex(a,y)).reverse();
    if([bottom,right,top,left].some(e=>e.includes(-1))){unresolved.push({box,reason:'domain'});continue;}
    if(split){
      if(split>0){half(right,top);half(left,bottom);}
      else{half(bottom,right);half(top,left);}
      continue;
    }
    const p=point((a+b)/2,(c+d)/2);
    if(bottom.length+right.length+top.length+left.length===8){
      surfaceCell(indices,vertices,bottom[0],right[0],p[0],p[1],p[2],left[0],top[0]);
    }else{
      // The same choice of diagonal as a regular cell also matters at
      // level transitions on a strongly curved mixed term.
      const error=(x:number,y:number)=>p.reduce((s,q,j)=>s+(vertices[3*x+j]+vertices[3*y+j]-2*q)**2,0);
      if(error(bottom[0],top[0])<.99*error(left[0],right[0])){
        half(bottom,right);half(top,left);
      }else{
        half(right,top);half(left,bottom);
      }
    }
  }
  return {vertices,normals,indices,...unresolved.length&&{limited:true,unresolved}};
}
