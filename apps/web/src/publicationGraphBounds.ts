import type {GeometryValue,KernelPort,SurfaceFocus} from '@projective3d/contracts';
import {displayVertices,localParameterMesh,numeric,rationalPatch,sampler,sumTerms} from '@projective3d/library';

// A mixed polynomial may concentrate almost all curvature in one corner.
// Reuse the conforming local mesh, scaling its world-space Hessian by a
// per-cell bound on the projected displacement. This is display-only.
export function localGraph(value:GeometryValue,focus:SurfaceFocus,kernel?:KernelPort){
  const chart=value.parameterMap,m=focus.clip,size=focus.viewport;
  if(!chart||focus.additional?.length||!m||m.length!==16||!m.every(Number.isFinite)||
    !size?.every(t=>t>0&&Number.isFinite(t))||chart.realPlotRanges.length!==4||
    !chart.realPlotRanges.every(r=>/^-?\d+(?:\/[1-9]\d*)?$/.test(r)))return;
  const rows=chart.polynomials;
  const terms=rows.flat();
  if(!terms.some(({powers:[i,j]})=>i&&j&&i+j>=4)||terms.some(({powers:[i,j]})=>i+j>12))return;
  let frame:number[][]|undefined;
  if(chart.frame){
    if(!kernel||chart.homogeneous!=='tetrahedron'||rows.length!==4)return;
    // Test the original weight before any cancellation or conversion.
    const w=sumTerms(rows);
    if(w.length!==1||w[0].coefficient!=='1'||w[0].powers.some(Boolean))return;
    frame=displayVertices(chart.frame,kernel);
  }else if(chart.homogeneous||rows.length!==3)return;
  const [x,X,y,Y]=chart.realPlotRanges.map(numeric);
  if(!(x<X&&y<Y))return;
  const patch=rationalPatch(rows,numeric,undefined,frame),at=rows.map(sampler);
  const point=(u:number,v:number)=>{
    const p=at.map(f=>f(u,v));
    if(!frame)return p;
    return [0,1,2].map(k=>frame.reduce((s,r,i)=>s+r[k]*p[i],0));
  };
  // Bound polynomial evaluation noise even when large terms cancel.
  const U=Math.max(Math.abs(x),Math.abs(X)),V=Math.max(Math.abs(y),Math.abs(Y));
  const weight=rows.map(row=>row.reduce((s,{coefficient,powers:[i,j]})=>s+Math.abs(numeric(coefficient))*U**i*V**j,0));
  const noise=[0,1,2].map(k=>256*Number.EPSILON*(frame?
    frame.reduce((s,r,i)=>s+Math.abs(r[k])*weight[i],0):weight[k]));
  if(!noise.every(Number.isFinite))return;
  const bounds:typeof patch=(a,b,c,d)=>{
    const q=patch(a,b,c,d);
    if(!q||a===b&&c===d)return q;
    const rounding=q.box.map(([l,r],k)=>noise[k]+Math.max(-l,r)*2**-24);
    q.box=q.box.map(([l,r],k)=>[l-rounding[k],r+rounding[k]]);
    const row=(i:number)=>{
      let lo=m[12+i],hi=lo;
      for(let k=0;k<3;k++){
        const f=m[4*k+i],[l,r]=q.box[k];
        lo+=f*(f<0?r:l);hi+=f*(f<0?l:r);
      }
      return [lo,hi];
    };
    const [w,W]=row(3),[l,r]=row(0),[s,t]=row(1),[z,Z]=row(2);
    // Retain off-screen geometry for other publication passes. Only a
    // common outside half-space exempts the box from this pixel budget.
    if(l>W||r< -W||s>W||t< -W||Z< -W||z>W)return q;
    // The shared tessellator splits visible W=0 boxes before division.
    if(!(w>0))return q;
    const slope=[0,1,2].map(k=>Math.hypot(...[Math.max(-l,r),Math.max(-s,t)].map((span,i)=>
      size[i]*(Math.abs(m[4*k+i])+Math.abs(m[4*k+3])*span/w)/(2*w))));
    const packed=rounding.reduce((sum,e,k)=>sum+e*slope[k],0);
    // A coarse box can overestimate the packing error near the eye.
    // Subdivide it and let the ordinary sampler handle persistent gaps.
    if(!(packed<.02))return;
    // Affine world coordinates contribute zero interpolation error.
    const norm=Math.hypot(...slope.map((v,i)=>q.hessian?.[i].every(([l,r])=>!l&&!r)?0:v));
    const factor=Math.max(1,.004*norm/Math.min(.086,.094-packed));
    q.uu*=factor;q.uv*=factor;q.vv*=factor;
    const scaled=([l,r]:readonly number[])=>[l*factor,r*factor] as const;
    if(q.hessian)q.hessian=q.hessian.map(([a,b,c])=>[scaled(a),scaled(b),scaled(c)]);
    return q;
  };
  const axis=(a:number,b:number)=>Array.from({length:61},(_,i)=>i===60?b:a+(b-a)*i/60);
  // One pixel leaves the 0.004 world limit active, while still enforcing
  // the original eye plane, frustum and projection subdivision rules.
  const mesh=localParameterMesh(axis(x,X),axis(y,Y),point,bounds,{...focus,viewport:[1,1]},65536,undefined,true);
  if(mesh?.indices.length&&!mesh.limited)return mesh;
}
