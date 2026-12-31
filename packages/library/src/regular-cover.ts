import type {Equation} from '@projective3d/contracts';
import type {GridStats} from './adaptive-grid.ts';
import {sparsePair} from './preview-pair.ts';
import {numeric} from './polynomial.ts';
import {projectedCurve} from './projected-curve.ts';
import {auditTubes,chordTube,pairIntervals} from './chord-tube.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {boundaryRoots} from './regular-boundary.ts';
import {regularSection} from './regular-section.ts';

type Box={low:number[];high:number[]};
type Root=Box&{id:number;count?:number};
type Cell=Box&{kind:'range'|'empty'|'graph'|'split';axis?:number;roots?:number[];
  section?:{events:number;branches:number}};
type Missing=Box&{reason:'budget'|'face'|'rank'|'order'|'correction'|'precision'|'input'|'pending'};
type Result={
  boxes:Cell[];unresolved:Missing[];faces:number;steps:number;depth:number;
  mesh?:{vertices:number[];indices:number[];normals:number[];isolated?:[number,number,number][]};
};
const center=({low,high}:Box)=>low.map((x,k)=>(x+high[k])*.5);
const widths=({low,high}:Box)=>low.map((x,k)=>high[k]-x);
const divide=({low,high}:Box,axis:number,value:number)=>{
  const l=low.slice(),h=high.slice();
  l[axis]=h[axis]=value;
  return [{low,high:h},{low:l,high}];
};

