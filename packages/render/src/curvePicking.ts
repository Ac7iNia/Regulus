import {insideClips,type DisplayMap,type DisplayVector3 as V} from '@projective3d/contracts';
import {Vector3,type Ray} from 'three/webgpu';
import {polynomialRayHit} from './polynomial-ray.ts';
import {depthSlack} from './pickLayers.ts';
import {isolateTransverse} from './transverse-isolation.ts';

function evaluate(terms:NonNullable<DisplayMap['polynomial']>,p:Vector3){
  const gradient=new Vector3();
  let value=0,size=0;
  for(const {powers:[i,j,k],c} of terms){
    const u=p.x**i,v=p.y**j,w=p.z**k,t=c*u*v*w;
    value+=t;size+=Math.abs(t);
    if(i)gradient.x+=i*c*p.x**(i-1)*v*w;
    if(j)gradient.y+=j*c*u*p.y**(j-1)*w;
    if(k)gradient.z+=k*c*u*v*p.z**(k-1);
  }
  return {value,size,gradient};
}

// A screen hit on one retained chord seeds a local normal-plane solve.
// No global nearest-root search and no extrapolation beyond the picked
// neighborhood. Results are disposable pointer positions only.
export type CurveQuery=Pick<DisplayMap,'curveFields'|'curveSupport'|'clip'|'cut'|'bounds'>;
export type CurveTask=[map:CurveQuery,seed:V,tangent:V,length:number,reach:number,limit:number];
export function refineCurveCandidate(map:CurveQuery,seed:V,tangent:V,length:number,reach:number,limit:number,deadline=Infinity,
  defer?:(task:CurveTask)=>void){
  if(!map.curveFields||!seed.every(Number.isFinite)||!tangent.every(Number.isFinite))return;
  const [f,g]=map.curveSupport??map.curveFields;
  const t=new Vector3(...tangent).normalize(),origin=new Vector3(...seed);
  const bound=Math.min(length*.4,reach);
  if(!(bound>0&&t.lengthSq()>0))return;
  let p=origin.clone(),orientation=0,isolated=false;
  // If a field is affine on the transverse plane, the two constraints
  // leave a line. Isolate all contacts on that line before Newton can
  // mistake the small residual of a high power for a nearby root.
  const fields=[f,g],axes=t.toArray();
  const fixed=axes.findIndex((x,i)=>x!==0&&axes.every((y,k)=>k===i||y===0));
  if(fields.every(poly=>poly.length<=128&&poly.every(({powers:c})=>c[0]+c[1]+c[2]<=12))){
    for(const [i,plane] of fields.entries()){
      if(!plane.every(({powers:c})=>c[0]+c[1]+c[2]-(fixed<0?0:c[fixed])<=1))continue;
      const {value,gradient}=evaluate(plane,origin);
      const normal=gradient.clone().addScaledVector(t,-gradient.dot(t)),size=normal.length();
      if(!(size>1e-10*gradient.length()&&Number.isFinite(size)))continue;
      const offset=-value/size;
      if(!(Math.abs(offset)<=bound))return;
      normal.divideScalar(size);
      const dir=new Vector3().crossVectors(t,normal).normalize();
      const base=origin.clone().addScaledVector(normal,offset);
      // Include the foot on the line nearest the world origin. This lets
      // the compensated ray expansion retain repeated roots near zero.
      const start=base.addScaledVector(dir,-Math.max(bound,base.dot(dir)));
      const radius=Math.max(...seed.map(Math.abs))+2*bound;
      const hits:Vector3[]=[];
      polynomialRayHit({polynomial:fields[1-i]},start.toArray(),dir.toArray(),radius,point=>{
        const q=new Vector3(...point);
        if(q.distanceTo(origin)<=bound)hits.push(q);
        return false;
      },undefined,true);
      if(hits.length!==1)return;
      p=hits[0];isolated=true;
      break;
    }
  }
  const validated=(p:Vector3)=>{
    if(!map.curveFields)return;
    for(const terms of map.curveFields){
      const r=evaluate(terms,p);
      if(!Number.isFinite(r.size)||!(Math.abs(r.value)<=128*Number.EPSILON*r.size))return;
    }
    const point=p.toArray(),slack=depthSlack(Math.max(...point.map(Math.abs)));
    if(point.some(x=>!Number.isFinite(x)||Math.abs(x)>Math.min(limit,map.bounds??Infinity)+slack)||
      !insideClips(point,map.clip,slack)||map.cut&&(point[map.cut.axis]-map.cut.offset)*map.cut.side<0)return;
    return point;
  };
  for(let step=0;step<=10;step++){
    const a=evaluate(f,p),b=evaluate(g,p);
    if(!Number.isFinite(a.size+b.size))return;
    if(Math.abs(a.value)<=64*Number.EPSILON*a.size&&Math.abs(b.value)<=64*Number.EPSILON*b.size){
      // A reduced support only conditions Newton. The original fields
      // still gate every accepted hit, including the initial chord seed.
      if(!isolated){
        const det=Math.abs(a.gradient.clone().cross(b.gradient).dot(t));
        const la=a.gradient.length(),lb=b.gradient.length();
        // The normalized gradient angle alone misses a repeated component
        // whose gradient tends to zero without changing direction. Propagate
        // the two residual tolerances through the transverse Jacobian too.
        const uncertainty=64*Number.EPSILON*(a.size*lb+b.size*la);
        if(det<=1e-8*la*lb||uncertainty>det*1e-11*Math.max(1,p.length()))break;
      }
      return validated(p);
    }
    if(isolated)return;
    const da=a.gradient,db=b.gradient;
    const la=da.length(),lb=db.length();
    if(!(la>0&&lb>0&&Number.isFinite(la+lb)))break;
    da.divideScalar(la);db.divideScalar(lb);
    const u=new Vector3().crossVectors(db,t),v=new Vector3().crossVectors(t,da);
    const det=da.dot(u);
    if(!(Math.abs(det)>1e-8)||orientation*det<0)break;
    orientation=Math.sign(det);
    const delta=u.multiplyScalar(-a.value/la/det).addScaledVector(v,-b.value/lb/det);
    const old=Math.hypot(a.value/la,b.value/lb);
    let improved=false;
    for(let k=1;k>=1/16;k/=2){
      const q=p.clone().addScaledVector(delta,k);
      if(!(q.distanceTo(origin)<=bound))continue;
      if(Math.hypot(evaluate(f,q).value/la,evaluate(g,q).value/lb)<old){
        p=q;improved=true;break;
      }
    }
    if(!improved)break;
  }
  const candidate=isolateTransverse(f,g,origin,t,bound,deadline);
  if(!candidate){
    if(defer&&performance.now()>=deadline&&f.length+g.length<=910){
      const {curveFields,curveSupport,clip,cut,bounds}=map;
      defer([{curveFields,curveSupport,clip,cut,bounds},seed,tangent,length,reach,limit]);
    }
    return;
  }
  if(map.curveSupport)for(const terms of map.curveSupport){
    const r=evaluate(terms,candidate);
    if(!Number.isFinite(r.size)||!(Math.abs(r.value)<=128*Number.EPSILON*r.size))return;
  }
  return validated(candidate);
}

