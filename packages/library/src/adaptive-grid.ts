import type {PreviewField} from './preview-pullback.ts';
import type {Equation} from '@projective3d/contracts';
import {numeric} from './polynomial.ts';
import type {LatticeCheck} from './surface-lattice.ts';
import {surfaceGradient} from './surface-gradient.ts';

type V=[number,number,number];
export type KnownSingularities=readonly (readonly [number,number,number])[];
export type GridPoint={id:number;p:V;f:number;g:number;cone?:number[]};
type Box={start:V;size:V;step:number};
type Term={x:number;y:number;z:number;c:number};
type Field={terms:Term[];degree:number;simple:Term[];mixed:Term[][]};
type Region={low:V;high:V;reason:'grid-budget'|'roundoff'|'depth'|'tube-budget'|'tube-inconclusive'|'chord-budget'};
export type GridStats={
  checkpoint?:()=>void;
  cells:number;depth:number;limited:boolean;knownSingularities?:KnownSingularities;
  tubeBudget?:number;tubes?:{enclosed:number;inconclusive:number;unchecked:number};
  unresolved?:Region[];omittedRegions?:number;
  cones?:import('./surface-cone.ts').ConeProbe[];
};
export function recordBox(stats:GridStats,p:readonly number[],q:readonly number[],reason:Region['reason']){
  const list=stats.unresolved??=[];
  if(list.length>=64){stats.omittedRegions=(stats.omittedRegions??0)+1;return;}
  const low:V=[0,0,0],high:V=[0,0,0];
  for(let k=0;k<3;k++){low[k]=Math.min(p[k],q[k]);high[k]=Math.max(p[k],q[k]);}
  list.push({low,high,reason});
}

// All polynomials use the world affine chart here. These floating bounds
// select display cells only, never establish emptiness of a zero set.
function second(terms:Term[],axis:'x'|'y'|'z'){
  const result:Term[]=[];
  for(const t of terms){
    const n=t[axis];
    if(n>=2)result.push({...t,[axis]:n-2,c:t.c*n*(n-1)});
  }
  return result;
}
function compile(e:Equation|PreviewField):Field{
  const terms=e.terms.map(({powers:[x,y,z],coefficient})=>({x,y,z,c:typeof coefficient==='number'?coefficient:numeric(coefficient)}));
  const simple:Term[]=[],mixed:Term[][]=[];
  for(const axis of ['x','y','z'] as const){
    const partial=second(terms,axis);
    if(partial.length>1&&e.degree<=4)mixed.push(partial);
    else simple.push(...partial);
  }
  return {terms,degree:e.degree,simple,mixed};
}
function powers(start:number,count:number,step:number,degree:number,upper:boolean){
  const rows=[new Float64Array(count).fill(1)];
  const axis=Float64Array.from({length:count},(_,i)=>{
    const k=start+i;
    return step*(upper?Math.max(Math.abs(k),Math.abs(k+1)):k);
  });
  rows.push(axis);
  for(let p=2;p<=degree;p++){
    const row=new Float64Array(count);
    for(let i=0;i<count;i++)row[i]=axis[i]**p;
    rows.push(row);
  }
  return rows;
}
function gridValues(terms:Term[],box:Box,degree:number,upper=false,checkpoint?:()=>void){
  const {step,start,size}=box;
  const [x,y,z]=size.map((n,i)=>powers(start[i],upper?n:n+1,step,degree,upper));
  const nx=x[0].length,ny=y[0].length,nz=z[0].length;
  const out=new Float64Array(nx*ny*nz);
  const factor=upper?step*step/8:1;
  // Accumulate four successive monomials in one pass over the output.
  // Keep the original product order and the left-to-right additions:
  // reassociating nearly cancelling terms can move a zero onto another edge.
  const weight=(t:Term)=>(upper?Math.abs(t.c):t.c)*factor;
  let index=0;
  for(;index+3<terms.length;index+=4){
    checkpoint?.();
    const a=terms[index],b=terms[index+1],c=terms[index+2],d=terms[index+3];
    const ax=x[a.x],ay=y[a.y],az=z[a.z],ac=weight(a);
    const bx=x[b.x],by=y[b.y],bz=z[b.z],bc=weight(b);
    const cx=x[c.x],cy=y[c.y],cz=z[c.z],cc=weight(c);
    const dx=x[d.x],dy=y[d.y],dz=z[d.z],dc=weight(d);
    let k=0;
    for(let iz=0;iz<nz;iz++){
      const av=ac*az[iz],bv=bc*bz[iz],cv=cc*cz[iz],dv=dc*dz[iz];
      for(let iy=0;iy<ny;iy++){
        const aw=av*ay[iy],bw=bv*by[iy],cw=cv*cy[iy],dw=dv*dy[iy];
        for(let ix=0;ix<nx;ix++,k++)out[k]=out[k]+aw*ax[ix]+bw*bx[ix]+cw*cx[ix]+dw*dx[ix];
      }
    }
  }
  for(;index<terms.length;index++){
    const t=terms[index],a=x[t.x],b=y[t.y],c=z[t.z];
    let k=0;
    for(let iz=0;iz<nz;iz++){
      const v=(upper?Math.abs(t.c):t.c)*factor*c[iz];
      for(let iy=0;iy<ny;iy++){
        const w=v*b[iy];
        for(let ix=0;ix<nx;ix++)out[k++]+=w*a[ix];
      }
    }
  }
  return out;
}

