import type {KernelPort,MetricValue,SampledMap} from '@projective3d/contracts';
import {dd,numericParameter} from '@projective3d/library';
import {evaluateMetricSample} from './metric-jet.ts';

const grid=5,steps=32;
const circle=Array.from({length:steps},(_,i)=>{
  const t=i*2*Math.PI/steps;
  return [Math.cos(t),Math.sin(t)];
});

/** Display only. Inverse Cholesky takes the unit circle to g(v,v)=1.
 * One radius across the chart preserves local changes of conformal scale. */
export function tissot(metric:MetricValue,kernel:KernelPort):SampledMap|undefined {
  if(metric.dimension!==2||metric.signature!=='riemannian')return;
  let range=metric.bounds??[-2.5,2.5,-2.5,2.5];
  if(metric.carrier){
    try {
      const domain=numericParameter(metric.carrier,kernel)?.ranges;
      if(domain?.length!==4)return;
      if(metric.bounds)range=domain.map((x,i)=>i%2?Math.min(x,range[i]):Math.max(x,range[i]));
      else range=domain;
    }catch{return;}
  }
  const [u0,u1,v0,v1]=range,du=(u1-u0)/grid,dv=(v1-v0)/grid;
  if(!(du>0&&dv>0&&Number.isFinite(du)&&Number.isFinite(dv)))return;
  const samples=[];
  let radius=Infinity;
  for(let i=0;i<grid;++i)for(let j=0;j<grid;++j){
    try {
      const point=[dd(u0+(i+0.5)*du),dd(v0+(j+0.5)*dv)];
      const {position,tangents,g}=evaluateMetricSample(metric,point,kernel);
      const e=g[0].hi,f=g[1].hi,h=g[3].hi;
      const a=1/Math.sqrt(e),c=1/Math.sqrt(h-f/e*f),b=-f/e*c;
      const limit=Math.min(du/Math.hypot(a,b),dv/c);
      if(!(limit>0&&Number.isFinite(limit))||!position.every(x=>Math.abs(x)<=1e8))continue;
      const [u,v]=tangents;
      const x=u.map(w=>w*a),y=v.map((w,k)=>w*c+u[k]*b);
      if(!x.every(Number.isFinite)||!y.every(Number.isFinite))continue;
      samples.push({position,x,y});
      radius=Math.min(radius,0.32*limit);
    }catch{
      // A singularity or a hole in the chart only excludes this sample.
    }
  }
  const vertices:number[]=[],indices:number[]=[];
  for(const {position,x,y} of samples){
    const first=vertices.length/3,ring:number[]=[];
    for(const [cos,sin] of circle)
      for(let k=0;k<3;++k)ring.push(position[k]+radius*(cos*x[k]+sin*y[k]));
    if(!ring.every(w=>Math.abs(w)<=1e8))continue;
    vertices.push(...ring);
    for(let k=0;k<steps;++k)indices.push(first+k,first+(k+1)%steps);
  }
  return indices.length?{vertices,indices,normals:[]}:undefined;
}
