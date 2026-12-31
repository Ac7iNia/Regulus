import {OrthographicCamera,Triangle,Vector3,Vector4,WebGLCoordinateSystem,type PerspectiveCamera} from 'three/webgpu';
import {insideClips,type DisplayFace,type DisplayMap,type DisplaySphere,type DisplayVector3} from '@projective3d/contracts';
import type {Sheet} from './pointVisibility.ts';
import type {Crop} from './publication';
import {clipPolygon,facePolygon} from './planePatch.ts';
import {sharedContours,type CoverageBox} from './publicationContours.ts';
import {planarCoverage,type PlaneCoverage} from './publicationPlanarCoverage.ts';
import {integers} from './publicationPlanes.ts';
import {polynomialBounds,type AreaSample} from './publicationPolynomialBounds.ts';
import {cubicGenerators} from './polynomial-ray.ts';

type Camera=OrthographicCamera|PerspectiveCamera;
type XY=[number,number];
type Test=(...box:CoverageBox)=>boolean;
type Stack=(x:number,y:number,register:boolean,recheck?:boolean)=>number[];
export type CoverageIssue={objectId:string,bounds:CoverageBox,reason:string};

// For an unclipped sphere the entire footprint is an ellipse. In camera
// coordinates its centre is d*u/(d²-r²) and its shape matrix is
// r²/(d²-r²) (I + uuᵀ/(d²-r²)). Use its positive square root so off-axis
// perspective, asymmetric frusta and non-square output pixels all work.
function ellipse(s:DisplaySphere,camera:Camera,width:number,height:number,crop:Crop,limit:number,
  tolerance:number,stack:Stack){
  const r=s.radius;
  if(s.clip?.length||s.center.some(x=>Math.abs(x)+r>Math.min(limit,s.bounds??Infinity)))return;
  const center=new Vector3(...s.center).applyMatrix4(camera.matrixWorldInverse);
  const {x,y}=center,d=-center.z;
  if(!(r>0&&d-r>camera.near&&d+r<camera.far))return;
  const perspective=!(camera instanceof OrthographicCamera);
  const q=perspective?Math.sqrt((d-r)*(d+r)):1;
  const h=Math.hypot(x,y,q),gain=perspective?1/(q*(q+h)):0;
  if(perspective){center.x*=d*d/(q*q);center.y*=d*d/(q*q);}
  center.applyMatrix4(camera.projectionMatrix);
  const cx=(1+center.x)*width/2-crop.left,cy=(1-center.y)*height/2-crop.top;
  const fx=width*camera.projectionMatrix.elements[0]/2,fy=-height*camera.projectionMatrix.elements[5]/2;
  // The second derivative norm bounds the whole chord and the reverse
  // interpolation error, not just the sampled midpoint.
  const major=Math.max(Math.abs(fx),Math.abs(fy))*r/q*(perspective?h/q:1);
  const count=4*Math.max(4,Math.ceil(Math.PI/4*Math.sqrt(major/(2*tolerance))));
  if(!Number.isFinite(count)||count>65536)return;
  let poly=Array.from({length:count},(_,i)=>{
    const t=2*Math.PI*i/count,u=Math.cos(t),v=Math.sin(t),dot=gain*(x*u+y*v);
    return new Vector3(cx+fx*r/q*(u+x*dot),cy+fy*r/q*(v+y*dot),0);
  });
  for(const axis of [0,1]){
    const high=axis?crop.height:crop.width;
    poly=clipPolygon(poly,p=>p.getComponent(axis));
    poly=clipPolygon(poly,p=>high-p.getComponent(axis));
  }
  const result=new Map<number,XY[][]>();
  // A thin crescent can lie between an inscribed chord and the true conic.
  if(poly.length<3)return;
  const interior=poly.reduce((sum,p)=>sum.add(p),new Vector3()).divideScalar(poly.length);
  const path=poly.map((p):XY=>[Math.max(0,Math.min(crop.width,p.x)),Math.max(0,Math.min(crop.height,p.y))]);
  for(const key of stack(interior.x,interior.y,true))result.set(key,[path]);
  return result;
}

