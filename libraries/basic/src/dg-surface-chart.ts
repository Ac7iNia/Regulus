import type {DisplayVector3 as Vec,GeometryValue} from '@projective3d/contracts';
import type {numericParameter} from '@projective3d/library';
import {directionalJet} from './dg-curve-jet.ts';
import {bounded,cross,dot,norm,sub,unit} from './numeric-vector.ts';

export type Chart=NonNullable<ReturnType<typeof numericParameter>>;
export type UV=readonly [number,number];

const eps=Number.EPSILON;
const span=(p:Chart,i:number)=>p.ranges[2*i+1]-p.ranges[2*i];
const at=(p:Chart,i:number,t:number)=>t===1?p.ranges[2*i+1]:p.ranges[2*i]+t*span(p,i);
const clamp=(p:Chart,i:number,x:number)=>Math.max(p.ranges[2*i],Math.min(p.ranges[2*i+1],x));
const distance=(p:Chart,a:UV,b:UV)=>Math.hypot((a[0]-b[0])/span(p,0),(a[1]-b[1])/span(p,1));

export function position(path:Chart,uv:UV):Vec{
  const [x,y,z]=path.map(...uv);
  return [x,y,z];
}
function jacobian(source:GeometryValue,path:Chart,uv:UV):[Vec,Vec]{
  if(path.derivative){
    const [x,y,z]=path.derivative(...uv);
    return [[x[0],y[0],z[0]],[x[1],y[1],z[1]]];
  }
  const partial=(direction:UV):Vec=>{
    const jet=directionalJet(source,uv,direction);
    if(!jet)throw new Error('无法读取曲面参数式的导数');
    const [x,y,z]=jet.d1;
    return [x,y,z];
  };
  return [partial([1,0]),partial([0,1])];
}

// A point attachment stores world coordinates, not a parameter branch.
// Search the original chart. These seeds are not vertices of a display mesh.
type Seed={uv:UV;point:Vec};
const seeds=new WeakMap<Chart,Seed[]>();
function starts(path:Chart,target:Vec){
  let grid=seeds.get(path);
  if(!grid){
    grid=[];
    for(let i=0;i<=12;i++)for(let j=0;j<=12;j++){
      const uv:UV=[at(path,0,i/12),at(path,1,j/12)],point=position(path,uv);
      if(point.every(Number.isFinite))grid.push({uv,point});
    }
    seeds.set(path,grid);
  }
  const sorted=grid.map(({uv,point})=>({uv,gap:norm(sub(point,target))})).sort((a,b)=>a.gap-b.gap);
  const choices:UV[]=[];
  for(const {uv} of sorted){
    if(choices.every(q=>distance(path,q,uv)>=1/7))choices.push(uv);
    if(choices.length>=12)break;
  }
  return choices;
}

function refine(source:GeometryValue,path:Chart,seed:UV,target:Vec){
  let uv=seed;
  for(let i=0;i<30;i++){
    const residual=sub(target,position(path,uv)),gap=norm(residual);
    if(!gap)return uv;
    if(!Number.isFinite(gap))return;
    // A two-column QR solve avoids squaring the chart condition number.
    const [du,dv]=jacobian(source,path,uv);
    const e=unit(du),f=unit(cross(cross(e,dv),e),Math.sqrt(eps)*norm(dv));
    const v=dot(f,residual)/dot(f,dv),u=(dot(e,residual)-dot(e,dv)*v)/norm(du);
    // A small distance alone is insufficient at a fold. A regular inverse
    // must also give a small change of parameters.
    if(gap<=512*eps*Math.max(1,norm(target))&&Math.hypot(u/span(path,0),v/span(path,1))<=1024*eps)return uv;
    let step=1;
    while(step>=1/1024){
      const q:UV=[clamp(path,0,uv[0]+step*u),clamp(path,1,uv[1]+step*v)];
      if(norm(sub(position(path,q),target))<gap){uv=q;break;}
      step/=2;
    }
    if(step<1/1024)return;
  }
}

// A periodic real chart can describe the same patch at either end.
// Identify an endpoint seam only if position and both differential orders
// agree. Distinct interior preimages still require an explicit parameter.
function sameSeam(source:GeometryValue,path:Chart,a:UV,b:UV){
  const close=(x:number,y:number)=>Math.abs(x-y)<=1024*eps*Math.max(1,Math.abs(x),Math.abs(y));
  if(!a.every((x,i)=>close(x,b[i])||close(Math.abs(x-b[i]),span(path,i))))return false;
  for(const direction of [[1,0],[0,1],[1,1]]){
    const p=directionalJet(source,a,direction),q=directionalJet(source,b,direction);
    if(!p||!q||!p.point.every((x,i)=>close(x,q.point[i])&&close(p.d1[i],q.d1[i])&&close(p.d2[i],q.d2[i])))return false;
  }
  return true;
}

export function recoverUV(source:GeometryValue,path:Chart,target:Vec):UV{
  let result:UV|undefined;
  for(const seed of starts(path,target)){
    let uv;
    try{uv=refine(source,path,seed,target);}catch{continue;} // Invalid seeds do not exclude other charts.
    if(!uv)continue;
    if(!result)result=uv;
    else if(distance(path,result,uv)>8192*eps){
      if(!sameSeam(source,path,result,uv))throw new Error('此处对应多组曲面参数, 请直接指定 u 和 v 以选择分支');
      if(uv[0]<result[0]||uv[0]===result[0]&&uv[1]<result[1])result=uv;
    }
  }
  if(!result)throw new Error('未在当前参数区间内定位到该点, 请检查曲面或直接指定 u 和 v');
  return result;
}

// Draw only the continuous portions adjacent to the marked point. A pole
// on either side truncates that half of the coordinate curve independently.
export function localIsolines(path:Chart,uv:UV,du:Vec,dv:Vec){
  return [du,dv].map((velocity,i)=>{
    const reach=Math.min(span(path,i)/8,1/norm(velocity));
    const half=(sign:number)=>{
      const result:Vec[]=[];
      let prev=uv;
      const delta=clamp(path,i,uv[i]+sign*reach)-uv[i];
      for(let k=1;delta&&k<=12;k++){
        const t=uv[i]+delta*k/12,q:UV=i===0?[t,uv[1]]:[uv[0],t];
        if(path.continuous&&!path.continuous(prev,q))break;
        const p=position(path,q);
        if(!bounded(p))break;
        result.push(p);
        prev=q;
      }
      return result;
    };
    return [...half(-1).reverse(),position(path,uv),...half(1)];
  });
}
