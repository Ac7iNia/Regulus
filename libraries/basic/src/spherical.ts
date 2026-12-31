import {add,bounded,cross,dot,norm,NumericCheck,scaleOf,sub,trusted,unit,validRadius} from './numeric-vector.ts';
import {metadataOnly} from './descriptor-mode.ts';
import type {ConstructionDefinition,ConstructionResult,DisplayVector3,GeometryValue,HomogeneousInput,KernelPort,LibraryImport,NumericCertificate,ScalarValue,ToolSpecification} from '@projective3d/contracts';
import {compute,guarded,output,type ExtensionTool} from '@projective3d/library';
import {numberOf,type quantities} from './quantities.ts';
import {exactTrig} from './symmetry.ts';
import {ddSpherePair,ddSpherePoint} from './numeric-dd-attachment.ts';

type Vec=DisplayVector3;
type Ball={center:Vec;radius:number};
export const sphericalAliases:Readonly<Record<string,string>>={
  SpherePoint:'Point',GreatCircle:'Line',SphereCircle:'Circle',SphericalDistance:'Distance'
};

export function sphericalTools(library:LibraryImport):ExtensionTool[]{
  const pair={inputs:['sphere','point','point'],group:'command',library,acceptsPreview:true,acceptsNumeric:true,evaluate:metadataOnly?undefined:sphericalPair} as const;
  return [
    {id:'SpherePoint',command:'SpherePoint',kind:'point',group:'command',library,inputs:['sphere'],label:'球面经纬度点',
      fields:['经度 (弧度)','纬度 (弧度)'],scalars:2,defaults:['0','0'],
      description:'北极沿世界 +z, 经度从 +x 向 +y 增大. 纬度从赤道向北为正, 范围为 -pi/2 至 pi/2.',
      evaluate:metadataOnly?undefined:()=>({status:'invalid',reason:'请指定经度和纬度'})},
    {...pair,id:'GreatCircle',command:'GreatCircle',kind:'circle',label:'球面大圆',
      description:'过球面上两点和球心作大圆. 两点不能重合或互为对径点.'},
    {...pair,id:'SphereCircle',command:'SphereCircle',kind:'circle',label:'球面圆',
      description:'先选球面圆心, 再选圆周上一点. 以球心和球面圆心的连线为轴作圆.'},
    {...pair,id:'SphericalDistance',command:'SphericalDistance',kind:'scalar',label:'球面距离',
      description:'计算沿大圆的较短弧长, 对径点的距离为半个大圆周长.'}
  ];
}

// The local chart is aligned with world axes, independently of camera and algebra frame.
const ballData=new WeakMap<GeometryValue,{kernel:KernelPort;center:string[];squared:string;radius:string}>();
export function sphereData(v:GeometryValue,kernel:KernelPort){
  if(v.approximate||v.precision&&v.precision.tier!=='exact')return;
  const cached=ballData.get(v);
  if(cached?.kernel===kernel)return cached;
  if(!v.center||!v.radiusSquared)return;
  const squared=typeof v.radiusSquared==='string'?v.radiusSquared:v.radiusSquared[1]==='0'?v.radiusSquared[0]:undefined;
  if(!squared||squared==='0')return;
  const o=kernel.evaluate({protocolVersion:1,op:'affine-real',point:v.center});
  const r=kernel.evaluate({protocolVersion:1,op:'real',source:'sqrt('+squared+')'});
  if(o.status!=='exact'||r.status!=='exact')return;
  const data={kernel,center:o.value as string[],squared,radius:(r.value as {exact:string}).exact};
  ballData.set(v,data);
  return data;
}
function displayBall(v:GeometryValue,kernel:KernelPort){
  const result=output(kernel,v);
  return result.status==='valid'?result.sphere:undefined;
}
const unavailable:ConstructionResult={status:'unsupported',reason:'球面标架需要半径为正的有限实球'};
const uncertain:ConstructionResult={status:'unsupported',reason:'当前数值精度不足以确定球面构造'};

