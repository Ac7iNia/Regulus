import type {SurfaceFocus} from '@projective3d/contracts';
import type {Expr} from './expressions.ts';
import {refineSurfaceStrips} from '@projective3d/library';

// Atlas-independent real parameter previews. A strip has one split schedule
// shared by every cell along its length, so no T-junction can be introduced.
// A little slack on the target prevents roundoff at whole multiples of pi/4
// from adding an extra sample in otherwise identical strips.
export const maxSurfaceCells=65536;
const target=Math.PI/4*1.000001;
const maxPieces=64;
type Probe=(u0:number,u1:number,v0:number,v1:number)=>{valid:boolean;span:number};
type Grid=Parameters<typeof refineSurfaceStrips>[0];

// A missing rectangle can contain a pole even when both neighboring
// strips are drawable. Keep closed source bounds, including when the
// whole grid is rejected and no preview geometry will be returned.
function locate(grid:Grid,probe:Probe){
  const {u,v,accepted}=grid,m=v.length-1;
  if(!accepted.includes(0))return grid;
  const unresolved:NonNullable<Grid['unresolved']>=[];
  for(let i=0;i<u.length-1;i++)for(let j=0;j<m;j++){
    if(accepted[i*m+j])continue;
    const a=u[i],b=u[i+1],c=v[j],d=v[j+1];
    const last=unresolved.at(-1);
    const reason=probe(a,b,c,d).span>2*target?'phase':'domain';
    if(last&&last.reason===reason&&last.box[0]===a&&last.box[3]===c)last.box[3]=d;
    else unresolved.push({box:[a,b,c,d],reason});
  }
  return {...grid,unresolved};
}

function subdivide(axis:number[],counts:Uint8Array){
  const result=[axis[0]];
  for(let i=0;i<counts.length;i++){
    const a=axis[i],b=axis[i+1];
    for(let k=1;k<counts[i];k++)result.push(a+(b-a)*(k/counts[i]));
    result.push(b);
  }
  return result;
}

// Bound the extra work on large dynamic expressions as well as the output
// mesh. Count the syntax tree iteratively so long left-associated sums do
// not exhaust the call stack. Never lower the original seed resolution.
export function cellBudget(coords:readonly Expr[],seed:number){
  const stack=coords.slice();
  let nodes=0;
  while(stack.length){
    const expr=stack.pop()!;
    nodes++;
    if(expr.op==='binary')stack.push(expr.a,expr.b);
    else if(expr.op==='unary'||expr.op==='power')stack.push(expr.a);
  }
  return Math.max(seed,Math.min(maxSurfaceCells,Math.floor(2_097_152/nodes)));
}

// A nonhomogeneous coordinate with a single local parameter can share
// both point and interval probes over the entire transverse direction.
// Constants may live on either axis. Never use sampled values to decide.
export function independentAxes(coords:readonly Expr[]){
  const axes:number[]=[];
  for(const root of coords){
    const stack=[root];
    let axis=-1;
    while(stack.length){
      const expr=stack.pop()!;
      if(expr.op==='binary')stack.push(expr.a,expr.b);
      else if(expr.op==='unary'||expr.op==='power')stack.push(expr.a);
      else if(expr.op==='local'){
        if(expr.axis===2||axis>=0&&axis!==expr.axis)return;
        axis=expr.axis;
      }
    }
    axes.push(Math.max(axis,0));
  }
  return axes;
}

type AxisProbe=(axis:number,a:number,b:number)=>ReturnType<Probe>;
export function realSurfaceGrid(u:number[],v:number[],coords:readonly Expr[],probe:Probe,point:(u:number,v:number)=>number[],separate?:AxisProbe,focus?:SurfaceFocus,bounds?:Parameters<typeof refineSurfaceStrips>[4]){
  const n=u.length-1;
  const rows=new Uint8Array(n).fill(1),columns=new Uint8Array(n).fill(1);
  const seed=new Uint8Array(n*n);
  let limited=false;
  function request(counts:Uint8Array,i:number,width:number){
    const count=Math.ceil(width/target);
    if(count>maxPieces)limited=true;
    if(count>counts[i])counts[i]=Math.min(count,maxPieces);
  }
  function inspect(x:number[],y:number[],mask:Uint8Array,probeAxis:AxisProbe,initial:boolean){
    function direction(axis:number[],k:number){
      const result=new Uint8Array(axis.length-1);
      for(let i=0;i<result.length;i++){
        if(!(axis[i]<axis[i+1])){limited=true;continue;}
        const cell=probeAxis(k,axis[i],axis[i+1]);
        if(initial)request(k?columns:rows,i,cell.span);
        if(!cell.valid)continue;
        if(!initial&&cell.span>2*target){limited=true;continue;}
        result[i]=1;
      }
      return result;
    }
    const a=direction(x,0),b=direction(y,1);
    for(let i=0;i<a.length;i++)if(a[i])mask.set(b,i*b.length);
  }
  if(separate)inspect(u,v,seed,separate,true);
  else for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const a=u[i],b=u[i+1],c=v[j],d=v[j+1];
    const cell=probe(a,b,c,d);
    if(cell.valid)seed[i*n+j]=1;
    if(cell.span<=target)continue;
    // Probe along the two parameter directions separately, so a wave
    // depending only on u never multiplies the transverse resolution.
    const x=probe(a,b,c,c).span,y=probe(a,a,c,d).span;
    const extra=cell.span>x+y?(cell.span-x-y)/2:0;
    request(rows,i,x+extra);
    request(columns,j,y+extra);
  }
  const total=(counts:Uint8Array)=>counts.reduce((sum,k)=>sum+k,0);
  let nx=total(rows),ny=total(columns);
  if(nx===n&&ny===n)return refineSurfaceStrips(locate({u,v,accepted:seed,limited},probe),point,cellBudget(coords,n*n),focus,bounds);
  // Allocate globally, not in traversal order. Even a severe local
  // frequency spike cannot consume the budget of the remaining domain.
  const capacity=cellBudget(coords,n*n);
  while(nx*ny>capacity){
    limited=true;
    const counts=nx>=ny?rows:columns;
    for(let i=0;i<n;i++)counts[i]=Math.ceil(counts[i]/2);
    nx=total(rows);ny=total(columns);
  }
  const x=subdivide(u,rows),y=subdivide(v,columns),accepted=new Uint8Array(nx*ny);
  if(separate)inspect(x,y,accepted,separate,false);
  else for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
    if(!(x[i]<x[i+1]&&y[j]<y[j+1])){limited=true;continue;}
    // Re-evaluate the whole subrectangle, including the unmodified
    // homogeneous weight and every real-domain restriction. Corner samples
    // alone cannot rule out a pole or a full oscillation inside a cell.
    const cell=probe(x[i],x[i+1],y[j],y[j+1]);
    if(!cell.valid)continue;
    if(cell.span>2*target){limited=true;continue;}
    accepted[i*ny+j]=1;
  }
  const grid=locate({u:x,v:y,accepted,limited},probe);
  // The phase test alone cannot detect a fold in the other direction.
  // Without a camera, check rank on this lattice without expanding it.
  if(!accepted.includes(1))return grid;
  const verifyOnly=!focus||limited||nx*ny>=capacity;
  return refineSurfaceStrips(grid,point,verifyOnly?nx*ny:capacity,focus,bounds,verifyOnly);
}
