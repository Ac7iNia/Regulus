import type {HomogeneousInput as H,KernelPort,MatrixValue} from '@projective3d/contracts';
import {Linear,col,diagonal,fail,matrix,scalar,tr,unit,world,zero,type Mat,type Row,type V} from './dynamics-linear.ts';

export function checkedPlaneCorrelation(kernel:KernelPort,p:H,q:H,data:MatrixValue):V{
  const o=new Linear(kernel);
  if(data.dimension!==0||data.entries.length!==3||data.entries.some(r=>r.length!==3))fail('平面相关需要无量纲三阶矩阵');
  const a=o.canonical(data.entries);
  if(o.rank(a)!==3)fail('平面相关的矩阵必须可逆');
  return {...matrix(a),plane:o.plane(p).coordinates,targetPlane:o.plane(q).coordinates};
}

// Coordinates on a carrier are relative to the exact kernel basis. Add a
// transverse vector only to solve for local coordinates or extend a product.
function chart(o:Linear,p:H){
  const b=o.basis([p]),e=unit()[p.findIndex(x=>!zero(x))];
  const lift=b.map((row,i)=>[...row,e[i]]),project=o.inv(lift);
  function span(x:V):Mat{
    if(x.kind!=='line'&&x.kind!=='segment'&&x.kind!=='point')fail('平面对应只作用于点和直线');
    const points=x.kind==='point'?[x.coordinates!]:x.points.slice(0,2);
    const rows=tr(o.mul(project,tr(points)));
    if(rows.some(t=>!zero(t[3])))fail('对象不在指定载面上');
    return rows.map(t=>t.slice(0,3));
  }
  function local(x:V):Row{
    const coords=span(x);
    return x.kind==='point'?coords[0]:o.basis(coords).flat();
  }
  return {p,b,lift,project,local,span};
}

export function carrierChart(o:Linear,items:readonly V[],plane?:H){
  const points=items.flatMap(x=>x.kind==='point'?[x.coordinates!]:x.points.slice(0,2));
  if(o.rank(points)!==3)fail('四个元素须确定唯一载面');
  return chart(o,plane??o.plane(o.basis(points).flat()).coordinates!);
}

export function planeExtension(o:Linear,source:ReturnType<typeof chart>,target:ReturnType<typeof chart>,a:Mat){
  const extension=[...a.map(row=>[...row,'0']),unit()[3]];
  return {...o.map(o.mul(target.lift,o.mul(extension,source.project))),plane:source.p};
}

function frame(o:Linear,items:readonly V[],plane?:H){
  const {p,local}=carrierChart(o,items,plane),coords=items.map(local),basis=tr(coords.slice(0,3));
  if(o.rank(basis)!==3)fail('三点不能共线, 三线不能共点');
  const scale=o.solve(basis,col(coords[3])).flat();
  if(scale.some(zero))fail('三点不能共线, 三线不能共点');
  return {p,m:o.mul(basis,diagonal(scale))};
}

export function planeDual(kernel:KernelPort){
  const o=new Linear(kernel),dual=(a:Mat)=>tr(o.inv(a));
  const same=(p:H,q:H)=>o.proportional([p],[q]);
  const result=(p:H,q:H,a:Mat):V=>({...matrix(a),plane:p,targetPlane:q});
  function fromMatrix(v:readonly V[]){
    const data=v.at(-1)!.matrix??fail('缺少精确矩阵');
    return checkedPlaneCorrelation(kernel,v[0].coordinates!,v.at(-2)!.coordinates!,data);
  }
  function fromPairs(v:readonly V[]){
    const source=frame(o,v.slice(-8,-4),v.length===10?v[0].coordinates:undefined);
    const target=frame(o,v.slice(-4),v.length===10?v[1].coordinates:undefined);
    return result(source.p,target.p,o.mul(target.m,o.inv(source.m)));
  }
  function action(h:V){
    if(!h.matrix||!h.plane)fail('请选择平面相关');
    const p=h.plane,q=h.targetPlane??p;
    // Old conic polarities keep the ambient quadratic form. Only its
    // restriction to the carrier acts on plane coordinates.
    const b=h.targetPlane?undefined:o.basis([p]);
    const a=b?o.mul(tr(b),o.mul(h.matrix.entries,b)):h.matrix.entries;
    return {p,q,a};
  }
  function linear(h:V){
    if(!h.plane||!h.projectiveMap||h.projectiveMap.conjugate)fail('请选择平面线性直射变换');
    const p=h.plane,q=o.plane(o.mul(dual(world(h)),col(p)).flat()).coordinates!;
    const a=o.mul(chart(o,q).project.slice(0,3),o.mul(world(h),o.basis([p])));
    return {p,q,a};
  }
  function inverse([h]:readonly V[]){
    const {p,q,a}=action(h);
    return h.targetPlane?result(q,p,tr(a)):h;
  }
  function image([h,x]:readonly V[]){
    const {p,q,a}=action(h),v=col(chart(o,p).local(x)),b=o.basis([q]);
    return x.kind==='point'?o.line(o.mul(b,o.basis(tr(o.mul(a,v))))):o.point(o.mul(b,o.mul(dual(a),v)).flat());
  }
  function compose([l,r]:readonly V[]){
    const left=l.projectiveMap?linear(l):action(l),right=r.projectiveMap?linear(r):action(r);
    if(!same(right.q,left.p))fail('两次变换的中间载面不一致');
    const a=o.mul(r.projectiveMap?left.a:dual(left.a),right.a);
    if(l.projectiveMap||r.projectiveMap)return result(right.p,left.q,a);
    return planeExtension(o,chart(o,right.p),chart(o,left.q),a);
  }
  function isPolarity(h:V){
    const {p,q,a}=action(h);
    return scalar(same(p,q)&&o.proportional(a,tr(a)));
  }
  function self(h:V,x:V){
    const {p,q,a}=action(h);
    if(!same(p,q))fail('自共轭需要原平面与像平面相同');
    const v=chart(o,p).local(x);
    return scalar(zero(o.dot(v,o.mul(x.kind==='point'?a:dual(a),col(v)).flat())));
  }
  return {fromMatrix,fromPairs,inverse,image,compose,isPolarity,self};
}