// A publication ray is B + tD in homogeneous world coordinates, with t
// measured along the camera axis. Only one of B,D varies across the crop.
function rayBundle(camera:Camera,width:number,height:number,crop:Crop){
  const near=camera.coordinateSystem===WebGLCoordinateSystem?-1:0;
  const forward=new Vector3().setFromMatrixColumn(camera.matrixWorld,2).negate();
  return (u:number,v:number)=>{
    const x=(2*crop.left+(u+1)*crop.width)/width-1,y=1-(2*crop.top+(v+1)*crop.height)/height;
    const p=new Vector3(x,y,near).unproject(camera);
    const [o,d]=camera instanceof OrthographicCamera?
      [p.addScaledVector(forward,-camera.near),forward]:[camera.position,p.sub(camera.position).divideScalar(camera.near)];
    return [new Vector4(o.x,o.y,o.z,1),new Vector4(d.x,d.y,d.z,0)] as const;
  };
}
type Bundle=ReturnType<typeof rayBundle>;
type Field=(o:Vector4,d:Vector4)=>number;
// Fit a quadratic on normalized page coordinates. A centred Taylor interval
// encloses all edge and interior extrema, including even-order contacts.
function conic(bundle:Bundle,f:Field,crop:Crop,tolerance:number,linear=false){
  const at=(u:number,v:number)=>f(...bundle(u,v));
  const c=at(0,0),xp=at(1,0),xm=at(-1,0),yp=at(0,1),ym=at(0,-1);
  const x=(xp-xm)/2,y=(yp-ym)/2;
  const xx=linear?0:(xp+xm)/2-c,yy=linear?0:(yp+ym)/2-c,xy=linear?0:at(1,1)-xp-yp+c;
  const sx=2/crop.width,sy=2/crop.height;
  const curvature=2*Math.max(Math.abs(xx*sx*sx),Math.abs(yy*sy*sy))+Math.abs(xy*sx*sy);
  const guard=512*Number.EPSILON*(Math.abs(c)+Math.abs(x)+Math.abs(y)+Math.abs(xx)+Math.abs(xy)+Math.abs(yy));
  return (x0:number,y0:number,x1:number,y1:number)=>{
    const i=(x1-x0)/2,j=(y1-y0)/2,sz=2*Math.max(i,j);
    const u=sx*(x0+i)-1,v=sy*(y0+j)-1;
    const center=c+u*(x+xx*u+xy*v)+v*(y+yy*v);
    const dx=(x+2*xx*u+xy*v)*sx,dy=(y+2*yy*v+xy*u)*sy;
    const range=Math.abs(dx*i)+Math.abs(dy*j)+Math.abs(xx*(sx*i)**2)+
      Math.abs(xy*sx*sy*i*j)+Math.abs(yy*(sy*j)**2)+guard;
    if(center < -range)return -1;
    if(center > range||!curvature&&!dx&&!dy)return 1;
    // Very small components and singular contacts need smaller cells than
    // regular arcs. No fixed global lattice sets the discovery threshold.
    const slope=Math.max(0,Math.hypot(dx,dy)-curvature*Math.hypot(i,j));
    const step=curvature?Math.sqrt(2*tolerance*slope/curvature):Infinity;
    return sz>Math.max(tolerance,Math.min(Math.sqrt(256*tolerance),step))?0:1;
  };
}
function quadratic(c:readonly number[],p:Vector4,q:Vector4){
  return c[0]*p.x*q.x+c[1]*p.y*q.y+c[2]*p.z*q.z+c[3]*p.w*q.w+
    .5*(c[4]*(p.x*q.y+p.y*q.x)+c[5]*(p.x*q.z+p.z*q.x)+c[6]*(p.x*q.w+p.w*q.x)+
    c[7]*(p.y*q.z+p.z*q.y)+c[8]*(p.y*q.w+p.w*q.y)+c[9]*(p.z*q.w+p.w*q.z));
}
function sphereForm(center:DisplayVector3,r:number){
  const [x,y,z]=center;
  return [1,1,1,x*x+y*y+z*z-r*r,0,0,-2*x,0,-2*y,-2*z];
}
function planeForm(f:DisplayFace){
  const [a,b,c]=f.vertices.map(p=>new Vector3(...p));
  const n=b.sub(a).cross(c.sub(a)).normalize();
  return new Vector4(n.x,n.y,n.z,-n.dot(a));
}
// A plane tangent to a cone can meet it along an entire generator.
// Applying the ordinary curvature test to that double line subdivides
// every cell along it down to the singular-contact pitch. The face can
// only swap depth with the quadric where its restriction changes sign.
// Check all principal minors of 2 Q on the homogeneous face basis using
// the exact display doubles. Even a very thin secant must still be tested.
function oneSided(c:bigint[],face:DisplayFace){
  const [xx,yy,zz,ww,xy,xz,xw,yz,yw,zw]=c;
  const [a,b,d]=face.vertices;
  const coords=integers([...a,...b,...d,1]);
  const [u,v,w]=[0,3,6].map(i=>[coords[i],coords[i+1],coords[i+2],coords[9]]);
  function pair([x,y,z,t]:bigint[],[p,q,r,s]:bigint[]){
    return 2n*(xx*x*p+yy*y*q+zz*z*r+ww*t*s)+xy*(x*q+y*p)+xz*(x*r+z*p)+xw*(x*s+t*p)+
      yz*(y*r+z*q)+yw*(y*s+t*q)+zw*(z*s+t*r);
  }
  const A=pair(u,u),B=pair(v,v),C=pair(w,w);
  if(!A&&!B&&!C)return false; // A whole plane component needs separate handling.
  const sign=A<0n||B<0n||C<0n?-1n:1n;
  if(A*sign<0n||B*sign<0n||C*sign<0n)return false;
  const D=pair(u,v),E=pair(u,w),F=pair(v,w);
  if(A*B<D*D||A*C<E*E||B*C<F*F)return false;
  return sign*(A*B*C+2n*D*E*F-A*F*F-B*E*E-C*D*D)>=0n;
}
function axisPlane(k:number,value:number){
  return new Vector4(0,0,0,-value).setComponent(k,1);
}
function quadricTest(c:readonly number[],bundle:Bundle,camera:Camera,crop:Crop,tolerance:number,
  planes:Vector4[]):Test{
  const fit=(f:Field)=>conic(bundle,f,crop,tolerance);
  const disc=fit((o,d)=>quadratic(c,o,d)**2-quadratic(c,o,o)*quadratic(c,d,d));
  const cuts=[camera.near,camera.far].map(t=>fit((o,d)=>{
    const p=o.clone().addScaledVector(d,t);
    return quadratic(c,p,p);
  }));
  // Homogeneous intersections need no division by n.D. This also covers
  // the linear limit of a quadratic and parallel, unbounded directions.
  const parallel=camera instanceof OrthographicCamera,constant=bundle(0,0)[parallel?1:0];
  for(const plane of planes){
    // When an orthographic direction lies in the cut, or the cut goes
    // through the eye, F((n.D)O-(n.O)D) reduces to a constant times the
    // square of one projected line. Its zero gradient along the whole
    // line would force the singular-contact pitch even on a large page.
    // Verify exact incidence of the snapshot doubles. A near-parallel
    // cut still needs the full conic, including both close branches.
    const v=integers([...plane.toArray(),...constant.toArray()]);
    if(v[0]*v[4]+v[1]*v[5]+v[2]*v[6]+v[3]*v[7]===0n){
      cuts.push(conic(bundle,(o,d)=>plane.dot(parallel?o:d),crop,tolerance,true));
    }else cuts.push(fit((o,d)=>{
      const p=o.clone().multiplyScalar(plane.dot(d)).addScaledVector(d,-plane.dot(o));
      return quadratic(c,p,p);
    }));
  }
  return (...box)=>{
    const state=disc(...box);
    return state===0||state>0&&cuts.some(cut=>cut(...box)===0);
  };
}

