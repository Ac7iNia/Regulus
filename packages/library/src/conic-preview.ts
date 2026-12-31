import type {ConstructionResult,DisplayVector3,GeometryValue,HomogeneousInput} from '@projective3d/contracts';
import {equationOf} from './equations.ts';
import {numericPaths} from './numeric-path.ts';
import {displayFraction} from './coordinate-frame.ts';
import {ellipsoidFoot} from './ellipsoid-foot.ts';
import {diff,distinctClosest,dot,localFoot,type Constraint} from './numeric-projection.ts';

// The rational intersection solver can consume the two original equations
// directly. Radical coefficients remain exact on the conic, with a separate
// worker-local pair of numerical constraints for point placement only.
function equations(plane:HomogeneousInput,coefficients:NonNullable<GeometryValue['coefficients']>){
  return [equationOf({kind:'plane',coordinates:plane,points:[]}),equationOf({kind:'quadric',coefficients,points:[]})];
}

type V=[number,number,number];
// Display coordinates only. Solve for intersections with each face before
// tessellating, so a tiny visible interval cannot fall between two samples.
export function quadraticHits(a:number,b:number,c:number){
  if(!a)return b?[-c/b]:[];
  const scale=Math.max(Math.abs(a),Math.abs(b),Math.abs(c));
  a/=scale;b/=scale;c/=scale;
  const delta=b*b-4*a*c;
  if(delta<0)return [];
  const h=-.5*(b+(b>=0?1:-1)*Math.sqrt(delta));
  return h?[h/a,c/h]:[0];
}
function ellipseHits(a:number,b:number,c:number){
  const r=Math.hypot(a,b);
  if(!r||Math.abs(c)>r)return [];
  const phase=Math.atan2(b,a),angle=Math.acos(-c/r);
  return [phase-angle,phase+angle].map(t=>t<0?t+2*Math.PI:t);
}
const projections=new WeakMap<GeometryValue,readonly number[]|null>();

// Real drawing only. The equation in the translated orthonormal frame is
// a*x² + c*y² + 2*e*y + f = 0. The same analytic form drives sampling,
// attachment and landmarks. It never becomes an exact equation or a grid.
export type NumericConicChart=NonNullable<GeometryValue['previewConic']>;
function liftChart(chart:NumericConicChart,u:number,v:number,w=1):V{
  const {origin,x,y,scale}=chart;
  const at=(i:number)=>w*origin[i]+scale*(u*x[i]+v*y[i]);
  return [at(0),at(1),at(2)];
}
export function numericConicResult(chart:NumericConicChart,rank:number,dualRank:number|undefined,steps:number,radius:number){
  const {a,c,e,f}=chart;
  const affineRank=Number(!!a)+Number(!!c);
  const value:GeometryValue={kind:'curve',points:[],approximate:true,previewConic:chart,conic:{axes:[0,1,3],rank,affineRank,dualRank}};
  const form:Constraint=([x,y])=>({value:a*x*x+(c*y+2*e)*y+f,row:[2*a*x,2*(c*y+e),0]});
  const ellipse=rank===3&&a*c>0&&a*f<0?ellipsoidFoot(([x,y])=>({
    value:1+(a*x*x+c*y*y)/f,row:[2*a*x/f,2*c*y/f,0]
  }),-1,[0,0,1]):undefined;
  function foot(x:number,y:number){
    const p=[x,y,0];
    if(!a)return e?[x,-f/(2*e)]:undefined;
    if(rank===3)return ellipse?ellipse(p):localFoot(p,[form]);
    if(rank===1)return [0,y];
    if(!c){
      const h=Math.sqrt(-f/a);
      return distinctClosest(p,[[h,y,0],[-h,y,0]]);
    }
    if(a*c>0)return [0,0];
    const slope=Math.sqrt(-c/a);
    return distinctClosest(p,[slope,-slope].map(k=>{
      const t=(x*k+y)/(1+k*k);
      return [k*t,t,0];
    }));
  }
  numericPaths.set(value,{locate:start=>{
    const delta=diff(start,[...chart.origin]);
    const p=foot(dot(delta,[...chart.x])/chart.scale,dot(delta,[...chart.y])/chart.scale);
    if(p)return liftChart(chart,p[0],p[1]);
  }});
  return conicPreview(value,steps,radius);
}
export function conicResult(source:GeometryValue,preview:readonly number[]|null,steps:number,radius:number):ConstructionResult{
  let value=source;
  try{
    value={...source,equations:source.equations??equations(source.plane!,source.coefficients!),split:{status:'coprime'}};
  }catch{
    if(preview?.every(Number.isFinite)){
      const q=preview.map(displayFraction);
      numericPaths.set(value,{equations:equations(q.slice(0,4) as unknown as HomogeneousInput,q.slice(4))});
    }
  }
  projections.set(value,preview);
  return conicPreview(value,steps,radius);
}

