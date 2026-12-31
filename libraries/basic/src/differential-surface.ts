import type {DisplayVector3 as Vec,Equation,GeometryValue,KernelPort} from '@projective3d/contracts';
import {coefficient,displayEquation,displayVertices,equationOf,numeric,numericParameter,numericPaths,
  output,plus,times,univariate as q,worldEquation} from '@projective3d/library';
import {affineJets,directionalJet,polynomialJet,type Jet} from './dg-curve-jet.ts';
import {localIsolines,position,recoverUV,type Chart,type UV} from './dg-surface-chart.ts';
import {add,bounded,cross,dot,error,norm,sub,unit} from './numeric-vector.ts';

export type SurfaceFrame={
  point:Vec;normal:Vec;parameters?:UV;du?:Vec;dv?:Vec;
  directions?:readonly [Vec,Vec];principal:readonly [number,number];
  gaussian:number;mean:number;reason?:string;isolines?:readonly (readonly Vec[])[];
};
type At=GeometryValue|UV;
type Term={coefficient:number;powers:readonly number[]};
const vector=(a:readonly number[]):Vec=>[a[0],a[1],a[2]];
const scaled=(p:Vec,k:number):Vec=>[p[0]*k,p[1]*k,p[2]*k];
const jetInput=(p:readonly number[],d:readonly number[])=>p.map((x,i):Jet=>[x,d[i],0,0]);
const terms=(poly:Equation['terms']):Term[]=>poly.map(t=>{
  const c=numeric(t.coefficient);
  if(!c&&t.coefficient!=='0')throw new Error('多项式系数低于曲面求导的数值精度');
  return {coefficient:c,powers:t.powers};
});
const eps=Number.EPSILON;
const axes:Vec[]=[[1,0,0],[0,1,0],[0,0,1]];
const degrees:Vec[]=[[2,0,0],[0,2,0],[0,0,2],[0,0,0],[1,1,0],[1,0,1],[1,0,0],[0,1,1],[0,1,0],[0,0,1]];

function realJet(source:GeometryValue,p:readonly number[],d:readonly number[]){
  const jet=directionalJet(source,p,d);
  if(!jet)throw new Error('该曲面缺少可求导的实参数式或隐式方程');
  return jet.point.map((x,i):Jet=>[x,jet.d1[i],jet.d2[i],jet.d3[i]]);
}

function markedPoint(at:GeometryValue,kernel:KernelPort){
  const result=output(kernel,at);
  const point=result.status==='valid'&&result.display?.[0];
  if(at.kind!=='point'||!point||!bounded(point))throw new Error('请选择曲面上的有限实点');
  return point;
}

// The shape operator -dN is symmetric in an orthonormal tangent basis.
// Diagonalize a scaled 2x2 matrix. Recover the smaller eigenvalue from
// the determinant to avoid cancellation on nearly developable patches.
function fromShape(point:Vec,normal:Vec,e:Vec,f:Vec,a:number,b:number,c:number):SurfaceFrame{
  const scale=Math.max(Math.abs(a),Math.abs(b),Math.abs(c));
  const A=scale?a/scale:0,B=scale?b/scale:0,C=scale?c/scale:0;
  const h=(A+C)/2,d=(A-C)/2,r=Math.hypot(d,B),det=A*C-B*B;
  const k1=h>=0?h+r:det/(h-r),k2=h<=0?h-r:det/(h+r);
  const principal:UV=[k1*scale,k2*scale],mean=h*scale,gaussian=(det*scale)*scale;
  if(![scale,...principal,mean,gaussian].every(Number.isFinite))throw new Error('曲率超出数值范围');
  const frame={point,normal,principal,mean,gaussian};
  if(r<=Math.sqrt(eps))return {...frame,reason:'两主曲率相同或过于接近, 无法区分主方向'};
  const angle=Math.atan2(B,d)/2,first=unit(add(scaled(e,Math.cos(angle)),f,Math.sin(angle)));
  return {...frame,directions:[first,cross(normal,first)]};
}