// Only evaluate the interval which produced the selected GPU segment.
// Its original denominator was checked by the sampler, including shared
// base factors. A different preimage at the same screen position is never
// a candidate here, even when it gives a smaller residual.
export function refineParameterCandidate(map:DisplayMap,segment:number,seed:V,ray:Ray,reach:number,limit:number){
  if(!map.curveParameters||!Number.isSafeInteger(segment)||segment<0||!(reach>0))return;
  const {t,power}=map.curveParameters;
  let i=map.indices[2*segment],j=map.indices[2*segment+1];
  if(t[i]>t[j])[i,j]=[j,i];
  const lo=t[i],hi=t[j];
  if(!(lo<hi)||!Number.isFinite(lo+hi)||!seed.every(Number.isFinite))return;
  const start=new Vector3().fromArray(map.vertices,3*i);
  const edge=new Vector3().fromArray(map.vertices,3*j).sub(start);
  const origin=new Vector3(...seed);
  const k=Math.min(1,Math.max(0,origin.clone().sub(start).dot(edge)/(edge.lengthSq()||1)));
  const dir=ray.direction.clone().normalize();
  const values=[0,0,0,0],derivative=[0,0,0,0];
  function sample(u:number){
    for(let axis=0;axis<4;axis++){
      let x=0,dx=0;
      for(let p=power.length-4+axis;p>=0;p-=4){
        dx=dx*u+x;
        x=x*u+power[p];
      }
      values[axis]=x;derivative[axis]=dx;
    }
    const w=values[3];
    if(!w||!Number.isFinite(w))return;
    const q=new Vector3().fromArray(values).divideScalar(w);
    if(!(q.distanceTo(origin)<=reach))return;
    const point=q.toArray(),slack=depthSlack(Math.max(...point.map(Math.abs)));
    if(point.some(x=>Math.abs(x)>Math.min(limit,map.bounds??Infinity)+slack)||
      !insideClips(point,map.clip,slack)||map.cut&&(point[map.cut.axis]-map.cut.offset)*map.cut.side<0)return;
    const speed=new Vector3().fromArray(derivative).addScaledVector(q,-derivative[3]).divideScalar(w);
    const gap=q.sub(ray.origin),depth=gap.dot(dir);
    if(depth<0)return;
    gap.addScaledVector(dir,-depth);
    speed.addScaledVector(dir,-speed.dot(dir));
    const error=gap.lengthSq(),step=-gap.dot(speed)/speed.lengthSq();
    if(Number.isFinite(error))return {point,error,u,step};
  }
  // Undo the *chart* division as well as the camera division. A near
  // plane can leave a tiny tail whose linear parameter seed is outside
  // the allowed disk. Only sample inside the original pole-free cell.
  const weight=(u:number)=>{
    let w=0;
    for(let p=power.length-1;p>=0;p-=4)w=w*u+power[p];
    return w;
  };
  const a=weight(lo),b=weight(hi);
  if(!a||!b||!Number.isFinite(a)||!Number.isFinite(b)||Math.sign(a)!==Math.sign(b))return;
  const fraction=k*a/((1-k)*b+k*a);
  let best:ReturnType<typeof sample>;
  for(const u of [lo+fraction*(hi-lo),lo+k*(hi-lo),lo,hi,lo+(hi-lo)/2]){
    if(!(u>=lo&&u<=hi))continue;
    const p=sample(u);
    if(p&&(!best||p.error<best.error))best=p;
  }
  for(let n=0;best&&n<8&&Number.isFinite(best.step);n++){
    const previous=best;
    for(let a=1;a>=1/16;a/=2){
      const u=Math.min(hi,Math.max(lo,best.u+a*best.step));
      if(u===best.u)break;
      const p=sample(u);
      if(p&&p.error<best.error){best=p;break;}
    }
    if(best===previous)break;
  }
  return best?.point;
}
