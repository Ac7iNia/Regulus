import {nullDirection} from './numeric-fit.ts';
import {checkFitAxis,orientation,rememberPlane} from './numeric-branch.ts';
import type {ConstructionResult,DisplayVector3 as V,GeometryValue,KernelPort,NumericMode} from '@projective3d/contracts';
import {ddCarrierPlane,ddConic,ddLandmark} from './numeric-dd-fit-conic.ts';
import {numericConicResult,output,type NumericConicChart as Chart} from '@projective3d/library';
import {pointPreview} from './numeric-construction.ts';
import {add,bounded,certified,cross,direction,dot,error,foot,norm,normal,NumericCheck,scaleOf,shapeCondition,sub,trusted,unit} from './numeric-vector.ts';

type Basis=readonly V[];
type Form=[number,number,number,number,number,number]; // xx, xy, yy, xw, yw, ww (symmetric matrix)
type Model={chart:Chart;rank:number;dualRank?:number};
const times=(v:V,t:number):V=>[v[0]*t,v[1]*t,v[2]*t];
const tolerance=1024*Number.EPSILON;
function unstable(reason='输入位置过于接近, 无法稳定确定圆锥曲线'):never{
  throw new Error(reason);
}

function focal(first:V,second:V,p:V,hyperbola:boolean):Model{
  const origin=add(first,sub(second,first),.5),x=direction([first,second]);
  const n=unit(cross(x,sub(p,origin)),error(first,second,p)),y=cross(n,x);
  const u=Math.abs(dot(x,sub(p,origin))),v=dot(y,sub(p,origin));
  const half=norm(sub(first,second))/2,sum=(norm(sub(p,first))+norm(sub(p,second)))/2;
  // s=(r1+r2)/2, h=|r1-r2|/2. The products sh=c|x| and
  // (s²-c²)(c²-h²)=c²y² avoid subtracting nearly equal distances.
  const h=half*(u/sum);
  if(hyperbola&&u<=error(first,second,p))
    return {chart:{origin,x,y,scale:half,a:1,c:0,e:0,f:0},rank:1};
  let b2=(sum-half)*(sum+half),d2=(half-h)*(half+h);
  if(b2>d2)d2=(half*v)**2/b2;
  else b2=(half*v)**2/d2;
  const major=hyperbola?h:sum,minor=Math.sqrt(hyperbola?d2:b2);
  if(!(Math.min(major,minor)>error(first,second,p)))unstable();
  const scale=Math.max(major,minor),a=(minor/scale)**2,b=(major/scale)**2;
  return {chart:{origin,x,y,scale,a,c:hyperbola?-b:b,e:0,f:-a*b},rank:3};
}

function parabola(line:Basis,p:V):Model{
  const x=direction(line),q=foot(p,line[0],x),delta=sub(p,q);
  const y=unit(delta,error(p,...line));
  return {chart:{origin:add(q,delta,.5),x,y,scale:norm(delta),a:1,c:0,e:-1,f:0},rank:3};
}