// Every splitting plane is solved once. Pass the very same isolated root
// to the two incident boxes, including across unequal refinement levels.
// Near-tangent or boundary-coincident faces cannot be silently paired.
export function regularCover(world:Equation[],radius:number,n:number,budget=32768):Result{
  const boxes:Cell[]=[],unresolved:Missing[]=[];
  const result:Result={boxes,unresolved,faces:0,steps:0,depth:0};
  const domain={low:Array(3).fill(-radius),high:Array(3).fill(radius)};
  const pending:Box[]=[domain];
  function fail({low,high}:Box,reason:Missing['reason']):never{
    unresolved.push({low,high,reason});
    throw unresolved;
  }
  const vertices:number[]=[],indices:number[]=[];
  function vertex(p:number[]){
    const id=vertices.length/3;
    vertices.push(...p);
    return id;
  }
  const position=(id:number)=>vertices.slice(3*id,3*id+3);
  function charge(box:Box){
    if(result.steps>=budget)fail(box,'budget');
    result.steps++;
  }
  try{
    if(!(Number.isFinite(radius)&&radius>0&&n>=1&&n<=256&&Number.isFinite(budget)))fail(domain,'input');
    budget=Math.min(131072,Math.floor(budget));
    const fields=sparsePair(world);
    const originals=world.map(e=>e.terms.map(({coefficient,powers})=>({c:numeric(coefficient),powers})));
    const test=pairIntervals(fields);
    if(!test)return fail(domain,'input');
    const [f,g]=fields.map(surfaceGradient);
    const tube=chordTube(fields);
    // Transverse distance alone can hide a larger forward error on a
    // steep graph. Tighten the sampling target as powers grow. This is
    // a display heuristic; the tube bound itself still uses the Hessian.
    const target=.045*Math.sqrt(4/Math.max(4,...fields.map(e=>e.degree)));
    const axes=[0,1,2];
    // The forward axis remains fixed during correction. An inverse with
    // row scaling handles arbitrary equation scales. Halve a step that
    // leaves this graph or increases the normalized residual.
    function correct(p:number[],axis:number,box:Box){
      const i=(axis+1)%3,j=(axis+2)%3;
      const a:number[]=[],b:number[]=[];
      for(let k=0;k<16;k++){
        const u=f.evaluate(p[0],p[1],p[2],a,true),v=g.evaluate(p[0],p[1],p[2],b,true);
        const s=Math.hypot(a[i],a[j]),t=Math.hypot(b[i],b[j]);
        if(!(s>0&&t>0&&Number.isFinite(s+t)))break;
        const det=(a[i]/s)*(b[j]/t)-(a[j]/s)*(b[i]/t);
        const dx=((u/s)*(b[j]/t)-(v/t)*(a[j]/s))/det;
        const dy=((v/t)*(a[i]/s)-(u/s)*(b[i]/t))/det;
        const norm=Math.hypot(u/s,v/t);
        if(Math.max(Math.abs(dx),Math.abs(dy))<1e-13*Math.max(1,...p.map(Math.abs)))return p;
        let accepted=false;
        for(let w=1;w>=1/256;w*=.5){
          const q=p.slice();
          q[i]-=dx*w;q[j]-=dy*w;
          if(q.some((x,j)=>!(x>=box.low[j]&&x<=box.high[j])))continue;
          const err=Math.hypot(f.evaluate(q[0],q[1],q[2])/s,g.evaluate(q[0],q[1],q[2])/t);
          if(err<norm){p=q;accepted=true;break;}
        }
        if(!accepted){
          if(norm<=1e-10)return p;
          break;
        }
      }
      return fail(box,'correction');
    }

    const isolated:[number,number,number][]=[],contacts=new Set<string>();
    function face(parent:Box,axis:number,at:number){
      const low=parent.low.slice(),high=parent.high.slice();
      low[axis]=high[axis]=at;
      const roots:Root[]=[];
      function isolate(box:Box,depth:number,proved=false){
        charge(box);result.faces++;
        if(depth>100)return fail(box,'face');
        const next=test!(box.low,box.high,axis);
        if(!next){
          if(proved)fail(box,'precision');
          return;
        }
        if(!depth&&parent===domain){
          const hits=boundaryRoots(fields,axis,at);
          if(hits){
            for(const {point,count,low=point,high=point} of hits){
              charge(box);
              const key=point.join();
              if(contacts.has(key))continue;
              contacts.add(key);
              if(!count)isolated.push(point);
              roots.push({low,high,id:count?vertex(point):-1,count});
            }
            return;
          }
        }
        const w=widths(next),size=Math.max(...w);
        if(proved||next.included){
          if(size>1e-11&&size<Math.max(...widths(box)))return isolate(next,depth+1,true);
          if(!(size<=1e-8))return fail(box,'precision');
          const p=correct(center(next),axis,box);
          roots.push({low:next.low,high:next.high,id:vertex(p)});
          return;
        }
        // Keep a guard band before existence is proved. An affine
        // equation can otherwise tighten one coordinate to a single
        // rounding enclosure, preventing strict inclusion forever.
        const padded={
          low:box.low.map((x,k)=>Math.min(next.low[k],x+(next.low[k]-x)*.9375)),
          high:box.high.map((x,k)=>Math.max(next.high[k],x+(next.high[k]-x)*.9375)),
        };
        if(size<.5*Math.max(...widths(box)))return isolate(padded,depth+1);
        // Off-centre cuts avoid introducing artificial symmetric boundary
        // roots. Never merge nearby roots by a distance threshold.
        const t=next.pivot>=0?next.pivot:w.indexOf(size),cut=next.low[t]+w[t]*.48121182505960347;
        if(!(cut>next.low[t]&&cut<next.high[t]))return fail(next,'face');
        for(const child of divide(padded,t,cut))isolate(child,depth+1);
      }
      isolate({low,high},0);
      return roots;
    }

    function trace(box:Box,axis:number,left:number,right:number,depth:number){
      charge(box);
      const a=position(left),b=position(right);
      const tol=Math.min(target,Math.max(...widths(box)))/(n*n);
      if(tube(a,b,tol,axis)||tube(a,b,tol)){
        indices.push(left,right);
        return;
      }
      const p=a.map((x,i)=>(x+b[i])*.5);
      if(depth>=32||!(p[axis]>a[axis]&&p[axis]<b[axis]))return fail(box,'precision');
      const mid=vertex(correct(p,axis,box));
      trace(box,axis,left,mid,depth+1);
      trace(box,axis,mid,right,depth+1);
    }

    function visit(box:Box,roots:Root[],depth:number){
      result.depth=Math.max(depth,result.depth);
      charge(box);
      const {low,high}=box,next=test!(low,high);
      if(!next){
        if(roots.length)fail(box,'precision');
        boxes.push({...box,kind:'range'});
        pending.pop();
        return;
      }
      // A nonvanishing transverse minor makes the parameter strictly
      // monotone on each connected arc. No compact loop can be hidden.
      // Contraction also excludes two distinct roots at the same level.
      // Thus sorted, disjoint transverse face events alternate in/out.
      if(next.axis>=0){
        const axis=next.axis;
        roots.sort((a,b)=>a.low[axis]-b.low[axis]);
        if(roots.every((r,i)=>!i||roots[i-1].high[axis]<r.low[axis])){
          // An inward tangent ends one interval and starts the next.
          // An outward tangent has no incident interval in the box.
          const ends:number[]=[];
          for(const {id,count=1} of roots){
            if(count!==1&&count!==2*(ends.length%2))fail(box,'face');
            if(count)ends.push(id);
            if(count===2)ends.push(id);
          }
          if(ends.length%2)fail(box,'face');
          for(let i=0;i<ends.length;i+=2)trace(box,axis,ends[i],ends[i+1],0);
          boxes.push({...box,kind:roots.length?'graph':'empty',axis,roots:ends});
          pending.pop();
          return;
        }
      }
      if(depth>=100)fail(box,next.axis<0?'rank':'order');
      const sizes=widths(box),axis=next.pivot>=0?next.pivot:sizes.indexOf(Math.max(...sizes));
      let cut=low[axis]+.4781476007338057*sizes[axis];
      if(roots.some(r=>r.low[axis]<=cut&&cut<=r.high[axis]))cut=low[axis]+.537*sizes[axis];
      if(!(low[axis]<cut&&cut<high[axis])||roots.some(r=>r.low[axis]<=cut&&cut<=r.high[axis]))fail(box,'order');
      const shared=face(box,axis,cut);
      boxes.push({...box,kind:'split',axis,roots:shared.map(r=>r.id)});
      const [l,h]=divide(box,axis,cut);
      pending.pop();
      pending.push(h,l);
      visit(l,shared.concat(roots.filter(r=>r.high[axis]<cut)),depth+1);
      visit(h,shared.concat(roots.filter(r=>r.low[axis]>cut)),depth+1);
    }
    // A verified rational graph decomposition covers the whole box
    // even if the two original gradients are dependent on its boundary.
    // Discard incomplete work and retain the interval path on failure.
    let section;
    try{section=regularSection(fields,radius,n,(axis,l,h)=>{
      if(result.steps<budget||axis===undefined||!l||!h)return charge(domain);
      const low=domain.low.slice(),high=domain.high.slice();
      const margin=4*Number.EPSILON*Math.max(1,radius);
      low[axis]=Math.max(-radius,Number(l[0])/Number(l[1])-margin);
      high[axis]=Math.min(radius,Number(h[0])/Number(h[1])+margin);
      charge({low,high});
    });}
    catch(error){if(error===unresolved)throw error;}
    if(section){
      const {axis,events,branches,roots,depth}=section;
      for(const x of section.vertices)vertices.push(x);
      for(const i of section.indices)indices.push(i);
      isolated.push(...section.isolated);
      result.faces=6;result.depth=depth;
      boxes.push({...domain,kind:vertices.length||isolated.length?'graph':'empty',axis,roots,section:{events,branches}});
      pending.pop();
    }else{
      const boundary=axes.flatMap(k=>face(domain,k,-radius).concat(face(domain,k,radius)));
      visit(domain,boundary,0);
    }
    // The equivalent row basis only preconditions the search. Recheck
    // every emitted point against both original fields, independently.
    function check(x:number,y:number,z:number){
      for(const terms of originals){
        let residual=0,scale=0;
        for(const {c,powers:[i,j,k]} of terms){
          const v=c*x**i*y**j*z**k;
          residual+=v;scale+=Math.abs(v)+Math.abs(c);
        }
        if(!(scale>0&&Number.isFinite(scale)&&Math.abs(residual)<=1e-10*scale)){
          fail({low:[x,y,z],high:[x,y,z]},'precision');
        }
      }
    }
    for(let a=0;a<vertices.length;a+=3)check(vertices[a],vertices[a+1],vertices[a+2]);
    for(const p of isolated)check(...p);
    result.mesh={vertices,indices,normals:[],...isolated.length&&{isolated}};
  }catch(error){
    if(error!==unresolved)unresolved.push({...domain,reason:'input'});
    // Keep the failing face/box first, then account for every pending
    // volume, including siblings never visited after a failed split.
    for(const box of pending)if(box.low!==unresolved[0].low||box.high!==unresolved[0].high)
      unresolved.push({...box,reason:'pending'});
  }
  return result;
}

