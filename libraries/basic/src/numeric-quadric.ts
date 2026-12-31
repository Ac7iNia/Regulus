import type {DisplayVector3 as V,GeometryValue} from '@projective3d/contracts';
import {add,cross,direction,dot,error,foot,norm,scaleOf,sub,uncertain,unit,type NumericCheck} from './numeric-vector.ts';
import {nullDirection} from './numeric-fit.ts';
import {checkFitPivot,fitPivot,negligibleTerms,sectionOrientation} from './numeric-branch.ts';
import {quadraticRoot} from './numeric-section.ts';

type Basis=readonly V[];
type Ball=NonNullable<GeometryValue['previewBall']>;
const tol=1024*Number.EPSILON;
const terms=([x,y,z]:V)=>[x*x,y*y,z*z,1,x*y,x*z,x,y*z,y,z];
const at=(q:readonly number[],p:V)=>terms(p).reduce((s,a,i)=>s+a*q[i],0);
const mean=(points:Basis)=>points.reduce<V>((s,p)=>add(s,p,1/points.length),[0,0,0]);
const gradient=(q:readonly number[],[x,y,z]:V):V=>[
  2*q[0]*x+q[4]*y+q[5]*z+q[6],2*q[1]*y+q[4]*x+q[7]*z+q[8],2*q[2]*z+q[5]*x+q[7]*y+q[9]
];

// Use three independent restrictions on each supporting line. Endpoints
// on an arbitrary drawing segment can be arbitrarily close or distant.
export function fitQuadric(data:Basis[],lines:boolean,check:NumericCheck){
  const center=mean(data.flat());
  const axes=lines?data.map(d=>direction(d)):[];
  const anchors=data.map(([p],i)=>lines?foot(center,p,axes[i]):p);
  const origin=mean(anchors),scale=Math.max(...anchors.map(p=>norm(sub(p,origin))));
  if(!(scale>error(...anchors)))return uncertain();
  const local=anchors.map(p=>add([0,0,0],sub(p,origin),1/scale));
  if(lines)for(let i=0;i<3;i++)for(let j=0;j<i;j++){
    const separation=Math.abs(dot(cross(axes[i],axes[j]),sub(local[i],local[j])));
    if(!(separation>tol))
      throw new Error('三条直线过于接近平行或相交, 无法稳定确定二次曲面');
    check.amplify(1/separation);
  }
  const pts=lines?local.flatMap((p,i)=>[p,add(p,axes[i]),add(p,axes[i],-1)]):local;
  const gains=data.map(basis=>{
    const size=scaleOf(...basis)+(lines?norm(sub(basis[0],center)):0);
    return 2*Math.max(1,size/scale);
  });
  const {vector:q,residual,condition}=nullDirection(pts.map(terms),'输入条件过于接近或重复, 无法稳定确定二次曲面',
    Math.max(...gains)*check.resolution);
  check.measure(residual);
  for(const [i,gain] of gains.entries())check.amplify(condition*gain,i);
  const size=Math.max(...q.map(Math.abs));
  if(!Number.isFinite(size)||pts.some(p=>Math.abs(at(q,p))>tol*size*16))return uncertain();
  // Expand scale² Q((X-origin)/scale) only once. Retain a normalized,
  // oriented representative for the affine +/- square-root slots.
  const shift=add([0,0,0],origin,-1/scale),world=q.slice(),[gx,gy,gz]=gradient(q,shift);
  world[3]=at(q,shift)*scale*scale;
  world[6]=gx*scale;
  world[8]=gy*scale;
  world[9]=gz*scale;
  const largest=Math.max(...world.map(Math.abs));
  const first=world[fitPivot(world,Number.EPSILON)];
  if(!first||!Number.isFinite(largest))return uncertain();
  const previewQuadric=world.map(c=>c/(Math.sign(first)*largest));
  // If expansion erases local features at this scale, do not expose a
  // misleading translated surface or use it for further point location.
  const probes=lines?anchors.flatMap((p,i)=>[p,add(p,axes[i],scale),add(p,axes[i],-scale)]):anchors;
  checkFitPivot(previewQuadric,Number.EPSILON,(prefix,limit)=>
    probes.every(p=>negligibleTerms(previewQuadric,terms(p),prefix,limit)));
  for(const p of probes){
    const defect=at(previewQuadric,p)*largest/(scale*scale*size);
    if(!(Math.abs(defect)<=1e-8))return uncertain();
    check.measure(defect);
  }
  return {kind:'quadric',points:[],approximate:true,previewQuadric} satisfies GeometryValue;
}

function onQuadric(q:readonly number[],p:V,d:V,branch:number){
  const [x,y,z]=d,parts=[q[0]*x*x,q[1]*y*y,q[2]*z*z,q[4]*x*y,q[5]*x*z,q[7]*y*z];
  const a=parts.reduce((x,y)=>x+y,0),b=dot(gradient(q,p),d),c=at(q,p);
  const t=quadraticRoot(a,b,c,branch,parts.reduce((s,v)=>s+Math.abs(v),0));
  const hit=add(p,d,t);
  if(Math.abs(at(q,hit))>tol*terms(hit).reduce((s,x,i)=>s+Math.abs(x*q[i]),0)+tol*Math.abs(a*t*t))return uncertain();
  return t;
}

function onBall({center,radius,normal}:Ball,p:V,d:V,branch:number){
  // Work around the perpendicular foot. Avoid cancellation of a small
  // radius against a large squared distance from the global origin.
  const offset=sub(p,center),h=dot(d,offset),closest=add(offset,d,-h),r=norm(closest);
  if(normal){
    const slope=dot(normal,d),gap=dot(normal,offset);
    if(Math.abs(slope)>tol){
      const t=-gap/slope;
      if(branch!==1||Math.abs(norm(add(offset,d,t))-radius)>error(center,p)+tol*radius)return uncertain();
      return t;
    }
    if(Math.abs(gap)>error(center,p)+tol*radius)return uncertain();
  }
  if(r-radius>error(center,p)+tol*radius)throw new Error('当前没有实交点');
  if(!(radius-r>error(center,p)+tol*radius))throw new Error('当前没有两个可稳定区分的实交点');
  return quadraticRoot(1,0,(r-radius)*(r+radius),branch)-h;
}

export function lineSection(line:Basis,extent:GeometryValue['extent'],ball:Ball|undefined,q:readonly number[]|undefined,branch:number){
  const p=line[0],d=direction(line);
  const t=ball?onBall(ball,p,d,branch):q?onQuadric(q,p,d,branch):uncertain();
  if(extent==='segment'&&(t<0||t>norm(sub(line[1],p)))||extent==='ray'&&t<0)
    throw new Error('交点在线段或射线的范围外');
  return add(p,d,t);
}

export function circlePlaneSection(circle:Ball,plane:Basis,branch:number,resolution:number,source?:Ball){
  const n=circle.normal!,m=unit(cross(direction(plane),direction([plane[0],plane[2]])),tol);
  const line=cross(n,m);
  let u=unit(line,tol);
  // The last free spatial coordinate is positive in the kernel's
  // row-reduced basis for the intersection of two finite planes.
  if(sectionOrientation(line,resolution,Number.EPSILON,source,n,plane)<0)u=add([0,0,0],u,-1);
  const v=cross(u,n),p=add(circle.center,v,dot(m,sub(plane[0],circle.center))/dot(m,v));
  return add(p,u,onBall(circle,p,u,branch));
}