function fit(rows:number[][],check:NumericCheck,gain:number):Form{
  const {vector,condition,residual}=nullDirection(rows,'五个条件过于接近或重复, 无法唯一确定圆锥曲线',2*gain*check.resolution);
  check.measure(residual);
  check.amplify(2*gain*condition);
  const q=normalize(vector as Form);
  if(rows.some(row=>Math.abs(row.reduce((s,x,i)=>s+q[i]*x,0))>tolerance*Math.hypot(...row)))unstable();
  return q;
}
function adjugate([a,b,c,d,e,f]:Form):Form{
  return [c*f-e*e,d*e-b*f,a*f-d*d,b*e-c*d,b*d-a*e,a*c-b*b];
}
const normalize=(q:Form):Form=>{
  const m=Math.max(...q.map(Math.abs));
  if(!(m>tolerance))unstable();
  return q.map(x=>x/m) as Form;
};
function interpolate(data:Basis[],dual:boolean,check:NumericCheck):Model{
  const pts=data.flat(),origin=times(pts.reduce((s,p)=>add(s,p),[0,0,0] as V),1/pts.length);
  const relative=pts.map(p=>sub(p,origin)),longest=(a:V[])=>a.reduce((p,q)=>norm(p)>norm(q)?p:q);
  const limit=error(...pts),major=longest(relative),x=unit(major,limit),scale=norm(major);
  const normal=unit(longest(relative.map(p=>cross(x,p))),limit),y=cross(normal,x);
  // Compare plane residuals at the scale of the supplied numerical points.
  if(relative.some(p=>Math.abs(dot(p,normal))>limit+scale*tolerance))
    unstable('五个条件在当前精度下不共面');
  const local=(p:V):V=>[dot(sub(p,origin),x)/scale,dot(sub(p,origin),y)/scale,1];
  const rows=data.map(([p,q])=>{
    const [u,v,w]=dual?unit(cross(local(p),local(q)),tolerance):local(p);
    return [u*u,2*u*v,v*v,2*u*w,2*v*w,w*w];
  });
  const height=Math.max(...relative.map(p=>norm(cross(x,p))));
  const gain=Math.max(1,scaleOf(...pts)/height,...(dual?data.map(shapeCondition):[]));
  const form=fit(rows,check,gain),adj=adjugate(form);
  const det=form[0]*adj[0]+form[1]*adj[1]+form[3]*adj[3];
  // Numerical ranks describe the preview only. No rank predicate or
  // incidence result is exported to tools that require exact input.
  const rank=Math.abs(det)>tolerance?3:dual?1:2;
  const [a,b,c,d,e,f]=dual?normalize(adj):form;
  if(dual)check.amplify(gain/Math.max(...adj.map(Math.abs)));
  const theta=Math.atan2(2*b,a-c)/2+(a+c<0?Math.PI/2:0),co=Math.cos(theta),si=Math.sin(theta);
  const l=co*co*a+2*co*si*b+si*si*c,m=si*si*a-2*co*si*b+co*co*c;
  if(l&&m)check.amplify(gain/Math.min(Math.abs(l),Math.abs(m)));
  const du=co*d+si*e,dv=co*e-si*d;
  const frame={origin,x:add(times(x,co),y,si),y:add(times(y,co),x,-si),scale};
  const result=(chart:Chart):Model=>({chart,rank,dualRank:dual?rank===3?3:2:undefined});
  if(Math.abs(l)<=tolerance){
    if(rank===1)return result({...frame,a:0,c:0,e:0,f:1});
    const linear=Math.hypot(d,e),axis=unit(add(times(x,d),y,e),tolerance);
    return result({...frame,x:cross(axis,normal),y:axis,a:0,c:0,e:linear,f});
  }
  const u=-du/l;
  let v=0;
  if(Math.abs(m)>tolerance)v=-dv/m;
  else if(rank===3){
    if(Math.abs(dv)<=tolerance)unstable();
    v=-(f+du*u)/(2*dv);
  }
  const center=add(add(origin,frame.x,u*scale),frame.y,v*scale);
  const base={...frame,origin:center,a:l};
  if(Math.abs(m)>tolerance)return result({...base,c:m,e:0,f:rank===3?f+du*u+dv*v:0});
  if(rank===3)return result({...base,c:0,e:dv,f:0});
  return result({...base,c:0,e:0,f:rank===1?0:f+du*u});
}