type Edge={a:Vector3,b:Vector3,pitch:number};
function projected(p:Vector3,camera:Camera,width:number,height:number,crop:Crop){
  const depth=camera.matrixWorldInverse.elements;
  const z=-(depth[2]*p.x+depth[6]*p.y+depth[10]*p.z+depth[14]);
  if(z<=0&&!(camera instanceof OrthographicCamera))return new Vector3(0,0,z);
  const q=p.clone().project(camera);
  return q.set((1+q.x)*width/2-crop.left,(1-q.y)*height/2-crop.top,z);
}
function projectPolygon(poly:Vector3[],camera:Camera,width:number,height:number,crop:Crop){
  const e=camera.matrixWorldInverse.elements;
  const depth=(p:Vector3)=>-(e[2]*p.x+e[6]*p.y+e[10]*p.z+e[14]);
  // Clip in world space before any perspective division.
  poly=clipPolygon(poly,p=>depth(p)-camera.near);
  poly=clipPolygon(poly,p=>camera.far-depth(p));
  return poly.map(p=>projected(p,camera,width,height,crop));
}
function borders(poly:Vector3[],tolerance:number){
  if(poly.length<3)return [];
  const a=poly[0];
  let area=0,span=0;
  for(let i=0;i<poly.length;i++){
    const b=poly[i],c=poly[(i+1)%poly.length];
    area+=(b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
    span=Math.max(span,Math.hypot(c.x-b.x,c.y-b.y));
  }
  if(!area||!span)return [];
  const pitch=Math.max(tolerance,Math.min(Math.sqrt(64*tolerance),.5*Math.abs(area)/span));
  return poly.map((b,i)=>({a:poly[(i+1)%poly.length],b,pitch}));
}
// Broad phase by projected boxes, then the supporting line of each edge.
// No pixel-centre test is used to reject narrow or back-facing triangles.
function edgeIndex(edges:Edge[],crop:Crop):Test{
  edges=edges.filter(({a,b})=>Math.max(a.x,b.x)>0&&Math.max(a.y,b.y)>0&&
    Math.min(a.x,b.x)<crop.width&&Math.min(a.y,b.y)<crop.height);
  function index(edges:Edge[]):Test{
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(const {a,b} of edges){
      left=Math.min(left,a.x,b.x);right=Math.max(right,a.x,b.x);
      top=Math.min(top,a.y,b.y);bottom=Math.max(bottom,a.y,b.y);
    }
    let children:Test[]|undefined;
    if(edges.length>16){
      const axis=right-left>bottom-top?'x':'y',m=edges.length>>>1;
      edges.sort((p,q)=>p.a[axis]+p.b[axis]-q.a[axis]-q.b[axis]);
      children=[index(edges.slice(0,m)),index(edges.slice(m))];
    }
    return (x0,y0,x1,y1)=>{
      if(x1<left||x0>right||y1<top||y0>bottom)return false;
      if(children)return children.some(child=>child(x0,y0,x1,y1));
      const w=x1-x0,h=y1-y0;
      for(const {a,b,pitch} of edges){
        if(Math.max(w,h)<=pitch||x1<Math.min(a.x,b.x)||x0>Math.max(a.x,b.x)||
          y1<Math.min(a.y,b.y)||y0>Math.max(a.y,b.y))continue;
        const dx=b.x-a.x,dy=b.y-a.y;
        if(Math.abs((x0+x1-2*a.x)*dy-(y0+y1-2*a.y)*dx)<=w*Math.abs(dy)+h*Math.abs(dx))return true;
      }
      return false;
    };
  }
  return index(edges);
}
function polygonTest(poly:Vector3[],camera:Camera,width:number,height:number,crop:Crop,tolerance:number){
  return edgeIndex(borders(projectPolygon(poly,camera,width,height,crop),tolerance),crop);
}
function meshTest(m:DisplayMap,camera:Camera,width:number,height:number,crop:Crop,radius:number,tolerance:number){
  const n=m.vertices.length/3,world=(i:number)=>new Vector3().fromArray(m.vertices,3*i);
  const cut=m.cut;
  const outside=new Uint8Array(n);
  const points=Array.from({length:n},(_,i)=>{
    const p=world(i);
    outside[i]=Number(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))>radius||
      !insideClips(p.toArray(),m.clip)||!!cut&&cut.side*(p.getComponent(cut.axis)-cut.offset)<0);
    return projected(p,camera,width,height,crop);
  });
  const boundary=new Map<number,Edge>(),clipped:Edge[]=[];
  const masks=m.clip??[];
  const hasInterior=!m.polynomial&&masks.some(c=>c.shape==='sphere'&&c.outside===false);
  const holes=m.polynomial?[]:masks.flatMap(c=>c.shape==='sphere'&&c.outside?
    [{center:new Vector3(...c.center),r2:c.radius**2,clip:masks.map(p=>p===c?{...c,outside:undefined}:p)}]:[]);
  const triangle=new Triangle(),nearest=new Vector3();
  function indexCap(cap:Vector3[]){
    const disk=projectPolygon(cap,camera,width,height,crop);
    if(disk.length<3)return;
    const x=disk.map(p=>p.x),y=disk.map(p=>p.y);
    const diameter=Math.min(Math.max(...x)-Math.min(...x),Math.max(...y)-Math.min(...y));
    const pitch=Math.max(tolerance,Math.sqrt(2*tolerance*diameter));
    for(const edge of borders(disk,tolerance))clipped.push({...edge,pitch:Math.min(pitch,edge.pitch)});
  }
  triangles:for(let k=0;k+2<m.indices.length;k+=3){
    const i=m.indices[k],j=m.indices[k+1],l=m.indices[k+2],a=points[i],b=points[j],c=points[l];
    if(Math.max(a.z,b.z,c.z)<camera.near||Math.min(a.z,b.z,c.z)>camera.far)continue;
    if(holes.length){
      const {a,b,c}=triangle;
      a.fromArray(m.vertices,3*i);b.fromArray(m.vertices,3*j);c.fromArray(m.vertices,3*l);
      // Exterior masks can punch a disk entirely inside a facet, without
      // any edge or vertex changing side. Index the removed cap as well.
      for(const {center,r2,clip} of holes){
        if(Math.max(a.distanceToSquared(center),b.distanceToSquared(center),c.distanceToSquared(center))<r2)continue triangles;
        if(triangle.closestPointToPoint(center,nearest).distanceToSquared(center)>=r2)continue;
        let cap=facePolygon({id:m.id,vertices:[a.toArray(),b.toArray(),c.toArray()],clip},radius);
        if(cut)cap=clipPolygon(cap,p=>cut.side*(p.getComponent(cut.axis)-cut.offset));
        indexCap(cap);
      }
    }
    if(Math.min(a.z,b.z,c.z)<camera.near||Math.max(a.z,b.z,c.z)>camera.far||outside[i]||outside[j]||outside[l]){
      let poly=facePolygon({id:m.id,vertices:[world(i).toArray(),world(j).toArray(),world(l).toArray()],clip:m.clip},radius);
      if(cut)poly=clipPolygon(poly,p=>cut.side*(p.getComponent(cut.axis)-cut.offset));
      if(hasInterior){indexCap(poly);continue;}
      const edges=borders(projectPolygon(poly,camera,width,height,crop),tolerance);
      // For an implicit map an arbitrarily thin remnant of a clipped
      // preview triangle is not a geometric component. Use the same
      // discovery spacing as its other facets. Clip surfaces are tested
      // independently and visibility transitions use the original roots.
      if(m.polynomial)for(const e of edges)e.pitch=Math.sqrt(256*tolerance);
      clipped.push(...edges);
      continue;
    }
    const area=(b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
    if(!area)continue;
    // A common indexed edge is internal only if the projected triangles
    // lie on opposite sides. Retain silhouette folds, seams and hole rims.
    const regular=Math.sqrt((m.polynomial?256:32)*tolerance);
    function edge(i:number,j:number){
      const id=Math.min(i,j)*n+Math.max(i,j);
      const a=points[area>0?i:j],b=points[area>0?j:i];
      const other=boundary.get(id);
      if(other?.b===a)boundary.delete(id);
      else{
        // Open rims can be smaller than a pixel. Shared folds need not
        // resolve the vanishing thickness of their individual facets.
        const span=Math.hypot(a.x-b.x,a.y-b.y);
        const pitch=other||m.polynomial?regular:Math.max(tolerance,Math.min(regular,span/2,.5*Math.abs(area)/span));
        boundary.set(id,{a,b,pitch});
      }
    }
    edge(i,j);edge(j,l);edge(l,i);
  }
  return edgeIndex([...boundary.values(),...clipped],crop);
}

