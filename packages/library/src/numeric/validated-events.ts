import {dd,ddAdd,ddMul,ddSub,type DD} from './dd.ts';
import type {NumericBall as B} from './ball.ts';
import type {JetProgram} from './jet-program.ts';
import type {OdeOptions} from './ode.ts';
import type {FlowChart} from '../riemannian/flow-types.ts';
import type {ChartTransition} from '../riemannian/atlas.ts';
import {checkTransitionIdentity,fractions} from '../riemannian/atlas-identities.ts';

type Part={start:DD;end:DD;chart:number;range:(a:DD,b:DD)=>B[]};
type Reader={
  values:(f:JetProgram,x:B[])=>B[];
  derivative:(f:JetProgram,x:B[],v:B[])=>B[];
  rhs:(f:JetProgram,y:B[],a:DD,b:DD)=>B[];
  below:(c:FlowChart,x:B[],limit:1|4,refine:boolean)=>boolean;
  monotone:(bounds:readonly number[],x:B[],v:B[],limit:1|4,sign:number)=>boolean;
  inside:(x:B[],bounds?:readonly number[])=>boolean;
  positive:(x:B,sign:number)=>boolean;
  valid:(x:B)=>boolean;
};
type Link={from:number;to:number;edge:ChartTransition;imageBounds?:readonly number[]};
type Event={from:number;to:number;left:DD;right:DD;trigger:'initial'|'exit'|'entry'|'joint'};
const half=dd(.5),middle=(a:DD,b:DD)=>ddAdd(ddMul(a,half),ddMul(b,half));
class Exhausted extends RangeError {}
function trial<T>(fn:()=>T){
  try{return fn();}catch(e){if(!(e instanceof RangeError)||e instanceof Exhausted)throw e;}
}

// Both guards are monotone on the original overlap. At q_source=1/5,
// prove the sign of q_target-4/5 by restricting its exact numerator
// and denominator to that level set. The original interval checks already
// exclude poles. Proportional remainders give a constant ratio there.
function thresholdOrder(source:FlowChart,dest:FlowChart,edge:ChartTransition,box:B[]):Event['trigger']|undefined{
  if(!source.quality||!dest.quality)return;
  const {evaluate,variables,ring}=fractions(source.n,box);
  const [s]=evaluate(source.quality,variables),[d]=evaluate(dest.quality,evaluate(edge.forward,variables));
  const level=ring.sub(ring.scale(s.num,[5n,1n]),s.den);
  if(!level.size)return;
  const gap=ring.sub(ring.scale(d.num,[5n,1n]),ring.scale(d.den,[4n,1n]));
  const a=ring.divide(gap,[level]).r,b=ring.divide(d.den,[level]).r;
  if(!b.size)return;
  if(!a.size)return 'joint';
  if(ring.sub(ring.monic(a),ring.monic(b)).size)return;
  return ring.leading(a).value[0]*ring.leading(b).value[0]>0n?'exit':'entry';
}

/** Replay the threshold policy in continuous time. No accepted-step dwell
 * is imposed here. The IVP itself stays in its original discrete charts.
 * Map its enclosed trajectory into the active continuous chart, verifying
 * every intervening overlap. No search is seeded from step-end samples. */
