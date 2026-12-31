import type {ConstructionResult,DisplayVector3,GeometryValue,HomogeneousInput,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {coefficient,fraction,locateAttachment,numeric,output,plus,times,univariate as q} from '@projective3d/library';
import {sphereData} from './spherical.ts';
import {ddAttachment,f64ImplicitAttachment} from './numeric-dd-attachment.ts';
import {exactCurveAttachment} from './curve-attachment.ts';
import {geodesicJet} from './riemannian/flow-path.ts';
import {surfaceChart} from './surface-chart.ts';
import {add,bounded,dot,norm,NumericCheck,scaleOf,sub,trusted,unit,validRadius} from './numeric-vector.ts';

const ambiguous:ConstructionResult={status:'unsupported',reason:'此处无法唯一定位附着点, 请避开球心或圆轴'};
const unresolved:ConstructionResult={status:'unsupported',reason:'此处无法稳定定位附着点, 请避开奇点或改选邻近位置'};

function rationalChart(seed:readonly string[],center:string[],radius:string):HomogeneousInput|undefined{
  if(![...center,radius].every(s=>s.length<=256&&/^-?\d+(?:\/\d+)?$/.test(s))||
    !seed.slice(0,2).every(s=>s.length<=32&&/^-?\d+(?:\.\d+)?$/.test(s)))return;
  const [u,v]=seed.slice(0,2).map(s=>fraction(BigInt(s.replace('.','')),10n**BigInt(s.split('.')[1]?.length??0)));
  const norm=plus(times(u,u),times(v,v)),scale=q.divide(coefficient(radius),plus(q.one,norm));
  const z=q.difference(q.one,norm);
  const p=[plus(u,u),plus(v,v),seed[2]==='-1'?q.negate(z):z].map((t,i)=>plus(coefficient(center[i]),times(t,scale)));
  p.push(q.one);
  const pivot=p.find(v=>v[0]!==0n)!;
  const component=(i:number)=>[q.encode(q.divide(p[i],pivot)),'0'] as const;
  return [component(0),component(1),component(2),component(3)];
}

// Use only the recorded inputs and the mathematical carrier. In particular,
// no fitted point, pick mesh or rounded display center enters this branch.
function exactAttachment(v:GeometryValue,seed:readonly string[],chart:boolean,kernel:KernelPort):ConstructionResult|undefined{
  const ball=sphereData(v,kernel);
  if(!ball)return;
  const [x,y,z]=seed;
  let direction:string[],scale:string;
  if(chart){
    // Inverse stereographic projection: all points on a sphere share the
    // same radius radical instead of adding an independent root per pick.
    const coordinates=rationalChart(seed,ball.center,ball.radius);
    if(coordinates)return output(kernel,{kind:'point',coordinates,points:[coordinates]});
    const norm='(('+x+')^2+('+y+')^2)';
    direction=['2*('+x+')','2*('+y+')','('+z+')*(1-'+norm+')'];
    scale='('+ball.radius+')/(1+'+norm+')';
  }else{
    let base=seed;
    if(v.kind==='circle'){
      if(!v.plane||v.plane.some(k=>typeof k!=='string'&&k[1]!=='0'))return;
      const foot=kernel.evaluate({protocolVersion:1,op:'construct',tool:'PlaneFoot',points:[[x,y,z,'1']],planes:[v.plane]});
      if(foot.status!=='exact')return;
      const affine=kernel.evaluate({protocolVersion:1,op:'affine-real',point:(foot.value as GeometryValue).coordinates!});
      if(affine.status!=='exact')return;
      base=affine.value as string[];
    }
    direction=base.map((r,i)=>'(('+r+')-('+ball.center[i]+'))');
    const norm=kernel.evaluate({protocolVersion:1,op:'real',source:direction.map(t=>t+'^2').join('+')});
    if(norm.status!=='exact')return;
    const squared=(norm.value as {exact:string}).exact;
    if(squared==='0')return ambiguous;
    scale='sqrt(('+ball.squared+')/('+squared+'))';
  }
  const [a,b,c]=direction.map((u,i)=>'('+ball.center[i]+')+('+u+')*('+scale+')');
  const r=kernel.evaluate({protocolVersion:1,op:'point',point:[a,b,c,'1']});
  if(r.status!=='exact')return;
  const {coordinates}=r.value as {coordinates:HomogeneousInput};
  return output(kernel,{kind:'point',coordinates,points:[coordinates]});
}

type Vec=DisplayVector3;
// For a quadratic F, the Lagrangian of the squared-distance problem has
// Hessian I + lambda H(F). A positive lower bound on that Hessian gives
// a separated nearest point. A small F(p) alone says nothing about this.
function quadraticFoot(check:NumericCheck,p:Vec,seed:Vec,q:readonly number[]){
  const [x,y,z]=p,terms=[x*x,y*y,z*z,1,x*y,x*z,x,y*z,y,z];
  const gradient:Vec=[2*q[0]*x+q[4]*y+q[5]*z+q[6],2*q[1]*y+q[4]*x+q[7]*z+q[8],2*q[2]*z+q[5]*x+q[7]*y+q[9]];
  const hessian=Math.hypot(2*q[0],2*q[1],2*q[2],Math.SQRT2*q[4],Math.SQRT2*q[5],Math.SQRT2*q[7]);
  const delta=sub(seed,p),lambda=dot(delta,gradient)/dot(gradient,gradient);
  const margin=1-Math.abs(lambda)*hessian;
  if(!(margin>0))return false;
  const row=Math.hypot(...terms)*Math.hypot(...q),size=scaleOf(p);
  check.measure(terms.reduce((s,t,i)=>s+t*q[i],0)/row,norm(add(delta,gradient,-lambda))/size);
  check.amplify((scaleOf(seed)+row/norm(gradient)+Math.abs(lambda)*Math.hypot(...q)*(1+2*norm(p)))/(size*margin));
  return true;
}

function checkedAttachment(v:GeometryValue,seed:Vec,p:Vec,chart:boolean,kernel:KernelPort,result:ConstructionResult){
  if(!trusted(v))return result;
  const check=new NumericCheck([v]);
  if(v.kind==='sphere'||v.kind==='circle'){
    const source=output(kernel,v);
    if(source.status!=='valid')return unresolved;
    const ball=source.circle??source.sphere;
    if(!ball||!validRadius(ball.radius))return unresolved;
    const {center,radius:r}=ball,delta=sub(p,center);
    check.measure(norm(delta)/r-1);
    check.amplify(Math.max(scaleOf(center,p)/r,r/scaleOf(p)));
    if(chart){
      const [u,w,sign]=seed,k=1+u*u+w*w;
      check.measure(delta[0]/r-2*u/k,delta[1]/r-2*w/k,delta[2]/r-sign*(2/k-1));
    }else{
      let radial=sub(seed,center);
      if(source.circle){
        const n=unit(source.circle.normal);
        check.measure(dot(delta,n)/r);
        radial=add(radial,n,-dot(radial,n));
      }
      if(!norm(radial))return ambiguous;
      check.amplify((scaleOf(seed,center)+norm(sub(seed,center)))/norm(radial)*Math.max(1,r/scaleOf(p)));
      check.measure(norm(add(delta,unit(radial),-r))/r);
    }
  }else if(v.previewQuadric){
    if(!quadraticFoot(check,p,seed,v.previewQuadric))return result;
  }else if(v.previewConic){
    const {origin,x,y,scale,a,c,e,f}=v.previewConic;
    const local=(q:Vec):Vec=>[dot(sub(q,origin),x)/scale,dot(sub(q,origin),y)/scale,0];
    if(!quadraticFoot(check,local(p),local(seed),[a,c,0,f,0,0,0,0,2*e,0]))return result;
    const [u,w]=local(p);
    check.measure(norm(sub(p,add(add(origin,x,u*scale),y,w*scale)))/scale);
    check.amplify(scaleOf(p,origin,seed)/scale);
  }else return result;
  return check.finish(result,true);
}

export const attachedPoint:ToolSpecification['evaluate']=(d,[v],kernel)=>{
  const seed=d.parameters.scalars??[],chart=d.tool.name==='PointOnSphereChart';
  if(seed.length!==3)return {status:'invalid',reason:'请指定三个定位参数'};
  if(d.tool.name==='PointOnCurve'&&!d.parameters.pathDomain){
    const exact=exactCurveAttachment(v,seed,kernel);
    if(exact?.status==='valid')return {...exact,value:{...exact.value,previewCarrierId:d.inputs[0]}};
    if(exact)return exact;
  }
  if(chart&&!/^[+-]?1$/.test(seed[2]))return {status:'invalid',reason:'球面极向只能取 1 或 -1'};
  if(!v.approximate&&(v.kind==='sphere'||v.kind==='circle')){
    const exact=exactAttachment(v,seed,chart,kernel);
    if(exact)return exact;
  }
  const start=seed.map(x=>{
    if(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:\/\d+)?$/.test(x)){
      try{return numeric(x);}catch{return NaN;}
    }
    const r=kernel.evaluate({protocolVersion:1,op:'real',source:x});
    return r.status==='exact'?(r.value as {approximation:number|null}).approximation??NaN:NaN;
  });
  if(!start.every(Number.isFinite))return {status:'invalid',reason:'请指定有限实参数'};
  if(d.parameters.realChart){
    const point=surfaceChart(v,seed,start,kernel);
    if(point?.status==='valid')return {...point,value:{...point.value,previewCarrierId:d.inputs[0]}};
  }
  if(d.parameters.precisionMode==='dd'){
    const extended=ddAttachment(d,v,seed,chart);
    if(extended)return extended;
  }
  if(!chart){
    const implicit=f64ImplicitAttachment(d,v,seed);
    if(implicit)return implicit;
  }
  let p:DisplayVector3|undefined;
  if(chart){
    const r=v.previewBall?undefined:output(kernel,v);
    const ball=v.previewBall??(r?.status==='valid'?r.sphere:undefined);
    if(!ball)return unresolved;
    const [u,w,sign]=start,s=u*u+w*w,k=ball.radius/(1+s),[a,b,c]=ball.center;
    p=[a+2*u*k,b+2*w*k,c+sign*(1-s)*k];
  }else p=locateAttachment(v,start,kernel,d.parameters.pathDomain) as DisplayVector3|undefined;
  if(!p||!bounded(p))return unresolved;
  if(v.geodesic?.termination){
    const end=geodesicJet(v,v.geodesic.end);
    if(end&&Math.hypot(...end.point.map((x,i)=>x-p![i]))<=1e-8&&
      end.d1.reduce((s,x,i)=>s+x*(start[i]-p![i]),0)>1e-10)
      return {status:'invalid',reason:'附着点超出当前测地线定义域'};
  }
  return checkedAttachment(v,start as [number,number,number],p,chart,kernel,
    {status:'valid',value:{kind:'point',points:[],previewPoint:p,approximate:true,previewCarrierId:d.inputs[0]},display:[p]});
};