// The analytic chart survives clipping. Samples cannot determine the carrier.
export function numericCarrierPlane(value:GeometryValue,kernel:KernelPort,mode?:NumericMode){
  if(mode==='dd'){
    const result=ddCarrierPlane(value,kernel);
    if(result)return result;
  }
  const chart=value.previewConic,ball=value.previewBall;
  const origin=chart?.origin??ball?.center;
  if(!origin||!bounded(origin)||!chart&&!ball?.normal)unstable('需要圆或圆锥曲线的有效坐标架');
  const n=chart?unit(cross(chart.x,chart.y),tolerance):unit(ball!.normal!,tolerance);
  const x=unit(cross(n,Math.abs(n[0])<.8?[1,0,0]:[0,1,0]));
  const basis=[origin,add(origin,x),add(origin,cross(n,x))];
  if(!basis.every(bounded))unstable();
  const residual=norm(cross(normal(basis),n));
  const result=output(kernel,{kind:'plane',approximate:true,points:[],previewBasis:basis});
  return trusted(value)?certified(result,residual,Math.max(1,norm(origin)),value.precision?.errorBound):result;
}

export function numericConic(id:string,inputs:readonly GeometryValue[],kernel:KernelPort,steps:number,radius:number,mode?:NumericMode){
  if(mode==='dd'){
    const result=ddConic(id,inputs,steps,radius);
    if(result)return result;
  }
  const data=inputs.map(v=>{
    const r=output(kernel,v);
    if(r.status!=='valid'||!r.display?.length)unstable('数值圆锥曲线需要可定位的有限实点和实直线');
    return r.display;
  });
  const check=new NumericCheck(inputs);
  const {chart,rank,dualRank}=id==='Parabola'?parabola(data[0],data[1][0]):
    id==='Ellipse'||id==='Hyperbola'?focal(data[0][0],data[1][0],data[2][0],id==='Hyperbola'):
    interpolate(data,id==='ConicLines',check);
  if(![...chart.origin,...chart.x,...chart.y,chart.scale,chart.a,chart.c,chart.e,chart.f].every(Number.isFinite))unstable();
  rememberPlane(chart,data.flat());
  const result=numericConicResult(chart,rank,dualRank,steps,radius);
  // A rank inferred only from a threshold is insufficient to certify
  // a degenerate conic, or a fitted parabola's center at infinity.
  const {origin,x,y,scale,a,c,e,f}=chart;
  if(!inputs.every(trusted)||rank!==3||!a||!c&&id!=='Parabola')return result;
  const n=cross(x,y);
  check.measure(norm(x)-1,norm(y)-1,dot(x,y));
  if(id==='ConicPoints'||id==='ConicLines')
    checkFitAxis(chart,Number.EPSILON,()=>data.flatMap(basis=>{
      const offsets=basis.map(p=>times(sub(p,origin),1/scale));
      return id==='ConicLines'?[...offsets,direction(basis)]:offsets;
    }));
  const local=(p:V):V=>{
    const d=sub(p,origin);
    check.measure(dot(d,n)/scale);
    return [dot(d,x)/scale,dot(d,y)/scale,1];
  };
  const onCurve=(p:V)=>{
    const [u,v]=local(p);
    check.measure((a*u*u+c*v*v+2*e*v+f)/Math.max(Math.abs(a),Math.abs(c),Math.abs(e),Math.abs(f)));
  };
  if(id==='Parabola'){
    const focus=data[1][0],d=direction(data[0]),q=foot(focus,data[0][0],d);
    check.amplify((scaleOf(focus,...data[0])+norm(sub(focus,data[0][0])))/scale);
    check.measure(dot(d,y),norm(sub(add(origin,y,-scale*e/(2*a)),focus))/scale,
      norm(sub(add(origin,y,scale*e/(2*a)),q))/scale);
  }else if(id==='Ellipse'||id==='Hyperbola'){
    const [p,q,r]=data.map(b=>b[0]),major=Math.sqrt(-f/a),minor=Math.sqrt(Math.abs(f/c));
    const focus=scale*Math.sqrt(Math.abs(f/a-f/c));
    check.amplify(Math.max(shapeCondition([p,q,r]),scaleOf(p,q,r)/(scale*Math.min(major,minor))));
    check.measure(norm(sub(add(origin,x,-focus),p))/scale,norm(sub(add(origin,x,focus),q))/scale);
    onCurve(r);
  }else if(id==='ConicPoints'){
    for(const [p] of data)onCurve(p);
  }else{
    // Recover tangent covectors in the final chart, independently of
    // the rotated and translated dual system used for the fit.
    const adj=adjugate([a,0,c,0,e,f]);
    for(const [p,q] of data){
      const [u,v,w]=unit(cross(local(p),local(q)));
      check.measure((adj[0]*u*u+2*adj[1]*u*v+adj[2]*v*v+2*adj[3]*u*w+2*adj[4]*v*w+adj[5]*w*w)/Math.hypot(...adj));
    }
  }
  return check.finish(result,true);
}