type Terms=NonNullable<DisplayMap['polynomial']>;
function quadraticTerms(terms:Terms){
  const indices=['200','020','002','000','110','101','100','011','010','001'];
  const c=indices.map(()=>0);
  for(const t of terms){
    const i=indices.indexOf(t.powers.slice(0,3).join(''));
    if(i===-1)return;
    c[i]+=t.c;
  }
  return c;
}

// Range of the sparse original world polynomial on a box. Account for the
// interior minimum of an even power, including when both endpoints agree.
function possible(terms:Terms,levels:number[],lo:number[],hi:number[]){
  let lower=0,upper=0,scale=0,degree=0;
  for(const {powers,c} of terms){
    let a=c,b=c;
    for(let i=0;i<3;i++){
      const n=powers[i];
      if(!n)continue;
      degree=Math.max(n,degree);
      const l=lo[i]**n,h=hi[i]**n;
      const x=n%2===0&&lo[i]<0&&hi[i]>0?0:Math.min(l,h),y=Math.max(l,h);
      const ax=a*x,bx=b*x,ay=a*y,by=b*y;
      a=Math.min(ax,bx,ay,by);b=Math.max(ax,bx,ay,by);
    }
    lower+=a;upper+=b;scale+=Math.max(Math.abs(a),Math.abs(b));
  }
  if(!Number.isFinite(scale))return true;
  const guard=32*Number.EPSILON*(terms.length+3*degree)*scale;
  return levels.some(k=>lower-guard<=k&&upper+guard>=k);
}

