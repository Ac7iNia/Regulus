import type {ExactComplexInput as Z,GeometryValue as Value} from '@projective3d/contracts';
import {compute,geometryRequest} from '@projective3d/library';
import {enumeratedLineFamily,type SurfaceLine} from '../classic-lines.ts';
import {pair} from '../singular-polynomial.ts';
import {requireRange,zero,type V} from './ranges-math.ts';
import {axes,derivative,dual,transpose,type Data,type Rows,type Rulings} from './ruled-algebra.ts';

const nonzero=(v:V)=>v.some(c=>!zero(c));
// p wedge x = 0 cuts all points of the generator. The four rows are
// world plane coefficients, up to independent harmless signs.
function incidence(k:Rulings,[a,b,c,d,e,f]:V):Rows{
  return [[d,k.neg(b),a,'0'],[e,k.neg(c),'0',a],[f,'0',k.neg(c),b],['0',f,k.neg(e),d]];
}
export function vertex(k:Rulings,data:Data){
  const p=commonPoint(k,data);
  requireRange(p,'母线没有唯一公共顶点');
  return k.value('point',p);
}
// Up to four constraints per Plücker coefficient need to be considered,
// exceeding the UI matrix dimension limit even for a twisted cubic.
function annihilator(k:Rulings,rows:Rows){
  let basis=k.basis(4);
  for(const row of rows){
    const weights=basis.map(v=>k.dot(v,row));
    const i=weights.findIndex(x=>!zero(x));
    if(i===-1)continue;
    const pivot=k.scale(k.inverse(weights[i]),basis[i]);
    basis=basis.flatMap((v,j)=>j===i?[]:[k.plus(v,k.scale(k.neg(weights[j]),pivot))]);
    if(!basis.length)break;
  }
  return basis;
}
function commonPoint(k:Rulings,data:Data){
  const basis=annihilator(k,data.plucker.flatMap(p=>incidence(k,p)));
  return basis.length===1?basis[0]:undefined;
}
export function classify(k:Rulings,data:Data){
  if(nonzero(torsal(k,data)))return 'skew';
  if(annihilator(k,data.columns.flat()).length)return 'plane';
  const point=commonPoint(k,data);
  return !point?'tangent':zero(point[3])?'cylinder':'cone';
}
export function directrices(k:Rulings,data:Data){
  const rows=data.plucker.map(r=>dual(k,r)).filter(nonzero);
  return compute(k.kernel,geometryRequest('Klein:KleinSection',[],rows.flat())) as Value;
}
// In the normal plane V/<A,B> the differential along the base is
// A'+vB'. Its kernel gives the point of regression on a developable.
function tangentPlanes(k:Rulings,data:Data){
  const cols=transpose(data.plucker.map(c=>dual(k,c)));
  const [a,b,c,d,e,f]=cols;
  const skew=[ [[],a,b,c], [k.scale('-1',a),[],d,e],
    [k.scale('-1',b),k.scale('-1',d),[],f], [k.scale('-1',c),k.scale('-1',e),k.scale('-1',f),[]] ];
  return data.columns.map(column=>{
    const diff=transpose(column).map(q=>derivative(k,q));
    return skew.map(row=>k.scalarProduct(row,diff));
  });
}
export function rulingPlane(k:Rulings,data:Data,[u,v]:V){
  k.lineAt(data.plucker,[u]);
  const [p,q]=tangentPlanes(k,data);
  const plane=p.map((a,i)=>{
    const c=k.minus(a,k.scale(k.neg(v),q[i]));
    return c.reduceRight<Z>((z,x)=>k.add(k.mul(z,u),x),'0');
  });
  requireRange(nonzero(plane),'该参数处切平面不唯一');
  return k.value('plane',plane);
}
export function parallelPencil(k:Rulings,data:Data,u:Z){
  k.lineAt(data.plucker,[u]);
  const [x,y]=tangentPlanes(k,data).map(plane=>plane.map(p=>p.reduceRight<Z>((s,c)=>k.add(k.mul(s,u),c),'0')));
  const planes=nonzero(k.wedge(x,y))?[x,y]:[nonzero(x)?x:y];
  requireRange(nonzero(planes[0]),'此处母线族奇异');
  return planes;
}
function through(k:Rulings,data:Data,point:Value){
  return transpose(data.plucker.map(p=>incidence(k,p).map(row=>k.dot(row,k.vector(point)))));
}
export function tangentAtPoint(k:Rulings,data:Data,point:Value){
  let tangent:V|undefined;
  for(const root of k.commonRoots(through(k,data,point))){
    if(!nonzero(k.eval(data.plucker,root)))continue;
    // Differentiate in a regular local chart, including [1:0].
    const atInfinity=zero(root[1]),u=atInfinity?'0':k.mul(root[0],k.inverse(root[1]));
    const local=data.columns.map(c=>atInfinity?[...c].reverse():c);
    const [a,b]=local.map(c=>c.reduceRight<V>((s,row)=>k.plus(k.scale(u,s),row),['0','0','0','0']));
    const [s,t]=k.coordinates([a,b],k.vector(point));
    const [da,db]=local.map(c=>transpose(c).map(p=>
      derivative(k,p).reduceRight<Z>((v,x)=>k.add(k.mul(u,v),x),'0')));
    const dx=k.plus(k.scale(s,da),k.scale(t,db));
    const [p,q,r,v,w,h]=dual(k,k.wedge(a,b));
    const skew=[['0',p,q,r],[k.neg(p),'0',v,w],[k.neg(q),k.neg(v),'0',h],[k.neg(r),k.neg(w),k.neg(h),'0']];
    const plane=skew.map(row=>k.dot(row,dx));
    requireRange(nonzero(plane),'切平面在该参数处退化');
    requireRange(!tangent||k.same(plane,tangent),'该点的母线分支给出不同切平面');
    tangent=plane;
  }
  requireRange(tangent,'点不在有效母线上');
  return k.value('plane',tangent);
}
export function torsal(k:Rulings,data:Data){
  // On the Klein quadric tangency to a generator plane is detected by
  // q(P'). The top two coefficients vanish identically by q(P)=0.
  const p=k.primitive(transpose(data.plucker)),diff=p.map(c=>derivative(k,c));
  const [a,b,c,d,e,f]=diff;
  const q=k.minus(k.minus(k.product(a,f),k.product(b,e)),k.scale('-1',k.product(c,d)));
  const length=Math.max(1,2*Math.max(...p.map(c=>c.length))-5);
  requireRange(q.length<=length,'母线判别式次数不符');
  return [...q,...Array(length-q.length).fill('0')];
}
export function tangentFamily(k:Rulings,data:Data){
  requireRange(!nonzero(torsal(k,data)),'非可展直纹面应指定一条母线');
  const planes=tangentPlanes(k,data).find(v=>v.some(nonzero));
  requireRange(planes,'母线没有唯一切平面');
  return transpose(k.primitive(planes));
}
export function regression(k:Rulings,data:Data){
  requireRange(!nonzero(torsal(k,data)),'曲面不是可展面');
  const [p,q]=tangentPlanes(k,data),[a,b]=data.columns.map(transpose);
  const j=axes.find(i=>nonzero(p[i])||nonzero(q[i]));
  requireRange(j!==undefined,'母线族处处奇异');
  const curve=axes.map(i=>k.minus(k.product(q[j],a[i]),k.product(p[j],b[i])));
  const map=transpose(k.primitive(curve));
  requireRange(map.length>1,'回归轨迹为一个点, 可用 RulingVertex 取顶点');
  const lead=map.flat().find(x=>!zero(x))!;
  const scale=k.inverse(lead);
  return map.map(r=>k.scale(scale,r));
}
// For X=R+hD, D not necessarily unit, the striction condition is
// (R'+hD') dot ((D dot D)D'-(D dot D')D) = 0. Clear w² for R=A/w.
export function striction(k:Rulings,data:Data){
  requireRange(data.columns.every(c=>c.every(r=>r.every(z=>pair(z)[1]==='0'))),'收缩线需要实直纹面');
  const base=data.columns.find(c=>c.some(x=>!zero(x[3])));
  requireRange(base,'无穷远平面没有欧氏收缩线');
  const [x,y,z,w]=transpose(base),dw=derivative(k,w);
  const d=transpose(data.plucker).filter((_,i)=>i===2||i===4||i===5);
  const dp=d.map(c=>derivative(k,c)),s=k.scalarProduct(d,d),sd=k.scalarProduct(d,dp);
  const n=d.map((c,i)=>k.minus(k.product(s,dp[i]),k.product(sd,c)));
  const den=k.scalarProduct(dp,n);
  requireRange(nonzero(den),'平行母线没有唯一收缩点');
  const r=[x,y,z],num=k.scalarProduct(n,r.map(c=>k.minus(k.product(w,derivative(k,c)),k.product(dw,c))));
  const t=k.product(w,den);
  return transpose(k.primitive([...r.map((c,i)=>k.minus(k.product(c,t),k.product(num,d[i]))),k.product(w,t)]));
}
export function selection(k:Rulings,data:Data,query?:Value){
  const lines:SurfaceLine[]=[],seen=new Map<string,SurfaceLine>();
  const rows=data.plucker;
  let conditions:Rows;
  if(!query)conditions=[torsal(k,data)];
  else if(query.kind==='point')conditions=through(k,data,query);
  else if(query.kind==='plane'){
    const n=k.vector(query).slice(0,3);
    requireRange(nonzero(n),'平行条件需要有限平面');
    conditions=[rows.map(p=>k.dot([p[2],p[4],p[5]],n))];
  }else conditions=[rows.map(p=>k.klein(p,k.vector(query)))];
  const roots=k.commonRoots(conditions);
  for(const root of roots){
    const p=k.eval(rows,root);
    if(!nonzero(p))continue;
    if(query?.kind==='plane'&&[p[2],p[4],p[5]].every(zero))continue;
    if(!query){
      // A ramified parametrization is not a torsal tangent. Recompute
      // in a regular local chart or report that this branch is unresolved.
      const local=zero(root[1])?[...rows].reverse():rows;
      const t=zero(root[1])?'0':root[0];
      const dp=k.eval(local.slice(1).map((r,i)=>k.scale(String(i+1),r)),[t]);
      if(!nonzero(k.wedge(p,dp)))throw Error('母线参数在此分歧, 需重新参数化');
    }
    const value=k.lineAt(rows,root);
    const key=JSON.stringify(value.plucker);
    const old=seen.get(key);
    if(old)old.multiplicity=(old.multiplicity??1)+1;
    else {
      const line={u:value.points[0],v:value.points[1]};
      seen.set(key,line);lines.push(line);
    }
  }
  return enumeratedLineFamily(k.kernel,lines);
}
