import type {GeometryValue,KernelPort,ConstructionResult,DisplayVector3} from '@projective3d/contracts';
import {numericPaths} from './numeric-path.ts';
import {equationOf,field} from './equations.ts';
import {displayVertices,displayEquation} from './coordinate-frame.ts';
import {numericParameter,relativeParameters,type ParameterPath} from './numeric-parameter.ts';
import {numericCorrection as correction,smallResidual} from './numeric-correction.ts';
import {groupSegments} from './contour.ts';
import {distinctClosest} from './numeric-projection.ts';
import {graphIntersection} from './numeric-graphs.ts';

type V=number[];
type Fn=(v:V)=>V;
const norm=(v:V)=>Math.hypot(...v);
const delta=(a:V,b:V)=>a.map((x,i)=>x-b[i]);
const step=(a:V,d:V,h=1)=>a.map((x,i)=>x+h*d[i]);
const dot=(a:V,b:V)=>a.reduce((s,x,i)=>s+x*b[i],0);
const unit=(v:V)=>{const n=norm(v);return v.map(x=>x/n);};
function jacobian(f:Fn,x:V){
  const columns=x.map((_,i)=>{
    const d=x.map((_,j)=>i===j?1e-6:0);
    return delta(f(step(x,d)),f(step(x,d,-1))).map(y=>y/2e-6);
  });
  return columns[0].map((_,i)=>columns.map(row=>row[i]));
}
// Use a smaller stopping distance for isolated hits. Near-tangent roots
// can require many Newton halvings before they separate in the chart.
function correct(f:Fn,seed:V,isolated=false,derivative?:(p:V)=>V[]){
  let p=seed,v=f(seed);
  for(let i=0;i<(isolated?44:28);i++){
    const residual=norm(v);
    if(!Number.isFinite(residual))return;
    const rows=derivative?derivative(p):jacobian(f,p),d=correction(rows,v);
    if(!d)return;
    if(norm(d)<(isolated?2e-12:1e-9)&&smallResidual(rows,v)){
      const q=step(p,d,-1);
      if(q.some(x=>Math.abs(x)>1+128*Number.EPSILON))return;
      const endpoint=q.map(x=>Math.max(-1,Math.min(1,x)));
      return smallResidual(rows,f(endpoint))?endpoint:undefined;
    }
    let accepted=false;
    for(let t=1;t>1/128;t/=2){
      const next=step(p,d,-t),value=f(next);
      if(!(norm(value)<residual))continue;
      p=next;v=value;accepted=true;break;
    }
    if(!accepted||p.some(x=>Math.abs(x)>3))return;
  }
}
function tangent(f:Fn,x:V,last?:V,rows=jacobian(f,x)){
  if(rows.length+1!==x.length)return;
  const directions=last?[last]:x.map((_,j)=>x.map((_,i)=>Number(i===j)));
  for(const v of directions){
    const normal=correction(rows,rows.map(r=>dot(r,v)));
    if(!normal)return;
    const d=delta(v,normal);
    if(norm(d)>.25)return unit(d);
  }
}
function carrier(value:GeometryValue,kernel:KernelPort):ParameterPath|{
  fields:((p:V)=>number)[];
  continuous?:ParameterPath['continuous'];
}{
  const path=numericPaths.get(value);
  const parameter=!value.surfaceSection&&numericParameter(value,kernel);
  if(parameter)return parameter;
  if(value.kind==='line'||value.kind==='segment'){
    const [a,b]=displayVertices(value.points,kernel),d=delta(b,a);
    return {ranges:value.extent==='segment'?[0,1]:[value.extent==='ray'?0:-10,10],
      map:(t:number)=>step(a,d,t),derivative:()=>d.map(x=>[x])};
  }
  if(value.kind==='circle'&&value.plane){
    const eqs=[equationOf({...value,kind:'plane',coordinates:value.plane}),equationOf({...value,kind:'sphere'})];
    return {fields:eqs.map(e=>{const fn=field(displayEquation(e,kernel));return (p:V)=>fn(p[0],p[1],p[2]);})};
  }
  const fields=path?.field?[path.field]:(value.equations??path?.equations??[equationOf(value)]).map(e=>{
    const fn=field(displayEquation(e,kernel));return (p:V)=>fn(p[0],p[1],p[2]);
  });
  return {fields,continuous:path?.continuous};
}
function chart(inputs:readonly GeometryValue[],kernel:KernelPort,radius:number){
  const carriers=inputs.map(v=>carrier(v,kernel));
  const original=carriers.filter((c):c is ParameterPath=>'map' in c);
  const relative=relativeParameters(original);
  const ranges:number[]=[],maps:Fn[]=[],fields:((p:V)=>number)[]=[];
  const derivatives:((p:V)=>V[])[]=[];
  const guards:((p:V,q:V)=>boolean)[]=[],fieldGuards:NonNullable<ParameterPath['continuous']>[]=[];
  for(const c of carriers){
    if('fields' in c){
      fields.push(...c.fields);
      if(c.continuous)fieldGuards.push(c.continuous);
      continue;
    }
    const i=ranges.length/2;ranges.push(...c.ranges);
    const source=relative[maps.length];
    maps.push(p=>source.map(p[i],c.ranges.length===4?p[i+1]:0));
    const guard=c.continuous,end=ranges.length/2;
    if(guard)guards.push((p,q)=>guard(p.slice(i,end),q.slice(i,end)));
    const derivative=source.derivative;
    if(derivative)derivatives.push(p=>derivative(p[i],end-i===2?p[i+1]:0).map(row=>
      p.map((_,j)=>j>=i&&j<end?row[j-i]*(ranges[2*j+1]-ranges[2*j])/2:0)));
  }
  if(!maps.length){
    ranges.push(-radius,radius,-radius,radius,-radius,radius);
    maps.push(p=>p);
  }
  const dimension=ranges.length/2;
  const unscale=(x:V)=>x.map((t,i)=>(ranges[2*i]*(1-t)+ranges[2*i+1]*(1+t))/2);
  const world=(p:V)=>relative===original?maps[0](p):original[0].map(p[0],original[0].ranges.length===4?p[1]:0);
  const position=(x:V)=>world(unscale(x));
  const connected=(x:V,y:V)=>guards.every(g=>g(unscale(x),unscale(y)))&&
    fieldGuards.every(g=>g(position(x),position(y)));
  const evaluate=(x:V)=>{
    const p=unscale(x),a=maps[0](p);
    const absolute=fields.length&&relative!==original?world(p):a;
    return [...maps.slice(1).flatMap(map=>delta(map(p),a)),...fields.map(g=>g(absolute))];
  };
  let last:{p:V;world:V[];rows:V[]}|undefined;
  const differential=fields.length||derivatives.length!==maps.length?undefined:(x:V)=>{
    if(last?.p===x)return last;
    const p=unscale(x),world=derivatives[0](p);
    const rows=derivatives.slice(1).flatMap(map=>map(p).map((row,i)=>delta(row,world[i])));
    return last={p:x,world,rows};
  };
  return {dimension,position,connected,evaluate,differential,original};
}

