import type {ConstructionResult,DisplayVector3 as Vec,ExactComplexInput,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {numericPaths} from '@projective3d/library';
import {add,bounded,cross,direction,dot,norm,normal,NumericCheck,scaleOf,shapeCondition,sub,trusted,uncertain,unit,validRadius} from '../numeric-vector.ts';
import {rational} from '../numeric-dd-basic-source.ts';
import {wedge} from '../numeric-projective.ts';

type Row=readonly number[];
type Carrier='sphere'|'point'|'plane';
const origin:Vec=[0,0,0];
const infinity=[0,0,0,0,1,0];
const xyz=(a:Row):Vec=>[a[0],a[1],a[2]];
const side=(n:Vec)=>unit(cross(n,Math.abs(n[0])<.75?[1,0,0]:[0,1,0]));
const sphere=(p:Vec,r:number,squared=r*r)=>[...p,1,dot(p,p)-squared,r];
const plane=(n:Vec,h:number)=>[...n,0,2*h,-1];

function source(v:GeometryValue){
  const carrier=v.inversionCarrier??v;
  if(!trusted(v)||!trusted(carrier))throw new Error('需要精确或经误差检查的实几何对象');
  return carrier;
}
// Exact values are already expressed in world coordinates. The separate
// view layer may read rational inputs without starting a second kernel.
function real(z:ExactComplexInput,k?:KernelPort){
  if(!k)return rational(z).hi;
  const source=typeof z==='string'?z:z[1]==='0'?z[0]:undefined;
  if(!source)return uncertain();
  const v=k.evaluate({protocolVersion:1,op:'real',source});
  if(v.status!=='exact')return uncertain();
  const {approximation,exact}=v.value as {approximation:number|null;exact:string};
  if(approximation===null||!Number.isFinite(approximation)||!approximation&&exact!=='0')return uncertain();
  return approximation;
}
function affine(p:HomogeneousInput,k?:KernelPort):Vec{
  if(k){
    const result=k.evaluate({protocolVersion:1,op:'affine-real',point:p});
    if(result.status!=='exact')throw new Error('需要有限实点');
    return xyz((result.value as string[]).map(x=>real(x,k)));
  }
  const w=real(p[3]);
  if(!w)return uncertain();
  return xyz(p.slice(0,3).map(z=>real(z)/w));
}
function ball(v:GeometryValue,k?:KernelPort){
  if(v.approximate){
    if(!v.previewBall)return uncertain();
    return {...v.previewBall,squared:v.previewBall.radius**2};
  }
  if(!v.center||!v.radiusSquared)return uncertain();
  const center=affine(v.center,k),squared=real(v.radiusSquared,k);
  const normal=v.plane?xyz(v.plane.slice(0,3).map(x=>real(x,k))):undefined;
  return {center,radius:Math.sqrt(squared),squared,normal};
}
function basis(v:GeometryValue,count:number,k?:KernelPort){
  const b=v.approximate?v.previewBasis:(v.realPatch??v.points).map(p=>affine(p,k));
  if(!b||b.length!==count||!b.every(bounded)||
    !(shapeCondition(b)*(128*Number.EPSILON+(v.precision?.errorBound??0))<=1e-9))return uncertain();
  return b;
}

// Choose a chart only from a nonzero pivot. Near-zero pivots that would
// amplify floating error beyond the budget never change the carrier type.
function read(row:Row){
  if(row.length!==6||!row.every(Number.isFinite))return uncertain();
  const [x,y,z,w,q,r]=row;
  const kind=w?r?'sphere':'point':r?'plane':'infinity';
  if(kind==='infinity'&&(x||y||z||!q))return uncertain();
  const pivot=w||-r||q;
  const canonical=row.map(x=>x===0?0:x/pivot);
  const center=xyz(canonical),radius=Math.abs(canonical[5]);
  const condition=Math.max(1,...canonical.map(Math.abs),kind==='sphere'?scaleOf(center)/radius:1);
  const residual=Math.abs(dot(center,center)-canonical[3]*canonical[4]-radius*radius)/
    Math.max(1,dot(center,center),radius*radius);
  if(!(condition*(residual+128*Number.EPSILON)<=1e-9))return uncertain();
  return {kind,canonical,center,radius,condition,residual};
}

export function lieRow(value:GeometryValue,k?:KernelPort):number[]{
  const v=source(value);
  let row:number[];
  switch(v.kind){
    case 'lieSphere':
      if(!v.lieSphere||v.precision?.tier!=='certified-numeric')return uncertain();
      return read(v.lieSphere).canonical;
    case 'sphere':{
      const {center,radius,squared}=ball(v,k);
      if(!(radius>=0&&bounded(center)))return uncertain();
      row=sphere(center,radius,squared);
      break;
    }
    case 'point':{
      const p=v.approximate?v.previewPoint:affine(v.coordinates??v.points[0]??uncertain(),k);
      if(!p||!bounded(p))return uncertain();
      row=sphere(p,0);
      break;
    }
    case 'plane':{
      const h=v.approximate?v.previewHomogeneous:v.coordinates?.map(x=>real(x,k));
      if(h){
        const n=xyz(h);
        row=plane(unit(n),-h[3]/norm(n));
      }else{
        const patch=basis(v,3,k),n=normal(patch);
        row=plane(n,dot(n,patch[0]));
      }
      break;
    }
    default:throw new Error('需要球, 点, 平面或定向球');
  }
  return read(row).canonical;
}

function plucker(v:GeometryValue,k?:KernelPort){
  if(v.approximate)return v.previewPlucker;
  if(v.plucker)return v.plucker.map(z=>real(z,k));
  const [a,b]=v.points;
  if(!a||!b)return uncertain();
  if(k){
    const line=k.evaluate({protocolVersion:1,op:'line',line:[a,b]});
    if(line.status!=='exact')return uncertain();
    return (line.value as GeometryValue).plucker?.map(z=>real(z,k));
  }
  return wedge(a.map(z=>real(z)),b.map(z=>real(z)));
}

// Fourier coefficients of the point lift of a circle, or polynomial
// coefficients of a line. The last line coefficient is Möbius infinity.
export function circleRows(value:GeometryValue,k?:KernelPort):number[][]{
  const v=source(value);
  const tangent=(p:Vec,d:Vec)=>[...d,0,2*dot(p,d),0];
  if(v.kind==='circle'){
    const {center:p,radius:r,squared,normal}=ball(v,k);
    if(!normal||!validRadius(r)||!bounded(p)||
      !(scaleOf(p)/r*(128*Number.EPSILON+(v.precision?.errorBound??0))<=1e-9))return uncertain();
    const n=unit(normal),u=side(n);
    return [[...p,1,dot(p,p)+squared,0],tangent(p,u),tangent(p,cross(n,u))];
  }
  if(v.kind!=='line'&&v.kind!=='segment')throw new Error('需要圆或直线');
  let p:Vec,d:Vec;
  const l=plucker(v,k);
  if(l){
    d=unit([-l[2],-l[4],-l[5]]);
    const m:Vec=[l[3],-l[1],l[0]];
    p=add(origin,cross(d,m),1/Math.hypot(l[2],l[4],l[5]));
    if(!bounded(p)||Math.abs(dot(d,m))>128*Number.EPSILON*scaleOf(m))return uncertain();
  }else{
    const b=basis(v,2,k);
    d=direction(b);
    p=add(b[0],d,-dot(b[0],d));
  }
  return [sphere(p,0),tangent(p,d),[...infinity]];
}

function result(row:Row,kind:'lieSphere'|Carrier,check=new NumericCheck([]),gain=1):ConstructionResult{
  const {canonical,kind:actual,center,radius,residual,condition}=read(row);
  if(kind!=='lieSphere'&&kind!==actual)throw new Error('当前定向球的载体类型不匹配');
  check.measure(residual);
  check.amplify(condition*gain);
  const value:GeometryValue={kind,points:[],approximate:true,...(kind==='lieSphere'&&{lieSphere:canonical})};
  if(actual==='infinity')
    return check.finish({status:'valid',value,display:null,displayReason:'only-at-infinity'});
  if(actual==='plane'){
    const n=unit(center),h=canonical[4]/2,p=add(origin,n,h),u=side(n);
    const previewBasis=[p,add(p,u),add(p,cross(n,u))];
    const defect=Math.max(...previewBasis.map(a=>Math.abs(dot(n,a)-h)/scaleOf(a)));
    const previewHomogeneous=[...n,-h] as const;
    check.measure(defect);
    check.amplify(shapeCondition(previewBasis)*gain);
    return check.finish({status:'valid',value:kind==='plane'?{...value,previewBasis,previewHomogeneous}:value,
      display:previewBasis});
  }
  if(actual==='point')
    return check.finish({status:'valid',value:kind==='point'?{...value,previewPoint:center}:value,display:[center]});
  const previewBall={center,radius};
  const out=kind==='sphere'?{...value,previewBall}:value;
  if(kind==='sphere')numericPaths.set(out,{field:p=>norm(sub(xyz(p),center))-radius});
  return check.finish({status:'valid',value:out,display:[center],sphere:previewBall});
}
export function lieResult(row:Row,check?:NumericCheck,gain=1):ConstructionResult{return result(row,'lieSphere',check,gain);}
export function carrierResult(row:Row,kind:Carrier):ConstructionResult{return result(row,kind);}