// Differentiate the world position, including the affine division of a
// homogeneous map. A non-rational tetrahedral frame keeps its four local
// polynomials and applies the real frame to each jet before dividing.
function parameterFrame(source:GeometryValue,path:Chart,uv:UV,kernel:KernelPort){
  if(uv.some((t,i)=>!Number.isFinite(t)||t<path.ranges[2*i]||t>path.ranges[2*i+1]))
    throw new Error('请在曲面的参数区间内指定 u 和 v');
  const point=position(path,uv);
  if(!bounded(point))throw new Error('此处参数式无有限实值, 请避开基点或无穷远点');
  const polys=(path.components??source.parameterMap?.polynomials)?.map(terms);
  const frame=!path.components&&source.parameterMap?.frame?displayVertices(source.parameterMap.frame,kernel):undefined;
  function along(direction:UV){
    if(!polys)return realJet(source,uv,direction);
    const args=jetInput(uv,direction);
    const raw=polys.map(poly=>polynomialJet(poly,args));
    return raw.length===4?affineJets(raw,frame):raw;
  }
  const du=vector(along([1,0]).map(t=>t[1])),dv=vector(along([0,1]).map(t=>t[1]));
  const a=norm(du),b=norm(dv),area=norm(cross(du,dv));
  const uSize=a*(path.ranges[1]-path.ranges[0]),vSize=b*(path.ranges[3]-path.ranges[2]);
  // cos(pi/2) at a polar singularity can be tiny without being exactly
  // zero in binary. Check both chart scales as well as the tangent angle.
  if(!(area>Math.sqrt(eps)*a*b&&Number.isFinite(area)&&
    Math.min(uSize,vSize)>128*eps*Math.max(uSize,vSize,norm(point))))
    throw new Error('曲面的两个参数方向在此处退化, 请改选正则点');
  const e=unit(du),normal=unit(cross(e,dv)),f=cross(normal,e);
  // Pull the orthonormal directions e, f back to parameter velocities.
  // This accounts for the first fundamental form even on a skew chart.
  const v=1/dot(f,dv),u=-dot(e,dv)*v/a;
  const second=(x:number,y:number)=>dot(normal,vector(along([x,y]).map(t=>t[2])));
  const mixed=(second(1/a+u,v)-second(1/a-u,-v))/4;
  return {...fromShape(point,normal,e,f,second(1/a,0),mixed,second(u,v)),
    parameters:uv,du,dv,isolines:localIsolines(path,uv,du,dv)};
}

// A translated quadric can lose both its level and its gradient when
// expanded coefficients are rounded. For affordable rational inputs,
// translate the original polynomial to the marked point *before* rounding.
// Only the ten terms through degree two can enter the differential.
function localTerms(eq:Equation,at:GeometryValue){
  const coords=at.coordinates?.map(z=>typeof z==='string'?z:z[1]==='0'?z[0]:'');
  if(!coords?.every(s=>s.length<=80&&/^-?\d+(?:\/\d+)?$/.test(s))||eq.degree>12||
    eq.terms.length>128||eq.terms.some(t=>t.coefficient.length>128))return;
  const [x,y,z,w]=coords.map(coefficient);
  const powers=[x,y,z].map(value=>{
    const p=q.divide(value,w),row=[q.one];
    for(let i=0;i<eq.degree;i++)row.push(times(row[i],p));
    return row;
  });
  const original=eq.terms.map(t=>({power:t.powers,c:coefficient(t.coefficient)}));
  return degrees.map(index=>{
    let sum=q.zero;
    for(const {power,c} of original){
      let term=c;
      for(let i=0;i<3;i++){
        const k=index[i],n=power[i];
        if(k>n){term=q.zero;break;}
        term=times(term,powers[i][n-k]);
        if(k)term=times(term,[BigInt(k===1?n:n*(n-1)/2),1n]);
      }
      sum=plus(sum,term);
    }
    if(sum[0]&&!index.some(Boolean))throw new Error('所选点偏离曲面, 请在曲面上标点');
    return {powers:index,coefficient:numeric(q.encode(sum))};
  });
}

function implicitTerms(source:GeometryValue,at:GeometryValue,kernel:KernelPort){
  const equations=source.equations??numericPaths.get(source)?.equations;
  let equation=equations?.length===1?equations[0]:undefined;
  if(source.kind==='quadric'&&source.coefficients){
    try{equation=equationOf(source);}catch{/* Real algebraic coefficients use the numerical quadric below. */}
  }
  if(equation){
    const display=displayEquation(equation,kernel),world=worldEquation(display);
    const local=!source.approximate&&display===equation&&localTerms(world,at);
    return local?{poly:local,local:true}:{poly:terms(world.terms),local:false};
  }
  if(source.kind==='quadric'){
    const result=output(kernel,source),q=result.status==='valid'&&result.surface?.coefficients;
    if(!q)throw new Error('请选择有正则实点的二次曲面');
    return {poly:degrees.map((powers,i)=>({powers,coefficient:q[i]})),local:false};
  }
}