function validLatitude(angle:ScalarValue){
  if(angle.piFactor&&/^-?\d+(?:\/\d+)?$/.test(angle.piFactor)){
    const [p,r=1n]=angle.piFactor.split('/').map(BigInt);
    return -r<=2n*p&&2n*p<=r;
  }
  return Math.abs(numberOf(angle))<=Math.PI/2;
}
export function spherePoint(d:ConstructionDefinition,v:GeometryValue,args:ScalarValue[],q:ReturnType<typeof quantities>,kernel:KernelPort,
  refs:readonly GeometryValue[]=[],local?:NumericCertificate):ConstructionResult{
  if(args.length!==2||args.some(a=>a.dimension))return {status:'invalid',reason:'经纬度须为无量纲弧度'};
  if(!validLatitude(args[1]))return {status:'invalid',reason:'纬度范围为 -pi/2 至 pi/2'};
  const sphere=sphereData(v,kernel);
  if(!sphere&&!v.previewBall)return unavailable;
  const lat=exactTrig(args[1],q);
  // Longitude has no effect at the poles.
  const lon=lat&&/^-?0$/.test(lat[0])?['1','0']:exactTrig(args[0],q);
  if(sphere&&lat&&lon&&refs.every(r=>!r.approximate||r.scalar?.piFactor||r.scalar?.angleCosine?.exact)){
    const radial=['('+lon[0]+')*('+lat[0]+')','('+lon[1]+')*('+lat[0]+')',lat[1]];
    const [x,y,z]=radial.map((r,i)=>'('+sphere.center[i]+')+('+sphere.radius+')*('+r+')');
    return guarded(()=>{
      const {coordinates}=compute(kernel,{protocolVersion:1,op:'point',point:[x,y,z,'1']}) as {coordinates:HomogeneousInput};
      return output(kernel,{kind:'point',coordinates,points:[coordinates]});
    })(d,[v],kernel);
  }
  if(d.parameters?.precisionMode==='dd'){
    const extended=ddSpherePoint(d,v,args,refs,local);
    if(extended)return extended;
  }
  const ball=displayBall(v,kernel);
  if(!ball||!validRadius(ball.radius))return uncertain;
  const [u,w]=args.map(numberOf),r=ball.radius*Math.cos(w),[x,y,z]=ball.center;
  const p:Vec=[x+r*Math.cos(u),y+r*Math.sin(u),z+ball.radius*Math.sin(w)];
  if(!bounded(p))return uncertain;
  const result:ConstructionResult={status:'valid',value:{kind:'point',points:[],previewPoint:p,previewCarrierId:d.inputs[0],approximate:true},display:[p]};
  const sources=[v,...refs];
  if(!sources.every(trusted)||local&&!local.certified)return result;
  const check=new NumericCheck(sources,local),delta=sub(p,ball.center);
  check.measure(norm(delta)/ball.radius-1,Math.atan2(delta[2],Math.hypot(delta[0],delta[1]))-w,
    (delta[0]*Math.sin(u)-delta[1]*Math.cos(u))/ball.radius,
    (delta[0]*Math.cos(u)+delta[1]*Math.sin(u)-r)/ball.radius);
  check.amplify(Math.max(scaleOf(p,ball.center)/ball.radius,ball.radius/scaleOf(p),Math.abs(u*Math.cos(w))));
  return check.finish(result,true);
}