// The error of linear interpolation is at most h² sup|F''| / 8.
// The other two interpolation operators are convex averages, so these
// bounds add. For translated cubics/quartics, bound mixed sums in each
// second partial by interpolation again (the fourth partials are constant).
// Taking absolute values term by term there can hide a tiny component
// inside one large, very pessimistic candidate box.
function errorGrid(field:Field,box:Box,checkpoint?:()=>void){
  if(!field.simple.length&&!field.mixed.length)return;
  const [nx,ny,nz]=box.size,stride=nx+1,layer=stride*(ny+1);
  const errors=field.simple.length?gridValues(field.simple,box,field.degree,true,checkpoint):new Float64Array(nx*ny*nz);
  const factor=box.step*box.step/8;
  for(const partial of field.mixed){
    let fourth=0;
    for(const axis of ['x','y','z'] as const)for(const t of second(partial,axis))fourth+=Math.abs(t.c);
    // A second partial depending on only one axis has the same
    // two endpoint bounds on every parallel grid edge. Evaluate the
    // original bound once per interval, then broadcast it across slices.
    const active=(['x','y','z'] as const).filter(axis=>partial.some(t=>t[axis]));
    if(active.length===1){
      const axis=active[0],j=axis==='x'?0:axis==='y'?1:2;
      const count=box.size[j],p=powers(box.start[j],count+1,box.step,field.degree-2,false);
      const v=new Float64Array(count+1);
      for(const t of partial)for(let i=0;i<=count;i++)v[i]+=t.c*p[t[axis]][i];
      for(let i=0;i<count;i++)v[i]=factor*(Math.max(Math.abs(v[i]),Math.abs(v[i+1]))+factor*fourth);
      const block=j===0?1:j===1?nx:nx*ny;
      let k=0;
      while(k<errors.length)for(let i=0;i<count;i++)for(let t=0;t<block;t++)errors[k++]+=v[i];
      continue;
    }
    const v=gridValues(partial,box,field.degree-2,false,checkpoint);
    let k=0;
    for(let z=0;z<nz;z++)for(let y=0;y<ny;y++){
      let p=z*layer+y*stride;
      for(let x=0;x<nx;x++,p++){
        const q=p+layer;
        const bound=Math.max(Math.abs(v[p]),Math.abs(v[p+1]),Math.abs(v[p+stride]),Math.abs(v[p+stride+1]),
          Math.abs(v[q]),Math.abs(v[q+1]),Math.abs(v[q+stride]),Math.abs(v[q+stride+1]));
        errors[k++]+=factor*(bound+factor*fourth);
      }
    }
  }
  return errors;
}