export function numericLandmark(command:string,value:GeometryValue,branch:string,kernel:KernelPort,mode?:NumericMode):ConstructionResult{
  if(mode==='dd'){
    const result=ddLandmark(command,value,branch,kernel);
    if(result)return result;
  }
  const chart=value.previewConic;
  if(!chart)return {status:'unsupported',reason:'请选择圆锥曲线'};
  const {a,c,e,f,x,y,origin,scale}=chart;
  const check=new NumericCheck([value]);
  const finish=(result:ConstructionResult)=>trusted(value)?check.finish(result):result;
  check.measure(norm(x)-1,norm(y)-1,dot(x,y));
  if(command==='Center'){
    if(!a||!c)return {status:'invalid',reason:'此曲线没有唯一的有限中心'};
    check.amplify(Math.max(Math.abs(a),Math.abs(c),Math.abs(f))/Math.min(Math.abs(a),Math.abs(c)));
    check.measure(e);
    return finish(pointPreview(origin));
  }
  if(value.conic?.rank!==3)return {status:'unsupported',reason:'退化圆锥曲线没有可确定的焦轴'};
  let axis:V,tangent:V,vertex:number,focus:number,plane:number;
  if(!c){
    if(branch!=='1')return {status:'invalid',reason:'抛物线只有一个分支, 请使用 1'};
    axis=y;tangent=x;vertex=0;focus=-e/(2*a);plane=-focus;
    check.amplify(Math.max(Math.abs(e/a),Math.abs(a/e)));
    check.measure(2*a*focus+e);
  }else{
    const u=-f/a,v=-f/c,alongX=u>=v;
    if(!(Math.max(u,v)>0))return {status:'invalid',reason:'此圆锥曲线没有实焦轴'};
    if(Math.abs(u-v)<=tolerance*Math.max(Math.abs(u),Math.abs(v)))
      return {status:'unsupported',reason:'无法分辨焦轴方向, 圆请使用中心'};
    axis=alongX?x:y;tangent=alongX?y:x;
    const sign=orientation(axis,check.resolution)*(branch==='2'?-1:1);
    vertex=sign*Math.sqrt(Math.max(u,v));focus=sign*Math.sqrt(Math.abs(u-v));plane=vertex*vertex/focus;
    check.amplify(Math.max(Math.abs(u),Math.abs(v))/Math.abs(u-v));
    check.measure((focus*focus-Math.abs(u-v))/Math.abs(u-v),(vertex*vertex-Math.max(u,v))/Math.max(u,v));
  }
  if(command!=='Directrix'){
    const offset=scale*(command==='Focus'?focus:vertex),p=add(origin,axis,offset);
    check.measure((dot(sub(p,origin),axis)-offset)/scale);
    check.amplify(Math.max(scaleOf(origin),Math.abs(offset))/scaleOf(p));
    return finish(pointPreview(p));
  }
  const p=add(origin,axis,scale*plane),q=add(p,tangent);
  if(!bounded(p)||!bounded(q))unstable('准线超出显示范围');
  check.amplify(shapeCondition([p,q]));
  check.measure(dot(direction([p,q]),axis),dot(sub(p,origin),axis)/scale-plane,
    c?(plane*focus-vertex*vertex)/(vertex*vertex):plane+focus);
  return finish(output(kernel,{kind:'line',points:[],extent:'line',approximate:true,previewBasis:[p,q]}));
}
