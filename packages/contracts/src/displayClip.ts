import type {DisplayVector3 as Vec} from './index.ts';

/** Display-only world coordinates. A box uses the radius as its half side. */
export interface DisplayClip {
  /** Resolve the center from the active frame at display time. */
  readonly followFrame?:true;
  /** Drawing-local display reference. The stored center is the manual fallback. */
  readonly centerPoint?:string;
  readonly shape:'box'|'sphere';
  readonly center:Vec;
  readonly radius:number;
}
/** Two user regions leave a third spherical mask for the local range. */
export const regionClipLimit=2;
export interface RegionClip {
  readonly id:string;
  readonly region:'positive'|'negative'|'inside'|'outside';
}
/** Planes keep dot(n,p) >= offset. Normals are unit vectors in world space. */
export type DisplayRegion=(DisplayClip&{readonly outside?:boolean})|
  {readonly shape:'plane';readonly normal:Vec;readonly offset:number};
export interface DisplayClipping {
  /** Intersection of this object's local region and its carriers' regions. */
  readonly clip?:readonly DisplayRegion[];
}
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export function insideClips(p:Vec,clips?:readonly DisplayRegion[],slack=0){
  if(!clips)return true;
  for(const region of clips){
    if(region.shape==='plane'){
      if(dot(region.normal,p)<region.offset-slack)return false;
      continue;
    }
    const {center:c,radius,shape,outside}=region;
    const x=p[0]-c[0],y=p[1]-c[1],z=p[2]-c[2],r=outside?Math.max(0,radius-slack):radius+slack;
    if(outside){if(x*x+y*y+z*z<r*r)return false;continue;}
    if(shape==='sphere'?x*x+y*y+z*z>r*r:Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>r)return false;
  }
  return true;
}

// Clip the whole segment. In particular, two exterior endpoints can still
// enclose a visible interval. Never reconnect branches across a clipped gap.
export function clipSegments(a:Vec,b:Vec,clips?:readonly DisplayRegion[]):readonly (readonly [Vec,Vec])[]{
  let lo=0,hi=1;
  const gaps:[number,number][]=[];
  if(clips)for(const clip of clips){
    if(clip.shape==='plane'){
      const x=dot(clip.normal,a)-clip.offset,y=dot(clip.normal,b)-clip.offset;
      if(x<0&&y<0)return [];
      if(x<0)lo=Math.max(lo,x/(x-y));
      if(y<0)hi=Math.min(hi,x/(x-y));
      continue;
    }
    const {center:c,radius:r,shape,outside}=clip;
    if(shape==='box'){
      for(let i=0;i<3;i++){
        const x=a[i]-c[i],d=b[i]-a[i];
        if(!d){if(Math.abs(x)>r)return [];continue;}
        const s=(-r-x)/d,t=(r-x)/d;
        lo=Math.max(lo,Math.min(s,t));hi=Math.min(hi,Math.max(s,t));
      }
    }else{
      const x=a[0]-c[0],y=a[1]-c[1],z=a[2]-c[2];
      const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
      const len2=dx*dx+dy*dy+dz*dz;
      if(!len2){if(!insideClips(a,[clip]))return [];continue;}
      const t=-(x*dx+y*dy+z*dz)/len2;
      const d2=(x+t*dx)**2+(y+t*dy)**2+(z+t*dz)**2;
      if(d2>=r*r){if(outside)continue;return [];}
      const dt=Math.sqrt((r*r-d2)/len2);
      if(outside){gaps.push([t-dt,t+dt]);continue;}
      lo=Math.max(lo,t-dt);hi=Math.min(hi,t+dt);
    }
    if(!(lo<hi))return [];
  }
  const point=(t:number):Vec=>[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])];
  const spans:[Vec,Vec][]=[];
  function emit(end:number){
    if(lo<end)spans.push([lo===0?a:point(lo),end===1?b:point(end)]);
  }
  for(const [left,right] of gaps.sort((u,v)=>u[0]-v[0])){
    if(left>=hi)break;
    emit(left);
    lo=Math.max(lo,right);
  }
  emit(hi);
  return spans;
}
/** Single convex span for existing local range callers. */
export function clipSegment(a:Vec,b:Vec,clips?:readonly DisplayRegion[]):readonly [Vec,Vec]|undefined{
  return clipSegments(a,b,clips)[0];
}