function polynomialTest(m:DisplayMap,bundle:Bundle,camera:Camera,crop:Crop,limit:number,tolerance:number,
  planes:Vector4[],unresolved:(box:CoverageBox)=>void,faces:DisplayFace[],width:number,height:number,lighting:boolean,
  register?:(sample:AreaSample)=>void):Test{
  const radius=Math.min(limit,m.samplingRadius??m.bounds??4);
  const layers=m.rayLayers,terms=layers?.terms??m.polynomial!,levels=layers?.levels.map(l=>l.value)??[0];
  const center=layers?.center??[0,0,0];
  if(!Number.isFinite(radius)||!terms.length||!levels.length){
    unresolved([0,0,crop.width,crop.height]);return ()=>false;
  }
  const c=quadraticTerms(terms);
  // A bound sphere can cut a tiny cap away from both silhouettes.
  // Use the surface/sphere resultant even if this particular formula
  // simplifies to a plane or quadric.
  if(c&&!m.clip?.some(c=>c.shape==='sphere'&&c.outside!==undefined)){
    const local:Bundle=(x,y)=>{
      const [o,d]=bundle(x,y);
      o.x-=center[0];o.y-=center[1];o.z-=center[2];return [o,d];
    };
    if(radius!==limit)for(let k=0;k<3;k++)for(const sign of [-1,1])planes.push(axisPlane(k,sign*radius));
    const shifted=planes.map(p=>new Vector4(p.x,p.y,p.z,p.w+p.x*center[0]+p.y*center[1]+p.z*center[2]));
    const tests=levels.map(value=>{
      const q=c.slice();q[3]-=value;
      return quadricTest(q,local,camera,crop,tolerance,shifted);
    });
    return (...box)=>tests.some(test=>test(...box));
  }
  // A sheet that covers a whole cell need not have a contour there.
  // A simple ray root can appear or vanish only at a multiple root or
  // a clipping boundary. Keep the slab fallback for unsupported cases.
  const spheres=m.clip?.flatMap(c=>c.shape==='sphere'?[c]:[])??[];
  const cuts=planes.slice();
  if(radius!==limit)for(let k=0;k<3;k++)for(const sign of [-1,1])cuts.push(axisPlane(k,sign*radius));
  // The first planes describe the other finite faces. Their order can
  // change only over the projected support. Clip at the eye before
  // projection and keep unbounded or uncertain supports unrestricted.
  const domains=faces.map((f):CoverageBox|undefined=>{
    if(f.region&&f.region!=='patch')return;
    const poly=projectPolygon(f.vertices.map(x=>new Vector3(...x)),camera,width,height,crop);
    if(!poly.length||poly.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))return;
    const x=poly.map(p=>p.x),y=poly.map(p=>p.y);
    return [Math.min(...x)-tolerance,Math.min(...y)-tolerance,Math.max(...x)+tolerance,Math.max(...y)+tolerance];
  });
  // Lighting also uses the shared grid for one-sided normal samples at
  // folds. Preserve those extra neighbours regardless of lighting quality.
  const test=polynomialBounds(terms,levels,center,bundle,cuts,camera.near,camera.far,crop.width,crop.height,tolerance,
    domains,!!layers,spheres,!lighting,register);
  if(test)return test;
  // Subdivide the depth interval of a ray bundle, not just the four
  // boundary rays. Each coordinate is multi-affine on the frustum slab,
  // so its range is enclosed by the eight corners before world clipping.
  const eye=camera.matrixWorldInverse.elements;
  const extent=radius*(Math.abs(eye[2])+Math.abs(eye[6])+Math.abs(eye[10]));
  const near=Math.max(camera.near,-eye[14]-extent),far=Math.min(camera.far,-eye[14]+extent);
  function intersects([x0,y0,x1,y1]:CoverageBox){
    if(near>=far)return false;
    const rays=[x0,x1].flatMap(x=>[y0,y1].map(y=>bundle(2*x/crop.width-1,2*y/crop.height-1)));
    const size=Math.max(x1-x0,y1-y0);
    function slab(a:number,b:number,depth:number):boolean{
      const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
      for(const [o,d] of rays)for(let i=0;i<3;i++){
        const u=o.getComponent(i),v=d.getComponent(i);
        lo[i]=Math.min(lo[i],u+a*v,u+b*v);hi[i]=Math.max(hi[i],u+a*v,u+b*v);
      }
      for(let i=0;i<3;i++){
        const guard=64*Number.EPSILON*Math.max(radius,Math.abs(a),Math.abs(b),Math.abs(lo[i]),Math.abs(hi[i]));
        lo[i]=Math.max(-radius,lo[i]-guard);hi[i]=Math.min(radius,hi[i]+guard);
        if(m.cut?.axis===i){
          if(m.cut.side>0)lo[i]=Math.max(lo[i],m.cut.offset);
          else hi[i]=Math.min(hi[i],m.cut.offset);
        }
        if(lo[i]>hi[i])return false;
        lo[i]-=center[i];hi[i]-=center[i];
      }
      if(!possible(terms,levels,lo,hi))return false;
      if(depth===12||b-a<radius*size/Math.max(crop.width,crop.height))return true;
      const mid=(a+b)/2;
      return slab(a,mid,depth+1)||slab(mid,b,depth+1);
    }
    return slab(near,far,0);
  }
  // Breadth-first: a tiny disconnected component can spend the remaining
  // work on its own cells. A broad unresolved surface cannot consume the
  // whole budget before the opposite corner of the page is inspected.
  const levelsToSplit:Set<number>[]=[];
  const address=(l:number,t:number,d:number)=>Math.round(l*2**d/crop.width)+2**23*Math.round(t*2**d/crop.height);
  let boxes:CoverageBox[]=[[0,0,crop.width,crop.height]];
  for(let d=0;boxes.length;d++){
    const active=boxes.filter(intersects);
    if(active.length>=2048||Math.max(crop.width,crop.height)/2**d<=4*tolerance||d>=20){
      for(const box of active)unresolved(box);
      break;
    }
    levelsToSplit.push(new Set(active.map(([l,t])=>address(l,t,d))));
    boxes=[];
    for(const [l,t,r,b] of active){
      const x=(l+r)/2,y=(t+b)/2;
      boxes.push([l,t,x,y],[x,t,r,y],[x,y,r,b],[l,y,x,b]);
    }
  }
  return (l,t,r)=>{
    const d=Math.round(Math.log2(crop.width/(r-l)));
    return !!levelsToSplit[d]?.has(address(l,t,d));
  };
}