export function chartEvents(parts:readonly Part[],charts:readonly FlowChart[],programs:readonly JetProgram[],
  switches:readonly ChartTransition[],direction:number,r:Reader,budget?:OdeOptions['budget']){
  const events:Event[]=[],route:Link[]=[];
  let active=parts[0].chart,remaining=8192;
  const fail=():never=>{throw new RangeError('无法证明连续换图事件的时刻或分支');};
  function charge(n=1){
    if((remaining-=n)<0||budget&&(!(budget.remaining>=n)||
      budget.deadlineMs!==undefined&&performance.now()>budget.deadlineMs))
      throw new Exhausted('连续换图事件检查超出预算');
    if(budget)budget.remaining-=n;
  }
  function link(edge:ChartTransition):Link{
    const to=charts.findIndex(c=>c.id===edge.to);
    if(to<0||to===active||charts[active].id!==edge.from)fail();
    return {edge,from:active,to};
  }
  function target({edge,to,imageBounds}:Link,x:B[]){
    if(!r.inside(x,edge.bounds))return;
    const y=r.values(edge.forward,x);
    if(r.inside(y,charts[to].bounds)&&r.inside(y,imageBounds))return y;
  }
  function overlap(l:Link,x:B[]){
    const y=target(l,x)??fail(),a=charts[l.from],b=charts[l.to];
    r.values(l.edge.inverse,y);
    r.values(b.world,y);r.values(b.metric,y);
    checkTransitionIdentity(a,b,l.edge,x);
    return y;
  }
  function choose(x:B[]){
    const c=charts[active];
    if(!c.transitions?.length)return;
    // If no target can enter, even a source threshold crossing is inert.
    const exit=trial(()=>r.below(c,x,1,true));
    if(exit===false)return;
    if(exit===undefined&&c.quality&&!r.valid(r.values(c.quality,x)[0]))fail();
    for(const edge of c.transitions){
      const l=link(edge),y=target(l,x);
      if(y&&!r.below(charts[l.to],y,4,true))return exit?l:fail();
    }
  }
  function accept(l:Link,a:DD,b:DD,trigger:Event['trigger']){
    const [left,right]=direction>0?[a,b]:[b,a];
    events.push({from:active,to:l.to,left:{...left},right:{...right},trigger});
    route.push(l);active=l.to;
    if(route.length>32||events.length>256)throw new Exhausted('连续换图事件链超出预算');
  }
  for(const [i,p] of parts.entries()){
    if(i){
      // The discrete trajectory has caught up with the first overlap.
      // Equal chart names alone would be insufficient on a chart cycle.
      const edge=switches[i-1];
      if(route[0]?.edge===edge)route.shift();
      else{
        // A different edge could be eligible by the time of the sampled
        // switch. Pull that chart back first, proving the inverse on the
        // whole required overlap, including its original source bounds.
        route.unshift({from:p.chart,to:parts[i-1].chart,imageBounds:edge.bounds,
          edge:{from:edge.to,to:edge.from,forward:edge.inverse,inverse:edge.forward}});
        if(route.length>32)fail();
      }
    }
    function sample(a:DD,b=a,slope=false){
      charge(1+route.length);
      const y=p.range(a,b),n=charts[p.chart].n;
      let x=y.slice(0,n),v=slope?r.rhs(programs[p.chart],y,a,b).slice(0,n):[];
      for(const l of route){
        if(slope)v=r.derivative(l.edge.forward,x,v);
        x=overlap(l,x);
      }
      return {x,v};
    }
    if(!i){
      const {x}=sample(p.start),l=choose(x);
      if(l){
        overlap(l,x);accept(l,p.start,p.start,'initial');
      }
    }
    function crossing(a:DD,b:DD){
      const start=sample(a).x,end=sample(b).x;
      if(choose(start))return;
      const l=choose(end);
      if(!l)return;
      const {x,v}=sample(a,b,true),source=charts[active],dest=charts[l.to];
      // A presently ineligible earlier edge must stay ineligible over the
      // whole bracket. Otherwise the first applicable edge may differ.
      for(const edge of source.transitions!){
        if(edge===l.edge)break;
        const other=link(edge),y=target(other,x);
        if(y&&!r.below(charts[other.to],y,4,true))return;
      }
      const y=overlap(l,x);
      function guard(c:FlowChart,z:B[],u:B[],first:B[],last:B[],limit:1|4){
        const out=limit===1;
        if(trial(()=>r.below(c,z,limit,true))===out)return false;
        if(r.below(c,first,limit,true)===out||r.below(c,last,limit,true)!==out)fail();
        // For implicit box quality, only faces meeting the threshold
        // can affect the minimum. Their predicates must all be monotone.
        const sign=out?-direction:direction;
        if(c.quality){
          if(!r.positive(r.derivative(c.quality,z,u)[0],sign))fail();
        }else if(!c.bounds||!r.monotone(c.bounds,z,u,limit,sign))fail();
        return true;
      }
      const exit=guard(source,x,v,start,end,1),entry=guard(dest,y,r.derivative(l.edge.forward,x,v),
        r.values(l.edge.forward,start),r.values(l.edge.forward,end),4);
      if(!exit&&!entry)fail();
      // Priority only breaks simultaneous ties. A lower-priority branch
      // could activate *before* this edge's entry threshold is reached.
      if(entry)for(const edge of source.transitions!.slice(source.transitions!.indexOf(l.edge)+1)){
        const other=link(edge),z=target(other,x);
        if(z&&!r.below(charts[other.to],z,4,true))return;
      }
      // Both conditions stay true after their first joint activation.
      // In particular q_target >= 4/5 precludes a second exit before b.
      return {l,exit,entry,x};
    }
    function lastActivation(l:Link,box:B[],a:DD):Event['trigger']{
      // The first bracket can cover two distinct roots. Look immediately
      // before the refined event, in integration order even in reverse time.
      const source=charts[active],dest=charts[l.to],x=sample(a).x,y=target(l,x)??fail();
      if(trial(()=>r.below(source,x,1,true))===true)return 'entry';
      // Entry is closed. Equality at a is compatible with a simultaneous
      // exit, so use a strict margin unless the source remains above 1/5.
      if(trial(()=>r.below(dest,y,4,false))===false||
        trial(()=>r.below(source,x,1,false))===false&&trial(()=>r.below(dest,y,4,true))===false)return 'exit';
      charge();
      return trial(()=>thresholdOrder(source,dest,l.edge,box))??fail();
    }
    function pivot(a:DD,b:DD){
      const m=middle(a,b);
      for(const t of [m,middle(a,m),middle(m,b)]){
        if(direction*ddSub(t,a).hi<=0||direction*ddSub(b,t).hi<=0)continue;
        const result=trial(()=>({t,choice:choose(sample(t).x)}));
        if(result)return result;
      }
    }
    function visit(a:DD,b:DD,depth:number){
      if(trial(()=>!choose(sample(a,b).x)))return;
      const hit=trial(()=>crossing(a,b));
      if(hit){
        for(let k=0;k<96;k++){
          const u=pivot(a,b);
          if(!u)break; // uncertainty in initial data can bound refinement
          if(!u.choice)a=u.t;
          else if(u.choice.edge===hit.l.edge)b=u.t;
          else fail();
        }
        const trigger=hit.exit&&hit.entry?lastActivation(hit.l,hit.x,a):hit.exit?'exit':'entry';
        accept(hit.l,a,b,trigger);return;
      }
      if(depth>=64)fail();
      const {t}=pivot(a,b)??fail();
      visit(a,t,depth+1);visit(t,b,depth+1);
    }
    if(ddSub(p.end,p.start).hi)visit(p.start,p.end,0);
  }
  return {complete:true as const,finalChart:active,events};
}