// Sampling controls do not invalidate the exact interpolation, dual form,
// or the original numerical constraints used to attach a point.
export function conicPreview(value:GeometryValue,steps:number,radius=10):ConstructionResult{
  const preview=projections.get(value),chart=value.previewConic;
  const hidden=(displayReason:string):ConstructionResult=>({status:'valid',value,display:null,displayReason});
  const {rank,affineRank,axes:[i,j,w]}=value.conic!;
  if(w!==3)return hidden('only-at-infinity');
  if(!preview&&!chart)return hidden([...(value.plane??[]),...(value.coefficients??[])].some(z=>typeof z!=='string'&&z[1]!=='0')?'non-real':'out-of-display-range');
  if(preview&&!preview.every(Number.isFinite))return hidden('out-of-display-range');
  const k=3-i-j,plane=preview?.slice(0,4)??[],q=preview?.slice(4)??[];
  const vertices:number[]=[],indices:number[]=[];
  // Clip the visible portions of each branch separately. Never interpolate
  // across an asymptote or through the projective line at infinity.
  function segment(p:V,r:V){
    if(!p.every(Number.isFinite)||!r.every(Number.isFinite))return;
    let lo=0,hi=1;
    for(let t=0;t<3;t++){
      const d=r[t]-p[t];
      if(!d){if(Math.abs(p[t])>radius)return;continue;}
      const u=(-radius-p[t])/d,v=(radius-p[t])/d;
      lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
      if(lo>=hi)return;
    }
    const index=vertices.length/3;
    for(const t of [lo,hi])for(let axis=0;axis<3;axis++)vertices.push(p[axis]+t*(r[axis]-p[axis]));
    indices.push(index,index+1);
  }
  // Diagonalize the binary quadratic part in the plane's coordinate chart.
  // Numeric constructions already supply a principal coordinate chart.
  const {a,b,c,d,e,f}=chart?{...chart,b:0,d:0}:
    {a:q[i],b:q[i===0?j+3:7]/2,c:q[j],d:q[[6,8,9][i]]/2,e:q[[6,8,9][j]]/2,f:q[3]};
  const theta=chart?0:Math.atan2(2*b,a-c)/2+(a+c<0?Math.PI/2:0);
  const co=Math.cos(theta),si=Math.sin(theta);
  const l=a*co*co+2*b*co*si+c*si*si,m=a*si*si-2*b*co*si+c*co*co;
  const du=d*co+e*si,dv=e*co-d*si;
  const limit=chart?(Math.sqrt(3)*radius+Math.hypot(...chart.origin))/chart.scale:Math.SQRT2*radius;
  function lift(u:number,v:number,w=1):V{
    if(chart)return liftChart(chart,u,v,w);
    const p:V=[0,0,0];
    p[i]=co*u-si*v;p[j]=si*u+co*v;
    p[k]=-(plane[i]*p[i]+plane[j]*p[j]+plane[3]*w)/plane[k];
    return p;
  }
  function sample(begin:number,end:number,point:(t:number)=>V,hits:(axis:number,edge:number)=>number[]){
    if(!Number.isFinite(begin)||!Number.isFinite(end)||!(begin<end))return;
    const cuts=[begin,end];
    for(let axis=0;axis<3;axis++)for(const edge of [-radius,radius]){
      for(const t of hits(axis,edge))if(t>begin&&t<end)cuts.push(t);
    }
    cuts.sort((a,b)=>a-b);
    const visible:[number,number][]=[];
    let total=0;
    for(let n=1;n<cuts.length;n++){
      const lo=cuts[n-1],hi=cuts[n];
      // Between consecutive face crossings each coordinate stays on the
      // same side of both bounds. Test the arc, never its endpoint chord.
      if(lo<hi&&point((lo+hi)/2).every(x=>Math.abs(x)<=radius)){
        visible.push([lo,hi]);total+=hi-lo;
      }
    }
    for(const [lo,hi] of visible){
      const count=Math.max(8,Math.ceil(steps*(hi-lo)/total));
      // Test each visible analytic arc independently. Use distance to
      // the chord rather than parameter speed on unbounded conics.
      const tolerance=4e-5*(192/steps)**2;
      function arc(a:number,b:number,p:V,r:V,depth:number){
        const t=(a+b)/2,m=point(t);
        const x=r[0]-p[0],y=r[1]-p[1],z=r[2]-p[2];
        const u=m[0]-p[0],v=m[1]-p[1],w=m[2]-p[2];
        const h=Math.max(0,Math.min(1,(x*u+y*v+z*w)/(x*x+y*y+z*z||1)));
        const error=Math.hypot(u-h*x,v-h*y,w-h*z);
        if(depth<5&&error>tolerance){
          arc(a,t,p,m,depth+1);
          arc(t,b,m,r,depth+1);
        }else segment(p,r);
      }
      let a=lo,p=point(a);
      for(let s=1;s<=count;s++){
        const b=s===count?hi:lo+(hi-lo)*s/count,r=point(b);
        arc(a,b,p,r,0);
        a=b;p=r;
      }
    }
  }
  let isolated:DisplayVector3|undefined;
  const u=-du/l,v=-dv/m;
  if(affineRank===0){
    if(rank===1)return hidden('only-at-infinity');
    const point=Math.abs(du)>Math.abs(dv)?(t:number)=>lift(-(f/2+dv*t)/du,t):(t:number)=>lift(t,-(f/2+du*t)/dv);
    segment(point(-limit),point(limit));
  }else if(affineRank===1){
    if(rank===3){
      const a=lift(0,-l/(2*dv),0),b=lift(1,-du/dv,0),c=lift(0,-f/(2*dv));
      sample(-limit,limit,t=>lift(t,-((l*t+2*du)*t+f)/(2*dv)),
        (axis,edge)=>quadraticHits(a[axis],b[axis],c[axis]-edge));
    }
    else{
      const delta=rank===1?0:Math.sqrt(u*u-f/l);
      for(const t of new Set([u-delta,u+delta]))segment(lift(t,-limit),lift(t,limit));
    }
  }else if(rank===2){
    if(l*m>0)isolated=lift(u,v);
    else for(const slope of [Math.sqrt(-m/l),-Math.sqrt(-m/l)]){
      const line=(t:number)=>lift(u+(t-v)*slope,t);
      segment(line(-limit),line(limit));
    }
  }else{
    const level=-(f+du*u+dv*v);
    const x=level/l,y=level/m,center=lift(u,v);
    if(x>0&&y>0){
      const rx=Math.sqrt(x),ry=Math.sqrt(y),a=lift(rx,0,0),b=lift(0,ry,0);
      sample(0,2*Math.PI,t=>lift(u+rx*Math.cos(t),v+ry*Math.sin(t)),
        (axis,edge)=>ellipseHits(a[axis],b[axis],center[axis]-edge));
    }
    else if(x*y<0){
      const horizontal=x>0,major=Math.sqrt(Math.max(x,y)),minor=Math.sqrt(-Math.min(x,y));
      const offset=horizontal?v:u,b=horizontal?lift(0,minor,0):lift(minor,0,0);
      for(const sign of [-1,1]){
        const a=horizontal?lift(sign*major,0,0):lift(0,sign*major,0);
        // In z = exp(t), a cosh(t) + b sinh(t) + c = 0 is quadratic.
        sample(Math.asinh((-limit-offset)/minor),Math.asinh((limit-offset)/minor),t=>{
          const along=sign*major*Math.cosh(t),across=minor*Math.sinh(t);
          return horizontal?lift(u+along,v+across):lift(u+across,v+along);
        },(axis,edge)=>quadraticHits(a[axis]+b[axis],2*(center[axis]-edge),a[axis]-b[axis]).filter(z=>z>0).map(Math.log));
      }
    }
  }
  if(isolated?.every(x=>Math.abs(x)<=radius))return {status:'valid',value,display:[isolated]};
  return indices.length?{status:'valid',value,display:[],sampledMap:{vertices,indices,normals:[]}}:hidden('显示范围内没有可绘制的实分支');
}
