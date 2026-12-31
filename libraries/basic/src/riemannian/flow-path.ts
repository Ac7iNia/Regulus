import type {MetricValue,GeometryValue,SampledMap} from '@projective3d/contracts';
import {dd,ddAdd as add,ddMul as mul,flowValue,worldPoint,numericPaths,reduceLattice,
  type DD,type FlowChart,type FlowResult} from '@projective3d/library';
import type {Jet} from '../dg-curve-jet.ts';

type Row=readonly DD[];
type Route={metric:MetricValue;charts:readonly FlowChart[];initial:Row;path:FlowResult;lattice?:Row};
export const routes=new WeakMap<GeometryValue,Route>();
export const hi=(x:DD)=>x.hi;
const lo=(x:DD)=>x.lo;
export function asVec(p:Row):[number,number,number]{
  if(p.length!==3||!p.every(x=>Math.abs(x.hi)<=1e8))throw new RangeError('世界坐标超出显示范围');
  return [p[0].hi,p[1].hi,p[2].hi];
}
export function representative(x:Row,lattice?:Row){
  return lattice?[...reduceLattice(lattice,x.slice(0,2)),x[2]]:x;
}
// Clip a lifted display segment at each lattice line before translating its
// pieces. Reducing the vertices separately would draw a chord across the cell.
function quotientMap(lines:readonly (readonly Row[])[],lattice:Row):SampledMap{
  const [a,b,c,d]=lattice.map(hi),det=a*d-b*c;
  const local=([x,y]:Row)=>[(x.hi*d-y.hi*c)/det,(a*y.hi-b*x.hi)/det];
  const vertices:number[]=[],indices:number[]=[];
  for(const line of lines)for(let i=1;i<line.length;i++){
    const p=local(line[i-1]),q=local(line[i]),cuts=[0,1];
    for(let j=0;j<2;j++){
      const low=Math.min(p[j],q[j]),high=Math.max(p[j],q[j]);
      if(!Number.isSafeInteger(Math.floor(high))||!Number.isSafeInteger(Math.floor(low))||
        high-low>16384||indices.length>65536)throw new RangeError('跨越周期过多, 请缩短显示区间');
      for(let k=Math.floor(low)+1;k<high;k++)cuts.push((k-p[j])/(q[j]-p[j]));
    }
    cuts.sort((x,y)=>x-y);
    const at=(j:number,t:number)=>p[j]+t*(q[j]-p[j]);
    for(let k=1;k<cuts.length;k++){
      const l=cuts[k-1],r=cuts[k];
      if(l===r)continue;
      const mid=(l+r)/2,u=Math.floor(at(0,mid)),v=Math.floor(at(1,mid));
      for(const t of [l,r]){
        const x=at(0,t)-u,y=at(1,t)-v;
        indices.push(vertices.length/3);
        vertices.push(a*x+c*y,b*x+d*y,0);
      }
    }
  }
  return {vertices,indices,normals:[]};
}
export function linesMap(lines:readonly (readonly Row[])[],lattice?:Row):SampledMap{
  if(lattice)return quotientMap(lines,lattice);
  const vertices:number[]=[],indices:number[]=[];
  for(const line of lines){
    for(let i=0;i<line.length;i++){
      const index=vertices.length/3;
      vertices.push(...asVec(line[i]));
      if(i)indices.push(index-1,index);
    }
  }
  return {vertices,indices,normals:[]};
}
function moment(path:FlowResult,t:number){
  if(t<0||t>path.end.hi)throw new RangeError('outside-domain: 超出测地线有效区间');
  return path.at(t===path.end.hi?path.end:dd(t));
}
// Evaluate the ODE, then its directional derivative along (v,a). A dense
// interpolant supplies the state only, never the acceleration or jerk.
export function geodesicJet(source:GeometryValue,t:number){
  const route=routes.get(source);
  if(!route)return;
  const {charts,path}=route,{state,chart}=moment(path,t);
  const {n,geodesic:f,world:r}=charts[chart];
  const velocity=state.slice(n,2*n),x=state.slice(0,n);
  const rhs=flowValue(f,state);
  const df=f.evaluate(f.workspace(),state.map(hi),rhs.map(hi),state.map(lo),rhs.map(lo));
  const acceleration=rhs.slice(n),jerk=velocity.map((_,i)=>dd(df.hi[2*(n+i)+1],df.lo[2*(n+i)+1]));
  const v=r.evaluate(r.workspace(),x.map(hi),undefined,x.map(lo));
  const xyz=[0,1,2].map((_,axis):Jet=>{
    const read=(slot:number)=>dd(v.hi[axis*r.width+slot],v.lo[axis*r.width+slot]);
    let d1=dd(0),d2=d1,d3=d1,k=1;
    for(let i=0;i<n;i++){
      const a=read(k++);
      d1=add(d1,mul(a,velocity[i]));
      d2=add(d2,mul(a,acceleration[i]));
      d3=add(d3,mul(a,jerk[i]));
    }
    for(let i=0;i<n;i++)for(let j=i;j<n;j++){
      const a=read(k++);
      d2=add(d2,mul(a,mul(dd(i===j?1:2),mul(velocity[i],velocity[j]))));
      const b=mul(velocity[i],acceleration[j]);
      d3=add(d3,mul(mul(dd(3),a),i===j?b:add(b,mul(velocity[j],acceleration[i]))));
    }
    for(let i=0;i<n;i++)for(let j=i;j<n;j++)for(let l=j;l<n;l++){
      const factor=i===l?1:i===j||j===l?3:6;
      d3=add(d3,mul(mul(read(k++),dd(factor)),mul(velocity[i],mul(velocity[j],velocity[l]))));
    }
    return [read(0).hi,d1.hi,d2.hi,d3.hi];
  });
  const column=(j:number)=>xyz.map(a=>a[j]);
  const point=route.lattice?representative(worldPoint(charts,{state,chart}),route.lattice).map(hi):column(0);
  return {point,d1:column(1),d2:column(2),d3:column(3)};
}
export function registerRoute(value:GeometryValue,route:Route,interactive:boolean,unitsPerPixel?:number){
  const {charts,path}=route,end=path.end.hi;
  if(!(end>0))throw new RangeError('outside-domain: 起点处无法继续测地线');
  const at=(t:number)=>worldPoint(charts,moment(path,t));
  routes.set(value,route);
  numericPaths.set(value,{ranges:[0,end],map:t=>representative(at(t),route.lattice).map(hi)});
  // Refine the world image against screen distance. Include the exact
  // endpoint even when the path has left its declared chart domain.
  const tolerance=Math.min(.002,Math.max(1e-6,(unitsPerPixel??.002)*.25));
  const points:Row[]=[at(0)];
  const count=Math.min(512,Math.max(48,path.steps*2));
  function segment(a:number,b:number,p:Row,q:Row,depth:number){
    const t=(a+b)/2,r=at(t);
    const error=Math.hypot(...r.map((x,i)=>x.hi-.5*(p[i].hi+q[i].hi)));
    if(error>tolerance&&depth<10&&points.length<(interactive?2048:16384)){
      segment(a,t,p,r,depth+1);segment(t,b,r,q,depth+1);
    }else points.push(q);
  }
  for(let i=0;i<count;i++){
    const a=end*i/count,b=i===count-1?end:end*(i+1)/count;
    segment(a,b,points.at(-1)!,at(b),0);
  }
  return linesMap([points],route.lattice);
}