function implicitFrame(source:GeometryValue,at:GeometryValue,kernel:KernelPort){
  const point=markedPoint(at,kernel);
  if(source.kind==='sphere'){
    const result=output(kernel,source),ball=result.status==='valid'&&result.sphere;
    if(!ball||!(ball.radius>error(point,ball.center)))throw new Error('球面需要有限实球心和可分辨的正半径');
    const d=sub(point,ball.center),k=-1/ball.radius;
    if(!Number.isFinite(k*k))throw new Error('球面高斯曲率超出数值范围');
    if(source.coefficients&&!source.approximate){
      let eq;
      try{eq=equationOf(source);}catch{/* Fall back to the radial residual for non-rational sphere data. */}
      if(eq)localTerms(eq,at);
    }
    if(Math.abs(norm(d)-ball.radius)>error(point,ball.center)+128*eps*ball.radius)
      throw new Error('所选点偏离球面, 请选球面上的点');
    return {point,normal:unit(d),principal:[k,k] as const,gaussian:k*k,mean:k,reason:'球面上各方向的法曲率相同, 主方向不唯一'};
  }

  if(source.kind==='quadric'&&source.quadratic?.inertia.slice(0,2).includes(0))
    throw new Error('此二次曲面没有正则实点');
  const form=implicitTerms(source,at,kernel),base=form?.local?[0,0,0]:point;
  const along=(direction:Vec)=>form?polynomialJet(form.poly,jetInput(base,direction)):realJet(source,point,direction)[0];
  const basis=axes.map(along);
  const value=basis[0][0],gradient=vector(basis.map(t=>t[1])),length=norm(gradient);
  const scale=Math.max(1,norm(point));
  const curvatureScale=Math.max(...basis.map(t=>Math.abs(t[2])));
  if(!(length>128*eps*curvatureScale*Math.hypot(...base)&&Number.isFinite(length)))
    throw new Error('此处曲面梯度为零或过小, 无法稳定确定法向量');
  // Residuals are numerical checks only. Never promote a nearby point to
  // an exact incidence or smooth a repeated factor in a defining equation.
  if(!(Math.abs(value)/length<=1024*eps*scale))throw new Error('所选点偏离曲面, 请在曲面上标点');
  const normal=unit(gradient);
  const e=unit(cross(normal,Math.abs(normal[0])<.8?axes[0]:axes[1])),f=cross(normal,e);
  // II(X,X) = -Hess(F)(X,X)/|grad F| on tangent vectors.
  const second=(t:Vec)=>-along(t)[2]/length;
  return fromShape(point,normal,e,f,second(e),(second(add(e,f))-second(sub(e,f)))/4,second(f));
}

// Share the last evaluation of a marked point between the frame, plane,
// principal directions and scalar commands. Upstream edits replace values.
const last=new WeakMap<GeometryValue,{kernel:KernelPort;at:At;frame:SurfaceFrame}>();
export function surfaceFrame(source:GeometryValue,at:At,kernel:KernelPort):SurfaceFrame{
  const hit=last.get(source);
  if(hit?.kernel===kernel&&(hit.at===at||
    !('kind' in hit.at)&&!('kind' in at)&&hit.at[0]===at[0]&&hit.at[1]===at[1]))return hit.frame;
  if(!['surface','quadric','sphere'].includes(source.kind))throw new Error('请选择曲面或球面');
  const path=numericParameter(source,kernel);
  let frame:SurfaceFrame;
  if(path?.ranges.length===4){
    const parameters='kind' in at?recoverUV(source,path,markedPoint(at,kernel)):at;
    frame=parameterFrame(source,path,parameters,kernel);
  }else{
    if(!('kind' in at))throw new Error('只有参数曲面可以直接指定 u 和 v, 请选择曲面上的点');
    frame=implicitFrame(source,at,kernel);
  }
  last.set(source,{kernel,at,frame});
  return frame;
}
