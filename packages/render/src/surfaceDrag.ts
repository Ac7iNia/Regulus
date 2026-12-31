import {Ray,Vector3,type Camera} from 'three/webgpu';
import {insideClips,type DisplayMap,type DisplayPoint,type DisplaySnapshot,type DisplayVector3} from '@projective3d/contracts';
import {MeshQuery} from './pointVisibility.ts';
import {polynomialRayHit} from './polynomial-ray.ts';
import {quadricRayHit,sphereRayHit,type RayFilter} from './quadric.ts';

const meshes=new MeshQuery();
function usableRay({origin,direction}:Ray){
  const d=direction.lengthSq();
  return Number.isFinite(origin.lengthSq())&&Number.isFinite(d)&&d>0;
}

/** A sampled triangle is only a seed for the worker, never an incidence test. */
export function mapRayHit(map:DisplayMap,ray:Ray,limit:number,accept?:RayFilter){
  if(map.polynomial){
    const radius=Math.min(limit,map.bounds??map.samplingRadius??4);
    const p=polynomialRayHit(map,ray.origin.toArray(),ray.direction.toArray(),radius,accept);
    // A drag follows the equation. Never substitute another triangle when
    // the tracked sheet disappears. A fresh pick can still seed a fit.
    if(p||accept)return p;
  }
  return meshes.cast(map,ray,limit,accept);
}

// Look up the carrier once per gesture. Moving its child cannot change it.
type Caster={map?:DisplayMap;clip?:DisplayMap['clip'];radius?:number;hits:(ray:Ray,accept:RayFilter)=>void};
function caster(snapshot:DisplaySnapshot,id:string,limit:number):Caster|undefined{
  const q=snapshot.surfaces?.find(s=>s.id===id);
  if(q)return {clip:q.clip,hits:(ray,accept)=>quadricRayHit(q.coefficients,ray.origin.toArray(),ray.direction.toArray(),
    Math.min(limit,q.bounds),q.clip,accept,q.cut)};
  const ball=snapshot.spheres?.find(s=>s.id===id);
  if(ball)return {clip:ball.clip,radius:ball.radius,hits:(ray,accept)=>sphereRayHit(ball,ray.origin.toArray(),ray.direction.toArray(),limit,accept)};
  const map=snapshot.maps?.find(m=>m.kind==='surface'&&m.id===id);
  if(map)return {clip:map.clip,map,hits:(ray,accept)=>mapRayHit(map,ray,limit,accept)};
}

type HiddenCarrier=(id:string,revision:number)=>DisplaySnapshot|undefined;
type Arrival={key:string;p:Vector3;normal:Vector3;velocity:Vector3;incoming:Ray;orientation:number};
type Recall={pose:number[];last?:Arrival;record(value:Arrival|null):void};

// One committed arrival per viewport. Only the incoming differential and
// the analytic description survive a release, never a mesh or a root index.
export function surfaceDragHistory(){
  let last:Arrival|undefined,pending:Arrival|null|undefined;
  return {
    start(snapshot:DisplaySnapshot,point:DisplayPoint,initial:Ray,camera:Camera,limit=Infinity,hiddenCarrier?:HiddenCarrier){
      pending=undefined;
      const pose=[...camera.matrixWorld.elements,...camera.projectionMatrix.elements];
      return startSurfaceDrag(snapshot,point,initial,limit,hiddenCarrier,{pose,last,record:value=>{pending=value;}});
    },
    end(cancel:boolean){
      if(!cancel&&pending!==undefined)last=pending??undefined;
      pending=undefined;
    },
    clear(){last=pending=undefined;}
  };
}

/** Track the local sheet, including a transparent object's back sheet.
 * No root index or preview position is treated as an exact branch identity. */
