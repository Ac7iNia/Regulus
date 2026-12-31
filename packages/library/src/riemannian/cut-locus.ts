import {dd} from '../numeric/dd.ts';
import {chartTransitionAt} from './atlas.ts';
import type {FlowChart} from './flow-types.ts';

type Sample={x:number[];v:number[];j:number[];world:number[];chart:number};
export type Ray={angle:number;end:number;conjugate?:number;at(t:number):Sample;verify?(t:number):Sample;error:number;boundary:boolean};
type Options={lattice?:readonly number[];periods?:readonly number[];implicit?:boolean;cell?:number;charts?:readonly FlowChart[]};
type Candidate={i:number;other:number;t:number;sample:Sample;error:number};
type Seed={k:number;t:number;score:number};
const tau=2*Math.PI;
const dot=(x:number[],y:number[])=>x.reduce((s,a,i)=>s+a*y[i],0);
const norm=(x:number[])=>Math.hypot(...x);
const sub=(x:number[],y:number[])=>x.map((a,i)=>a-y[i]);
const wrap=(a:number)=>a-tau*Math.floor(a/tau);
const angle=(a:number,b:number)=>Math.abs(wrap(a-b+Math.PI)-Math.PI);

// A chart transition is a change of representation only. Prefer the
// lowest verified overlapping chart, and push both tangent vectors forward.
function canonical(s:Sample,charts?:readonly FlowChart[]):Sample{
  if(!s.chart||!charts)return s;
  const source=charts[s.chart];
  for(let chart=0;chart<s.chart;chart++){
    const target=charts[chart],edge=source.transitions?.find(e=>e.to===target.id);
    if(!edge)continue;
    try{
      const {point,jacobian}=chartTransitionAt(edge,s.x.map(v=>dd(v)));
      const x=point.map(v=>v.hi),bounds=target.bounds;
      if(bounds&&x.some((v,i)=>v<bounds[2*i]||v>bounds[2*i+1]))continue;
      const q=target.quality;
      if(q&&!(q.evaluate(q.workspace(),x).hi[0]>=.2))continue;
      const push=(v:number[])=>x.map((_,i)=>v.reduce((a,b,k)=>a+b*jacobian[i*x.length+k].hi,0));
      return {...s,x,chart,v:push(s.v),j:push(s.j)};
    }catch{continue;} // Outside the verified overlap, keep the original chart.
  }
  return s;
}

// Coordinates are local, never the display embedding. On a periodic chart
// hash fractional lattice coordinates and take Newton differences in the
// corresponding local lift. The chart id is part of every key.
function space({lattice,periods}:Options,h:number){
  const [a,b,c,d]=lattice??[],det=a*d-b*c;
  if(lattice&&(!det||!Number.isFinite(det)))throw new RangeError('周期格点退化');
  const lengths=lattice?[Math.hypot(a,b),Math.hypot(c,d)]:periods??[];
  const scaled=(x:number[])=>lattice?[(d*x[0]-c*x[1])/det,(a*x[1]-b*x[0])/det]:
    x.map((q,i)=>lengths[i]?q/lengths[i]:q);
  const widths=lengths.map(p=>p?Math.max(1,Math.floor(p/h)):0);
  function key(s:Sample,offset:number){
    return s.chart+':'+scaled(s.x).map((q,i)=>{
      const w=widths[i];
      return w?Math.floor((q-Math.floor(q))*w+offset)%w:Math.floor(q/h+offset);
    }).join(',');
  }
  function delta(u:Sample,v:Sample){
    const r=scaled(sub(u.x,v.x)).map((q,i)=>lengths[i]?q-Math.round(q):q);
    return lattice?[a*r[0]+c*r[1],b*r[0]+d*r[1]]:r.map((q,i)=>lengths[i]?q*lengths[i]:q);
  }
  return {key,delta};
}

