import type {ConstructionResult,KernelPort} from '@projective3d/contracts';
import {conjugateMatrix} from './semilinear.ts';
import {Linear,fail,tr,unit,world,zero,type Mat,type V} from './dynamics-linear.ts';
import {inversePlane,strictPlaneImage} from './map-carriers.ts';

// The persisted 4x4 representative is also read by old drawings and by
// Transform. Extract an intrinsic map in canonical bases at BOTH ends before
// doing any analysis. In particular the complementary column is never used.
export function planeAction(o:Linear,h:V){
  if(!h.plane)fail('需要有载面的平面对应');
  if(h.planeMap){
    const {target,basis,imageBasis,action}=h.planeMap;
    return {source:o.plane(h.plane),target:o.plane(target),basis,imageBasis,action};
  }
  const source=o.plane(h.plane),target=o.plane(inversePlane(o.kernel,h)!);
  const basis=o.basis([source.coordinates!]),imageBasis=o.basis([target.coordinates!]);
  const input=h.projectiveMap!.conjugate?conjugateMatrix(o.kernel,{entries:basis,dimension:0}).entries:basis;
  const a=o.solve(imageBasis,o.mul(world(h),input));
  const pivot=a.flat().find(x=>!zero(x))??fail('平面对应退化');
  const action=o.scale(a,o.div('1',pivot));
  return {source,target,basis,imageBasis,action};
}
export function withPlaneAction(r:ConstructionResult,kernel:KernelPort):ConstructionResult{
  if(r.status!=='valid'||!r.value.plane||!r.value.projectiveMap)return r;
  const {target,basis,imageBasis,action}=planeAction(new Linear(kernel),r.value);
  return {...r,value:{...r.value,planeMap:{target:target.coordinates!,basis,imageBasis,action}}};
}
// Curve algorithms act in four variables. Choose the same harmless transverse
// column for every representative of this intrinsic action. Old Transform
// still has its original 4D meaning, independent of this computational lift.
export function curveAction(o:Linear,h:V){
  if(!h.plane)return h;
  const {source,target,basis,imageBasis,action}=planeAction(o,h);
  const frame=(b:Mat,p:V)=>{
    const i=p.coordinates!.findIndex(z=>!zero(z));
    return b.map((r,j)=>[...r,i===j?'1':'0']);
  };
  const f=frame(basis,source),g=frame(o.mul(imageBasis,action),target);
  const input=h.projectiveMap!.conjugate?conjugateMatrix(o.kernel,{entries:f,dimension:0}).entries:f;
  const m=o.map(o.mul(g,o.inv(input)));
  if(!h.projectiveMap!.conjugate)return {...m,plane:h.plane};
  const inverse=conjugateMatrix(o.kernel,m.projectiveMap!.inverse);
  return {...m,plane:h.plane,projectiveMap:{...m.projectiveMap!,conjugate:true as const,inverse}};
}
export function endomorphism(o:Linear,h:V){
  if(!h.plane)return world(h);
  const {source,target,action}=planeAction(o,h);
  if(!o.proportional([source.coordinates!],[target.coordinates!]))fail('只有原平面和像平面相同的对应才能作此运算');
  return action;
}
export function sameDomain(o:Linear,hs:readonly V[]){
  if(hs.length<2)return;
  const p=hs[0].plane;
  for(const h of hs.slice(1))if(p?!h.plane||!o.proportional([p],[h.plane]):!!h.plane)
    fail('参与运算的变换必须具有相同的载体');
}

export function checkDomain(o:Linear,values:readonly V[],command:string){
  const maps=values.filter(h=>h.projectiveMap);
  const h=maps.find(m=>m.plane);
  if(!h)return;
  sameDomain(o,maps);
  if(['PlaneMatrix','SourcePlane','TargetPlane'].includes(command))return;
  for(const m of maps)endomorphism(o,m);
  if(command==='FixedPlanes'||command==='CommonFixedPlanes')fail('平面对应没有空间不变平面族');
  const x=values.find(v=>!v.projectiveMap);
  if(!x)return;
  if(x.kind==='plane'&&['Center','Axis','IsHomology','IsElation','IsInvolution'].includes(command)){
    if(!o.proportional([x.coordinates!],[h.plane!]))fail('指定载面与原平面不一致');
    return;
  }
  const error=strictPlaneImage(o.kernel,h,x,false);
  if(error)fail(error.reason,error.status==='unsupported'?'unsupported':'invalid');
}

// Exterior square of a rectangular change of basis. In dimension three
// every nonzero bivector is decomposable. Return world Pluecker columns.
function wedge(o:Linear,b:Mat){
  const [x,y,z]=tr(b);
  return tr([[x,y],[x,z],[y,z]].map(([u,v])=>{
    const m=o.mul(tr([u]),[v]),a=o.sub(m,tr(m));
    return a.flatMap((row,i)=>row.slice(i+1));
  }));
}
export function planeOperator(o:Linear,h:V,kind:V['kind']){
  const {basis,action}=planeAction(o,h);
  if(kind==='point')return {operator:action,embed:basis};
  if(kind==='line'||kind==='segment')return {operator:wedge(o,action),embed:wedge(o,basis)};
  fail('平面特征空间只支持面内的点和直线');
}

export function planeSpace(o:Linear,h:V,kind:V['kind'],s:Parameters<Linear['scale']>[1]){
  const {operator,embed}=planeOperator(o,h,kind);
  const basis=o.basis(o.sub(operator,unit(3,s)));
  if(!basis[0].length)fail('所选特征值不存在');
  return o.mul(embed,basis);
}
