import type {Equation} from '@projective3d/contracts';
import {chordTube} from './chord-tube.ts';
import {recordBox,type GridStats} from './adaptive-grid.ts';
import type {surfaceGradient} from './surface-gradient.ts';
type Field=ReturnType<typeof surfaceGradient>;

// A regular chord is a candidate for refinement only. Keep the existing
// indexed incidence, and never infer a component from numerical proximity.
// The transverse plane through its midpoint prevents drift along the curve.
export function refineRegularChords(vertices:number[],indices:number[],f:Field,g:Field,radius:number,n:number,world:Equation[],stats?:GridStats){
  const result:number[]=[],a:number[]=[],b:number[]=[];
  let remaining=4*n*n,guards=24;
  let tube:ReturnType<typeof chordTube>|undefined;
  const tolerance=.045/(n*n);
  function split(i:number,j:number,depth:number){
    const x=vertices[3*i],y=vertices[3*i+1],z=vertices[3*i+2];
    const dx=vertices[3*j]-x,dy=vertices[3*j+1]-y,dz=vertices[3*j+2]-z;
    const length=Math.hypot(dx,dy,dz);
    const u=x+.5*dx,v=y+.5*dy,w=z+.5*dz;
    // Reserve 10% for the change in curvature between the midpoint
    // and the worst point of the chord. Keep the full target in auditTubes.
    const tol=.9*tolerance*Math.max(1,Math.abs(u),Math.abs(v),Math.abs(w));
    if(length<2*tol)return false;
    if(depth>=8||remaining<=0){
      if(stats){
        stats.limited=true;
        recordBox(stats,[x,y,z],[x+dx,y+dy,z+dz],'chord-budget');
      }
      return false;
    }
    const tx=dx/length,ty=dy/length,tz=dz/length;
    let p=u,q=v,r=w,inflection=false;
    for(let step=0;step<=6;step++){
      const F=f.evaluate(p,q,r,a,true),G=g.evaluate(p,q,r,b,true);
      const sa=Math.hypot(a[0],a[1],a[2]),sb=Math.hypot(b[0],b[1],b[2]);
      if(!(sa>0&&sb>0&&Number.isFinite(sa+sb)))return false;
      // Rows of the Jacobian restricted to the transverse plane.
      const da=tx*a[0]+ty*a[1]+tz*a[2],db=tx*b[0]+ty*b[1]+tz*b[2];
      const ax=a[0]-da*tx,ay=a[1]-da*ty,az=a[2]-da*tz;
      const h=Math.hypot(ax,ay,az);
      if(!(h>sa*1e-6))return false;
      const ex=ax/h,ey=ay/h,ez=az/h;
      const dot=ex*b[0]+ey*b[1]+ez*b[2];
      const bx=b[0]-db*tx-dot*ex,by=b[1]-db*ty-dot*ey,bz=b[2]-db*tz-dot*ez;
      const k=Math.hypot(bx,by,bz);
      if(!(k>sb*1e-6))return false;
      const l=F/h,m=(G-dot*l)/k;
      const shift=Math.hypot(l,m);
      if(!Number.isFinite(shift)||shift>.35*length)return false;
      if(!step&&shift<=tol){
        // Odd bends can be exactly flat at the midpoint. On long seed
        // chords check the two half-intervals with the same transverse
        // Jacobian. Keep a small independent budget for whole-tube checks
        // when these three samples are all inconclusive.
        if(length<=.75/n)return false;
        for(const t of [-.25,.25]){
          const X=u+t*dx,Y=v+t*dy,Z=w+t*dz;
          const first=f.evaluate(X,Y,Z)/h,second=(g.evaluate(X,Y,Z)-dot*first)/k;
          if(Math.hypot(first,second)>tol){inflection=true;break;}
        }
        if(!inflection&&depth===0&&length>4/n&&shift<tol*.1&&guards>0){
          guards--;
          tube??=chordTube(world);
          inflection=!tube([x,y,z],vertices.slice(3*j,3*j+3),tol);
        }
        if(!inflection)return false;
      }
      if(shift<=1e-13*Math.max(1,Math.abs(p),Math.abs(q),Math.abs(r))){
        if(!inflection&&Math.hypot(p-u,q-v,r-w)<=tol)return false;
        const index=vertices.length/3;
        vertices.push(p,q,r);
        remaining--;
        visit(i,index,depth+1);
        visit(index,j,depth+1);
        return true;
      }
      p-=l*ex+m*bx/k;
      q-=l*ey+m*by/k;
      r-=l*ez+m*bz/k;
      if(!(Math.max(Math.abs(p),Math.abs(q),Math.abs(r))<=radius&&Math.hypot(p-u,q-v,r-w)<.35*length))return false;
    }
    return false;
  }
  function visit(i:number,j:number,depth:number){
    if(!split(i,j,depth))result.push(i,j);
  }
  for(let i=0;i<indices.length;i+=2)visit(indices[i],indices[i+1],0);
  return {indices:result,limited:remaining===0};
}