export function startSurfaceDrag(snapshot:DisplaySnapshot,point:DisplayPoint,initial:Ray,limit=Infinity,
  hiddenCarrier?:HiddenCarrier,recall?:Recall){
  if(!point.surfaceId)return;
  if(!point.position.every(Number.isFinite)||!usableRay(initial))return ()=>undefined;
  let cast=caster(snapshot,point.surfaceId,limit);
  if(!cast&&hiddenCarrier){
    const source=hiddenCarrier(point.surfaceId,snapshot.revision);
    // Never fall back to a planar seed when the document has moved on.
    if(!source||source.revision!==snapshot.revision)return ()=>undefined;
    cast=caster(source,point.surfaceId,limit);
  }
  if(!cast)return;
  // Marker visibility is independent of the carrier. A deleted front
  // interval must not initialize a new drag on the remaining back layer.
  if(!insideClips(point.position,cast.clip,1e-7))return ()=>undefined;
  const {map,hits}=cast,implicit=!!map?.polynomial;
  const previous=new Vector3(...point.position),lastRay=initial.clone();
  const trial=new Ray(),from=new Ray(),incoming=initial.clone();
  const normal=new Vector3(),candidate=new Vector3(),chosen=new Vector3();
  const offset=new Vector3(),delta=new Vector3(),velocity=new Vector3();
  const approachNormal=new Vector3();
  let orientation=0,separation=Infinity,singular=false,approachSide=0;
  const advance=(ray:Ray,first=false)=>{
    if(!usableRay(ray))return false;
    const d=ray.direction,incidence=normal.dot(d),scale=cast.radius??Math.max(1,previous.length());
    ray.closestPointToPoint(previous,offset).sub(previous);
    const step=offset.length(),span=Math.max(64*step*step,4*step*scale,1e-18*scale*scale);
    if(!Number.isFinite(span))return false;
    // Predict the depth on the old tangent plane. For a sheet with
    // vanishing gradient, use the last secant only if the pointer keeps
    // moving along that secant in projection.
    let prediction:number|undefined;
    if(implicit&&!first){
      if(Math.abs(incidence)>.05)prediction=-offset.dot(normal)/incidence;
      else if(!normal.lengthSq()&&velocity.lengthSq()){
        const depth=velocity.dot(d),lateral=velocity.lengthSq()-depth*depth,along=velocity.dot(offset);
        if(lateral>0&&along*along>.95*lateral*step*step)prediction=depth*along/lateral;
      }
    }
    let next:DisplayVector3|undefined,side=0,best=Infinity,score=Infinity,second=Infinity,gap=Infinity;
    hits(ray,(p,sign,n,spacing=Infinity)=>{
      if(!p.every(Number.isFinite)||!n.every(Number.isFinite)||!Number.isFinite(sign)||!(spacing>=0))return false;
      delta.fromArray(p).sub(previous);
      const distance=delta.lengthSq();
      if(!Number.isFinite(distance))return false;
      candidate.fromArray(n).normalize();
      if(!first&&distance>span){
        // A nearly edge-on plane can legitimately move far along the ray.
        const tilt=Math.max(Math.abs(incidence),Math.abs(candidate.dot(d)));
        if(!tilt||distance*tilt*tilt>9*step*step)return false;
      }
      const tilt=candidate.dot(d);
      let residual=prediction===undefined?0:delta.dot(d)-prediction;
      if(prediction!==undefined&&normal.lengthSq()&&Math.abs(tilt)>.05){
        // Use both endpoint slopes. For two nearby curved graphs an
        // extrapolation from only the first tangent can prefer the wrong one.
        const reverse=delta.dot(candidate)/tilt;
        if(Math.max(Math.abs(residual),Math.abs(reverse))>Math.min(spacing,separation))return false;
        residual=(residual+reverse)/2;
      }
      const mismatch=prediction===undefined?distance:residual*residual;
      if(!Number.isFinite(mismatch))return false;
      const alignment=normal.dot(candidate);
      if(sign&&orientation&&sign!==orientation){
        // At a transverse self-intersection the other factor can reverse
        // both the gradient and the crossing sign on the same smooth sheet.
        // At a silhouette only the crossing sign changes. Keep it locked.
        if(prediction===undefined||alignment>-.95||mismatch>.01*distance||
          Math.abs(residual)>.12*Math.min(spacing,separation))return false;
      }else if(normal.lengthSq()&&candidate.lengthSq()&&alignment<.5)return false;
      if(mismatch>=score){second=Math.min(second,mismatch);return false;}
      second=score;score=mismatch;best=distance;next=p;side=sign;chosen.copy(candidate);gap=spacing;
      return false;
    });
    if(!next)return false;
    // The marker can stay visible when a local cut removes its sheet.
    // Do not initialize the gesture at the remaining, distant intersection.
    if(first&&best>(.001*scale+16*Number.EPSILON*previous.length())**2)return false;
    // Without an incoming direction, two plausible exits at a singular
    // start are ambiguous. Never settle a tie by the order of the roots.
    if(implicit&&!first&&Number.isFinite(second)&&
      (prediction===undefined&&!orientation||score*4>=second))return false;
    // Subdivide while the local predictor error is too large to separate
    // adjacent sheets. This also applies when their gradients coalesce.
    if(prediction!==undefined&&score>.12*Math.min(gap,separation)**2&&score>1e-24*scale*scale)return false;
    if(!first&&best>0){
      incoming.copy(lastRay);
      approachNormal.copy(normal);approachSide=orientation;
      velocity.fromArray(next).sub(previous);
    }
    previous.fromArray(next);
    singular=implicit&&!chosen.lengthSq();
    if(chosen.lengthSq())normal.copy(chosen);
    lastRay.copy(ray);
    if(side)orientation=side;
    separation=gap;
    return true;
  };
  // Starting at the centre ray rather than the picked pixel is important
  // when two layers project onto the same marker.
  const acquired=advance(initial,true);
  // Rebuilt snapshots can contain new arrays for the same polynomial.
  // Compare the actual casting inputs once per grab, outside pointer moves.
  const key=recall&&map?.polynomial?JSON.stringify([point.id,point.surfaceId,recall.pose,limit,
    map.bounds,map.samplingRadius,map.cut,map.clip,map.rayLayers,map.polynomial]):undefined;
  const last=recall?.last;
  if(last&&key===last.key){
    const tip=new Vector3(...point.position);
    const slack=64*Number.EPSILON*Math.max(1,tip.length());
    // CSS coordinates need not land on the exact tip. Match only the
    // actual six-decimal drag input or a floating-point roundoff of it.
    const matches=last.p.distanceTo(tip)<=slack||
      last.p.toArray().every((x,i)=>Number(x.toFixed(6))===point.position[i]);
    if(matches&&initial.distanceToPoint(tip)<=slack){
      let contact=acquired&&singular&&previous.distanceTo(tip)<=slack;
      if(!contact){
        // The camera's centre ray may miss the multiple root by an ulp.
        // Recast from the evaluated point. A regular point, a clipped tip
        // or a neighbouring root must never inherit the previous tangent.
        hits(new Ray(tip,initial.direction),(p,_sign,n,gap=Infinity)=>{
          if(!n.every(x=>x===0)||!p.every(Number.isFinite)||new Vector3(...p).distanceTo(tip)>slack)return false;
          contact=true;separation=gap;return true;
        });
      }
      if(contact){
        previous.copy(tip);lastRay.copy(initial);incoming.copy(last.incoming);
        normal.copy(last.normal);velocity.copy(last.velocity);orientation=last.orientation;
        approachNormal.copy(normal);approachSide=orientation;
      }
    }
  }
  function result(){
    if(recall)recall.record(key&&approachNormal.lengthSq()&&velocity.lengthSq()?{
      key,p:previous.clone(),normal:approachNormal.clone(),velocity:velocity.clone(),incoming:incoming.clone(),orientation:approachSide
    }:null);
    return previous.toArray();
  }
  const walk=(ray:Ray,steps:number)=>{
    from.copy(lastRay);
    const attempt=(t:number)=>{
      trial.origin.lerpVectors(from.origin,ray.origin,t);
      trial.direction.lerpVectors(from.direction,ray.direction,t).normalize();
      return advance(trial);
    };
    let progress=0,refinements=0;
    for(let i=1;i<=steps;i++){
      const t=i/steps;
      if(attempt(t)){progress=t;continue;}
      // A close pair can require several smaller steps, even on the same
      // side of a contact. Bound the search and keep only reachable rays.
      const min=(t-progress)/256;
      let stride=(t-progress)/2;
      for(;refinements<24&&progress<t&&stride>=min;refinements++){
        const goal=Math.min(t,progress+stride);
        if(attempt(goal)){progress=goal;stride*=2;}else stride/=2;
      }
      if(progress<t)break;
    }
    return progress;
  };
  return (ray:Ray,pixels:number)=>{
    if(!usableRay(ray)||!Number.isFinite(pixels)||pixels<0)return;
    const steps=Math.min(32,Math.max(1,Math.ceil(pixels/10)));
    if(walk(ray,steps))return result();
    if(!implicit||!velocity.lengthSq())return;

    // At a cone tip the last tangent only predicts motion along the incoming
    // generator. Subdividing an oblique exit cannot reduce its error relative
    // to the collapsing root gap. On reversal, retrace at most one accepted
    // step, then approach the pointer on the same sheet from that regular ray.
    incoming.closestPointToPoint(previous,offset).sub(previous);
    ray.closestPointToPoint(previous,delta).sub(previous);
    const back=offset.lengthSq(),along=offset.dot(delta);
    if(!(along>0&&back>0))return;
    const t=Math.min(1,along/back);
    trial.origin.lerpVectors(lastRay.origin,incoming.origin,t);
    trial.direction.lerpVectors(lastRay.direction,incoming.direction,t).normalize();
    const saved={p:previous.clone(),v:velocity.clone(),n:normal.clone(),ray:lastRay.clone(),
      incoming:incoming.clone(),orientation,separation,singular,approach:approachNormal.clone(),approachSide};
    if(!advance(trial))return;
    if(walk(ray,steps)===1)return result();
    // A clipped or missing exit must leave the gesture exactly where it was.
    previous.copy(saved.p);velocity.copy(saved.v);normal.copy(saved.n);
    lastRay.copy(saved.ray);incoming.copy(saved.incoming);
    orientation=saved.orientation;separation=saved.separation;singular=saved.singular;
    approachNormal.copy(saved.approach);approachSide=saved.approachSide;
  };
}
