import type {GeometryValue as Value} from '@projective3d/contracts';
import type {Projectivities} from './ranges-geometry.ts';
import {pack,requireRange,samples,zero,type Family,type MapPair,type V} from './ranges-math.ts';

const row=(p:readonly V[]):Family=>({kind:'point',p});
const carrier=(r:Projectivities,p:readonly V[])=>r.wedge(p[0],p[1]);
const dual=(r:Projectivities,l:V)=>[l[5],r.neg(l[4]),l[3],l[2],r.neg(l[1]),l[0]];
const dualPencil=(r:Projectivities,h:Family):Family=>({kind:'line',p:h.p.map(l=>dual(r,l))});
const vertex=(r:Projectivities,{p}:Family)=>r.vector(r.meet(r.value('line',p[0]),r.value('line',p[1])));

// Preserve the relative scales of the two coefficients. Independently
// normalizing two joins would change the third and all subsequent images.
function rays(r:Projectivities,p:readonly V[],o:V):Family{
  requireRange(!r.contains(carrier(r,p),o),'线束中心不能在截线上');
  return {kind:'line',p:p.map(x=>r.wedge(o,x))};
}
function planes(r:Projectivities,p:readonly V[],axis:V):Family{
  requireRange(!zero(r.klein(carrier(r,p),axis)),'面束轴线必须与截线异面');
  const basis=r.basis(4);
  return {kind:'plane',p:p.map(x=>basis.map(e=>r.klein(axis,r.wedge(x,e))))};
}

export function projectRow(r:Projectivities,l:Value,v:Value){
  const x=r.vector(v);
  return pack(row(l.points),v.kind==='point'?rays(r,l.points,x):planes(r,l.points,x));
}

export function projectRays(r:Projectivities,k:Value,u:Value,v:Value){
  const x=r.vector(u),y=r.vector(v);
  requireRange(!r.same(x,y),'需要两个不同的线束中心或载面');
  if(u.kind==='point')return pack(rays(r,k.points,x),rays(r,k.points,y));
  // In the dual space the two support planes become vertices. A common
  // primal vertex requires the dual pencils to lie in the same plane.
  const axis=dual(r,r.vector(k));
  requireRange(zero(r.klein(axis,r.wedge(x,y))),'对偶透视轴须与两个载面的交线相交');
  const p=r.value('line',axis).points;
  return pack(dualPencil(r,rays(r,p,x)),dualPencil(r,rays(r,p,y)));
}

export function projectPlanes(r:Projectivities,[k,p,q,u,v]:readonly Value[]){
  const axis=(a:Value,b:Value)=>{
    requireRange(!r.same(r.vector(a),r.vector(b)),'每个面束需要两个不同的平面');
    return r.vector(r.meet(a,b));
  };
  const l=axis(p,q),m=axis(u,v);
  requireRange(!r.same(l,m),'需要两个不同的面束');
  return pack(planes(r,k.points,l),planes(r,k.points,m));
}

export function projectSkewRows(r:Projectivities,k:Value,l:Value,m:Value){
  const x=r.vector(k),a=r.vector(l),b=r.vector(m);
  requireRange(!zero(r.klein(a,b))&&!zero(r.klein(x,a))&&!zero(r.klein(x,b)),'投影轴和两条载线须两两异面');
  // Project along span(k) in the direct sum span(m) + span(k).
  const p=l.points.map(z=>r.at(row(m.points),r.coordinates([...m.points,...k.points],z)));
  return pack(row(l.points),row(p));
}

// Two distinct vertices determine a section from two corresponding pairs.
// Only one ray can coincide. The third mark verifies the entire projectivity,
// including a possible common ray, since projection from each vertex induces
// an isomorphism between the section and its pencil.
function section(r:Projectivities,[a,b]:MapPair,u:V,v:V){
  const points:V[]=[];
  let common:V|undefined;
  for(const t of samples.slice(0,3)){
    const x=r.at(a,t),y=r.at(b,t);
    if(r.same(x,y)){common=x;continue;}
    if(!zero(r.klein(x,y)))return;
    points.push(r.vector(r.meet(r.value('line',x),r.value('line',y))));
  }
  if(points.length<2||r.same(points[0],points[1]))return;
  const axis=carrier(r,points);
  if(r.contains(axis,u)||r.contains(axis,v))return;
  const matches=common?zero(r.klein(common,axis)):r.contains(axis,points[2]);
  return matches?axis:undefined;
}

function rayAxis(r:Projectivities,[a,b]:MapPair){
  const u=vertex(r,a),v=vertex(r,b);
  if(!r.same(u,v)){
    const axis=section(r,[a,b],u,v);
    return axis?{axis}:undefined;
  }
  // All primal intersections coincide. Dual intersections represent the
  // planes spanned by corresponding rays, whose common line is the axis.
  const x=dualPencil(r,a),y=dualPencil(r,b),p=vertex(r,x),q=vertex(r,y);
  if(r.same(p,q))return;
  const axis=section(r,[x,y],p,q);
  return axis?{axis:dual(r,axis),center:u}:undefined;
}

export function pencilPerspective(r:Projectivities,[a,b]:MapPair):{axis:V;center?:V}|undefined{
  if(a.p.length!==2||b.p.length!==2)return;
  if(a.kind==='line'&&b.kind==='line')return rayAxis(r,[a,b]);
  const [x,y]=a.kind==='point'?[a,b]:[b,a];
  if(x.kind!=='point')return;
  const line=carrier(r,x.p);
  if(y.kind==='line'){
    const center=vertex(r,y);
    if(!r.contains(line,center)&&r.same(rays(r,x.p,center).p.flat(),y.p.flat()))
      return {axis:line,center};
  }
  if(y.kind==='plane'){
    const axis=dual(r,carrier(r,y.p));
    if(!zero(r.klein(line,axis))&&r.same(planes(r,x.p,axis).p.flat(),y.p.flat()))
      return {axis};
  }
}

export function isPerspective(r:Projectivities,[a,b]:MapPair,k?:Value){
  requireRange(a.p.length===2&&b.p.length===2,'需要直线点列, 线束或面束');
  if(a.kind!==b.kind||a.kind==='line'){
    const result=pencilPerspective(r,[a,b]);
    return !!result&&(!k||r.same(result.axis,r.vector(k)));
  }
  // Plane pencils are point rows in dual space.
  const l=carrier(r,a.p),m=carrier(r,b.p);
  if(r.same(l,m))return false;
  if(k){
    const axis=a.kind==='point'?r.vector(k):dual(r,r.vector(k));
    if(zero(r.klein(l,axis))||zero(r.klein(m,axis)))return false;
    return r.same(planes(r,a.p,axis).p.flat(),planes(r,b.p,axis).p.flat());
  }
  if(!zero(r.klein(l,m)))return false;
  const x=r.vector(r.meet(r.value('line',l),r.value('line',m)));
  return r.same(r.at(b,r.param(a,x)),x);
}