export function regularPreview(world:Equation[],radius:number,n:number,stats?:GridStats){
  if(world.length!==2||world.some(e=>!e.degree)||world[0].degree+world[1].degree<4)return;
  // A separable pair has inexpensive projection events. Try these first
  // instead of exhausting the transverse box search at a singular fibre.
  const separable=world.every(e=>e.degree>=3&&e.degree<=6&&
    e.terms.every(({powers:p})=>Number(!!p[0])+Number(!!p[1])+Number(!!p[2])<=1));
  const first=separable?projectedCurve(world,radius,n,stats):undefined;
  // At an extreme radius a single full-width arc cannot fit the
  // projection's 32768 sample budget and 18/n chord length. Bound
  // speculative work before handing off to the existing adaptive grid.
  const budget=radius*n>32768*18?1024:8192;
  const result=first?undefined:regularCover(world,radius,n,budget);
  const mesh=first??result?.mesh??(separable?undefined:projectedCurve(world,radius,n,stats));
  if(!mesh)return;
  if(stats){
    if(result){stats.cells+=result.boxes.length;stats.depth=Math.max(stats.depth,result.depth);}
    if(stats.tubeBudget!==undefined)auditTubes(world,mesh.vertices,mesh.indices,n,stats);
  }
  return mesh;
}
