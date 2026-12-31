import {contactNormal,contactUV} from '@projective3d/basic/lie';
import type {DisplayVector3 as V} from '@projective3d/contracts';
import {add,dot,roundoff,scale,section,tangentAxes,type Plane,type Row,type Section} from './sphereChartSection.ts';

type Mesh={kind:'curve'|'surface';vertices:number[];indices:number[]};
export type ChartImage=Section|Mesh;
type Condition={h:number;v:V;b:number};
const zero:V=[0,0,0];
const extent=10;

// At the omitted normal, noise in both the numerator and denominator
// could otherwise produce a spurious finite (u,v) near the middle of a curve.
export function chartUV(n:V,pole:number):readonly [number,number]|undefined{
  const uv=contactUV(n,pole);
  if(!uv?.every(Number.isFinite))return;
  const lifted=contactNormal(uv[0],uv[1],pole);
  if(Math.hypot(...add(n,lifted,-1))<=roundoff*(1+Math.hypot(...uv)))return uv;
}

// X = P + (R-r)n. Every polar condition on this chart becomes
// h + (r-R)(v.n + b) = 0, with h the value at the base sphere.
function condition(a:Row,base:Row):Condition{
  const v=add(scale(base,a[3]),a,-1),b=a[3]*base[5]-a[5];
  const h=dot(a,base)-(a[3]*base[4]+a[4])/2-a[5]*base[5];
  const error=roundoff*(Math.abs(a[0]*base[0])+Math.abs(a[1]*base[1])+Math.abs(a[2]*base[2])+
    (Math.abs(a[3]*base[4])+Math.abs(a[4]))/2+Math.abs(a[5]*base[5]));
  return {v,b,h:Math.abs(h)<=error?0:h};
}

// The denominator on the chart is A(u²+v²) + Bu + Cv + D. An entire
// cell must lie on one side of its zero set, even when a pole circle
// passes between corners of equal sign.
function graph(lead:Condition,r:number,pole:number):ChartImage|undefined{
  const {v,b,h}=lead;
  if(!Math.hypot(...v)){
    if(!b)return;
    return section([{normal:[0,0,1],offset:r-h/b}]);
  }
  const s=dot(v,contactNormal(0,0,pole)),a=b-s,d=b+s;
  const bx=2*dot(v,contactNormal(1,0,pole)),by=2*dot(v,contactNormal(0,1,pole));
  const n=64,rows=n+1;
  const coords=Array.from({length:rows},(_,i)=>Math.tan((2*i/n-1)*Math.atan(extent)));
  function ranges(k:number){
    const f=(x:number)=>x*(a*x+k);
    const stationary=-k/(2*a);
    return coords.slice(1).map((hi,i)=>{
      const lo=coords[i],left=f(lo),right=f(hi);
      const middle=lo<stationary&&stationary<hi?f(stationary):left;
      return [Math.min(left,right,middle),Math.max(left,right,middle)];
    });
  }
  const x=ranges(bx),y=ranges(by);
  const vertices:number[]=[],indices:number[]=[],ids:number[]=[];
  for(const v of coords)for(const u of coords){
    const z2=u*u+v*v,den=a*z2+bx*u+by*v+d;
    const height=r-h*(1+z2)/den;
    if(!Number.isFinite(height)||Math.abs(height)>extent+Math.abs(r)){ids.push(-1);continue;}
    ids.push(vertices.length/3);
    vertices.push(u,v,height);
  }
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    if(x[i][0]+y[j][0]+d<=0&&x[i][1]+y[j][1]+d>=0)continue;
    const k=j*rows+i,l=ids[k],m=ids[k+1],p=ids[k+rows],q=ids[k+rows+1];
    if(l>=0&&m>=0&&p>=0)indices.push(l,m,p);
    if(m>=0&&q>=0&&p>=0)indices.push(m,q,p);
  }
  if(indices.length)return {kind:'surface',vertices,indices};
}

/** Eliminate r before sampling. Remaining linear conditions cut the
 * normal sphere in a sphere, circle or discrete set, not a cloud of
 * approximately coincident samples from separate surfaces. */
export function contactImages(rows:readonly Row[],base:Row,pole:number):ChartImage[]{
  if(!rows.length||rows.some(a=>a.length!==6||!a.every(Number.isFinite)))return [];
  const r=base[5];
  const constraints=rows.map(a=>condition(a,base));
  const lead=constraints.reduce((a,b)=>Math.abs(a.h)>=Math.abs(b.h)?a:b);
  const planes:Plane[]=[];
  for(const c of constraints){
    if(c===lead&&lead.h)continue;
    const f=lead.h?c.h/lead.h:0;
    const normal=add(c.v,lead.v,-f),offset=lead.b*f-c.b;
    const error=roundoff*(Math.hypot(...c.v,c.b)+Math.abs(f)*Math.hypot(...lead.v,lead.b));
    if(Math.hypot(...normal,offset)>error)planes.push({normal,offset});
  }
  const locus=section(planes,{center:zero,radius:1});
  if(!locus)return [];
  if(locus.kind==='sphere'){
    // r=R represents the same base sphere at every normal. Never paint
    // that collapsed parameter plane, or the entire ambient chart.
    const surface=lead.h&&graph(lead,r,pole);
    return surface?[surface]:[];
  }
  const den=(n:V)=>dot(lead.v,n)+lead.b;
  if(locus.kind==='points'){
    const images:ChartImage[]=[],points:V[]=[];
    for(const n of locus.points){
      const uv=chartUV(n,pole);
      if(!uv)continue;
      if(!lead.h)images.push({kind:'line',endpoints:[[...uv,0],[...uv,1]]});
      else{
        const height=r-lead.h/den(n);
        if(Number.isFinite(height))points.push([...uv,height]);
      }
    }
    return points.length?[{kind:'points',points}]:images;
  }
  if(locus.kind!=='circle')return [];
  const [u,v]=tangentAxes(locus.normal);
  const vertices:number[]=[],indices:number[]=[];
  let previous=0;
  // Missing samples explicitly break the polyline at the chart pole.
  const limit=extent+Math.abs(r);
  for(let i=0;i<=256;i++){
    const t=i*Math.PI/128;
    const n=add(add(locus.center,u,locus.radius*Math.cos(t)),v,locus.radius*Math.sin(t));
    const uv=chartUV(n,pole),b=lead.h?den(n):1,z=r-lead.h/b;
    if(!uv||!uv.every(x=>Math.abs(x)<=extent)||!(Math.abs(z)<=limit)){previous=0;continue;}
    const k=vertices.length/3;
    if(lead.h){
      vertices.push(...uv,z);
      if(previous*b>0)indices.push(k-1,k);
    }else{
      vertices.push(...uv,-limit,...uv,limit);
      if(previous)indices.push(k-2,k,k-1,k-1,k,k+1);
    }
    previous=b;
  }
  return indices.length?[{kind:lead.h?'curve':'surface',vertices,indices}]:[];
}