function classify(field:Field,box:Box,flags:Uint8Array,first:boolean,refine?:LatticeCheck,checkpoint?:()=>void){
  const [nx,ny,nz]=box.size;
  const stride=nx+1,layer=stride*(ny+1);
  const values=gridValues(field.terms,box,field.degree,false,checkpoint);
  const errors=errorGrid(field,box,checkpoint);
  const [x,y,z]=box.start.map((s,i)=>box.step*Math.max(Math.abs(s),Math.abs(s+box.size[i])));
  let scale=0;
  for(const t of field.terms)scale+=Math.abs(t.c)*x**t.x*y**t.y*z**t.z;
  if(!Number.isFinite(scale))throw new Error('隐式显示超出范围');
  const roundoff=scale*Number.EPSILON*(field.terms.length+4*field.degree+8);
  refine?.(values,box.start,box.size,box.step,roundoff);
  let cell=0;
  for(let iz=0;iz<nz;iz++)for(let iy=0;iy<ny;iy++){
    let p=iz*layer+iy*stride;
    for(let ix=0;ix<nx;ix++,cell++,p++){
      if(!first&&!flags[cell])continue;
      const q=p+layer;
      const a=values[p],b=values[p+1],c=values[p+stride],d=values[p+stride+1];
      const e=values[q],f=values[q+1],g=values[q+stride],h=values[q+stride+1];
      const lo=Math.min(a,b,c,d,e,f,g,h),hi=Math.max(a,b,c,d,e,f,g,h);
      const error=(errors?.[cell]??0)+roundoff;
      // 0 = excluded, 1 = possible, 2 = both interpolants cross.
      if(lo>error||hi< -error)flags[cell]=0;
      else flags[cell]=lo<0&&hi>=0&&(first||flags[cell]===2)?2:1;
    }
  }
  return {values,roundoff};
}

// A long intersection can cross the whole box in all three directions
// while occupying only a narrow band. Bound the trilinear error on each
// child directly. Cubic pure second partials are affine. For higher
// degrees retain every factor in the absolute monomial bound.
function curveBand(field:Field,equation:Equation|PreviewField){
  const {evaluate}=surfaceGradient(equation);
  const partials=(['x','y','z'] as const).map(axis=>second(field.terms,axis));
  const roundoff=field.terms.reduce((s,t)=>s+Math.abs(t.c),0)*Number.EPSILON*(field.terms.length+4*field.degree+8);
  function possible(cell:GridPoint[],key:'f'|'g'){
    let lo=Infinity,hi=-Infinity;
    for(const p of cell){
      lo=Math.min(lo,p[key]);hi=Math.max(hi,p[key]);
    }
    if(lo<0&&hi>=0)return 2;
    const a=cell[0].p,b=cell[7].p;
    const x=Math.max(Math.abs(a[0]),Math.abs(b[0])),y=Math.max(Math.abs(a[1]),Math.abs(b[1])),z=Math.max(Math.abs(a[2]),Math.abs(b[2]));
    let error=0;
    for(let i=0;i<3;i++){
      let bound=0;
      for(const t of partials[i])bound+=Math.abs(t.c)*(field.degree<=3?
        (t.x?x:t.y?y:t.z?z:1):x**t.x*y**t.y*z**t.z);
      error+=bound*(b[i]-a[i])**2/8;
    }
    error+=roundoff*Math.max(1,x,y,z)**field.degree;
    return lo>error||hi< -error?0:1;
  }
  return {evaluate,possible};
}