export function publicationCoverage(sheets:Sheet[],camera:Camera,width:number,height:number,crop:Crop,limit:number,
  outputScale:number,stack:Stack,diagnose?:(issue:CoverageIssue)=>void,balanced=false,planar?:PlaneCoverage,
  pool?:import('./publicationContours.ts').ContourPool,lighting=false){
  if(planar){
    const direct=planarCoverage(planar,camera,width,height,crop,limit);
    if(direct)return direct;
  }
  // Reference pixels on the printed page. This only adjusts contour
  // discovery for polynomial drawings, never the polynomial root solver.
  // Near a singular generator the incident folds can bound a thin
  // wedge. Keep full contour accuracy for the one-sided light probes.
  const singular=lighting&&sheets.some(s=>'indices' in s&&!s.rayLayers&&s.polynomial?.length&&cubicGenerators(s.polynomial).length);
  const compact=balanced&&!singular&&sheets.some(s=>'indices' in s&&s.polynomial?.length);
  const tolerance=(compact?.09:.035)/outputScale;
  if(sheets.length===1&&'center' in sheets[0]){
    const direct=ellipse(sheets[0],camera,width,height,crop,limit,.012/outputScale,stack);
    if(direct)return direct;
  }
  const tests:Test[]=[],bundle=rayBundle(camera,width,height,crop);
  let interior:AreaSample|undefined;
  const pending=new Map<Sheet,CoverageBox>();
  const faces=sheets.filter((s):s is DisplayFace=>'vertices' in s&&!('indices' in s));
  const forms=faces.map(planeForm);
  for(const s of sheets){
    const planes=forms.slice(),radius=Math.min(limit,s.bounds??Infinity);
    if(Number.isFinite(radius))for(let k=0;k<3;k++)for(const sign of [-1,1])planes.push(axisPlane(k,sign*radius));
    if('cut' in s&&s.cut)planes.push(axisPlane(s.cut.axis,s.cut.offset));
    for(const clip of s.clip??[]){
      if(clip.shape==='box'){
        for(let k=0;k<3;k++)for(const sign of [-1,1])planes.push(axisPlane(k,clip.center[k]+sign*clip.radius));
      }else if(clip.shape==='plane')planes.push(new Vector4(...clip.normal,-clip.offset));
      else tests.push(quadricTest(sphereForm(clip.center,clip.radius),bundle,camera,crop,tolerance,planes));
    }
    if('coefficients' in s||'center' in s){
      const c='center' in s?sphereForm(s.center,s.radius):s.coefficients;
      if('center' in s)for(const other of sheets)if('center' in other&&other!==s){
        const b=sphereForm(other.center,other.radius);
        planes.push(new Vector4(c[6]-b[6],c[8]-b[8],c[9]-b[9],c[3]-b[3]));
      }
      // Only prune order tests. Genuine cuts, silhouettes, face edges and
      // all per-ray hit tests remain active, including the contact itself.
      const q='coefficients' in s&&faces.length?integers(c):undefined;
      const cuts=q?planes.filter((_,i)=>i>=faces.length||!oneSided(q,faces[i])):planes;
      tests.push(quadricTest(c,bundle,camera,crop,tolerance,cuts));
    }else if('indices' in s){
      if(s.polynomial)tests.push(polynomialTest(s,bundle,camera,crop,radius,tolerance,planes,box=>{
        const b=pending.get(s)??box;
        pending.set(s,[Math.min(b[0],box[0]),Math.min(b[1],box[1]),Math.max(b[2],box[2]),Math.max(b[3],box[3])]);
      },faces,width,height,lighting,sheets.length===1?sample=>{interior=sample;}:undefined));
      if(s.indices.length)tests.push(meshTest(s,camera,width,height,crop,radius,tolerance));
    }else tests.push(polygonTest(facePolygon(s,limit),camera,width,height,crop,tolerance));
  }
  const sampled=sheets.some(s=>'indices' in s&&!s.polynomial);
  const source=sheets.slice(0,4).map(s=>s.id).join(', ')+(sheets.length>4?' ...':'');
  const result=sharedContours(crop.width,crop.height,(x,y)=>{
    const p=interior?.(x,y);
    return p?stack(p[0],p[1],true):stack(x,y,true);
  },
    (...box)=>tests.some(test=>test(...box)),tolerance,(bounds,reason)=>{
      // The discovery grid is shared. Its failure is not an independent
      // failure on each surface, nor evidence against a particular sheet.
      const message=reason==='budget'?'轮廓细分预算不足':reason==='resolution'?'轮廓分辨率不足':reason;
      if(sheets.length===1)diagnose?.({objectId:sheets[0].id,bounds,reason:message});
      else diagnose?.({objectId:'',bounds,reason:'共享轮廓 ('+source+') '+message});
    },{pool,sampled,analytic:!sampled,source,
      recheck:sheets.length>1?(x,y)=>stack(x,y,true,true):undefined,
      // Bound the breadth-first discovery frontier separately from mesh
      // refinement. More paper pixels permit more silhouette events.
      budget:Math.min(240000,120000+Math.floor(crop.width*crop.height*outputScale**2/400))});
  for(const [s,bounds] of pending)diagnose?.({objectId:s.id,bounds,reason:'高次曲面投影范围未完全排除, 轮廓为采样结果'});
  return result;
}