export function numericCut(ray:(theta:number)=>Ray,radius:number,options:Options={}){
  const h=options.cell??radius/52;
  if(!(radius>0&&h>0&&Number.isFinite(radius+h)))throw new RangeError('切割轨迹搜索范围无效');
  const {key,delta}=space(options,h);
  let limit=radius,truncated=false,residual=0;
  const lines:number[][][]=[],points:number[][]=[];
  const result=()=>({lines,points,residual,truncated,radius:limit});
  const rays=new Map<number,Ray>();
  function get(a:number,keep=false){
    a=wrap(a);
    const previous=rays.get(a);
    if(previous)return previous;
    const r=ray(a);
    if(!(r.end>=0&&Number.isFinite(r.end)&&r.error>=0&&Number.isFinite(r.error)))
      throw new RangeError('径向测地线发生奇异');
    if(r.boundary){limit=Math.min(limit,r.end);truncated=true;}
    const end=Math.min(radius,r.end,r.conjugate??Infinity);
    const value={...r,end,at:(t:number)=>canonical(r.at(t),options.charts)};
    // Dense ODE histories of Newton trial angles can be large. Only the
    // original fan survives after the current refinement.
    if(keep)rays.set(a,value);
    return value;
  }
  // Refine angular sectors by Jacobi separation, including the interior
  // of each ray. Measuring only the last sample misses an entire caustic.
  const sizes=new Map<Ray,number>();
  function width(r:Ray){
    if(!sizes.has(r)){
      let max=0;
      for(let k=1;k<=16;k++)max=Math.max(max,norm(r.at(r.end*(k/16)).j));
      if(!Number.isFinite(max))throw new RangeError('径向变分发散');
      sizes.set(r,max);
    }
    return sizes.get(r)!;
  }
  let fan=Array.from({length:16},(_,i)=>get(i*tau/16,true));
  for(;;){
    const split=fan.map((r,i)=>{
      const b=fan[(i+1)%fan.length],step=angle(r.angle,b.angle);
      return step*Math.max(width(r),width(b))>=h?step/2:0;
    });
    const count=split.filter(Boolean).length;
    if(!count)break;
    if(fan.length+count>768){truncated=true;break;}
    fan=fan.flatMap((r,i)=>split[i]?[r,get(r.angle+split[i],true)]:[r]);
  }
  if(!limit)return result();
  const n=fan.length,prev=(i:number)=>(i+n-1)%n,next=(i:number)=>(i+1)%n;
  const step=(i:number)=>Math.max(angle(fan[i].angle,fan[prev(i)].angle),angle(fan[i].angle,fan[next(i)].angle));
  function nearest(a:number){
    let lo=0,hi=n;
    while(lo+1<hi){
      const k=(lo+hi)>>1;
      if(fan[k].angle<=a)lo=k;else hi=k;
    }
    return angle(a,fan[lo].angle)<=angle(a,fan[hi%n].angle)?lo:hi%n;
  }
  const dt=limit/Math.max(32,Math.min(512,Math.ceil(2.5*limit/h)));
  const valid=(t:number)=>t>0&&t<=limit&&(!truncated||t<limit);
  const fine=Math.max(1e-9*radius,32*Math.max(...fan.map(r=>r.error)));
  const offsets=[0,.5];
  const first=new Map<string,number>();
  const keys=(s:Sample)=>offsets.map(o=>o+'|'+key(s,o));
  // Convert the spatial cell diagonal to travel time in this chart.
  const slack=(s:Sample,error:number)=>2*(h+error)/norm(s.v);
  function earliest(s:Sample,t:number,error:number){
    return keys(s).every(id=>t<=(first.get(id)??Infinity)+slack(s,error));
  }
  function verify(r:Ray,t:number,s:Sample){
    if(!r.verify)return s;
    const y=canonical(r.verify(t),options.charts);
    const scale=Math.max(1,norm(s.v)*t),tol=Math.max(1e-8,128*r.error);
    if(y.chart!==s.chart||!(norm(delta(s,y))<=tol*scale&&norm(sub(s.v,y.v))<=tol*Math.max(1,norm(s.v))))
      throw new RangeError('切割轨迹独立重算的到达点或速度不一致');
    return y;
  }
  function focusSample(r:Ray){
    const s=r.at(r.end);
    if(!(norm(s.j)<=Math.max(1e-9,128*r.error)*Math.max(1,width(r))))
      throw new RangeError('共轭时刻未通过径向变分零点核验');
    return s;
  }
  const ends=fan.map(r=>r.conjugate===r.end&&valid(r.end)?focusSample(r):undefined);
  const focus=new Set<number>();
  const clusters=new Map<string,number[]>();
  // Test exact-time convergence on a much finer scale than the coarse
  // hash. A cell full of nearby, almost parallel rays is not a focus.
  ends.forEach((s,i)=>{
    if(!s)return;
    for(const id of keys(s)){
      const group=clusters.get(id)??[];
      if(!group.length||Math.abs(fan[group[0]].end-fan[i].end)<=fine&&norm(delta(s,ends[group[0]]!))<=fine)
        group.push(i);
      clusters.set(id,group);
    }
  });
  const centers:[number,number][]=[];
  for(const group of clusters.values()){
    if(group.length<3)continue;
    const first=group[0],other=group.reduce((i,j)=>angle(fan[i].angle,fan[first].angle)>
      angle(fan[j].angle,fan[first].angle)?i:j);
    if(angle(fan[first].angle,fan[other].angle)<=.25)continue;
    if(!group.some(i=>focus.has(i)))centers.push([first,other]);
    for(const i of group)focus.add(i);
  }
  const seeds:Seed[][]=fan.map(()=>[]);
  function suggest(i:number,k:number,t:number,score:number){
    const list=seeds[i];
    const found=list.find(s=>s.k===k);
    if(found&&score>=found.score)return;
    if(found)list.splice(list.indexOf(found),1);
    list.push({k,t,score});
    list.sort((a,b)=>a.score-b.score);
    if(list.length>6)list.pop();
  }
  // Coarse equal-time wavefronts. A projected closest time is only a seed.
  // Bound work per bucket even if an entire wave collapses simultaneously.
  for(let m=1;m<=Math.ceil(limit/dt);m++){
    const time=Math.min(m*dt,limit);
    const wave=new Map<string,{i:number;s:Sample}[]>();
    fan.forEach((r,i)=>{
      if(time>r.end)return;
      const s=r.at(time);
      if(!s.x.every(Number.isFinite)||!s.v.every(Number.isFinite))throw new RangeError('射线采样发生奇异');
      for(const id of keys(s)){
        if(!first.has(id))first.set(id,time);
        if(m<2||focus.has(i)||time>first.get(id)!+slack(s,r.error))continue;
        const bucket=wave.get(id)??[];
        if(bucket.length>=12)continue;
        for(const {i:k,s:b} of bucket){
          if(k===prev(i)||k===next(i))continue;
          const dx=delta(s,b),dv=sub(s.v,b.v),speed=norm(dv);
          if(speed<.025*Math.max(norm(s.v),norm(b.v)))continue;
          const shift=-dot(dx,dv)/dot(dv,dv),t=time+shift;
          if(!valid(t)||t<dt||Math.abs(shift)>1.6*dt||t>Math.min(r.end,fan[k].end)+dt)continue;
          const miss=norm(dx.map((x,j)=>x+shift*dv[j]));
          if(miss>h)continue;
          suggest(i,k,t,miss);
          suggest(k,i,t,miss);
        }
        bucket.push({i,s});
        wave.set(id,bucket);
      }
    });
  }
  // Fix theta_1. The two unknowns are theta_2 and time. For an implicit
  // surface the same two columns in R³ give a 2x2 Gram system. Check the
  // full residual as well, including the out-of-tangent-plane component.
  function refine(i:number,seed:Seed):Candidate|undefined{
    const r=fan[i];
    let b=fan[seed.k],t=Math.min(seed.t,r.end,b.end);
    for(let pass=0;pass<10;pass++){
      if(!valid(t)||t>r.end||t>b.end||angle(r.angle,b.angle)<.03)return;
      const x=r.at(t),y=b.at(t);
      if(x.chart!==y.chart)return;
      const z=delta(x,y),dv=sub(x.v,y.v),err=norm(z);
      const cosine=dot(x.v,y.v)/(norm(x.v)*norm(y.v));
      if(!(cosine<Math.cos(.03)))return;
      if(err<=Math.min(1e-7,Math.max(1e-11,4*(r.error+b.error)))&&earliest(x,t,r.error+b.error)){
        const a=verify(r,t,x),c=verify(b,t,y),miss=norm(delta(a,c));
        if(!(miss<=Math.max(1e-8,32*(r.error+b.error))*Math.max(1,t*norm(x.v))))
          throw new RangeError('独立重算未确认等时汇合');
        return {i,t,other:b.angle,sample:x,error:Math.max(err,miss,r.error,b.error)};
      }
      const p=dot(y.j,y.j),q=-dot(y.j,dv),s=dot(dv,dv),det=p*s-q*q;
      if(!(det>1e-12*p*s))return;
      const u=dot(y.j,z),v=-dot(dv,z);
      const da=(s*u-q*v)/det,ds=(p*v-q*u)/det;
      if(!(Math.abs(da)<=2*step(seed.k)&&Math.abs(ds)<=2*h))return;
      t+=ds;
      if(Math.abs(da)>1e-12)b=get(b.angle+da);
    }
  }
  function cusp(i:number){
    const r=fan[i],left=fan[prev(i)],right=fan[next(i)],end=ends[i];
    if(!end||r.end>left.end||r.end>right.end||r.end===left.end&&r.end===right.end||
      !earliest(end,r.end,r.error))return;
    // A cusp can fall between two sampled directions. Refine the minimum
    // of the first conjugate time by a local quadratic, without inverting
    // the singular Maxwell Jacobian. Keep only a verified improvement.
    let best=r;
    const l=angle(left.angle,r.angle),u=angle(r.angle,right.angle);
    const a=(left.end-r.end)/l,b=(right.end-r.end)/u;
    const shift=(a*u-b*l)/(2*(a+b));
    if(Math.abs(shift)>1e-6&&left.conjugate&&right.conjugate){
      const trial=get(r.angle+shift);
      if(trial.conjugate===trial.end&&trial.end<best.end)best=trial;
    }
    const sample=best===r?end:focusSample(best);
    if(valid(best.end)&&earliest(sample,best.end,best.error)){
      verify(best,best.end,sample);
      return {i,other:r.angle,t:best.end,sample,error:best.error};
    }
  }
  const hits=fan.map((r,i)=>{
    if(focus.has(i))return;
    let best:Candidate|undefined;
    for(const seed of seeds[i]){
      if(best&&seed.t>=best.t-dt)continue;
      const hit=refine(i,seed);
      if(hit&&(!best||hit.t<best.t))best=hit;
    }
    // A terminal cusp has one minimizing direction. Only glue in a local
    // minimum of the first conjugate time, with no earlier arrival.
    if(!best||angle(best.other,r.angle)<1.5*step(i))best=cusp(i)??best;
    return best;
  });
  // A Newton trial may have found a closer boundary, so defer *all*
  // publication until the final strict radius is known.
  for(const [i,k] of centers){
    const s=ends[i]!,other=ends[k]!;
    if(valid(fan[i].end)&&valid(fan[k].end)&&earliest(s,fan[i].end,fan[i].error)&&
      earliest(other,fan[k].end,fan[k].error)){
      const a=verify(fan[i],fan[i].end,s),b=verify(fan[k],fan[k].end,other),miss=norm(delta(a,b));
      if(a.chart!==b.chart||!(miss<=2*fine))throw new RangeError('焦点独立重算未能验证两条射线汇合');
      points.push(s.world);
      residual=Math.max(residual,fan[i].error,fan[k].error,miss);
    }
  }
  // Nonconjugate branch points can also have three or more equal-length
  // arrivals. Require resolved coincidences, not just a shared coarse cell.
  const junctions=new Set<number>(),nodes=new Map<string,Candidate[]>();
  const fineGrid=space(options,8*fine);
  for(const hit of hits){
    if(!hit||!valid(hit.t))continue;
    for(const shift of offsets){
      const id=shift+'|'+fineGrid.key(hit.sample,shift);
      const list=nodes.get(id)??[];
      if(!list.length||Math.abs(list[0].t-hit.t)<=fine&&norm(delta(list[0].sample,hit.sample))<=fine)
        list.push(hit);
      nodes.set(id,list);
    }
  }
  for(const list of nodes.values()){
    if(list.length<3)continue;
    if(!list.some(h=>junctions.has(h.i)))points.push(list[0].sample.world);
    for(const h of list)junctions.add(h.i);
  }
  // Follow adjacent directions on one sheet of each Maxwell branch. Mark
  // their partner directions to avoid traversing the same arc in reverse.
  const used=new Set<number>();
  let start=hits.findIndex(h=>h&&h.other===fan[h.i].angle);
  if(start<0)start=hits.findIndex(h=>h&&junctions.has(h.i));
  if(start<0)start=hits.findIndex((h,i)=>h&&!hits[prev(i)]);
  if(start<0)start=0;
  let path:Candidate[]=[];
  function flush(){
    if(path.length>1)lines.push(path.map(h=>h.sample.world));
    else if(path.length&&!junctions.has(path[0].i))points.push(path[0].sample.world);
    path=[];
  }
  for(let k=0;k<n+Number(junctions.has(start));k++){
    const i=(k+start)%n,hit=hits[i];
    if(!hit||used.has(i)||!valid(hit.t)){flush();continue;}
    const last=path.at(-1);
    if(last&&(last.sample.chart!==hit.sample.chart||norm(delta(last.sample,hit.sample))>3*h))flush();
    path.push(hit);
    residual=Math.max(residual,hit.error);
    if(junctions.has(i)){
      if(path.length>1){flush();path.push(hit);}
      continue;
    }
    const partner=nearest(hit.other);
    if(hits[partner]&&angle(hits[partner]!.other,fan[i].angle)<step(i))used.add(partner);
  }
  flush();
  return result();
}