// Re-solve the original constraints at the stored *parameter* seeds.
// No display vertex, polyline chord or persistent branch number is used.
// A fresh chart per pick gives the pole guards independent work budgets.
function locateIntersection(c:ReturnType<typeof chart>,seeds:V[],starts:V[],target:V){
  const {position,connected}=c;
  let fuel=36000;
  const rows=c.differential?(x:V)=>{
    fuel-=2*c.dimension;
    return c.differential!(x).rows;
  }:undefined;
  function f(x:V){
    if(--fuel<0)throw new Error('数值附着超出预算');
    return c.evaluate(x);
  }
  function speed(p:V,d:V){
    if(c.differential){
      const v=c.differential(p).world.map(r=>dot(r,d));
      if(v.every(Number.isFinite)&&norm(v)>0)return v;
      return;
    }
    for(let h=1e-6;h>1e-11;h/=2){
      const a=step(p,d,h),b=step(p,d,-h);
      const forward=a.every(x=>Math.abs(x)<=1)&&connected(p,a);
      const back=b.every(x=>Math.abs(x)<=1)&&connected(p,b);
      if(!forward&&!back)continue;
      const u=delta(position(forward?a:p),position(back?b:p));
      const scale=h*(Number(forward)+Number(back));
      if(u.every(Number.isFinite)&&norm(u)>0)return u.map(x=>x/scale);
    }
  }
  function fit(seed:V){
    let p=correct(f,seed,true,rows);
    if(!p||!connected(seed,p))return;
    let d=tangent(f,p,undefined,c.differential?.(p).rows);
    if(!d)return;
    let previous:{gap:number;advance:number}|undefined;
    for(let i=0;i<26;i++){
      const world=position(p),away=delta(target,world),velocity=speed(p,d);
      if(!velocity)return;
      // The displacement along the unit world tangent vanishes at the
      // foot. A secant step accounts for the curve's bending between
      // accepted iterates, with the local linearization as a fallback.
      const gap=dot(away,unit(velocity));
      if(Math.abs(gap)<=(c.differential?96*Number.EPSILON:2e-10)*(1+norm(world)))return world;
      let h=gap/norm(velocity);
      if(previous){
        const next=gap*previous.advance/(previous.gap-gap);
        if(next*h>0&&Number.isFinite(next))h=next;
      }
      h=Math.min(.5,Math.max(-.5,h));
      for(let j=0;j<d.length;j++)if(Math.abs(d[j])>1e-12){
        const limit=(Math.sign(d[j]*h)-p[j])/d[j];
        if(Math.abs(limit)<Math.abs(h))h=limit;
      }
      if(!h)return world;
      let moved=false;
      for(let k=0;k<18;k++,h/=2){
        const predict=step(p,d,h);
        if(!connected(p,predict))continue;
        const axis=d;
        const q=correct(z=>[...f(z),dot(delta(z,predict),axis)],predict,true,
          rows?z=>[...rows(z),axis]:undefined);
        if(!q||norm(delta(q,predict))>.35*Math.abs(h)+1e-12||!connected(p,q))continue;
        const next=tangent(f,q,d,c.differential?.(q).rows);
        if(!next||dot(d,next)<.8)continue;
        const move=delta(position(q),world);
        if(2*dot(move,away)<=dot(move,move)){
          if(norm(move)>1e-6*(1+norm(world)))continue;
          const v=speed(q,next);
          if(!v||Math.abs(dot(delta(target,position(q)),unit(v)))>=.85*Math.abs(gap))continue;
        }
        previous={gap,advance:h};p=q;d=next;moved=true;break;
      }
      if(!moved)return;
    }
  }
  const nearest=(xs:V[])=>xs.map(x=>({x,distance:norm(delta(position(x),target))}))
    .sort((a,b)=>a.distance-b.distance).slice(0,6).map(e=>e.x);
  const candidates=new Set([...nearest(seeds),...nearest(starts)]);
  return distinctClosest(target,[...candidates].map(fit),2e-8);
}

