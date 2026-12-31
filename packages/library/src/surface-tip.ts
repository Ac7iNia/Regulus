import type {surfaceGradient} from './surface-gradient.ts';

type Field=ReturnType<typeof surfaceGradient>;
type Mesh={vertices:number[];indices:number[];normals:number[]};
const next=(i:number)=>i%3===2?i-2:i+1;

// Only work on already sampled zero-gradient vertices. Each directed
// link must be a union of cycles of regular vertices. Leave open stars,
// singular lines and non-manifold spokes to the original extractor.
export function refineTips(mesh:Mesh,field:Field,radius:number,budget:number){
  const {vertices:v,normals:g,indices:I}=mesh;
  const zero=(a:number)=>g[a]===0&&g[a+1]===0&&g[a+2]===0;
  if(!I.length||I.length>270000||g.length!==v.length)return;
  let j=0;
  while(j<g.length&&!zero(j))j+=3;
  if(j===g.length)return;
  const stars=new Map<number,number[]>();
  for(let i=0;i<I.length;i++){
    const a=3*I[i];
    if(!zero(a))continue;
    const star=stars.get(a);
    if(star)star.push(i);
    else stars.set(a,[i]);
  }
  const gradient=[0,0,0];
  // Slice perpendicular to the outgoing ray. Project the one-sided
  // normal into that slice and correct only there. No normal is assigned
  // to the singular point itself: interpolation inside its incident faces
  // uses just the normals on the corresponding side.
  function slice(a:number,b:number,c:number){
    const dx=(v[b]+v[c]-2*v[a])/4,dy=(v[b+1]+v[c+1]-2*v[a+1])/4,dz=(v[b+2]+v[c+2]-2*v[a+2])/4;
    const r=Math.hypot(dx,dy,dz);
    const nx=g[b]+g[c],ny=g[b+1]+g[c+1],nz=g[b+2]+g[c+2];
    const along=(dx*nx+dy*ny+dz*nz)/(r*r);
    const u=nx-along*dx,w=ny-along*dy,t=nz-along*dz;
    const length=Math.hypot(u,w,t);
    if(!(length>1.2))return;
    const X=u/length,Y=w/length,Z=t/length;
    let offset=0;
    for(let step=0;step<10;step++){
      const x=v[a]+dx+offset*X,y=v[a+1]+dy+offset*Y,z=v[a+2]+dz+offset*Z;
      if(!(Math.max(Math.abs(x),Math.abs(y),Math.abs(z))<radius))return;
      const f=field.evaluate(x,y,z,gradient,true);
      const size=Math.hypot(...gradient),slope=X*gradient[0]+Y*gradient[1]+Z*gradient[2];
      if(!(slope>.85*size))return;
      const correction=f/slope;
      if(Math.abs(correction)<1e-11*r){
        const index=v.length;
        v.push(x,y,z);
        g.push(gradient[0]/size,gradient[1]/size,gradient[2]/size);
        return index;
      }
      offset-=correction;
      if(!(Math.abs(offset)<.32*r))return;
    }
  }
  function oriented(a:number,b:number,c:number){
    const u=v[b]-v[a],w=v[b+1]-v[a+1],t=v[b+2]-v[a+2];
    const x=v[c]-v[a],y=v[c+1]-v[a+1],z=v[c+2]-v[a+2];
    const avg=(k:number)=>(v[a+k]+v[b+k]+v[c+k])/3;
    const f=field.evaluate(avg(0),avg(1),avg(2),gradient,true);
    const dot=(w*z-t*y)*gradient[0]+(t*x-u*z)*gradient[1]+(u*y-w*x)*gradient[2];
    return Number.isFinite(f)&&Number.isFinite(dot)&&dot>0;
  }
  let attempts=512;
  for(const [a,star] of stars){
    if(star.length<3||star.length*2>budget||star.length*2>attempts)continue;
    const start=new Set<number>(),end=new Set<number>();
    for(const i of star){
      start.add(3*I[next(i)]);
      end.add(3*I[next(next(i))]);
    }
    if(start.size!==star.length||end.size!==star.length||[...start].some(b=>zero(b)||!end.has(b)))continue;
    if(field.evaluate(v[a],v[a+1],v[a+2],gradient,true)!==0||gradient.some(x=>x!==0))continue;
    attempts-=2*star.length;
    const old=v.length,ring=new Map<number,number>(),out:number[]=[];
    function build(){
      for(const b of start){
        const p=slice(a,b,b);
        if(p===undefined)return false;
        ring.set(b,p);
      }
      for(const i of star){
        const b=3*I[next(i)],c=3*I[next(next(i))],p=ring.get(b)!,q=ring.get(c)!;
        // Add an angular sample only where the two limiting normals
        // turn appreciably. Keep the outer edge exactly as supplied.
        if(g[b]*g[c]+g[b+1]*g[c+1]+g[b+2]*g[c+2]<.94){
          const r=slice(a,b,c);
          if(r===undefined)return false;
          out.push(a,p,r,a,r,q,p,b,r,r,b,c,q,r,c);
        }else out.push(a,p,q,p,b,q,q,b,c);
      }
      for(let j=0;j<out.length;j+=3)if(!oriented(out[j],out[j+1],out[j+2]))return false;
      return true;
    }
    if(!build()){
      v.length=g.length=old;
      continue;
    }
    // Commit the whole ring atomically, reusing one point per spoke.
    budget-=(v.length-old)/3;
    let j=0;
    for(const i of star){
      const base=i-i%3;
      for(let k=0;k<3;k++)I[base+k]=out[j++]/3;
    }
    for(;j<out.length;j++)I.push(out[j]/3);
  }
}
