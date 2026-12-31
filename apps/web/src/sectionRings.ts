import type {DisplayMap,DisplayVector3 as Vec} from '@projective3d/contracts';
import {visualWells} from '@projective3d/render/visual-wells';
import {along,cross,dot,sub,unit} from './guideGeometry.ts';

// A sphere may cut a triangle twice on a single edge or even leave a
// complete circle in its interior. Intersect the circle in the face
// plane with all three inward halfplanes, then draw only retained arcs.
export function sphereArcs(m:DisplayMap,center:Vec,radius:number){
  const {vertices:v,indices:ids}=m,vertices:number[]=[],indices:number[]=[];
  const point=(i:number):Vec=>[v[3*i],v[3*i+1],v[3*i+2]];
  const tau=2*Math.PI;
  next:for(let i=0;i+2<ids.length;i+=3){
    const a=ids[i],b=ids[i+1],c=ids[i+2];
    let nearest=0,farthest=0;
    for(let k=0;k<3;k++){
      const x=v[3*a+k]-center[k],y=v[3*b+k]-center[k],z=v[3*c+k]-center[k];
      nearest+=Math.max(0,Math.min(x,y,z),-Math.max(x,y,z))**2;
      farthest+=Math.max(x*x,y*y,z*z);
    }
    if(nearest>=radius*radius||farthest<=radius*radius)continue;
    const p=point(a),q=point(b),r=point(c),edge=sub(q,p);
    const normal=unit(cross(edge,sub(r,p))),u=unit(edge);
    if(!normal||!u)continue;
    const height=dot(sub(p,center),normal),h=Math.abs(height);
    if(!(radius-h>64*Number.EPSILON*Math.max(radius,...p.map(Math.abs),...center.map(Math.abs))))continue;
    const rho=Math.sqrt((radius-h)*(radius+h)),origin=along(center,normal,height),w=cross(normal,u);
    const at=(angle:number)=>along(origin,u,rho*Math.cos(angle),w,rho*Math.sin(angle));
    const cuts=[0,tau],sides=[];
    for(const [s,t] of [[p,q],[q,r],[r,p]]){
      const n=cross(normal,sub(t,s));
      const x=rho*dot(n,u),y=rho*dot(n,w),d=dot(n,sub(s,origin)),length=Math.hypot(x,y);
      if(d>=length)continue next;
      if(d<=-length)continue;
      const mid=Math.atan2(y,x),half=Math.acos(d/length);
      cuts.push((mid-half+tau)%tau,(mid+half+tau)%tau);
      sides.push({x,y,d});
    }
    cuts.sort((x,y)=>x-y);
    for(let j=1;j<cuts.length;j++){
      const lo=cuts[j-1],hi=cuts[j],mid=(lo+hi)/2;
      if(hi-lo<=64*Number.EPSILON||sides.some(({x,y,d})=>x*Math.cos(mid)+y*Math.sin(mid)<d))continue;
      const count=Math.ceil(64*(hi-lo)/tau);
      const start=vertices.length/3;
      vertices.push(...at(lo));
      for(let k=1;k<=count;k++){
        const prior=vertices.length/3-1;
        if(k===count&&lo===0&&hi===tau)indices.push(prior,start);
        else{
          vertices.push(...at(lo+(hi-lo)*k/count));
          indices.push(prior,prior+1);
        }
      }
    }
  }
  return {vertices,indices};
}

// Restrict the world display polynomial to the moving plane. A loop
// smaller than the affine sampling interval can be absent or collapsed
// to a few chords. Replace only chords in its local chart.
export function planeRings(m:DisplayMap,frame:{origin:Vec;u:Vec;v:Vec},curve:DisplayMap):DisplayMap{
  if(!m.polynomial?.length)return curve;
  const {vertices:v,indices:ids}=curve;
  const limit=m.samplingRadius??m.bounds??10;
  const rings=Array.from(visualWells(m.polynomial,frame)).filter(({center,radius})=>
    radius<Math.min(.2,.1*limit)&&center.every(x=>Math.abs(x)+radius<=limit));
  if(!rings.length)return curve;
  const vertices:number[]=[],indices:number[]=[];
  const point=(i:number):Vec=>[v[3*i],v[3*i+1],v[3*i+2]];
  for(let i=0;i+1<ids.length;i+=2){
    const p=point(ids[i]),q=point(ids[i+1]);
    if(rings.some(r=>r.contains(p)&&r.contains(q)))continue;
    const start=vertices.length/3;
    vertices.push(...p,...q);
    indices.push(start,start+1);
  }
  for(const {position} of rings){
    const start=vertices.length/3;
    for(let i=0;i<96;i++){
      const t=i*Math.PI/48;
      vertices.push(...position(Math.cos(t),Math.sin(t),0));
      indices.push(start+i,start+(i+1)%96);
    }
  }
  return {...curve,vertices,indices};
}