export function numericalIntersection(inputs:readonly GeometryValue[],curve:boolean,kernel:KernelPort,radius=4,n=36):ConstructionResult{
  const {dimension,position,connected,evaluate,differential,original}=chart(inputs,kernel,radius);
  if(curve){
    try{
      const graph=graphIntersection(inputs,original,n);
      if(graph)return graph;
    }catch{/* Without an exact shared projection, use the regular numerical chart. */}
  }
  let fuel=180000;
  // Keep the former per-column work limit when a single analytic
  // differential replaces two finite-difference samples per column.
  const rows=differential?(x:V)=>{
    fuel-=2*dimension;
    return differential(x).rows;
  }:undefined;
  const f=(x:V)=>{
    if(--fuel<0)throw new Error('数值跟踪超出预算, 请缩小参数区间');
    return evaluate(x);
  };
  const seeds:V[]=[],display:DisplayVector3[]=[],vertices:number[]=[],indices:number[]=[];
  const starts:V[]=[];
  const h=1.2/n;
  const valid=(p:V)=>p.every(x=>Number.isFinite(x)&&Math.abs(x)<1e8);
  const cross=(a:V,d:V,seed:V)=>correct(z=>[...f(z),dot(delta(z,a),d)],seed,false,
    rows?z=>[...rows(z),d]:undefined);
  const segments:{a:V;b:V}[]=[];
  // Nearby parallel branches can be much closer than a predictor step.
  // Correct the interpolated point on the transverse plane through the
  // prospective seed before treating an existing edge as covering it.
  function covered(x:V){
    for(const {a,b} of segments){
      const u=delta(b,a),s=dot(u,u);
      if(!s)continue;
      const t=dot(delta(x,a),u)/s;
      if(t<-.001||t>1.001)continue;
      const q=step(a,u,t);
      if(norm(delta(x,q))>.08*Math.sqrt(s)+1e-10)continue;
      if(fuel<1600)return true;
      const y=cross(x,unit(u),q);
      if(y&&norm(delta(x,y))<1e-10&&connected(x,q))return true;
    }
    return false;
  }
  function advance(p:V,d:V,width:number){
    for(let k=0;k<p.length;k++){
      if(Math.abs(d[k])>1e-10)width=Math.min(width,(Math.sign(d[k])-p[k])/d[k]);
    }
    for(;width>=h/32768&&fuel>1600;width/=2){
      const predict=step(p,d,width),y=cross(predict,d,predict);
      if(!y||norm(delta(y,predict))>width*.2)continue;
      const next=tangent(f,y,d,rows?.(y));
      if(!next||dot(d,next)<.965)continue;
      const point=position(y);
      if(!valid(point)||norm(delta(position(p),point))>radius*.35||!connected(p,y))continue;
      return {y,next,point,width};
    }
  }
  // Deterministic low-discrepancy seeds, independent of mesh density.
  for(let i=0;i<100&&fuel>9000;i++){
    const x=correct(f,Array.from({length:dimension},(_,j)=>i?2*((i*Math.sqrt([2,3,5,7,11,13][j]))%1)-1:0),!curve,rows);
    if(!x||!valid(position(x)))continue;
    if(!curve){
      if(seeds.some(p=>norm(delta(x,p))<8*Number.EPSILON**(2/3)))continue;
      seeds.push(x);
      const p=position(x);
      // Two different parameter tuples may still give the same image.
      // This merge is for the preview only, with no multiplicity claim.
      const tolerance=2e-11+32*Number.EPSILON*norm(p);
      if(!display.some(q=>norm(delta(p,[...q]))<tolerance))display.push(p as [number,number,number]);
      continue;
    }
    seeds.push(x);
    if(covered(x))continue;
    const dir=tangent(f,x,undefined,rows?.(x));
    if(!dir)continue;
    starts.push(x);
    const first=vertices.length/3;
    let closed=false;
    for(const sign of [1,-1]){
      let p=x,d=dir.map(v=>sign*v),index=first,width=h;
      for(let j=0;j<800&&fuel>1500;j++){
        const move=advance(p,d,width);
        if(!move)break;
        const {y,next,point}=move;
        // Close only after returning to the same transverse slice, using
        // the original seed index. Never stitch across a forbidden chart.
        if(j>7&&sign===1&&norm(delta(y,x))<move.width*.66&&dot(next,dir)>.92&&
          norm(delta(position(p),position(x)))<=radius*.35&&connected(p,x)&&connected(y,x)){
          const back=cross(x,dir,y);
          if(back&&norm(delta(back,x))<1e-10){
            if(dot(delta(x,y),next)>move.width*.1&&norm(delta(point,position(x)))<=radius*.35){
              const id=vertices.length/3;vertices.push(...point);indices.push(index,id);
              segments.push({a:p,b:y});index=id;p=y;
            }
            segments.push({a:p,b:x});indices.push(index,first);closed=true;break;
          }
        }
        if(vertices.length===first*3)vertices.push(...position(x));
        const id=vertices.length/3;vertices.push(...point);indices.push(index,id);
        segments.push({a:p,b:y});index=id;
        width=Math.min(h,move.width*(dot(d,next)>.985?1.5:1));
        p=y;d=next;
      }
      if(closed)break;
    }
  }
  const value:GeometryValue={kind:curve?'curve':'pointSet',points:[],approximate:true};
  if(curve&&indices.length)numericPaths.set(value,{
    locate:target=>locateIntersection(chart(inputs,kernel,radius),seeds,starts,target),
  });
  if(curve?indices.length:display.length)return {status:'valid',value,display,...(curve?{sampledMap:{vertices,indices,normals:[],parts:groupSegments(indices,vertices.length/3)}}:{})};
  return {status:'valid',value,display:null,displayReason:'未找到稳定的实分支, 不能判定交集为空'};
}