const scale=(a:Vec,k:number):Vec=>[k*a[0],k*a[1],k*a[2]];
export function previewSphereCircle(ball:Ball,a:Vec,b:Vec,polar:boolean){
  const u=sub(a,ball.center),v=sub(b,ball.center),n=cross(u,v);
  // Display precision guard only. Exact incidences are checked before this preview.
  if(!(Math.hypot(...n)>64*Number.EPSILON*ball.radius**2))return;
  const axis=polar?u:n,normal=scale(axis,1/Math.hypot(...axis));
  const center=polar?sub(ball.center,scale(normal,-dot(normal,v))):ball.center;
  const radius=polar?Math.hypot(...sub(b,center)):ball.radius;
  if(radius>0&&Number.isFinite(radius))return {center,normal,radius};
}
function pointPreview(v:GeometryValue,kernel:KernelPort){
  if(v.previewPoint)return v.previewPoint;
  const result=output(kernel,v);
  return result.status==='valid'?result.display?.[0]:undefined;
}
const sphericalPair:ToolSpecification['evaluate']=(d,[s,a,b],kernel)=>{
  const sphere=sphereData(s,kernel);
  if(!sphere&&!s.previewBall)return unavailable;
  const evaluated=displayBall(s,kernel);
  const check=new NumericCheck([s,a,b]),checked=[s,a,b].every(trusted);
  for(const p of [a,b]){
    if(p.approximate||!sphere){
      // A matching radius alone cannot rebind a point from a different
      // sphere. Independent intersections have no attachment ID.
      const own=p.previewCarrierId===d.inputs[0];
      if(!own&&(p.previewCarrierId!==undefined||!trusted(p)||!trusted(s)))
        return {status:'unsupported',reason:'近似点须附着在指定球面上, 或通过独立数值检查'};
      const q=pointPreview(p,kernel);
      if(!q||!evaluated||!validRadius(evaluated.radius))return uncertain;
      const delta=norm(sub(q,evaluated.center)),r=evaluated.radius;
      const size=Math.max(r,scaleOf(q,evaluated.center));
      const allowance=128*Number.EPSILON*size+(p.precision?.errorBound??0)*scaleOf(q)+
        (s.precision?.errorBound??0)*(r+scaleOf(evaluated.center));
      if(!(Math.abs(delta-r)<=allowance))return {status:'unsupported',reason:'球面点残差超出精度范围'};
      check.measure(delta/r-1);
      continue;
    }
    const xyz=compute(kernel,{protocolVersion:1,op:'affine-real',point:p.coordinates!}) as string[];
    const source=xyz.map((x,i)=>'(('+x+')-('+sphere.center[i]+'))^2').join('+')+'-('+sphere.squared+')';
    const residual=compute(kernel,{protocolVersion:1,op:'real',source}) as {exact:string};
    if(residual.exact!=='0')return {status:'invalid',reason:'所选点不在指定球面上'};
  }
  const polar=d.tool.name==='SphereCircle';
  if(d.kind==='scalar'||a.approximate||b.approximate||s.approximate){
    if(d.parameters?.precisionMode==='dd'&&checked){
      const extended=ddSpherePair(d,s,a,b);
      if(extended)return extended;
    }
    const ball=evaluated,p=pointPreview(a,kernel),q=pointPreview(b,kernel);
    if(!ball||!p||!q||!validRadius(ball.radius))return uncertain;
    const u=sub(p,ball.center),v=sub(q,ball.center),r=ball.radius;
    if(!norm(u)||!norm(v))return uncertain;
    const scale=Math.max(1,scaleOf(p,q,ball.center)/r);
    check.measure(norm(u)/r-1,norm(v)/r-1);
    if(d.kind==='scalar'){
      const theta=Math.atan2(norm(cross(u,v)),dot(u,v)),approximation=r*theta;
      const x=unit(u),y=unit(v);
      check.measure(theta-2*Math.atan2(norm(sub(x,y)),norm(add(x,y))));
      check.amplify(2*scale*Math.max(1,r/Math.max(1,approximation)));
      const result:ConstructionResult={status:'valid',value:{kind:'scalar',points:[],approximate:true,scalar:{dimension:1,approximation}},display:[]};
      return checked?check.finish(result):result;
    }
    const circle=previewSphereCircle(ball,p,q,polar);
    if(!circle)return uncertain;
    const result=output(kernel,{kind:'circle',points:[],approximate:true,previewBall:circle});
    if(!checked)return result;
    const {center,normal,radius}=circle,h=sub(center,ball.center);
    check.measure(norm(normal)-1,norm(cross(h,normal))/r,Math.hypot(norm(h),radius)/r-1);
    if(polar)check.measure(norm(cross(normal,unit(u))));
    for(const point of polar?[q]:[p,q]){
      const delta=sub(point,center);
      check.measure(dot(normal,delta)/radius,norm(delta)/radius-1);
    }
    check.amplify(2*scale*r*r/norm(cross(u,v)));
    return check.finish(result);
  }
  const o=s.center!,p=a.coordinates!,q=b.coordinates!;
  const plane=kernel.evaluate({protocolVersion:1,op:'plane-through',points:[o,p,q]});
  if(plane.status==='non-unique')return {status:'invalid',reason:'球面上两点不能重合或互为对径点'};
  if(plane.status!=='exact')throw plane;
  const coordinates=(plane.value as {coordinates:HomogeneousInput}).coordinates;
  const value=compute(kernel,polar
    ?{protocolVersion:1,op:'construct',tool:'CircleAxisPoint',points:[q],lines:[[o,p]]}
    :{protocolVersion:1,op:'construct',tool:'CircleCenterPointPlane',points:[o,p],planes:[coordinates]}
  ) as GeometryValue;
  return output(kernel,value);
};