// Dense patches share a lattice and sample IDs. The sparse curve
// path matches face coordinates and diagonals instead: curve extraction
// joins segments by position, independent of surface edge-cache IDs.
export const gridDepth=(n:number)=>n<36?5:n<54?6:7;
export function adaptiveGrid(equations:readonly (Equation|PreviewField)[],radius:number,n:number,emit:(cell:GridPoint[],joinScale?:number)=>void,stats?:GridStats,
  bounds?:readonly {center:number;extent:number}[],knownSingularities=stats?.knownSingularities,refine?:LatticeCheck,wide?:Uint8Array,unseeded?:V[]){
  const [first,second]=equations.map(compile);
  const target=Math.max(5,Math.floor(n/4));
  // A small pair of intersecting fields can occupy just a few cells
  // for many levels. Let the existing cell budget limit the search.
  // Single-field meshes keep their original depth and shared edge IDs.
  const normalDepth=gridDepth(n);
  // A translated local window can be tiny relative to its origin-centred
  // envelope. Retain local spacing for enclosed preview components without
  // increasing the cell budget or changing the exact lattice.
  const extraDepth=wide&&!refine?Math.min(12,Math.max(0,Math.ceil(Math.log2(radius/8)))):0;
  const depthLimit=second?31:normalDepth+extraDepth;
  let remaining=Math.max(24000,n**3),pointId=0;
  const cubicPair=first.degree===3&&second?.degree===3;
  // Beyond the default window preserve at least the default central
  // lattice spacing, without refining the entire bounding volume.
  const spacing=(cubicPair?4:8)/n;
  const bands=second&&(first.degree>1||second.degree>1)&&2*radius/n>spacing?[curveBand(first,equations[0]),curveBand(second,equations[1])]:undefined;
  const nodes=!second&&knownSingularities?.length?surfaceGradient(equations[0]):undefined;
  // Decide each split from that axis interval alone. Neighbours sharing a
  // face then agree on both tangential subdivisions. Keep central detail
  // when zooming out, allowing the step to grow with distance on long tails.
  // A sparse band may collapse into a small block after the initial
  // broad error estimates tighten. Re-enter dense search only for one
  // uniform lattice, before any of this band's neighbours are committed.
  // Restrict the block to its original cells so another component inside
  // the bounding box cannot be emitted twice.
  function compact(cells:GridPoint[][],depth:number){
    if(cells.length>target**3)return false;
    const h=step/2**depth;
    const start:V=[Infinity,Infinity,Infinity],end:V=[-Infinity,-Infinity,-Infinity];
    const sites:V[]=[];
    for(const cell of cells){
      const site:V=[0,0,0];
      for(let j=0;j<3;j++){
        const x=cell[0].p[j]/h,y=cell[7].p[j]/h,k=Math.round(x);
        const error=32*Number.EPSILON*Math.max(1,Math.abs(k));
        if(!(error<.25&&Math.abs(x-k)<=error&&Math.abs(y-(k+1))<=error))return false;
        site[j]=k;
        start[j]=Math.min(start[j],k);end[j]=Math.max(end[j],k+1);
        if(end[j]-start[j]>target)return false;
      }
      sites.push(site);
    }
    const size=end.map((k,j)=>k-start[j]) as V;
    const [nx,ny,nz]=size,volume=nx*ny*nz;
    if(volume>remaining)return false;
    const mask=new Uint8Array(volume);
    for(const [x,y,z] of sites)mask[x-start[0]+nx*(y-start[1]+ny*(z-start[2]))]=1;
    remaining-=volume;
    visit({start,size,step:h},depth,(x,y,z)=>!!mask[x+nx*(y+ny*z)]);
    return true;
  }
  function refineBand(cells:GridPoint[][],depth:number){
    const firstDepth=depth;
    let emitted=false;
    const [f,g]=bands!;
    function axis(a:number,b:number){
      const scale=Math.max(1,Math.min(Math.abs(a),Math.abs(b))/2);
      // Avoid an extra level when subtraction rounds a target-width cell up.
      return b-a>spacing*scale*(1+32*Number.EPSILON)?[a,(a+b)/2,b]:[a,b];
    }
    while(cells.length){
      if(!emitted&&depth>firstDepth&&compact(cells,depth))return;
      // Reserve a complete level before emitting any children. Never
      // abandon only one side of a shared face when the budget runs out.
      // The largest camera box (r=2^17) needs 16 halvings to reach
      // 4/n at the origin. The sparse path still shares the cell budget.
      const capped=depth>=16||8*cells.length>remaining;
      const next:GridPoint[][]=[];
      for(const cell of cells){
        const a=cell[0].p,b=cell[7].p;
        const xs=axis(a[0],b[0]),ys=axis(a[1],b[1]),zs=axis(a[2],b[2]);
        const nx=xs.length,ny=ys.length,nz=zs.length,layer=nx*ny;
        const cost=(nx-1)*(ny-1)*(nz-1);
        if(capped||cost===1){
          if(stats&&cost>1){
            stats.limited=true;
            recordBox(stats,a,b,depth>=16?'depth':'grid-budget');
          }
          if(f.possible(cell,'f')===2&&g.possible(cell,'g')===2){emitted=true;emit(cell);}
          continue;
        }
        remaining-=cost;
        if(stats){stats.cells+=cost;stats.depth=Math.max(stats.depth,depth+1);}
        const points:GridPoint[]=[];
        for(const z of zs)for(const y of ys)for(const x of xs){
          // Preserve the parent corner values, including exact grid zeros.
          if((x===a[0]||x===b[0])&&(y===a[1]||y===b[1])&&(z===a[2]||z===b[2]))
            points.push(cell[(x===b[0]?1:0)+(y===b[1]?2:0)+(z===b[2]?4:0)]);
          else points.push({id:pointId++,p:[x,y,z],f:f.evaluate(x,y,z),g:g.evaluate(x,y,z)});
        }
        for(let k=0;k<nz-1;k++)for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
          const u=k*layer+j*nx+i,v=u+layer;
          const child=[points[u],points[u+1],points[u+nx],points[u+nx+1],
            points[v],points[v+1],points[v+nx],points[v+nx+1]];
          if(f.possible(child,'f')&&g.possible(child,'g'))next.push(child);
        }
      }
      cells=next;
      depth++;
    }
  }
  function visit(box:Box,depth:number,allowed?:(x:number,y:number,z:number)=>boolean){
    const {size:[nx,ny,nz],start:[ox,oy,oz],step}=box;
    const count=nx*ny*nz,area=nx*ny,stride=nx+1,layer=stride*(ny+1);
    if(stats){stats.cells+=count;stats.depth=Math.max(stats.depth,depth);}
    const flags=new Uint8Array(count);
    const checkpoint=stats?.checkpoint;
    const {values:f,roundoff:ef}=classify(first,box,flags,true,refine,checkpoint);
    const other=second?classify(second,box,flags,false,undefined,checkpoint):undefined;
    const g=other?.values;
    if(allowed)for(let i=0;i<count;i++){
      if(flags[i]&&!allowed(i%nx,Math.floor(i/nx)%ny,Math.floor(i/area)))flags[i]=0;
    }
    const cache=new Array<GridPoint|undefined>(f.length);
    function point(id:number):GridPoint{
      return cache[id]??={id:pointId++,f:f[id],g:g?.[id]??0,
        p:[(ox+id%stride)*step,(oy+Math.floor(id/stride)%(ny+1))*step,(oz+Math.floor(id/layer))*step]};
    }
    function corners(i:number){
      const a=i%nx+Math.floor(i/nx)%ny*stride+Math.floor(i/area)*layer,b=a+layer;
      return [point(a),point(a+1),point(a+stride),point(a+stride+1),
        point(b),point(b+1),point(b+stride),point(b+stride+1)];
    }
    // Move the common vertex of an eight-cell star to the exact node.
    // Its outer boundary is untouched, so all adjacent ordinary cells
    // still use the same edge cuts. Do not insert a second node inside
    // the same star, or force a hole at a stale or off-surface hint.
    const anchored=new Set<number>();
    if(nodes)for(const position of knownSingularities!){
      const p:V=[...position];
      const [x,y,z]=p.map((v,i)=>Math.round(v/step-box.start[i]));
      if(!p.every(Number.isFinite)||x<=0||x>=nx||y<=0||y>=ny||z<=0||z>=nz)continue;
      const cells=[0,1,nx,nx+1,area,area+1,area+nx,area+nx+1].map(k=>x+y*nx+z*area-k);
      if(cells.some(k=>anchored.has(k))){if(stats)stats.limited=true;continue;}
      const gradient:number[]=[];
      const value=nodes.evaluate(...p,gradient,true),cone=nodes.hessian(...p);
      const scale=first.terms.reduce((v,t)=>v+Math.abs(t.c)*Math.max(1,...p.map(Math.abs))**(t.x+t.y+t.z),0);
      if(!cone.every(Number.isFinite)||!cone.some(Boolean)||!Number.isFinite(scale)||
          !(Math.abs(value)+Math.hypot(...gradient)<=scale*1e-10))continue;
      cache[x+y*stride+z*layer]={id:pointId++,p,cone,f:0,g:0};
      for(const k of cells){flags[k]=2;anchored.add(k);}
    }
    const group:number[]=[];
    function enqueue(i:number){
      if(flags[i]===1||flags[i]===2){flags[i]+=2;group.push(i);}
    }
    for(let i=0;i<count;i++){
      if(!flags[i])continue;
      group.length=0;
      enqueue(i);
      let x0=nx,y0=ny,z0=nz,x1=0,y1=0,z1=0;
      for(let j=0;j<group.length;j++){
        const id=group[j],x=id%nx,y=Math.floor(id/nx)%ny,z=Math.floor(id/area);
        x0=Math.min(x0,x);y0=Math.min(y0,y);z0=Math.min(z0,z);
        x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);z1=Math.max(z1,z+1);
        if(x)enqueue(id-1);
        if(x+1<nx)enqueue(id+1);
        if(y)enqueue(id-nx);
        if(y+1<ny)enqueue(id+nx);
        if(z)enqueue(id-area);
        if(z+1<nz)enqueue(id+area);
      }
      const dx=x1-x0,dy=y1-y0,dz=z1-z0,cost=8*dx*dy*dz;
      const small=Math.max(dx,dy,dz)<=target;
      const boundary=!x0||!y0||!z0||x1===nx||y1===ny||z1===nz;
      // Keep the adaptive grid for enclosed components until the display
      // box has at least doubled. Open sheets benefit even at normal zoom.
      if(wide&&!depth&&!small&&(radius>=8||boundary)){
        for(const id of group)wide[id]=1;
      }else if(small&&depth<depthLimit&&cost<=remaining&&!(anchored.size&&group.some(k=>anchored.has(k)))){
        remaining-=cost;
        // A bounding box can also contain a different disconnected patch.
        // Only descend into children whose parents belong to this group.
        visit({start:[2*(ox+x0),2*(oy+y0),2*(oz+z0)],size:[2*dx,2*dy,2*dz],step:step/2},depth+1,
          (x,y,z)=>flags[x0+(x>>1)+(y0+(y>>1))*nx+(z0+(z>>1))*area]>=3);
      }else if(bands&&!small&&step>spacing&&8*group.length<=remaining){
        refineBand(group.map(corners),depth);
      }else{
        // A translated isolated point can develop a ring of negative
        // samples through cancellation alone. In deeper blocks require
        // sign evidence on both sides before emitting an interior loop.
        function straddles(key:'f'|'g',error:number){
          let pos=false,neg=false;
          for(const id of group){
            for(const point of corners(id)){
              const t=point[key];
              if(t>error)pos=true;
              if(t< -error)neg=true;
            }
            if(pos&&neg)return true;
          }
          return false;
        }
        const uncertain=depth>normalDepth&&other&&
          Math.max(Math.abs(ox+x0),Math.abs(oy+y0),Math.abs(oz+z0),
            Math.abs(ox+x1),Math.abs(oy+y1),Math.abs(oz+z1))*step<radius&&
          (!straddles('f',ef)||!straddles('g',other.roundoff));
        if(stats&&(uncertain||small||bands&&step>spacing)){
          stats.limited=true;
          recordBox(stats,[(ox+x0)*step,(oy+y0)*step,(oz+z0)*step],
            [(ox+x1)*step,(oy+y1)*step,(oz+z1)*step],uncertain?'roundoff':small&&depth>=depthLimit?'depth':'grid-budget');
        }
        // A disconnected patch with no vertex crossings can still hide a
        // closed sheet. Hand the whole patch to the static octree, never
        // individual cells of a group that already emitted triangles.
        if(unseeded&&!second&&small&&depth===normalDepth&&unseeded.length+group.length<=256&&
            !group.some(id=>flags[id]===4)){
          for(const id of group)unseeded.push([ox+id%nx,oy+Math.floor(id/nx)%ny,oz+Math.floor(id/area)]);
        }
        // Match crossings at this patch's scale. The view-wide radius
        // would fuse distinct neighbours of a tiny loop at large zoom.
        const joinScale=depth>normalDepth?Math.min(radius,step*Math.max(512,
          Math.abs(ox)/1024,Math.abs(oy)/1024,Math.abs(oz)/1024)):undefined;
        if(!uncertain)for(let k=0;k<group.length;k++){
          if(checkpoint&&!(k%128))checkpoint();
          const id=group[k];
          if(flags[id]===4)emit(corners(id),joinScale);
        }
      }
      for(const id of group)flags[id]=0;
    }
  }
  const step=2*radius/n,start:V=[-n/2,-n/2,-n/2],size:V=[n,n,n];
  // Keep the original lattice and a one-cell halo. This reduces work on
  // tiny components without changing shared edge coordinates. If the
  // extent is large enough to lose a cell to rounding, keep the full axis.
  if(bounds)for(let i=0;i<3;i++){
    const {center,extent}=bounds[i];
    if((Math.abs(center)+extent)/step>2**40)continue;
    const low=Math.max(0,Math.floor(n/2+(center-extent)/step)-1);
    const high=Math.min(n,Math.ceil(n/2+(center+extent)/step)+1);
    if(high<=low)return;
    start[i]+=low;
    size[i]=high-low;
  }
  visit({start,size,step},0);
}
